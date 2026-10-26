// ============================================================
//  UiFeedbackService
//  Retroalimentación visual reutilizable en todas las páginas:
//  - withLoading(): muestra un ion-loading mientras corre una
//    petición y lo cierra SIEMPRE al terminar (éxito o error).
//  - success() / error() / info(): toasts de colores con el
//    resultado de la operación.
// ============================================================
import { Injectable } from '@angular/core';
import { LoadingController, ToastController } from '@ionic/angular';
import { SyncReport } from './expense.repository';

@Injectable({ providedIn: 'root' })
export class UiFeedbackService {
  constructor(
    private loadingCtrl: LoadingController,
    private toastCtrl: ToastController,
  ) {}

  // Ejecuta `task` con un loading en pantalla
  async withLoading<T>(message: string, task: () => Promise<T>): Promise<T> {
    const loading = await this.loadingCtrl.create({
      message,
      spinner: 'crescent',
      backdropDismiss: false,
    });
    await loading.present();
    try {
      return await task();
    } finally {
      await loading.dismiss(); // se cierra aunque la petición falle
    }
  }

  success(message: string, position: 'top' | 'bottom' = 'bottom'): Promise<void> {
    return this.toast(message, 'success', 2000, position);
  }

  error(message: string, position: 'top' | 'bottom' = 'bottom'): Promise<void> {
    return this.toast(message, 'danger', 3500, position);
  }

  info(message: string): Promise<void> {
    return this.toast(message, 'warning', 3500);
  }

  // Muestra el resultado de una sincronización con la API.
  // Devuelve true si el servidor aceptó el cambio (o quedó en cola).
  async report(sync: SyncReport, okMessage: string): Promise<boolean> {
    if (sync.errors.length) {
      await this.error(sync.errors.join(' · '));
      return false;
    }
    if (sync.offline || sync.pending > 0) {
      await this.info('Sin conexión: se guardó en el dispositivo y se enviará al reconectar');
      return true;
    }
    await this.success(okMessage);
    return true;
  }

  private async toast(
    message: string, color: string, duration: number, position: 'top' | 'bottom' = 'bottom',
  ): Promise<void> {
    const t = await this.toastCtrl.create({ message, color, duration, position });
    await t.present();
  }
}
