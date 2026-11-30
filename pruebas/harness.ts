import '@angular/compiler';
export const results: { id: string; name: string; ok: boolean; detail: string }[] = [];
export async function test(id: string, name: string, fn: () => Promise<void> | void) {
  try { await fn(); results.push({ id, name, ok: true, detail: '' }); }
  catch (e: any) { results.push({ id, name, ok: false, detail: e?.message ?? String(e) }); }
}
export function eq(a: unknown, b: unknown, msg = '') {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(`${msg} esperado ${B}, obtenido ${A}`);
}
export function report() {
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.id} ${r.name}${r.ok ? '' : ' -> ' + r.detail}`);
  const f = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - f}/${results.length} pasaron`);
}
// localStorage para node
const mem = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => mem.has(k) ? mem.get(k)! : null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
};
