// ============================================================
//  PhotoEditorService
//  Envuelve PhotoEditor SDK (img.ly) con una API sencilla:
//
//      const dataUrl = await photoEditor.edit(fotoOriginal);
//      // → string (JPEG editado) o null si el usuario cerró
//
//  Decisiones técnicas:
//  - UNA sola instancia del editor durante toda la app. El SDK
//    5.x tiene un bug: dispose() no desmonta su árbol de React
//    (nunca asigna rootElement), y destruirlo genera errores
//    "Cannot read properties of null". Además, cada instancia
//    crea un contexto WebGL y Android limita cuántos existen.
//    Por eso se crea una vez y se reutiliza con setImage()+reset().
//  - Botón ✕ propio en lugar del "Cerrar" del SDK, que también
//    destruye el motor internamente.
//  - El contenedor vive en <body> (no dentro de la página), para
//    cubrir la barra de tabs y sobrevivir a la navegación.
//  - import('photoeditorsdk') dinámico: el SDK (~1.7 MB con React)
//    solo se descarga la primera vez que se abre el editor.
// ============================================================
import { Injectable, inject } from '@angular/core';
import { AlertController, Platform } from '@ionic/angular';
import type { Subscription } from 'rxjs';
import type { EditorApi, ExportData, LanguageInterface } from 'photoeditorsdk';
import { environment } from '../../environments/environment';

type PeSdk = typeof import('photoeditorsdk');

@Injectable({ providedIn: 'root' })
export class PhotoEditorService {
  private readonly platform = inject(Platform);
  private readonly alertCtrl = inject(AlertController);

  private sdk: PeSdk | null = null;
  private editor: EditorApi | null = null;
  private initPromise: Promise<void> | null = null;

  private overlay: HTMLDivElement | null = null;
  private host: HTMLDivElement | null = null;
  private loader: HTMLDivElement | null = null;

  /** Resolución de la sesión de edición en curso. */
  private pending: ((result: string | null) => void) | null = null;
  private backSub: Subscription | null = null;

  /** Abre el editor con la imagen y espera a que el usuario guarde o cierre. */
  async edit(imageDataUrl: string): Promise<string | null> {
    if (this.pending) throw new Error('El editor ya está abierto');

    const result = new Promise<string | null>((resolve) => (this.pending = resolve));
    this.show();
    this.setLoading(true);

    try {
      const image = await this.loadImage(imageDataUrl);
      if (!this.editor) {
        await this.ensureEditor(image);
      } else {
        await this.editor.setImage(image);
        this.editor.reset(); // descarta herramientas/cambios de la sesión anterior
      }
    } catch (err) {
      this.finish(null);
      throw err;
    } finally {
      this.setLoading(false);
    }

    return result;
  }

  // -------------------------------------------------------------
  //  Creación (una sola vez)
  // -------------------------------------------------------------
  private ensureEditor(firstImage: HTMLImageElement): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.createEditor(firstImage).catch((err) => {
        this.initPromise = null; // permite reintentar
        throw err;
      });
    }
    return this.initPromise;
  }

  private async createEditor(image: HTMLImageElement): Promise<void> {
    this.sdk = await import('photoeditorsdk');
    const { PhotoEditorSDKUI, Tool, UIEvent, ExportFormat, ImageFormat, CanvasAction } = this.sdk;

    this.editor = await PhotoEditorSDKUI.init({
      container: this.host!,
      image,
      // Sin licencia funciona igual, pero con marca de agua.
      license: environment.photoEditorLicense,
      // Ruta absoluta a los assets que copia angular.json.
      assetBaseUrl: new URL('assets/photoeditorsdk', document.baseURI).href,
      layout: 'basic',            // UI pensada para móvil
      theme: 'pocket',
      language: 'en',
      enableZoom: true,
      displayDiscardChangesWarning: false, // al cargar otra foto con setImage()
      // Sin CanvasAction.CLOSE: el "Cerrar" del SDK destruye el motor
      // (mismo bug de dispose). Usamos nuestro propio botón ✕.
      mainCanvasActions: [CanvasAction.UNDO, CanvasAction.REDO, CanvasAction.EXPORT],
      // Opciones de edición sobre la foto
      tools: [
        Tool.TRANSFORM, Tool.FILTER, Tool.ADJUSTMENT, Tool.FOCUS,
        Tool.TEXT, Tool.TEXT_DESIGN, Tool.STICKER, Tool.BRUSH,
        Tool.FRAME, Tool.OVERLAY,
      ],
      defaultTool: Tool.TRANSFORM,
      export: {
        image: {
          exportType: ExportFormat.DATA_URL, // base64 → Filesystem.writeFile
          format: ImageFormat.JPEG,
          quality: 0.9,
          enableDownload: false,            // el guardado lo hacemos nosotros
        },
      },
      custom: {
        themes: {
          pocket: { primary: '#27ae60', background: '#0f1a14', foreground: '#ffffff' },
        },
        languages: { en: this.spanishOverrides(Tool) },
      },
    });

    this.editor.on(UIEvent.EXPORT, (data: ExportData) => {
      this.finish(typeof data === 'string' ? data : null);
    });
    this.editor.on(UIEvent.ERROR_WEBGL_CONTEXT_LOST, () => {
      console.error('[PhotoEditor] WebGL context lost');
      this.finish(null);
    });
  }

  // -------------------------------------------------------------
  //  Mostrar / ocultar el overlay
  // -------------------------------------------------------------
  private show(): void {
    this.ensureDom();
    this.overlay!.classList.add('open');

    // Botón "atrás" de Android: cerrar el editor (con confirmación si hay cambios)
    this.backSub = this.platform.backButton.subscribeWithPriority(9999, () => {
      void this.requestClose();
    });
  }

  private hide(): void {
    this.overlay?.classList.remove('open');
    this.backSub?.unsubscribe();
    this.backSub = null;
  }

  private finish(result: string | null): void {
    this.hide();
    const resolve = this.pending;
    this.pending = null;
    resolve?.(result);
  }

  private async requestClose(): Promise<void> {
    if (!this.pending) return;
    if (this.editor?.hasChanges()) {
      const alert = await this.alertCtrl.create({
        header: '¿Descartar cambios?',
        message: 'La edición no se ha guardado.',
        buttons: [
          { text: 'Seguir editando', role: 'cancel' },
          { text: 'Descartar', role: 'destructive' },
        ],
      });
      await alert.present();
      const { role } = await alert.onDidDismiss();
      if (role !== 'destructive') return;
    }
    this.finish(null);
  }

  /** Crea (una vez) el contenedor fijo en <body>. Estilos en global.scss. */
  private ensureDom(): void {
    if (this.overlay) return;
    this.overlay = document.createElement('div');
    this.overlay.className = 'pt-editor-overlay';

    this.loader = document.createElement('div');
    this.loader.className = 'pt-editor-loading';
    this.loader.innerHTML = '<div class="pt-editor-spinner"></div><span>Cargando editor...</span>';

    this.host = document.createElement('div');
    this.host.className = 'pt-editor-host';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pt-editor-close';
    closeBtn.setAttribute('aria-label', 'Cerrar editor');
    closeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">' +
      '<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
    closeBtn.addEventListener('click', () => void this.requestClose());

    this.overlay.append(this.host, closeBtn, this.loader);
    document.body.appendChild(this.overlay);
  }

  private setLoading(on: boolean): void {
    this.loader?.classList.toggle('show', on);
  }

  private loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('No se pudo cargar la imagen'));
      img.src = src;
    });
  }

  /**
   * El SDK solo incluye inglés y alemán; sobrescribimos los textos
   * principales de 'en' en español (el SDK hace merge profundo).
   */
  private spanishOverrides(Tool: PeSdk['Tool']): LanguageInterface {
    return {
      mainCanvasActions: {
        buttonExport: 'Guardar',
        buttonUndo: 'Deshacer',
        buttonRedo: 'Rehacer',
        buttonClose: 'Cerrar',
      },
      infoModals: {
        loading: { heading: 'Cargando...', body: 'Preparando la imagen' },
        exporting: { heading: 'Guardando...', body: 'Generando la imagen editada' },
        resizing: { heading: 'Ajustando...', body: 'Redimensionando la imagen' },
      },
      warningModals: {
        unsavedChanges: {
          heading: 'Cambios sin guardar',
          body: '¿Seguro que quieres salir? Se perderán los cambios.',
          buttonYes: 'Salir',
          buttonNo: 'Cancelar',
        },
        imageResized: {
          heading: 'Imagen redimensionada',
          body: 'La imagen se redujo para un mejor rendimiento.',
          buttonYes: 'Aceptar',
        },
      },
      [Tool.TRANSFORM]: { title: 'Recortar' },
      [Tool.FILTER]: { title: 'Filtros' },
      [Tool.ADJUSTMENT]: { title: 'Ajustes' },
      [Tool.FOCUS]: { title: 'Enfoque' },
      [Tool.TEXT]: { title: 'Texto' },
      [Tool.TEXT_DESIGN]: { title: 'Diseño texto' },
      [Tool.STICKER]: { title: 'Stickers' },
      [Tool.BRUSH]: { title: 'Pincel' },
      [Tool.FRAME]: { title: 'Marcos' },
      [Tool.OVERLAY]: { title: 'Texturas' },
    };
  }
}
