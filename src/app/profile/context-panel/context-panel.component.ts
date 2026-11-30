// ============================================================
//  ContextPanelComponent (Perfil -> "Reglas de contexto")
//  Muestra el valor actual de cada variable de contexto y qué
//  reglas están activas. Se actualiza solo (signals); el botón
//  "Actualizar contexto" vuelve a leer ubicación y geocercas.
//  Sirve como evidencia de los escenarios de prueba.
// ============================================================
import { Component, computed, signal } from '@angular/core';
import { addIcons } from 'ionicons';
import { gitBranchOutline, refreshOutline, locationOutline, wifiOutline, timeOutline } from 'ionicons/icons';
import { ContextService } from '../../services/context.service';
import { RulesService } from '../../services/rules.service';

@Component({
  selector: 'app-context-panel',
  templateUrl: 'context-panel.component.html',
  styleUrls: ['context-panel.component.scss'],
  standalone: false,
})
export class ContextPanelComponent {
  readonly refreshing = signal(false);

  readonly vars = computed(() => {
    const ctx = this.context.context();
    return [
      { icon: 'location-outline', name: 'Zona', value: ContextService.zoneLabel(ctx.zone) },
      { icon: 'wifi-outline', name: 'Conexión', value: ContextService.connectionLabel(ctx.connection) },
      { icon: 'time-outline', name: 'Hora', value: ContextService.periodLabel(ctx) },
    ];
  });

  readonly evaluated = computed(() => {
    const active = this.rules.active();
    return this.rules.rules.map((r) => ({ ...r, on: active.has(r.id) }));
  });

  constructor(private context: ContextService, private rules: RulesService) {
    addIcons({ gitBranchOutline, refreshOutline, locationOutline, wifiOutline, timeOutline });
    void this.context.refresh();
  }

  async refresh(): Promise<void> {
    this.refreshing.set(true);
    try {
      await this.context.refresh();
    } finally {
      this.refreshing.set(false);
    }
  }
}
