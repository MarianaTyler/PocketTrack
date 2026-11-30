// ============================================================
//  ExpenseSqliteRepository  (offline-first sobre SQLite)
//
//  PRIMERA CARGA (una vez por usuario en el dispositivo):
//    1. Si hay servidor: expensesSnapshot (GraphQL -> MySQL) -> SQLite
//    2. Si no: assets/db/expenses.seed.json (generado desde expenses.sql)
//
//  ESCRITURA (alta / edición / borrado):
//    Se aplica en SQLite y se encola en `outbox` dentro de la MISMA
//    transacción. La pantalla lee siempre de SQLite, así que funciona
//    igual con o sin conexión.
//
//  SINCRONIZACIÓN (al reconectar, al guardar, o con el botón):
//    1. Envía la cola con la mutation syncExpenses (un lote).
//    2. Aplica el resultado de cada cambio en una transacción:
//         - CREATE ok -> el id temporal (negativo) pasa al id real de MySQL
//         - rechazado por el servidor -> se descarta y se revierte
//         - sin red -> todo se queda en la cola para el siguiente intento
//    3. Descarga el estado del servidor y refresca SQLite sin tocar
//       las filas que aún tienen cambios pendientes.
// ============================================================
import { Injectable, signal } from '@angular/core';
import { SqliteService, SqlStatement } from './sqlite.service';
import { ExpenseGraphqlService, SyncOpInput, SyncResult } from './expense-graphql.service';
import { ConnectionService } from './connection.service';
import { toApiError } from './api-client.service';
import { Expense, NewExpense } from '../models';

export type ServerStatus = 'checking' | 'ok' | 'unreachable' | 'db-down';

export interface LocalPage {
  items: (Expense & { pending: boolean })[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  totalAmount: number;
}

export interface SqliteSyncReport {
  synced: number;
  errors: string[];
  pending: number;
  offline: boolean;
}

interface OutboxRow {
  seq: number;
  op: 'CREATE' | 'UPDATE' | 'DELETE';
  expense_id: number;
}

const COLS = 'id, user_id, category_id, description, amount, note, payment_method, date, created_at';

// Campos que se envían al servidor (sin id/created_at)
function payloadOf(e: Expense): NewExpense {
  return {
    user_id: e.user_id,
    category_id: e.category_id,
    description: e.description,
    amount: Number(e.amount),
    note: e.note ?? null,
    payment_method: e.payment_method,
    date: e.date,
  };
}
// En UPDATE no se envía user_id (el dueño de un gasto no cambia)
function changesOf(p: NewExpense): Partial<NewExpense> {
  const { user_id, ...changes } = p;
  return changes;
}
const same = (a: NewExpense, b: NewExpense) => JSON.stringify(a) === JSON.stringify(b);

@Injectable({ providedIn: 'root' })
export class ExpenseSqliteRepository {
  // ---- Estado observable por la UI ----
  readonly serverStatus = signal<ServerStatus>('checking');
  readonly syncing = signal(false);
  readonly pending = signal(0);
  readonly lastSync = signal<string | null>(null);
  readonly initialSource = signal<'server' | 'seed' | null>(null);
  /** Se incrementa cada vez que cambian los datos locales (la tabla se recarga) */
  readonly version = signal(0);

  private syncPromise: Promise<SqliteSyncReport> | null = null;
  private tempSeq = 0;
  private monitor: ReturnType<typeof setInterval> | null = null;
  private userId: number | null = null;

  constructor(
    private db: SqliteService,
    private api: ExpenseGraphqlService,
    private conn: ConnectionService,
  ) {
    // Al volver la red: comprobar servidor y subir lo pendiente
    this.conn.onReconnect(() => {
      if (this.userId != null) void this.sync(this.userId);
    });
  }

  // ================= Primera carga =================
  async ensureLoaded(userId: number): Promise<void> {
    this.userId = userId;
    await this.db.init();
    await this.refreshCounters();

    const key = `initial_load_user_${userId}`;
    const done = await this.db.getMeta(key);
    if (done) {
      this.initialSource.set(done.startsWith('server') ? 'server' : 'seed');
      return;
    }

    let rows: Expense[] | null = null;
    let source: 'server' | 'seed' = 'server';
    if (this.conn.isOnline()) {
      try {
        rows = await this.api.snapshot(userId);
        this.serverStatus.set('ok');
      } catch (err) {
        this.serverStatus.set(toApiError(err).isNetwork ? 'unreachable' : 'db-down');
      }
    }
    if (!rows) {
      source = 'seed';
      rows = await this.loadSeed(userId);
    }

    const now = new Date().toISOString();
    await this.db.transaction([
      ...this.replaceStatements(userId, rows),
      this.db.setMetaStmt(key, `${source}|${now}`),
      ...(source === 'server' ? [this.db.setMetaStmt('last_sync', now)] : []),
    ]);
    if (source === 'server') this.lastSync.set(now);
    this.initialSource.set(source);
    this.bump();
  }

  private async loadSeed(userId: number): Promise<Expense[]> {
    try {
      const res = await fetch('assets/db/expenses.seed.json');
      const json = (await res.json()) as { rows: Expense[] };
      return json.rows.filter((r) => r.user_id === userId);
    } catch {
      return [];
    }
  }

  // ================= Lectura paginada (desde SQLite) =================
  async page(userId: number, page: number, pageSize: number, search = ''): Promise<LocalPage> {
    const where = ['user_id = ?'];
    const params: unknown[] = [userId];
    if (search.trim()) {
      where.push('(description LIKE ? OR IFNULL(note, \'\') LIKE ?)');
      params.push(`%${search.trim()}%`, `%${search.trim()}%`);
    }
    const w = `WHERE ${where.join(' AND ')}`;

    const agg = await this.db.queryOne<{ total: number; amount: number }>(
      `SELECT COUNT(*) AS total, IFNULL(SUM(amount), 0) AS amount FROM expenses ${w}`,
      params,
    );
    const total = Number(agg?.total ?? 0);
    const totalPages = Math.max(Math.ceil(total / pageSize), 1);
    const current = Math.min(Math.max(page, 1), totalPages);

    const rows = await this.db.query<Expense & { sync_state: string }>(
      `SELECT ${COLS}, sync_state FROM expenses ${w}
       ORDER BY date DESC, (id < 0) DESC, id DESC LIMIT ? OFFSET ?`, // nuevos (id temporal) primero
      [...params, pageSize, (current - 1) * pageSize],
    );

    return {
      items: rows.map(({ sync_state, ...e }) => ({ ...e, amount: Number(e.amount), pending: sync_state !== 'synced' })),
      page: current,
      pageSize,
      total,
      totalPages,
      totalAmount: Number(agg?.amount ?? 0),
    };
  }

  // ================= Escritura local (transaccional) =================
  async add(data: NewExpense): Promise<void> {
    // id temporal negativo y único hasta que MySQL asigne el real
    const tempId = -(Date.now() * 10 + (this.tempSeq++ % 10));
    const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
    await this.db.transaction([
      {
        statement: `INSERT INTO expenses (${COLS}, sync_state) VALUES (?,?,?,?,?,?,?,?,?, 'pending')`,
        values: [tempId, data.user_id, data.category_id, data.description.trim(), data.amount,
          data.note ?? null, data.payment_method, data.date, now],
      },
      this.outboxInsert('CREATE', tempId, data.user_id),
    ]);
    await this.afterLocalWrite(data.user_id);
  }

  async update(id: number, userId: number, changes: Partial<NewExpense>): Promise<void> {
    const keys = (Object.keys(changes) as (keyof NewExpense)[]).filter((k) => k !== 'user_id' && changes[k] !== undefined);
    if (keys.length === 0) return;
    await this.db.transaction([
      {
        statement: `UPDATE expenses SET ${keys.map((k) => `${k} = ?`).join(', ')}, sync_state = 'pending' WHERE id = ?`,
        values: [...keys.map((k) => changes[k] ?? null), id],
      },
      // Si ya hay un CREATE o UPDATE en cola para este id, no se duplica:
      // al sincronizar se envía la versión más reciente de la fila.
      {
        statement: `INSERT INTO outbox (op, expense_id, user_id, created_at)
                    SELECT 'UPDATE', ?, ?, ? WHERE NOT EXISTS
                    (SELECT 1 FROM outbox WHERE expense_id = ? AND op IN ('CREATE','UPDATE'))`,
        values: [id, userId, new Date().toISOString(), id],
      },
    ]);
    await this.afterLocalWrite(userId);
  }

  async remove(id: number, userId: number): Promise<void> {
    const stmts: SqlStatement[] = [{ statement: 'DELETE FROM expenses WHERE id = ?', values: [id] }];
    if (id < 0) {
      // Nunca llegó al servidor: basta con olvidar su CREATE
      stmts.push({ statement: 'DELETE FROM outbox WHERE expense_id = ?', values: [id] });
    } else {
      stmts.push({ statement: `DELETE FROM outbox WHERE expense_id = ? AND op = 'UPDATE'`, values: [id] });
      stmts.push(this.outboxInsert('DELETE', id, userId));
    }
    await this.db.transaction(stmts);
    await this.afterLocalWrite(userId);
  }

  private outboxInsert(op: OutboxRow['op'], id: number, userId: number): SqlStatement {
    return {
      statement: 'INSERT INTO outbox (op, expense_id, user_id, created_at) VALUES (?, ?, ?, ?)',
      values: [op, id, userId, new Date().toISOString()],
    };
  }

  private async afterLocalWrite(userId: number): Promise<void> {
    await this.refreshCounters();
    this.bump();
    if (this.conn.isOnline()) void this.sync(userId); // en segundo plano
  }

  // ================= Sincronización =================
  sync(userId: number): Promise<SqliteSyncReport> {
    if (!this.syncPromise) {
      this.syncPromise = this.doSync(userId).finally(() => {
        this.syncPromise = null;
        this.syncing.set(false);
      });
    }
    return this.syncPromise;
  }

  private async doSync(userId: number): Promise<SqliteSyncReport> {
    const report: SqliteSyncReport = { synced: 0, errors: [], pending: 0, offline: false };
    if (!this.conn.isOnline()) {
      report.offline = true;
      report.pending = await this.refreshCounters();
      return report;
    }
    this.syncing.set(true);

    try {
      // ---- 1. Subir la cola ----
      const outbox = await this.db.query<OutboxRow>(
        'SELECT seq, op, expense_id FROM outbox WHERE user_id = ? ORDER BY seq', [userId],
      );
      if (outbox.length) {
        const sent = new Map<string, { row: OutboxRow; payload: NewExpense | null }>();
        const ops: SyncOpInput[] = [];
        for (const o of outbox) {
          const ref = String(o.seq);
          if (o.op === 'DELETE') {
            ops.push({ client_ref: ref, op: 'DELETE', id: o.expense_id });
            sent.set(ref, { row: o, payload: null });
            continue;
          }
          const e = await this.db.queryOne<Expense>(`SELECT ${COLS} FROM expenses WHERE id = ?`, [o.expense_id]);
          if (!e) continue; // la fila ya no existe; se limpia abajo
          const payload = payloadOf(e);
          sent.set(ref, { row: o, payload });
          ops.push(o.op === 'CREATE'
            ? { client_ref: ref, op: 'CREATE', create: payload }
            : { client_ref: ref, op: 'UPDATE', id: o.expense_id, changes: changesOf(payload) });
        }

        const results = ops.length ? await this.api.sync(ops) : [];
        const stmts: SqlStatement[] = [];
        for (const r of results) {
          const s = sent.get(r.client_ref);
          if (!s) continue;
          stmts.push(...(await this.applyResult(s.row, s.payload, r, report)));
        }
        // Operaciones cuya fila desapareció (no se enviaron)
        for (const o of outbox) {
          if (o.op !== 'DELETE' && !sent.has(String(o.seq))) {
            stmts.push({ statement: 'DELETE FROM outbox WHERE seq = ?', values: [o.seq] });
          }
        }
        await this.db.transaction(stmts);
      }

      // ---- 2. Bajar el estado del servidor ----
      const server = await this.api.snapshot(userId);
      const now = new Date().toISOString();
      await this.db.transaction([
        ...this.replaceStatements(userId, server),
        this.db.setMetaStmt('last_sync', now),
      ]);
      this.lastSync.set(now);
      this.serverStatus.set('ok');
    } catch (err) {
      const e = toApiError(err);
      if (e.isNetwork) {
        report.offline = true;
        this.serverStatus.set('unreachable');
      } else {
        if (e.status === 503) this.serverStatus.set('db-down');
        report.errors.push(e.message);
      }
    }

    report.pending = await this.refreshCounters();
    this.bump();
    return report;
  }

  // Traduce la respuesta del servidor para UN cambio en sentencias SQLite
  private async applyResult(
    o: OutboxRow, sentPayload: NewExpense | null, r: SyncResult, report: SqliteSyncReport,
  ): Promise<SqlStatement[]> {
    const done: SqlStatement = { statement: 'DELETE FROM outbox WHERE seq = ?', values: [o.seq] };

    if (!r.ok) {
      if (o.op === 'DELETE' && r.code === 'NOT_FOUND') {
        report.synced++;   // ya no existía: objetivo cumplido
        return [done];
      }
      report.errors.push(r.error ?? 'El servidor rechazó un cambio');
      if (o.op === 'CREATE') {
        // revertir el alta local
        return [done, { statement: 'DELETE FROM expenses WHERE id = ?', values: [o.expense_id] }];
      }
      // UPDATE/DELETE rechazados: el refresco posterior trae la versión real
      return [done, { statement: `UPDATE expenses SET sync_state = 'synced' WHERE id = ?`, values: [o.expense_id] }];
    }

    report.synced++;
    if (o.op === 'DELETE' || !r.expense) return [done];

    // ¿El usuario editó la fila mientras se enviaba? Entonces se vuelve a encolar.
    const current = await this.db.queryOne<Expense>(`SELECT ${COLS} FROM expenses WHERE id = ?`, [o.expense_id]);
    const realId = r.expense.id;
    const stmts: SqlStatement[] = [done];

    if (o.op === 'CREATE') {
      if (!current) {
        // se borró localmente mientras se creaba en el servidor -> borrarlo allá también
        stmts.push(this.outboxInsert('DELETE', realId, r.expense.user_id));
        return stmts;
      }
      stmts.push(
        { statement: 'UPDATE outbox SET expense_id = ? WHERE expense_id = ?', values: [realId, o.expense_id] },
        { statement: 'UPDATE expenses SET id = ?, created_at = ? WHERE id = ?', values: [realId, r.expense.created_at, o.expense_id] },
      );
    }

    if (current && sentPayload && !same(payloadOf(current), sentPayload)) {
      stmts.push({
        statement: `INSERT INTO outbox (op, expense_id, user_id, created_at)
                    SELECT 'UPDATE', ?, ?, ? WHERE NOT EXISTS
                    (SELECT 1 FROM outbox WHERE expense_id = ? AND op = 'UPDATE' AND seq <> ?)`,
        values: [realId, r.expense.user_id, new Date().toISOString(), realId, o.seq],
      });
    } else {
      stmts.push({ statement: `UPDATE expenses SET sync_state = 'synced' WHERE id = ?`, values: [realId] });
    }
    return stmts;
  }

  // Reemplaza las filas del usuario por las del servidor, SIN tocar las
  // que tienen cambios pendientes en la cola (ni revivir las borradas).
  private replaceStatements(userId: number, rows: Expense[]): SqlStatement[] {
    return [
      {
        statement: 'DELETE FROM expenses WHERE user_id = ? AND id NOT IN (SELECT expense_id FROM outbox)',
        values: [userId],
      },
      ...rows.map((e) => ({
        statement: `INSERT OR IGNORE INTO expenses (${COLS}, sync_state)
                    SELECT ?,?,?,?,?,?,?,?,?, 'synced'
                    WHERE NOT EXISTS (SELECT 1 FROM outbox WHERE expense_id = ?)`,
        values: [e.id, e.user_id, e.category_id, e.description, Number(e.amount), e.note ?? null,
          e.payment_method, e.date, e.created_at, e.id],
      })),
    ];
  }

  // ================= Estado del servidor =================
  async checkServer(): Promise<ServerStatus> {
    if (!this.conn.isOnline()) {
      this.serverStatus.set('unreachable');
      return 'unreachable';
    }
    try {
      const h = await this.api.health();
      this.serverStatus.set(h.db ? 'ok' : 'db-down');
    } catch {
      this.serverStatus.set('unreachable');
    }
    return this.serverStatus();
  }

  // Ping periódico mientras la pantalla está visible; si el servidor
  // vuelve y hay pendientes, sincroniza solo.
  startMonitoring(userId: number, everyMs = 20000): void {
    this.stopMonitoring();
    const tick = async () => {
      const before = this.serverStatus();
      const now = await this.checkServer();
      if (now === 'ok' && (before !== 'ok' || this.pending() > 0)) void this.sync(userId);
    };
    void tick();
    this.monitor = setInterval(() => void tick(), everyMs);
  }

  stopMonitoring(): void {
    if (this.monitor) clearInterval(this.monitor);
    this.monitor = null;
  }

  private async refreshCounters(): Promise<number> {
    // Solo los pendientes del usuario con sesión (antes contaba los de
    // todos los usuarios que hubieran usado el teléfono)
    const r = this.userId == null
      ? await this.db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM outbox')
      : await this.db.queryOne<{ n: number }>('SELECT COUNT(*) AS n FROM outbox WHERE user_id = ?', [this.userId]);
    const n = Number(r?.n ?? 0);
    this.pending.set(n);
    if (this.lastSync() == null) this.lastSync.set(await this.db.getMeta('last_sync'));
    return n;
  }

  private bump(): void {
    this.version.update((v) => v + 1);
  }
}
