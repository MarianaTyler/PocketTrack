// ============================================================
//  EditedPhotoService
//  - Toma una foto con @capacitor/camera (DataUrl, ya orientada).
//  - Guarda la imagen exportada por PhotoEditor SDK en una ruta
//    local del dispositivo con @capacitor/filesystem.
//  - Lleva un índice de las ediciones en @capacitor/preferences
//    para poder listarlas, reabrirlas o borrarlas.
// ============================================================
import { Injectable, signal } from '@angular/core';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Preferences } from '@capacitor/preferences';
import { Capacitor } from '@capacitor/core';

export interface EditedPhoto {
  fileName: string;     // edit_1728830000000.jpg
  path: string;         // PocketTracker/ediciones/edit_...jpg (relativa a SAVE_DIRECTORY)
  uri: string;          // file:///data/user/0/<appId>/files/PocketTracker/ediciones/...
  createdAt: number;
  webviewPath: string;  // src mostrable en <img> (no se persiste)
}

/**
 * Dónde se guardan las fotos editadas.
 *  - Directory.Data      → almacenamiento privado de la app (no pide permisos).
 *  - Directory.Documents → carpeta pública Documents (visible desde "Archivos";
 *                          en Android ≤ 10 requiere permiso de almacenamiento).
 */
const SAVE_DIRECTORY = Directory.Data;
const SAVE_FOLDER = 'PocketTracker/ediciones';
const INDEX_KEY = 'edited_photos';

@Injectable({ providedIn: 'root' })
export class EditedPhotoService {
  readonly photos = signal<EditedPhoto[]>([]);

  /** Abre la cámara y devuelve la foto como data URL (JPEG). */
  async takePhoto(): Promise<string | null> {
    try {
      const photo = await Camera.getPhoto({
        source: CameraSource.Camera,
        resultType: CameraResultType.DataUrl,
        quality: 90,
        // Limitar resolución evita que el WebView se quede sin memoria
        // con fotos de 12–50 MP (el editor trabaja sobre WebGL).
        width: 2048,
        correctOrientation: true,
        saveToGallery: false,
      });
      return photo.dataUrl ?? null;
    } catch (err: any) {
      // El usuario canceló la cámara: no es un error real.
      const msg = String(err?.message ?? err).toLowerCase();
      if (msg.includes('cancel')) return null;
      throw err;
    }
  }

  /** Guarda el data URL exportado por el editor y lo agrega al índice. */
  async saveEdited(dataUrl: string): Promise<EditedPhoto> {
    const isPng = dataUrl.startsWith('data:image/png');
    const createdAt = Date.now();
    const fileName = `edit_${createdAt}.${isPng ? 'png' : 'jpg'}`;
    const path = `${SAVE_FOLDER}/${fileName}`;
    const base64 = dataUrl.substring(dataUrl.indexOf(',') + 1);

    const result = await Filesystem.writeFile({
      path,
      data: base64,
      directory: SAVE_DIRECTORY,
      recursive: true, // crea PocketTracker/ediciones si no existe
    });

    const saved: EditedPhoto = {
      fileName,
      path,
      uri: result.uri,
      createdAt,
      webviewPath: this.toWebviewPath(result.uri, dataUrl),
    };

    this.photos.update((list) => [saved, ...list]);
    await this.persistIndex();
    return saved;
  }

  /** Carga el índice y resuelve una ruta mostrable para cada foto. */
  async loadSaved(): Promise<void> {
    const { value } = await Preferences.get({ key: INDEX_KEY });
    const stored = (value ? JSON.parse(value) : []) as Omit<EditedPhoto, 'webviewPath'>[];
    const list: EditedPhoto[] = [];

    for (const item of stored) {
      try {
        let webviewPath: string;
        if (Capacitor.isNativePlatform()) {
          webviewPath = Capacitor.convertFileSrc(item.uri);
        } else {
          const file = await Filesystem.readFile({ path: item.path, directory: SAVE_DIRECTORY });
          const mime = item.fileName.endsWith('.png') ? 'image/png' : 'image/jpeg';
          webviewPath = `data:${mime};base64,${file.data}`;
        }
        list.push({ ...item, webviewPath });
      } catch {
        // El archivo ya no existe (borrado manual, reinstalación...): se omite.
      }
    }

    this.photos.set(list);
    if (list.length !== stored.length) await this.persistIndex();
  }

  /** Lee una foto guardada como data URL (para volver a editarla). */
  async readAsDataUrl(photo: EditedPhoto): Promise<string> {
    const file = await Filesystem.readFile({ path: photo.path, directory: SAVE_DIRECTORY });
    const mime = photo.fileName.endsWith('.png') ? 'image/png' : 'image/jpeg';
    return typeof file.data === 'string'
      ? `data:${mime};base64,${file.data}`
      : await this.blobToDataUrl(file.data);
  }

  async delete(photo: EditedPhoto): Promise<void> {
    try {
      await Filesystem.deleteFile({ path: photo.path, directory: SAVE_DIRECTORY });
    } catch {
      /* si ya no existía, solo se quita del índice */
    }
    this.photos.update((list) => list.filter((p) => p.path !== photo.path));
    await this.persistIndex();
  }

  // ---------------------------------------------------------- helpers

  private toWebviewPath(uri: string, fallbackDataUrl: string): string {
    return Capacitor.isNativePlatform() ? Capacitor.convertFileSrc(uri) : fallbackDataUrl;
  }

  private async persistIndex(): Promise<void> {
    const data = this.photos().map(({ webviewPath, ...rest }) => rest);
    await Preferences.set({ key: INDEX_KEY, value: JSON.stringify(data) });
  }

  private blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
  }
}
