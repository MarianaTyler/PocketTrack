// ============================================================
//  RulesService (motor de reglas de contexto)
//
//  Cada regla es un dato: un id, su nombre, la condición escrita
//  para personas, el efecto, y una función `when(ctx)` que decide
//  si está activa con el contexto actual. Las pantallas solo
//  preguntan `isActive('R2')`; no repiten la lógica.
//
//  R1  Zona + internet     -> Gasto rápido en zona        (Agregar)
//  R2  Sin conexión         -> Modo sin conexión           (Agregar, Mapa)
//  R3  Datos móviles        -> Ahorro de datos             (Mapa)
//  R4  Noche + fuera zonas  -> Confirmar gasto inusual     (Agregar, > $500)
// ============================================================
import { Injectable, computed } from '@angular/core';
import { ContextService, AppContext } from './context.service';

export type RuleId = 'R1' | 'R2' | 'R3' | 'R4';

export interface ContextRule {
  id: RuleId;
  name: string;
  condition: string;   // condición en palabras (se muestra en el panel)
  effect: string;      // qué cambia en la app
  variables: string[]; // variables de contexto que usa
  when: (ctx: AppContext) => boolean;
}

// Monto a partir del cual R4 pide confirmación
export const UNUSUAL_AMOUNT = 500;

export const RULES: ContextRule[] = [
  {
    id: 'R1',
    name: 'Gasto rápido en zona',
    condition: 'Estás dentro de una geocerca activa Y hay conexión a internet',
    effect: 'En Agregar aparece lo que llevas gastado en esa zona y botones para repetir tus gastos frecuentes de ahí',
    variables: ['Zona', 'Conexión'],
    when: (c) => c.zone.kind === 'inside' && c.connection !== 'none',
  },
  {
    id: 'R2',
    name: 'Modo sin conexión',
    condition: 'No hay conexión a internet',
    effect: 'Se desactivan el mapa y la creación de geocercas; los gastos se guardan en el teléfono y la zona se calcula con la copia local',
    variables: ['Conexión'],
    when: (c) => c.connection === 'none',
  },
  {
    id: 'R3',
    name: 'Ahorro de datos',
    condition: 'La conexión es por datos móviles',
    effect: 'El mapa no se carga solo; aparece el botón "Cargar mapa (usa datos)"',
    variables: ['Conexión'],
    when: (c) => c.connection === 'cellular',
  },
  {
    id: 'R4',
    name: 'Gasto inusual',
    condition: `Es de noche (22:00 a 5:59) Y estás fuera de tus geocercas (al guardar más de $${UNUSUAL_AMOUNT})`,
    effect: 'Antes de guardar, la app pide confirmar el gasto',
    variables: ['Hora', 'Zona'],
    when: (c) => c.period === 'noche' && c.zone.kind === 'outside',
  },
];

@Injectable({ providedIn: 'root' })
export class RulesService {
  readonly rules = RULES;

  // Ids de las reglas activas ahora (se recalcula al cambiar el contexto)
  readonly active = computed(() => {
    const ctx = this.context.context();
    return new Set(RULES.filter((r) => r.when(ctx)).map((r) => r.id));
  });

  constructor(private context: ContextService) {}

  isActive(id: RuleId): boolean {
    return this.active().has(id);
  }
}
