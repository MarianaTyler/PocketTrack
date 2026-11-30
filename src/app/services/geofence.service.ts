// ============================================================
//  GeofenceService
//  CRUD de geocercas contra el servicio de Python (geo-map/),
//  que las guarda en MySQL (tabla geofences).
//
//    GET    /geocercas?user_id=      lista (+ gastos y total dentro)
//    POST   /geocercas               crear
//    PATCH  /geocercas/:id           cambiar etiqueta, color o activa
//    DELETE /geocercas/:id?user_id=  eliminar
//
//  Además trae utilidades de geometría para saber si un punto
//  (la ubicación del teléfono) está dentro de una valla.
// ============================================================
import { Injectable } from '@angular/core';
import axios, { AxiosError } from 'axios';
import { MapConfigService } from './map-config.service';

export type LatLng = [number, number];

export interface Geofence {
  id: number;
  user_id: number;
  name: string;      // etiqueta
  color: string;     // #rrggbb
  active: boolean;   // visible en el mapa
  points: LatLng[];  // nodos en orden
  count: number;     // gastos dentro de la valla
  total: number;     // suma de esos gastos
  created_at: string;
  updated_at: string;
}

export interface NewGeofence {
  name: string;
  color: string;
  points: LatLng[];
}

// Paleta para elegir el color de la valla
export const GEOFENCE_COLORS: { value: string; label: string }[] = [
  { value: '#27ae60', label: 'Verde' },
  { value: '#2980b9', label: 'Azul' },
  { value: '#8e44ad', label: 'Morado' },
  { value: '#e67e22', label: 'Naranja' },
  { value: '#c0392b', label: 'Rojo' },
  { value: '#16a085', label: 'Turquesa' },
  { value: '#f1c40f', label: 'Amarillo' },
  { value: '#34495e', label: 'Gris' },
];

export const GEOFENCE_MIN_NODES = 3;

// Resumen de una zona (regla R1 "Gasto rápido en zona")
export interface FrequentExpense {
  description: string;
  amount: number;
  category_id: number;
  category: string;
  payment_method: 'efectivo' | 'tarjeta' | 'transferencia' | 'otro';
  times: number;
  last_date: string;
}
export interface ZoneSummary {
  geofence_id: number;
  name: string;
  color: string;
  month: string;          // YYYY-MM
  month_total: number;
  month_count: number;
  total_count: number;
  frequent: FrequentExpense[];
}

interface ApiBody<T> { ok: boolean; data?: T; message?: string; error?: string; }

@Injectable({ providedIn: 'root' })
export class GeofenceService {
  constructor(private mapConfig: MapConfigService) {}

  private get base(): string {
    return `${this.mapConfig.baseUrl}/geocercas`;
  }

  async list(userId: number): Promise<Geofence[]> {
    return this.call<Geofence[]>(() => axios.get(this.base, { params: { user_id: userId }, timeout: 8000 }));
  }

  async create(userId: number, data: NewGeofence): Promise<Geofence> {
    return this.call<Geofence>(() => axios.post(this.base, { user_id: userId, ...data }, { timeout: 8000 }));
  }

  async update(userId: number, id: number, changes: Partial<NewGeofence> & { active?: boolean }): Promise<Geofence> {
    return this.call<Geofence>(() => axios.patch(`${this.base}/${id}`, { user_id: userId, ...changes }, { timeout: 8000 }));
  }

  async summary(userId: number, id: number): Promise<ZoneSummary> {
    return this.call<ZoneSummary>(() =>
      axios.get(`${this.base}/${id}/resumen`, { params: { user_id: userId }, timeout: 8000 }));
  }

  async remove(userId: number, id: number): Promise<void> {
    await this.call<unknown>(() => axios.delete(`${this.base}/${id}`, { params: { user_id: userId }, timeout: 8000 }));
  }

  // Convierte cualquier falla en un Error con mensaje legible
  private async call<T>(fn: () => Promise<{ data: ApiBody<T> }>): Promise<T> {
    try {
      const res = await fn();
      if (!res.data?.ok) throw new Error(res.data?.error || 'Respuesta inválida del servicio del mapa');
      return res.data.data as T;
    } catch (err) {
      const e = err as AxiosError<ApiBody<T>>;
      if (e.response?.data?.error) throw new Error(e.response.data.error);
      if (e.code === 'ECONNABORTED') throw new Error('El servicio del mapa tardó demasiado en responder.');
      if (e.isAxiosError && !e.response) {
        throw new Error('No se pudo conectar con el servicio del mapa. Revisa que map_server.py esté corriendo.');
      }
      throw err instanceof Error ? err : new Error('Error desconocido');
    }
  }

  // ---------- Geometría ----------

  // Ray casting: ¿el punto está dentro del polígono?
  static contains(points: LatLng[], lat: number, lng: number): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [yi, xi] = points[i];
      const [yj, xj] = points[j];
      if ((xi > lng) !== (xj > lng) && lat < ((yj - yi) * (lng - xi)) / (xj - xi) + yi) {
        inside = !inside;
      }
    }
    return inside;
  }

  // Área aproximada en m² (proyección local), para mostrarla en el panel
  static areaM2(points: LatLng[]): number {
    if (points.length < 3) return 0;
    const lat0 = (points.reduce((s, p) => s + p[0], 0) / points.length) * Math.PI / 180;
    const mPerDegLat = 111320;
    const mPerDegLng = 111320 * Math.cos(lat0);
    let a = 0;
    for (let i = 0; i < points.length; i++) {
      const [y1, x1] = points[i];
      const [y2, x2] = points[(i + 1) % points.length];
      a += (x1 * mPerDegLng) * (y2 * mPerDegLat) - (x2 * mPerDegLng) * (y1 * mPerDegLat);
    }
    return Math.abs(a) / 2;
  }

  static formatArea(m2: number): string {
    if (m2 < 10000) return `${Math.round(m2).toLocaleString('es-MX')} m²`;
    if (m2 < 1_000_000) return `${(m2 / 10000).toFixed(2)} ha`;
    return `${(m2 / 1_000_000).toFixed(2)} km²`;
  }
}
