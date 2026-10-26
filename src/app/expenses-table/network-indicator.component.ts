// ============================================================
//  NetworkIndicatorComponent
//  Indicador del estado de red + servidor + sincronización.
//
//    offline     -> el dispositivo no tiene red (rojo)
//    server      -> hay red, pero el servidor GraphQL no responde (ámbar)
//    db-down     -> el servidor responde pero no llega a MySQL (ámbar)
//    syncing     -> enviando / recibiendo cambios (azul)
//    online      -> todo en orden (verde)
// ============================================================
import { Component, computed, EventEmitter, Output } from '@angular/core';
import { addIcons } from 'ionicons';
import { cloudOfflineOutline, cloudDoneOutline, syncOutline, warningOutline } from 'ionicons/icons';
import { ConnectionService } from '../services/connection.service';
import { ExpenseSqliteRepository } from '../services/expense-sqlite.repository';

type IndicatorState = 'offline' | 'server' | 'db-down' | 'syncing' | 'online' | 'checking';

@Component({
  selector: 'app-network-indicator',
  standalone: false,
  template: `
    <div class="net" [attr.data-state]="state()" role="status" aria-live="polite">
      <span class="dot" aria-hidden="true"></span>
      <ion-icon [name]="icon()" aria-hidden="true"></ion-icon>
      <div class="txt">
        <strong>{{ title() }}</strong>
        <small>{{ subtitle() }}</small>
      </div>
      <div class="right">
        <span class="badge" [class.has]="repo.pending() > 0">
          {{ repo.pending() > 0 ? repo.pending() + ' pendiente' + (repo.pending() === 1 ? '' : 's') : 'Al día' }}
        </span>
        @if (repo.lastSync(); as ls) {
          <small class="last">Últ. sync {{ ls | date: 'dd/MM HH:mm' }}</small>
        }
      </div>
      <ion-button size="small" fill="clear" class="sync-btn"
                  [disabled]="state() === 'offline' || repo.syncing()"
                  (click)="syncNow.emit()" aria-label="Sincronizar ahora">
        <ion-icon slot="icon-only" name="sync-outline" [class.spin]="repo.syncing()"></ion-icon>
      </ion-button>
    </div>
  `,
  styles: [`
    .net {
      --c: #27ae60; --bg: #eaf7f0;
      display: flex; align-items: center; gap: 10px;
      background: var(--bg); border: 1px solid color-mix(in srgb, var(--c) 30%, transparent);
      border-radius: 14px; padding: 8px 6px 8px 12px; transition: background .3s, border-color .3s;
    }
    .net[data-state='offline']  { --c: #c0392b; --bg: #fdecea; }
    .net[data-state='server'],
    .net[data-state='db-down']  { --c: #b9770e; --bg: #fef5e7; }
    .net[data-state='syncing'],
    .net[data-state='checking'] { --c: #2471a3; --bg: #eaf2fb; }
    .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--c); flex: none;
           box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 60%, transparent); animation: pulse 2s infinite; }
    .net[data-state='offline'] .dot { animation: none; }
    ion-icon { color: var(--c); font-size: 20px; flex: none; }
    .txt { display: flex; flex-direction: column; min-width: 0; flex: 1; }
    .txt strong { font-size: 14px; color: #1f2d3d; }
    .txt small { font-size: 12px; color: #5d6d7e; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .right { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
    .badge { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: #fff; color: #27ae60; }
    .badge.has { background: #f39c12; color: #fff; }
    .last { font-size: 11px; color: #7f8c8d; }
    .sync-btn { --color: var(--c); margin: 0; }
    .spin { animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes pulse {
      0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--c) 55%, transparent); }
      70% { box-shadow: 0 0 0 8px transparent; }
      100% { box-shadow: 0 0 0 0 transparent; }
    }
    @media (max-width: 420px) { .last { display: none; } }
  `],
})
export class NetworkIndicatorComponent {
  @Output() syncNow = new EventEmitter<void>();

  readonly state = computed<IndicatorState>(() => {
    if (this.conn.status() === 'offline') return 'offline';
    if (this.repo.syncing()) return 'syncing';
    const s = this.repo.serverStatus();
    if (s === 'unreachable') return 'server';
    if (s === 'db-down') return 'db-down';
    if (s === 'checking') return 'checking';
    return 'online';
  });

  readonly title = computed(() => ({
    offline: 'Sin conexión',
    server: 'Servidor no disponible',
    'db-down': 'Base de datos no disponible',
    syncing: 'Sincronizando…',
    checking: 'Comprobando servidor…',
    online: 'En línea',
  })[this.state()]);

  readonly subtitle = computed(() => ({
    offline: 'Trabajando con SQLite; se enviará al reconectar',
    server: 'Hay red, pero GraphQL no responde. Guardando local',
    'db-down': 'GraphQL responde, pero no llega a MySQL',
    syncing: 'Enviando y recibiendo cambios',
    checking: 'Conectando con GraphQL',
    online: 'Conectado a GraphQL · MySQL',
  })[this.state()]);

  readonly icon = computed(() => {
    const s = this.state();
    if (s === 'offline') return 'cloud-offline-outline';
    if (s === 'server' || s === 'db-down') return 'warning-outline';
    if (s === 'syncing' || s === 'checking') return 'sync-outline';
    return 'cloud-done-outline';
  });

  constructor(public conn: ConnectionService, public repo: ExpenseSqliteRepository) {
    addIcons({ cloudOfflineOutline, cloudDoneOutline, syncOutline, warningOutline });
  }
}
