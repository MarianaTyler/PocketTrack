// ============================================================
//  ContextService
//  Junta las VARIABLES DE CONTEXTO que usan las reglas:
//
//    1. zona     -> ¿dentro de alguna geocerca activa? (GPS + geocercas)
//    2. conexión -> 'wifi' | 'cellular' | 'none' | 'unknown' (@capacitor/network)
//    3. hora     -> 'dia' (6:00-21:59) | 'noche' (22:00-5:59) (reloj del teléfono)
//
//  Todo es reactivo (signals): cuando cambia la ubicación, la red o la
//  hora, `context()` se recalcula solo y las reglas se vuelven a evaluar.
//
//  Las geocercas se guardan en caché en el teléfono para que la zona
//  se pueda saber también sin conexión.
// ============================================================
import { Injectable, computed, signal } from '@angular/core';
import { ConnectionType } from '@capacitor/network';
import { ConnectionService } from './connection.service';
import { LocationService } from './location.service';
import { GeofenceService, Geofence, LatLng } from './geofence.service';
import { AuthService } from './auth.service';

// Lo mínimo de una geocerca que se necesita para saber si estás dentro
export interface ZoneFence {
  id: number;
  name: string;
  color: string;
  active: boolean;
  points: LatLng[];
}

export type ZoneState =
  | { kind: 'unknown' }                        // no hay ubicación todavía
  | { kind: 'outside' }                        // fuera de todas las geocercas activas
  | { kind: 'inside'; fences: ZoneFence[] };   // dentro de una o más

export type DayPeriod = 'dia' | 'noche';

export interface AppContext {
  zone: ZoneState;
  connection: ConnectionType;
  period: DayPeriod;
  hour: number;       // 0-23
  minute: number;
}

@Injectable({ providedIn: 'root' })
export class ContextService {
  private readonly fences = signal<ZoneFence[]>([]);
  // Usuario al que pertenecen las geocercas cargadas en memoria
  private fencesUser: number | null = null;
  private readonly now = signal(new Date());

  // Contexto actual: se recalcula solo cuando cambia cualquiera de sus fuentes
  readonly context = computed<AppContext>(() => {
    const date = this.now();
    const hour = date.getHours();
    return {
      zone: this.computeZone(),
      connection: this.connection.type(),
      period: hour >= 22 || hour < 6 ? 'noche' : 'dia',
      hour,
      minute: date.getMinutes(),
    };
  });

  constructor(
    private connection: ConnectionService,
    private location: LocationService,
    private geofenceService: GeofenceService,
    private auth: AuthService,
  ) {
    this.loadCacheForCurrentUser();
    // La hora se revisa cada 30 s (así la regla nocturna entra sola a las 22:00)
    setInterval(() => this.now.set(new Date()), 30000);
  }

  // ---------- Actualización ----------

  // Vuelve a leer todo: hora, geocercas y (si ya hay permiso) la ubicación
  async refresh(): Promise<void> {
    this.now.set(new Date());
    await Promise.all([this.refreshFences(), this.refreshLocation()]);
  }

  // Con red: trae las geocercas del servidor y las guarda en caché.
  // Sin red: se queda con la caché.
  async refreshFences(): Promise<void> {
    // Si cambió la sesión, primero se cargan las geocercas guardadas de
    // ESTE usuario (antes se seguían usando las del usuario anterior)
    this.loadCacheForCurrentUser();
    const userId = this.auth.getUser()?.id;
    if (!userId || !this.connection.isOnline()) return;
    try {
      this.setFences(await this.geofenceService.list(userId));
    } catch {
      /* se conserva la caché */
    }
  }

  // Lee la ubicación SOLO si ya hay permiso (nunca muestra el diálogo aquí)
  async refreshLocation(): Promise<void> {
    const perm = await this.location.checkPermission();
    if (perm !== 'granted' && perm !== 'approximate') return;
    try {
      await this.location.getCurrentPosition();   // actualiza lastFix
    } catch {
      /* la zona queda como estaba */
    }
  }

  // La pantalla Mapa llama esto cada vez que crea, cambia o borra geocercas
  setFences(list: Geofence[] | ZoneFence[]): void {
    const clean: ZoneFence[] = list.map((g) => ({
      id: g.id, name: g.name, color: g.color, active: g.active, points: g.points,
    }));
    this.fences.set(clean);
    this.fencesUser = this.auth.getUser()?.id ?? null;
    try {
      localStorage.setItem(this.cacheKey(), JSON.stringify(clean));
    } catch {
      /* sin espacio: no pasa nada */
    }
  }

  cachedFences(): ZoneFence[] {
    this.loadCacheForCurrentUser();
    return this.fences();
  }

  // ---------- Utilidades ----------

  private computeZone(): ZoneState {
    const fix = this.location.lastFix();
    if (!fix) return { kind: 'unknown' };
    const inside = this.fences().filter(
      (g) => g.active && GeofenceService.contains(g.points, fix.latitude, fix.longitude),
    );
    return inside.length ? { kind: 'inside', fences: inside } : { kind: 'outside' };
  }

  private loadCacheForCurrentUser(): void {
    const userId = this.auth.getUser()?.id ?? null;
    if (userId === this.fencesUser && this.fences().length) return;
    this.fencesUser = userId;
    this.fences.set(userId == null ? [] : this.readCache());
  }

  private cacheKey(): string {
    return `geofences_cache_${this.auth.getUser()?.id ?? 'anon'}`;
  }

  private readCache(): ZoneFence[] {
    try {
      const raw = localStorage.getItem(this.cacheKey());
      return raw ? (JSON.parse(raw) as ZoneFence[]) : [];
    } catch {
      return [];
    }
  }

  // Textos para mostrar las variables en pantalla
  static zoneLabel(z: ZoneState): string {
    if (z.kind === 'unknown') return 'Sin ubicación';
    if (z.kind === 'outside') return 'Fuera de tus zonas';
    return `Dentro de ${z.fences.map((f) => f.name).join(', ')}`;
  }

  static connectionLabel(c: ConnectionType): string {
    return { wifi: 'Wi-Fi', cellular: 'Datos móviles', none: 'Sin conexión', unknown: 'Conectado' }[c];
  }

  static periodLabel(ctx: AppContext): string {
    const hh = String(ctx.hour).padStart(2, '0');
    const mm = String(ctx.minute).padStart(2, '0');
    return `${ctx.period === 'noche' ? 'Noche' : 'Día'} · ${hh}:${mm}`;
  }
}
