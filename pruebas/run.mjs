// Pruebas automatizadas de la lógica (sin dispositivo).
// Uso: npm run test:logica   (funciona en Windows, Mac y Linux)
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, '.out.mjs');

await build({
  entryPoints: [path.join(dir, 'suite.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  outfile: out,
  logLevel: 'error',
  external: ['@capacitor/*', '@ionic/*'],
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
});

// Las pruebas de fecha simulan la hora de Durango (UTC-6)
const r = spawnSync(process.execPath, [out], {
  stdio: 'inherit',
  env: { ...process.env, TZ: 'America/Mexico_City' },
});
process.exit(r.status ?? 1);
