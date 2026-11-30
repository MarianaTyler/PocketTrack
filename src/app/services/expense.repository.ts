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

// Dos operaciones de la cola son la misma (la cola se guarda como JSON,
// así que se comparan por contenido y no por referencia)
const sameOp = (a: PendingOp, b: PendingOp) => JSON.stringify(a) === JSON.stringify(b);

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

  // Candado de almacenamiento: cada "leer → cambiar → guardar" de la
  // caché o de la cola se hace completo, uno a la vez. Sin esto, dos
  // operaciones podían leer la misma copia y la segunda en guardar
  // borraba lo que había escrito la primera (error E02).
  private storageLock: Promise<unknown> = Promise.resolve();
  // Ids temporales siempre distintos. Antes era -Date.now(), pero dos
  // gastos guardados en el mismo milisegundo (en Windows el reloj puede
  // repetir el valor) recibían el mismo id y el segundo se trataba como
  // una edición del primero: solo llegaba uno al servidor.
  private lastTempId = 0;
  private nextTempId(): number {
    this.lastTempId = Math.min(-Date.now(), this.lastTempId - 1);
    return this.lastTempId;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.storageLock.then(fn, fn);
    this.storageLock = run.catch(() => undefined);
    return run;
  }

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
        await this.exclusive(async () => {
          const cache = await this.getCache();
          const otherUsers = cache.filter((e) => e.user_id !== userId);
          await this.setCache([...otherUsers, ...server]);
        });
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
    const tempId = this.nextTempId(); // id temporal (negativo) hasta que la API dé el real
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
      latitude: data.latitude ?? null,
      longitude: data.longitude ?? null,
    };

    await this.exclusive(async () => {
      const cache = await this.getCache();
      await this.setCache([...cache, temp]);

      const outbox = await this.getOutbox();
      outbox.push({ op: 'create', tempId, data });
      await this.setOutbox(outbox);
    });

    return this.flush();
  }

  // ---------- Modificación ----------
  async update(id: number, changes: Partial<NewExpense>): Promise<SyncReport> {
    await this.exclusive(async () => {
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
    });

    return this.flush();
  }

  // ---------- Eliminación ----------
  async remove(id: number): Promise<SyncReport> {
    await this.exclusive(async () => {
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
    });

    return this.flush();
  }

  // ---------- Sincronización ----------
  // flush() usa el candado (this.syncing) para que dos llamadas casi
  // simultáneas NO reenvíen el mismo cambio: la segunda espera a la
  // primera en vez de volver a subirlo (evita gastos duplicados).
  //
  // Si mientras corre se encoló algo NUEVO (p. ej. se guardó otro gasto),
  // al terminar se hace otra vuelta para enviarlo también; antes ese
  // cambio esperaba hasta la siguiente sincronización.
  async flush(): Promise<SyncReport> {
    while (this.syncing) {
      await this.syncing.catch(() => undefined); // esperar la vuelta en curso
    }
    this.syncing = this.doFlush();
    try {
      return await this.syncing;
    } finally {
      this.syncing = null;
    }
  }

  private async doFlush(): Promise<SyncReport> {
    const outbox = await this.exclusive(() => this.getOutbox());

    if (!this.connection.isOnline()) {
      return { synced: 0, errors: [], pending: outbox.length, offline: true };
    }
    if (outbox.length === 0) {
      return { synced: 0, errors: [], pending: 0, offline: false };
    }

    const idMap = new Map<number, Expense>();   // id temporal -> gasto creado
    const rejectedTemp = new Set<number>();      // altas rechazadas por la API
    const remaining: PendingOp[] = [];
    const errors: string[] = [];
    let synced = 0;
    let offline = false;

    for (const op of outbox) {
      try {
        if (op.op === 'create') {
          const created = await this.api.createExpense(op.data);
          idMap.set(op.tempId, created); // temp -> id real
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
          rejectedTemp.add(op.tempId);
        }
        // update/delete: la próxima lectura (GET) restaura la caché
        // con la versión real del servidor.
      }
    }

    // Durante los `await` de arriba la persona pudo agregar, editar o
    // borrar gastos. Por eso NO se escribe la copia vieja: se vuelve a
    // leer lo guardado y solo se aplican los cambios de esta vuelta.
    // (Antes: setCache(cache) y setOutbox(remaining) pisaban lo nuevo
    // y el gasto agregado a media sincronización se perdía.)
    // Todo este bloque va con el candado de almacenamiento para que un
    // add/update/remove no escriba en medio de la lectura y la escritura.
    let finalOutbox: PendingOp[] = [];
    await this.exclusive(async () => {
      const latestOutbox = await this.getOutbox();
      const latestCache = await this.getCache();

      // Lo que se encoló durante esta vuelta = cola actual menos lo enviado
      const added = [...latestOutbox];
      for (const sent of outbox) {
        const i = added.findIndex((op) => sameOp(op, sent));
        if (i >= 0) added.splice(i, 1);
      }
      // Un alta que ya llegó al servidor pero se editó o borró mientras
      // viajaba: se convierte en update/delete sobre el id real (si no,
      // se volvería a crear y quedaría duplicada).
      const extra: PendingOp[] = [];
      const fixed = added.flatMap((op): PendingOp[] => {
        if (op.op === 'create' && idMap.has(op.tempId)) {
          return [{ op: 'update', id: idMap.get(op.tempId)!.id, data: op.data }];
        }
        return [op];
      });
      for (const [tempId, created] of idMap) {
        const stillLocal = latestCache.some((e) => e.id === tempId);
        const stillQueued = latestOutbox.some((op) => op.op === 'create' && op.tempId === tempId);
        if (!stillLocal && !stillQueued) extra.push({ op: 'delete', id: created.id });
      }
      finalOutbox = [...remaining, ...fixed, ...extra];
      await this.setOutbox(finalOutbox);

      await this.setCache(latestCache
        .filter((e) => !rejectedTemp.has(e.id))
        .map((e) => (idMap.has(e.id) ? { ...e, id: idMap.get(e.id)!.id, created_at: idMap.get(e.id)!.created_at } : e)));
    });

    if (synced > 0) await this.markSynced();

    // pending = lo que falló por red en ESTA vuelta (lo agregado durante
    // la vuelta lo envía la siguiente llamada a flush)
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
