// ============================================================
//  SqliteService
//  Base de datos SQLite LOCAL del dispositivo
//  (@capacitor-community/sqlite).
//
//  - Android/iOS: SQLite nativo.
//  - Navegador (ionic serve): jeep-sqlite + sql.js (WASM) guardado en
//    IndexedDB. Ver README para la configuración (main.ts + angular.json).
//
//  Tablas:
//    expenses : copia local de la tabla de MySQL (lo que se MUESTRA)
//    outbox   : cola de cambios hechos en el dispositivo pendientes de
//               enviar al servidor GraphQL
//    meta     : clave/valor (primera carga, última sincronización)
//
//  transaction(): ejecuta varias sentencias de forma ATÓMICA (o se
//  aplican todas o ninguna). Todas las operaciones pasan por una cola
//  para que nunca se crucen dos transacciones a la vez.
// ============================================================
import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';

export interface SqlStatement {
  statement: string;
  values?: unknown[];
}

const DB_NAME = 'pockettracker';
const DB_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS expenses (
  id             INTEGER PRIMARY KEY NOT NULL,
  user_id        INTEGER NOT NULL,
  category_id    INTEGER NOT NULL,
  description    TEXT    NOT NULL,
  amount         REAL    NOT NULL,
  note           TEXT,
  payment_method TEXT    NOT NULL DEFAULT 'efectivo'
                 CHECK (payment_method IN ('efectivo','tarjeta','transferencia','otro')),
  date           TEXT    NOT NULL,
  created_at     TEXT    NOT NULL,
  -- 'synced' = igual que en el servidor | 'pending' = tiene cambios sin subir
  sync_state     TEXT    NOT NULL DEFAULT 'synced'
);
CREATE INDEX IF NOT EXISTS idx_exp_user_date ON expenses (user_id, date DESC, id DESC);

CREATE TABLE IF NOT EXISTS outbox (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  op          TEXT    NOT NULL CHECK (op IN ('CREATE','UPDATE','DELETE')),
  expense_id  INTEGER NOT NULL,
  user_id     INTEGER NOT NULL,
  payload     TEXT,
  created_at  TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT
);
`;

@Injectable({ providedIn: 'root' })
export class SqliteService {
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private readonly isWeb = Capacitor.getPlatform() === 'web';
  private ready: Promise<void> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  // Abre (una sola vez) la base y crea las tablas
  init(): Promise<void> {
    if (!this.ready) {
      this.ready = this.open().catch((err) => {
        this.ready = null; // permite reintentar
        throw err;
      });
    }
    return this.ready;
  }

  private async open(): Promise<void> {
    if (this.isWeb) {
      // El componente <jeep-sqlite> se crea en main.ts
      await customElements.whenDefined('jeep-sqlite');
      if (!document.querySelector('jeep-sqlite')) {
        document.body.appendChild(document.createElement('jeep-sqlite'));
      }
      await this.sqlite.initWebStore();
    }

    await this.sqlite.checkConnectionsConsistency().catch(() => undefined);
    const exists = (await this.sqlite.isConnection(DB_NAME, false)).result;
    this.db = exists
      ? await this.sqlite.retrieveConnection(DB_NAME, false)
      : await this.sqlite.createConnection(DB_NAME, false, 'no-encryption', DB_VERSION, false);

    await this.db.open();
    await this.db.execute(SCHEMA, false);
    await this.persist();
  }

  // Ejecuta las tareas de BD de una en una (evita transacciones cruzadas)
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async query<T = any>(statement: string, values: unknown[] = []): Promise<T[]> {
    await this.init();
    return this.exclusive(async () => {
      const r = await this.db!.query(statement, values as any[]);
      return (r.values ?? []) as T[];
    });
  }

  async queryOne<T = any>(statement: string, values: unknown[] = []): Promise<T | null> {
    return (await this.query<T>(statement, values))[0] ?? null;
  }

  // Varias sentencias en UNA transacción: COMMIT si todas salen bien,
  // ROLLBACK automático si alguna falla.
  async transaction(statements: SqlStatement[]): Promise<void> {
    if (statements.length === 0) return;
    await this.init();
    await this.exclusive(async () => {
      await this.db!.executeSet(
        statements.map((s) => ({ statement: s.statement, values: (s.values ?? []) as any[] })),
        true,
      );
      await this.persist();
    });
  }

  async getMeta(key: string): Promise<string | null> {
    const row = await this.queryOne<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
    return row?.value ?? null;
  }

  setMetaStmt(key: string, value: string): SqlStatement {
    return { statement: 'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', values: [key, value] };
  }

  // En web hay que guardar explícitamente la BD en IndexedDB
  private async persist(): Promise<void> {
    if (this.isWeb) await this.sqlite.saveToStore(DB_NAME);
  }
}
