// ============================================================
//  Fechas en la zona horaria del TELÉFONO (no en UTC).
//
//  `new Date().toISOString()` siempre devuelve la hora UTC. En
//  México (UTC-6), después de las 18:00 eso ya es "mañana", así
//  que los gastos de la noche se guardaban con la fecha del día
//  siguiente y los totales del mes se movían al mes siguiente.
// ============================================================
const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' según el reloj local del teléfono */
export function localDate(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 'YYYY-MM' según el reloj local del teléfono */
export function localMonth(d: Date = new Date()): string {
  return localDate(d).slice(0, 7);
}
