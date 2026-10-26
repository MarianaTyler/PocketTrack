import { Component } from '@angular/core';
import { addIcons } from 'ionicons';
import { closeCircle, checkmarkCircle } from 'ionicons/icons';
import { ConnectionService } from './services/connection.service';
import { ExpenseRepository } from './services/expense.repository';
import { UiFeedbackService } from './services/ui-feedback.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
export class AppComponent {
  // public para poder leer conn.status() en la plantilla
  constructor(
    public conn: ConnectionService,
    private repo: ExpenseRepository,
    private ui: UiFeedbackService,
  ) {
    addIcons({ closeCircle, checkmarkCircle });

    // Recuperación de conexión: en cuanto vuelve la red se envían
    // a la API los cambios que quedaron en cola mientras no había.
    this.conn.onReconnect(() => void this.syncAfterReconnect());
  }

  private async syncAfterReconnect(): Promise<void> {
    if ((await this.repo.pendingCount()) === 0) return;

    const r = await this.repo.flush();
    if (r.errors.length) {
      await this.ui.error(r.errors.join(' · '), 'top');
    } else if (r.synced > 0) {
      await this.ui.success(`Se sincronizaron ${r.synced} cambio(s) pendientes`, 'top');
    }
  }
}
