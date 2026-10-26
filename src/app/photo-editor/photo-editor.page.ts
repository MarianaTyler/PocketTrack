// ============================================================
//  PhotoEditorPage
//  Flujo: Cámara (@capacitor/camera) → PhotoEditor SDK (img.ly)
//         → exportar JPEG → guardar en ruta local (Filesystem).
//  El montaje del SDK vive en PhotoEditorService; esta página
//  solo orquesta el flujo y muestra la galería de ediciones.
// ============================================================
import { Component, OnInit, inject, signal } from '@angular/core';
import { AlertController, ToastController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  cameraOutline, colorWandOutline, trashOutline, createOutline,
  folderOpenOutline, imagesOutline,
} from 'ionicons/icons';
import { EditedPhoto, EditedPhotoService } from '../services/edited-photo.service';
import { PhotoEditorService } from '../services/photo-editor.service';

@Component({
  selector: 'app-photo-editor',
  templateUrl: 'photo-editor.page.html',
  styleUrls: ['photo-editor.page.scss'],
  standalone: false,
})
export class PhotoEditorPage implements OnInit {
  private readonly store = inject(EditedPhotoService);
  private readonly photoEditor = inject(PhotoEditorService);
  private readonly alertCtrl = inject(AlertController);
  private readonly toastCtrl = inject(ToastController);

  readonly photos = this.store.photos;

  /** Estado de la UI (signals → compatible con zoneless). */
  readonly busy = signal(false);
  readonly lastSaved = signal<EditedPhoto | null>(null);
  readonly errorMsg = signal('');

  constructor() {
    addIcons({
      cameraOutline, colorWandOutline, trashOutline, createOutline,
      folderOpenOutline, imagesOutline,
    });
  }

  ngOnInit(): void {
    void this.store.loadSaved();
  }

  ionViewWillEnter(): void {
    void this.store.loadSaved();
  }

  /** 1) Cámara → 2) Editor → 3) Guardar */
  async takeAndEdit(): Promise<void> {
    this.errorMsg.set('');
    this.busy.set(true);
    try {
      const original = await this.store.takePhoto();
      if (original) await this.editAndSave(original);
    } catch (err: any) {
      this.errorMsg.set('No se pudo abrir la cámara: ' + (err?.message ?? err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Reabre una foto ya guardada para seguir editándola (se guarda como copia). */
  async editAgain(photo: EditedPhoto): Promise<void> {
    if (this.busy()) return;
    this.errorMsg.set('');
    this.busy.set(true);
    try {
      await this.editAndSave(await this.store.readAsDataUrl(photo));
    } catch (err: any) {
      this.errorMsg.set('No se pudo abrir la imagen: ' + (err?.message ?? err));
    } finally {
      this.busy.set(false);
    }
  }

  private async editAndSave(source: string): Promise<void> {
    let edited: string | null;
    try {
      edited = await this.photoEditor.edit(source);
    } catch (err: any) {
      console.error('[PhotoEditor]', err);
      this.errorMsg.set('No se pudo iniciar el editor: ' + (err?.message ?? err));
      return;
    }
    if (!edited) return; // el usuario cerró sin guardar

    try {
      const saved = await this.store.saveEdited(edited);
      this.lastSaved.set(saved);
      await this.toast('Imagen guardada en ' + saved.path, 'success');
    } catch (err: any) {
      console.error('[PhotoEditor] save', err);
      await this.toast('No se pudo guardar: ' + (err?.message ?? err), 'danger');
    }
  }

  async confirmDelete(photo: EditedPhoto): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Eliminar imagen',
      message: '¿Eliminar ' + photo.fileName + ' del dispositivo?',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            void this.store.delete(photo).then(() => {
              if (this.lastSaved()?.path === photo.path) this.lastSaved.set(null);
            });
          },
        },
      ],
    });
    await alert.present();
  }

  formatDate(ts: number): string {
    return new Date(ts).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
  }

  private async toast(message: string, color: 'success' | 'danger'): Promise<void> {
    const t = await this.toastCtrl.create({ message, color, duration: 2500, position: 'top' });
    await t.present();
  }
}
