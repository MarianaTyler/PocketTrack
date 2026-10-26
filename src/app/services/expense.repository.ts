// ============================================================
//  ExpenseRepository (persistencia híbrida, "offline-first")
//
//  - "cache"  : lista de gastos guardada en el dispositivo (Ionic
//               Storage). Es lo que se MUESTRA; funciona sin conexión.
//  - "outbox" : cola de cambios pendientes de enviar a la API.
//
//  Cada operación (alta/edición/eliminación) se aplica primero a la
//  caché local (persistente) y se encola; cuando hay conexión se
//  envía a la API/MySQL.
//
//  Manejo de errores al sincronizar:
//  - Error de RED (sin respuesta): el cambio se queda en la cola y
//    se reintenta después (no se pierde).
//  - Error del SERVIDOR (4xx/5xx con mensaje): el cambio se descarta
//    de la cola, se revierte en la caché y el mensaje de la API se
//    devuelve en el SyncReport para mostrarlo al usuario.
// ============================================================
import { Injectable, signal } from '@angular/core';
import { ExpenseService } from './expense.service';
import { StorageService } from './storage.service';
import { ConnectionService } from './connection.service';
import { toApiError } from './api-client.service';
import { Expense, NewExpense } from '../models';

type PendingOp =
  | { op: 'create'; tempId: number; data: NewExpense }
  | { op: 'update'; id: number; data: Partial<NewExpense> }
  | { op: 'delete'; id: number };

// Resultado de una sincronización con la API
export interface SyncReport {
  synced: number;      // cambios que la API aceptó
  errors: string[];    // mensajes de error devueltos por la API
  pending: number;     // cambios que siguen en cola (sin conexión)
  offline: boolean;    // true si no se pudo contactar al servidor
}

// Resultado de consultar la lista (GET)
export interface ListResult {
  items: Expense[];
  source: 'server' | 'cache';   // de dónde vienen los datos mostrados
  error: string | null;         // por qué no se pudo leer del servidor
  sync: SyncReport;             // resultado de la sincronización previa
}

@Injectable({ providedIn: 'root' })
export class ExpenseRepository {
  private readonly CACHE = 'expenses_cache';
  private readonly OUTBOX = 'expenses_outbox';
  private readonly LAST_SYNC = 'expenses_last_sync';

  // Estado visible en la UI (señales: la vista se actualiza sola)
  readonly pending = signal(0);                    // cambios en cola
  readonly lastSync = signal<string | null>(null); // fecha ISO de la última sync OK

  // Candado: evita que la sincronización corra dos veces a la vez
  // (p. ej. ngOnInit + ionViewWillEnter), lo que reenviaría el mismo
  // cambio y crearía gastos duplicados en la base.
  private syncing: Promise<SyncReport> | null = null;

  constructor(
    private api: ExpenseService,
    private storage: StorageService,
    private connection: ConnectionService,
  ) {
    // Al abrir la app se restaura el estado guardado en el dispositivo
    void this.getOutbox().then((o) => this.pending.set(o.length));
    void this.storage.get<string>(this.LAST_SYNC).then((v) => this.lastSync.set(v));
  }

  // ---------- Lectura (consulta) ----------
  // Devuelve los gastos del usuario e indica si vienen del servidor
  // o de la copia local (y por qué).
  async listWithStatus(userId: number): Promise<ListResult> {
    const sync = await this.flush(); // primero empuja lo pendiente

    let source: 'server' | 'cache' = 'cache';
    let error: string | null = null;

    if (!this.connection.isOnline()) {
      error = 'Sin conexión: mostrando los gastos guardados en el dispositivo';
    } else if (sync.pending > 0) {
      error = 'Hay cambios sin sincronizar: mostrando la copia local';
    } else {
      try {
        const server = await this.api.getExpenses(userId); // fuente de verdad
        const cache = await this.getCache();
        const otherUsers = cache.filter((e) => e.user_id !== userId);
        await this.setCache([...otherUsers, ...server]);
        await this.markSynced();
        source = 'server';
      } catch (err) {
        error = toApiError(err).message; // se conserva la caché local
      }
    }

    const cache = await this.getCache();
    const items = cache
      .filter((e) => e.user_id === userId)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));

    return { items, source, error, sync };
  }

  // Versión simple (la usa el dashboard)
  async list(userId: number): Promise<Expense[]> {
    return (await this.listWithStatus(userId)).items;
  }

  // ---------- Alta ----------
  async add(data: NewExpense): Promise<SyncReport> {
    const tempId = -Date.now(); // id temporal (negativo) hasta que la API dé el real
    const temp: Expense = {
      id: tempId,
      user_id: data.user_id,
      category_id: data.category_id,
      description: data.description,
      amount: data.amount,
      note: data.note ?? null,
      payment_method: data.payment_method,
      date: data.date,
      created_at: new Date().toISOString(),
    };

    const cache = await this.getCache();
    await this.setCache([...cache, temp]);

    const outbox = await this.getOutbox();
    outbox.push({ op: 'create', tempId, data });
    await this.setOutbox(outbox);

    return this.flush();
  }

  // ---------- Modificación ----------
  async update(id: number, changes: Partial<NewExpense>): Promise<SyncReport> {
    const cache = await this.getCache();
    await this.setCache(cache.map((e) => (e.id === id ? { ...e, ...changes } : e)));

    const outbox = await this.getOutbox();
    if (id < 0) {
      // Aún no existe en el servidor: se edita el "create" pendiente
      for (const op of outbox) {
        if (op.op === 'create' && op.tempId === id) {
          op.data = { ...op.data, ...changes } as NewExpense;
        }
      }
    } else {
      outbox.push({ op: 'update', id, data: changes });
    }
    await this.setOutbox(outbox);

    return this.flush();
  }

  // ---------- Eliminación ----------
  async remove(id: number): Promise<SyncReport> {
    const cache = await this.getCache();
    await this.setCache(cache.filter((e) => e.id !== id));

    let outbox = await this.getOutbox();
    if (id < 0) {
      // Solo existía localmente: se descarta su "create" pendiente
      outbox = outbox.filter((op) => !(op.op === 'create' && op.tempId === id));
    } else {
      // Se quitan ediciones pendientes de ese id y se encola el borrado
      outbox = outbox.filter((op) => !(op.op === 'update' && op.id === id));
      outbox.push({ op: 'delete', id });
    }
    await this.setOutbox(outbox);

    return this.flush();
  }

  // ---------- Sincronización ----------
  // flush() usa el candado (this.syncing) para que dos llamadas casi
  // simultáneas NO reenvíen el mismo cambio: la segunda espera a la
  // primera en vez de volver a subirlo (evita gastos duplicados).
  async flush(): Promise<SyncReport> {
    if (this.syncing) {
      return this.syncing; // ya hay una sincronización en curso: reutilizarla
    }
    this.syncing = this.doFlush();
    try {
      return await this.syncing;
    } finally {
      this.syncing = null;
    }
  }

  private async doFlush(): Promise<SyncReport> {
    let outbox = await this.getOutbox();

    if (!this.connection.isOnline()) {
      return { synced: 0, errors: [], pending: outbox.length, offline: true };
    }
    if (outbox.length === 0) {
      return { synced: 0, errors: [], pending: 0, offline: false };
    }

    let cache = await this.getCache();
    const remaining: PendingOp[] = [];
    const errors: string[] = [];
    let synced = 0;
    let offline = false;

    for (const op of outbox) {
      try {
        if (op.op === 'create') {
          const created = await this.api.createExpense(op.data);
          cache = cache.map((e) => (e.id === op.tempId ? created : e)); // temp -> id real
        } else if (op.op === 'update') {
          await this.api.updateExpense(op.id, op.data);
        } else if (op.op === 'delete') {
          await this.api.deleteExpense(op.id);
        }
        synced++;
      } catch (err) {
        const e = toApiError(err);

        if (e.isNetwork) {
          // Sin conexión con el servidor: se reintentará después
          offline = true;
          remaining.push(op);
          continue;
        }

        if (op.op === 'delete' && e.status === 404) {
          // Ya no existía en el servidor: el objetivo se cumplió
          synced++;
          continue;
        }

        // El servidor RECHAZÓ el cambio (422, 409, 500...):
        // se descarta y se revierte lo hecho en la caché local.
        errors.push(e.message);
        if (op.op === 'create') {
          cache = cache.filter((x) => x.id !== op.tempId);
        }
        // update/delete: la próxima lectura (GET) restaura la caché
        // con la versión real del servidor.
      }
    }

    await this.setCache(cache);
    await this.setOutbox(remaining);
    if (synced > 0) await this.markSynced();

    return { synced, errors, pending: remaining.length, offline };
  }

  // Cantidad de cambios sin sincronizar (para mostrar en la UI)
  async pendingCount(): Promise<number> {
    return (await this.getOutbox()).length;
  }

  // Guarda la hora de la última sincronización exitosa
  private async markSynced(): Promise<void> {
    const now = new Date().toISOString();
    this.lastSync.set(now);
    await this.storage.set(this.LAST_SYNC, now);
  }

  // ---------- Helpers de almacenamiento ----------
  private async getCache(): Promise<Expense[]> {
    return (await this.storage.get<Expense[]>(this.CACHE)) ?? [];
  }
  private async setCache(list: Expense[]): Promise<void> {
    await this.storage.set(this.CACHE, list);
  }
  private async getOutbox(): Promise<PendingOp[]> {
    return (await this.storage.get<PendingOp[]>(this.OUTBOX)) ?? [];
  }
  private async setOutbox(list: PendingOp[]): Promise<void> {
    await this.storage.set(this.OUTBOX, list);
    this.pending.set(list.length);
  }
}
