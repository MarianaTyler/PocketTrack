// ============================================================
//  PocketTracker · API GraphQL (Node.js)
//
//  La usa la pestaña "Tabla" de la app:
//    - expensesSnapshot -> primera carga de SQLite en el teléfono
//    - expenses         -> paginación del lado del servidor
//    - syncExpenses     -> envía en un lote los cambios hechos sin conexión
//    - health           -> ping para saber si el servidor y MySQL responden
//
//  Lee y escribe en la misma base de XAMPP (login_app, tabla expenses).
//
//  Ejecutar (en esta carpeta):
//    npm install
//    copy .env.example .env    (y pon tus datos de MySQL)
//    npm start                 -> http://0.0.0.0:4000/graphql
//  O doble clic en iniciar.bat.
//
//  Los errores llevan extensions.code, que la app traduce a un estado:
//    BAD_USER_INPUT (422) · NOT_FOUND (404) · CONFLICT (409)
//    DB_UNAVAILABLE (503) · INTERNAL (500)
// ============================================================
import 'dotenv/config';
import { createServer } from 'node:http';
import { createSchema, createYoga } from 'graphql-yoga';
import { GraphQLError } from 'graphql';
import mysql from 'mysql2/promise';

const HOST = process.env.HOST || '0.0.0.0';
const PORT = Number(process.env.PORT || 4000);

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3307),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'login_app',
  charset: 'utf8mb4',
  dateStrings: true,        // DATE y TIMESTAMP como texto ('2026-11-25'), sin zona horaria
  connectionLimit: 5,
  connectTimeout: 5000,
});

const PAYMENTS = ['efectivo', 'tarjeta', 'transferencia', 'otro'];
const COLS = 'id, user_id, category_id, description, amount, note, payment_method, date, latitude, longitude, created_at';
const MAX_PAGE_SIZE = 100;

// ------------------------------------------------------------
//  Esquema
// ------------------------------------------------------------
const typeDefs = /* GraphQL */ `
  type Expense {
    id: Int!
    user_id: Int!
    category_id: Int!
    description: String!
    amount: Float!
    note: String
    payment_method: String!
    date: String!
    latitude: Float
    longitude: Float
    created_at: String
  }

  type PageInfo {
    page: Int!
    pageSize: Int!
    total: Int!
    totalPages: Int!
    hasNextPage: Boolean!
    hasPreviousPage: Boolean!
  }

  type ExpensePage {
    items: [Expense!]!
    totalAmount: Float!
    pageInfo: PageInfo!
  }

  type Health {
    ok: Boolean!
    db: Boolean!
  }

  input ExpenseFilter {
    search: String
    category_id: Int
    from: String
    to: String
  }

  input NewExpenseInput {
    user_id: Int!
    category_id: Int!
    description: String!
    amount: Float!
    note: String
    payment_method: String
    date: String!
    latitude: Float
    longitude: Float
  }

  input ExpenseChangesInput {
    category_id: Int
    description: String
    amount: Float
    note: String
    payment_method: String
    date: String
    latitude: Float
    longitude: Float
  }

  enum SyncOpType { CREATE UPDATE DELETE }

  input SyncOpInput {
    client_ref: String!
    op: SyncOpType!
    id: Int
    create: NewExpenseInput
    changes: ExpenseChangesInput
  }

  type SyncResult {
    client_ref: String!
    ok: Boolean!
    error: String
    code: String
    expense: Expense
  }

  type Query {
    health: Health!
    expensesSnapshot(user_id: Int!): [Expense!]!
    expenses(user_id: Int, page: Int, pageSize: Int, filter: ExpenseFilter): ExpensePage!
  }

  type Mutation {
    syncExpenses(ops: [SyncOpInput!]!): [SyncResult!]!
  }
`;

// ------------------------------------------------------------
//  Utilidades
// ------------------------------------------------------------
class AppError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const toGql = (e) => new GraphQLError(e.message, { extensions: { code: e.code } });

function fromDb(err) {
  if (err instanceof AppError) return err;
  if (['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ER_ACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR'].includes(err?.code)) {
    return new AppError('DB_UNAVAILABLE', 'Base de datos no disponible: revisa que MySQL esté encendido en XAMPP');
  }
  if (err?.code === 'ER_NO_REFERENCED_ROW_2') {
    return new AppError('BAD_USER_INPUT', 'El usuario o la categoría no existen');
  }
  console.error(err);
  return new AppError('INTERNAL', 'Error interno del servidor GraphQL');
}

// Normaliza una fila de MySQL al tipo Expense
function row(r) {
  return {
    ...r,
    amount: Number(r.amount),
    latitude: r.latitude == null ? null : Number(r.latitude),
    longitude: r.longitude == null ? null : Number(r.longitude),
  };
}

function positiveInt(v, name) {
  if (!Number.isInteger(v) || v <= 0) throw new AppError('BAD_USER_INPUT', `${name} debe ser un entero positivo`);
  return v;
}

// Valida los campos de un gasto. `partial` = solo los que vienen (UPDATE).
function cleanFields(input, partial) {
  const out = {};
  const has = (k) => input[k] !== undefined && (!partial || input[k] !== null || k === 'note');

  if (!partial || has('category_id')) out.category_id = positiveInt(input.category_id, 'category_id');

  if (!partial || has('description')) {
    const d = typeof input.description === 'string' ? input.description.trim() : '';
    if (!d) throw new AppError('BAD_USER_INPUT', 'La descripción es obligatoria');
    if (d.length > 255) throw new AppError('BAD_USER_INPUT', 'La descripción puede tener máximo 255 caracteres');
    out.description = d;
  }

  if (!partial || has('amount')) {
    const a = Number(input.amount);
    if (!Number.isFinite(a) || a <= 0) throw new AppError('BAD_USER_INPUT', 'El monto debe ser mayor a 0');
    if (a > 99999999.99) throw new AppError('BAD_USER_INPUT', 'El monto es demasiado grande');
    out.amount = Math.round(a * 100) / 100;
  }

  if (has('note')) {
    const n = input.note == null ? null : String(input.note).trim();
    out.note = n || null;
  }

  if (!partial || has('payment_method')) {
    const pm = input.payment_method ?? 'efectivo';
    if (!PAYMENTS.includes(pm)) throw new AppError('BAD_USER_INPUT', `Método de pago inválido (usa: ${PAYMENTS.join(', ')})`);
    out.payment_method = pm;
  }

  if (!partial || has('date')) {
    if (typeof input.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(input.date) || isNaN(Date.parse(input.date))) {
      throw new AppError('BAD_USER_INPUT', 'La fecha debe tener formato AAAA-MM-DD');
    }
    out.date = input.date;
  }

  for (const [k, lo, hi] of [['latitude', -90, 90], ['longitude', -180, 180]]) {
    if (input[k] !== undefined && input[k] !== null) {
      const v = Number(input[k]);
      if (!Number.isFinite(v) || v < lo || v > hi) throw new AppError('BAD_USER_INPUT', `${k} fuera de rango`);
      out[k] = v;
    }
  }
  return out;
}

async function findExpense(conn, id) {
  const [rows] = await conn.query(`SELECT ${COLS} FROM expenses WHERE id = ?`, [id]);
  return rows[0] ? row(rows[0]) : null;
}

// ------------------------------------------------------------
//  Operaciones de sincronización (una por elemento del lote)
// ------------------------------------------------------------
async function runOp(conn, op) {
  if (op.op === 'CREATE') {
    if (!op.create) throw new AppError('BAD_USER_INPUT', 'CREATE necesita el campo create');
    const userId = positiveInt(op.create.user_id, 'user_id');
    const f = cleanFields(op.create, false);
    const data = { user_id: userId, note: null, ...f };
    const keys = Object.keys(data);
    const [res] = await conn.query(
      `INSERT INTO expenses (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
      keys.map((k) => data[k]),
    );
    return findExpense(conn, res.insertId);
  }

  const id = positiveInt(op.id, 'id');

  if (op.op === 'UPDATE') {
    const f = cleanFields(op.changes || {}, true);
    const keys = Object.keys(f);
    if (!(await findExpense(conn, id))) throw new AppError('NOT_FOUND', 'El gasto no existe');
    if (keys.length) {
      await conn.query(`UPDATE expenses SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...keys.map((k) => f[k]), id]);
    }
    return findExpense(conn, id);
  }

  if (op.op === 'DELETE') {
    const [res] = await conn.query('DELETE FROM expenses WHERE id = ?', [id]);
    if (!res.affectedRows) throw new AppError('NOT_FOUND', 'El gasto no existe');
    return null;
  }

  throw new AppError('BAD_USER_INPUT', `Operación desconocida: ${op.op}`);
}

// ------------------------------------------------------------
//  Resolvers
// ------------------------------------------------------------
const resolvers = {
  Query: {
    async health() {
      try {
        await pool.query('SELECT 1');
        return { ok: true, db: true };
      } catch {
        return { ok: true, db: false };
      }
    },

    async expensesSnapshot(_, { user_id }) {
      try {
        positiveInt(user_id, 'user_id');
        const [rows] = await pool.query(
          `SELECT ${COLS} FROM expenses WHERE user_id = ? ORDER BY date DESC, id DESC`, [user_id]);
        return rows.map(row);
      } catch (e) { throw toGql(fromDb(e)); }
    },

    async expenses(_, { user_id, page = 1, pageSize = 10, filter }) {
      try {
        const p = Math.max(1, page || 1);
        const size = Math.min(MAX_PAGE_SIZE, Math.max(1, pageSize || 10));
        const where = [];
        const params = [];
        if (user_id != null) { where.push('user_id = ?'); params.push(positiveInt(user_id, 'user_id')); }
        if (filter?.search?.trim()) {
          where.push('(description LIKE ? OR note LIKE ?)');
          const s = `%${filter.search.trim()}%`;
          params.push(s, s);
        }
        if (filter?.category_id) { where.push('category_id = ?'); params.push(filter.category_id); }
        if (filter?.from) { where.push('date >= ?'); params.push(filter.from); }
        if (filter?.to) { where.push('date <= ?'); params.push(filter.to); }
        const w = where.length ? `WHERE ${where.join(' AND ')}` : '';

        const [[agg]] = await pool.query(
          `SELECT COUNT(*) AS total, COALESCE(SUM(amount), 0) AS amount FROM expenses ${w}`, params);
        const total = Number(agg.total);
        const totalPages = Math.max(1, Math.ceil(total / size));
        const [rows] = await pool.query(
          `SELECT ${COLS} FROM expenses ${w} ORDER BY date DESC, id DESC LIMIT ? OFFSET ?`,
          [...params, size, (p - 1) * size]);

        return {
          items: rows.map(row),
          totalAmount: Number(agg.amount),
          pageInfo: {
            page: p, pageSize: size, total, totalPages,
            hasNextPage: p < totalPages, hasPreviousPage: p > 1,
          },
        };
      } catch (e) { throw toGql(fromDb(e)); }
    },
  },

  Mutation: {
    // Cada operación se procesa por separado: si una falla, las demás siguen
    // y la app recibe el resultado de cada una con su client_ref.
    async syncExpenses(_, { ops }) {
      let conn;
      try {
        conn = await pool.getConnection();
      } catch (e) { throw toGql(fromDb(e)); }

      const results = [];
      try {
        for (const op of ops) {
          try {
            const expense = await runOp(conn, op);
            results.push({ client_ref: op.client_ref, ok: true, error: null, code: null, expense });
          } catch (e) {
            const err = fromDb(e);
            results.push({ client_ref: op.client_ref, ok: false, error: err.message, code: err.code, expense: null });
          }
        }
      } finally {
        conn.release();
      }
      return results;
    },
  },
};

// ------------------------------------------------------------
//  Servidor
// ------------------------------------------------------------
const yoga = createYoga({
  schema: createSchema({ typeDefs, resolvers }),
  graphqlEndpoint: '/graphql',
  cors: { origin: '*', methods: ['GET', 'POST', 'OPTIONS'] },  // la app corre en otro origen
  landingPage: false,
});

createServer(yoga).listen(PORT, HOST, () => {
  console.log(`GraphQL de PocketTracker en http://${HOST}:${PORT}/graphql`);
});
