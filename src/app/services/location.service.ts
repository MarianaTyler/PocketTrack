// ============================================================
//  LocationService
//  Geolocalización real del dispositivo con @capacitor/geolocation.
//
//  Flujo de permisos (lo que pide la entrega):
//   1. checkPermissions(): ¿ya tenemos permiso?
//   2. Si no, se EXPLICA primero para qué se usa la ubicación
//      (alerta propia) y solo si la persona acepta se lanza el
//      diálogo del sistema con requestPermissions().
//   3. Si lo rechaza, o si el GPS está apagado, se lanza un
//      LocationError con un tipo (kind) y un mensaje claro, para
//      que cada pantalla decida qué mostrar. La app sigue
//      funcionando sin ubicación.
//
//  En Android 12+ la persona puede dar ubicación "aproximada"
//  (solo ACCESS_COARSE_LOCATION). Se acepta, pero se marca la
//  lectura como aproximada para avisarlo en pantalla.
//
//  En el navegador (ionic serve) no existe requestPermissions():
//  el propio navegador pregunta al llamar getCurrentPosition().
// ============================================================
import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Geolocation, PermissionStatus } from '@capacitor/geolocation';
import { AlertController } from '@ionic/angular';

// Una lectura de ubicación ya lista para mostrar o guardar
export interface GeoFix {
  latitude: number;
  longitude: number;
  accuracy: number;      // metros
  timestamp: number;     // ms (Date.now())
  approximate: boolean;  // true si solo hay permiso de ubicación aproximada
}

export type LocationErrorKind =
  | 'dismissed'    // la persona eligió "Ahora no" en nuestra explicación
  | 'denied'       // rechazó el permiso del sistema
  | 'disabled'     // el GPS / servicios de ubicación están apagados
  | 'timeout'      // no se obtuvo la posición a tiempo
  | 'unavailable'; // cualquier otro fallo al leer la posición

export class LocationError extends Error {
  constructor(public readonly kind: LocationErrorKind, message: string) {
    super(message);
  }
}

// Estado del permiso, para mostrarlo en la UI
export type PermissionView = 'unknown' | 'granted' | 'approximate' | 'prompt' | 'denied' | 'disabled';

@Injectable({ providedIn: 'root' })
export class LocationService {
  // Última ubicación obtenida y estado del permiso (señales: la vista
  // se actualiza sola en modo zoneless)
  readonly lastFix = signal<GeoFix | null>(null);
  readonly permission = signal<PermissionView>('unknown');

  private readonly isNative = Capacitor.isNativePlatform();

  constructor(private alertCtrl: AlertController) {}

  // ---------- Permisos ----------

  // Consulta el permiso SIN pedirlo (no muestra ningún diálogo)
  async checkPermission(): Promise<PermissionView> {
    if (!this.isNative) {
      const view = await this.checkWebPermission();
      this.permission.set(view);
      return view;
    }
    try {
      const status = await Geolocation.checkPermissions();
      const view = this.toView(status);
      this.permission.set(view);
      return view;
    } catch (err) {
      // checkPermissions() falla si los servicios de ubicación están apagados
      if (this.isDisabledError(err)) {
        this.permission.set('disabled');
        return 'disabled';
      }
      this.permission.set('unknown');
      return 'unknown';
    }
  }

  // Se asegura de tener permiso. Si hace falta, explica y luego pregunta.
  async ensurePermission(): Promise<'granted' | 'approximate'> {
    const current = await this.checkPermission();
    if (current === 'granted' || current === 'approximate') return current;
    if (current === 'disabled') throw this.disabledError();
    // Rechazado para siempre ("No volver a preguntar"): Android ya no
    // mostrará el diálogo, así que solo queda indicarle cómo activarlo.
    if (current === 'denied' && this.isNative) throw this.deniedError();

    // En web el navegador pregunta solo al pedir la posición
    if (!this.isNative) return 'granted';

    // 1) Explicación propia ANTES del diálogo del sistema
    const accepted = await this.explainWhy();
    if (!accepted) {
      throw new LocationError('dismissed',
        'No se usará tu ubicación. Puedes activarla cuando quieras con "Usar mi ubicación".');
    }

    // 2) Diálogo del sistema (Android muestra "Precisa" / "Aproximada")
    let status: PermissionStatus;
    try {
      status = await Geolocation.requestPermissions({ permissions: ['location', 'coarseLocation'] });
    } catch (err) {
      if (this.isDisabledError(err)) throw this.disabledError();
      throw this.deniedError();
    }

    const view = this.toView(status);
    this.permission.set(view);
    if (view === 'granted' || view === 'approximate') return view;
    throw this.deniedError();
  }

  // ---------- Posición ----------

  // Pide permiso si hace falta y devuelve la posición actual
  async getCurrentPosition(): Promise<GeoFix> {
    const level = await this.ensurePermission();
    try {
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: level === 'granted', // GPS solo si hay permiso de ubicación precisa
        timeout: 15000,
        maximumAge: 30000,                       // acepta una lectura de hasta 30 s
      });
      const fix: GeoFix = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy),
        timestamp: pos.timestamp || Date.now(),
        approximate: level === 'approximate',
      };
      this.lastFix.set(fix);
      if (!this.isNative) this.permission.set('granted');
      return fix;
    } catch (err) {
      throw this.toLocationError(err);
    }
  }

  // ---------- Utilidades ----------

  // Distancia en metros entre dos puntos (fórmula de Haversine)
  static distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371000;
    const toRad = (d: number) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  static formatDistance(m: number): string {
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
  }

  // Instrucciones para reactivar el permiso desde Ajustes
  static readonly SETTINGS_HINT =
    'Ajustes → Apps → PocketTracker → Permisos → Ubicación → "Permitir solo mientras se usa la app".';

  private async explainWhy(): Promise<boolean> {
    const alert = await this.alertCtrl.create({
      header: 'Usar tu ubicación',
      message:
        'PocketTracker guarda dónde hiciste cada gasto para mostrarlo en el mapa ' +
        'y decirte cuánto gastas cerca de donde estás. Solo se lee mientras usas la app.',
      buttons: [
        { text: 'Ahora no', role: 'cancel' },
        { text: 'Permitir', role: 'confirm' },
      ],
      backdropDismiss: false,
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'confirm';
  }

  private toView(s: PermissionStatus): PermissionView {
    if (s.location === 'granted') return 'granted';
    if (s.coarseLocation === 'granted') return 'approximate';
    if (s.location === 'denied') return 'denied';
    return 'prompt'; // 'prompt' o 'prompt-with-rationale'
  }

  private async checkWebPermission(): Promise<PermissionView> {
    try {
      const res = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
      if (!res) return 'unknown';
      return res.state === 'granted' ? 'granted' : res.state === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'unknown';
    }
  }

  // Convierte cualquier error del plugin o del navegador en LocationError
  private toLocationError(err: unknown): LocationError {
    if (err instanceof LocationError) return err;
    const e = err as { code?: string | number; message?: string };
    const code = String(e?.code ?? '');
    const msg = (e?.message ?? '').toLowerCase();

    // Códigos nativos del plugin (OS-PLUG-GLOC-xxxx) y del navegador (1, 2, 3)
    if (code === 'OS-PLUG-GLOC-0003' || code === '1' || msg.includes('denied')) {
      this.permission.set('denied');
      return this.deniedError();
    }
    if (this.isDisabledError(err)) {
      this.permission.set('disabled');
      return this.disabledError();
    }
    if (code === 'OS-PLUG-GLOC-0010' || code === '3' || msg.includes('timeout') || msg.includes('in time')) {
      return new LocationError('timeout',
        'No se pudo obtener tu ubicación a tiempo. Sal a un lugar abierto o acércate a una ventana e inténtalo de nuevo.');
    }
    return new LocationError('unavailable',
      'No se pudo obtener tu ubicación en este momento. Inténtalo de nuevo.');
  }

  private isDisabledError(err: unknown): boolean {
    const e = err as { code?: string; message?: string };
    const code = String(e?.code ?? '');
    const msg = (e?.message ?? '').toLowerCase();
    return code === 'OS-PLUG-GLOC-0007' || code === 'OS-PLUG-GLOC-0009' ||
      msg.includes('not enabled') || msg.includes('disabled');
  }

  private deniedError(): LocationError {
    this.permission.set('denied');
    return new LocationError('denied',
      `Rechazaste el permiso de ubicación. La app sigue funcionando sin ella; para activarla: ${LocationService.SETTINGS_HINT}`);
  }

  private disabledError(): LocationError {
    return new LocationError('disabled',
      'La ubicación del teléfono está apagada. Actívala desde el panel de notificaciones (ícono de Ubicación) e inténtalo de nuevo.');
  }
}
