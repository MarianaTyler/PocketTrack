import { test, eq, report } from './harness';
import { signal } from '@angular/core';
import { AxiosError } from 'axios';
import { ExpenseRepository } from '../src/app/services/expense.repository';
import { GeofenceService } from '../src/app/services/geofence.service';
import { RULES } from '../src/app/services/rules.service';
import { toApiError } from '../src/app/services/api-client.service';
import { ApiConfigService } from '../src/app/services/api-config.service';
import { AuthService } from '../src/app/services/auth.service';
import { ContextService } from '../src/app/services/context.service';
import * as dateMod from './date-under-test';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ---------- Fakes ----------
class FakeStorage {
  m = new Map<string, any>();
  jitter = 0; // ms aleatorios extra, para probar distintos tiempos
  private wait() { return sleep(1 + Math.floor(Math.random() * (this.jitter + 1))); }
  async get(k: string) { await this.wait(); return this.m.has(k) ? structuredClone(this.m.get(k)) : null; }
  async set(k: string, v: any) { await this.wait(); this.m.set(k, structuredClone(v)); }
  async remove(k: string) { this.m.delete(k); }
}
class FakeApi {
  server: any[] = []; next = 1000; delay = 30;
  // Se resuelve cuando empieza a enviarse un alta (no depende del reloj)
  private startedResolve: () => void = () => {};
  createStarted = new Promise<void>((r) => (this.startedResolve = r));
  async createExpense(d: any) { this.startedResolve(); await sleep(this.delay); const e = { ...d, id: this.next++, created_at: 'x' }; this.server.push(e); return e; }
  async updateExpense() { await sleep(5); }
  async deleteExpense() { await sleep(5); }
  async getExpenses(uid: number) { return this.server.filter(e => e.user_id === uid); }
}
const online = { isOnline: () => true } as any;
const exp = (d: string) => ({ user_id: 1, category_id: 1, description: d, amount: 10, payment_method: 'efectivo', date: '2026-11-25' } as any);

async function main() {
  await test('T01', 'Fecha local de un gasto capturado a las 21:57 (UTC-6)', () => {
    // 19-nov-2026 21:57 en Durango = 20-nov 03:57 UTC (caso real del gasto id 318)
    const d = new Date('2026-11-20T03:57:58Z');
    eq(dateMod.dateOf(d), '2026-11-19');
  });
  await test('T02', 'Mes en curso para "Gastos del mes" el 31 a las 20:00', () => {
    const d = new Date('2026-11-01T02:00:00Z'); // 31-oct 20:00 local
    eq(dateMod.dateOf(d).slice(0, 7), '2026-10');
  });

  await test('T03', 'Sincronización: gasto agregado mientras otro se está enviando', async () => {
    // 40 vueltas con tiempos distintos. En la mitad, el reloj no avanza
    // entre A y B (en Windows Date.now() puede repetir el milisegundo).
    for (let i = 0; i < 40; i++) {
      const st = new FakeStorage(); const api = new FakeApi();
      const sameMs = i % 2 === 1;
      st.jitter = sameMs ? 0 : i % 8; api.delay = sameMs ? 30 : 5 + (i % 30);
      const repo = new ExpenseRepository(api as any, st as any, online);
      const realNow = Date.now; const frozen = realNow();
      if (sameMs) Date.now = () => frozen;
      const p1 = repo.add(exp('A'));
      await sleep(sameMs ? 15 : i % 25);  // B llega mientras A se envía
      const p2 = repo.add(exp('B'));
      Date.now = realNow;
      await Promise.all([p1, p2]);
      await repo.flush();
      eq(api.server.map(e => e.description).sort(), ['A', 'B'], `vuelta ${i + 1}, en el servidor:`);
      const cache = (await st.get('expenses_cache')) as any[];
      eq(cache.map(e => e.description).sort(), ['A', 'B'], `vuelta ${i + 1}, en la caché local:`);
      eq(cache.every(e => e.id > 0), true, `vuelta ${i + 1}, ids reales en caché:`);
    }
  });

  await test('T04', 'Sincronización: un mismo cambio no se envía dos veces', async () => {
    const st = new FakeStorage(); const api = new FakeApi();
    const repo = new ExpenseRepository(api as any, st as any, online);
    await Promise.all([repo.add(exp('C')), repo.flush(), repo.flush()]);
    eq(api.server.length, 1);
  });

  await test('T05', 'Sin conexión: el gasto queda en cola y se envía al reconectar', async () => {
    const st = new FakeStorage(); const api = new FakeApi(); let on = false;
    const repo = new ExpenseRepository(api as any, st as any, { isOnline: () => on } as any);
    const r = await repo.add(exp('D'));
    eq([r.offline, r.pending], [true, 1]);
    on = true; const r2 = await repo.flush();
    eq([r2.synced, r2.pending, api.server.length], [1, 0, 1]);
  });

  await test('T06', 'Sincronización: gasto editado mientras se enviaba su alta', async () => {
    const st = new FakeStorage(); const api = new FakeApi(); const upd: any[] = [];
    api.updateExpense = (async (id: number, d: any) => { upd.push([id, d.amount]); }) as any;
    const repo = new ExpenseRepository(api as any, st as any, online);
    const p1 = repo.add(exp('E'));
    await api.createStarted;         // el alta ya va en camino al servidor
    const tempId = ((await st.get('expenses_cache')) as any[])[0].id;
    await repo.update(tempId, { amount: 99 });
    await p1; await repo.flush();
    eq(api.server.length, 1, 'altas en servidor:');
    eq(upd, [[1000, 99]], 'update enviado:');
  });

  await test('T07', 'Sincronización: gasto borrado mientras se enviaba su alta', async () => {
    const st = new FakeStorage(); const api = new FakeApi(); const del: number[] = [];
    api.deleteExpense = (async (id: number) => { del.push(id); }) as any;
    const repo = new ExpenseRepository(api as any, st as any, online);
    const p1 = repo.add(exp('F'));
    await api.createStarted;         // el alta ya va en camino al servidor
    const tempId = ((await st.get('expenses_cache')) as any[])[0].id;
    await repo.remove(tempId);
    await p1; await repo.flush();
    eq(del, [1000], 'delete enviado:');
    eq(((await st.get('expenses_cache')) as any[]).length, 0, 'caché:');
  });

  const unipoli: [number, number][] = [[24.010963, -104.539959], [24.052578, -104.544759], [24.028144, -104.574077], [24.013405, -104.56025]];
  const centro: [number, number][] = [[24.019498, -104.664358], [24.031816, -104.666109], [24.029768, -104.687012], [24.009812, -104.694468], [24.007228, -104.676583]];
  await test('T08', 'Geocerca: gasto 319 (cafetería) dentro de "Unipoli"', () => eq(GeofenceService.contains(unipoli, 24.023135, -104.552494), true));
  await test('T09', 'Geocerca: gasto 316 dentro de "Zona Centro"', () => eq(GeofenceService.contains(centro, 24.020408, -104.683102), true));
  await test('T10', 'Geocerca: punto lejano fuera de ambas', () => eq(GeofenceService.contains(centro, 24.1, -104.5) || GeofenceService.contains(unipoli, 24.1, -104.5), false));

  const ctx = (o: any) => ({ zone: { kind: 'outside' }, connection: 'wifi', period: 'dia', hour: 12, minute: 0, ...o });
  const act = (c: any) => RULES.filter(r => r.when(c)).map(r => r.id);
  await test('T11', 'Regla R1: dentro de zona con Wi-Fi', () => eq(act(ctx({ zone: { kind: 'inside', fences: [] } })), ['R1']));
  await test('T12', 'Regla R2: sin conexión', () => eq(act(ctx({ connection: 'none' })), ['R2']));
  await test('T13', 'Regla R3: datos móviles', () => eq(act(ctx({ connection: 'cellular' })), ['R3']));
  await test('T14', 'Regla R4: 23:00 fuera de zonas', () => eq(act(ctx({ period: 'noche', hour: 23 })), ['R4']));

  await test('T15', 'Error de red se marca como isNetwork', () => {
    const e = new AxiosError('net', 'ERR_NETWORK'); const r = toApiError(e); eq([r.isNetwork, r.status], [true, 0]);
  });
  await test('T16', 'Error 422 usa el mensaje de la API', () => {
    const e = new AxiosError('x', 'ERR_BAD_REQUEST', undefined, undefined, { status: 422, data: { ok: false, error: 'Monto inválido' } } as any);
    const r = toApiError(e); eq([r.status, r.message, r.isNetwork], [422, 'Monto inválido', false]);
  });
  await test('T17', 'IP escrita en el login se convierte en URL de la API', () => {
    const c = new ApiConfigService(); c.setBaseUrl(' 192.168.1.80/ '); eq(c.getBaseUrl(), 'http://192.168.1.80:8080/login-api');
  });

  await test('T18', 'Sesión dañada en el almacenamiento no rompe la app', () => {
    localStorage.setItem('user', '{dañado'); const a = new AuthService();
    eq(a.getUser(), null); localStorage.removeItem('user');
  });

  await test('T19', 'Geocercas: al cambiar de usuario no se usan las del anterior', async () => {
    const auth = new AuthService();
    const loc = { lastFix: signal({ latitude: 24.02, longitude: -104.68 }), checkPermission: async () => 'denied' } as any;
    const conn = { type: signal('none'), isOnline: () => false } as any;
    localStorage.setItem('geofences_cache_1', JSON.stringify([{ id: 1, name: 'Zona Centro', color: '#000', active: true, points: centro }]));
    auth.setUser({ id: 1 });
    const svc = new ContextService(conn, loc, {} as any, auth);
    eq(svc.context().zone.kind, 'inside', 'usuario 1:');
    auth.logout(); auth.setUser({ id: 10 });
    await svc.refreshFences();
    eq(svc.context().zone.kind, 'outside', 'usuario 10:');
    auth.logout();
  });

  report();
  process.exit(0);
}
main();
