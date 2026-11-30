// ============================================================
//  MapConfigService
//  URL del servicio de mapas en Python (leafmap, carpeta geo-map/).
//
//  En este orden:
//    1. La guardada en localStorage ('map_url'), si existe.
//    2. http://<IP configurada en el login>:8000
//       (misma PC donde corre XAMPP; Python escucha en el 8000).
//    3. environment.mapUrl
// ============================================================
import { Injectable } from '@angular/core';
import { ApiConfigService } from './api-config.service';
import { environment } from '../../environments/environment';

export interface MapQuery {
  userId: number;
  lat?: number | null;
  lng?: number | null;
  radius: number;   // metros
}

@Injectable({ providedIn: 'root' })
export class MapConfigService {
  private readonly KEY = 'map_url';

  constructor(private apiConfig: ApiConfigService) {}

  get baseUrl(): string {
    const saved = localStorage.getItem(this.KEY);
    if (saved?.trim()) return saved.trim().replace(/\/+$/, '');
    const host = this.apiConfig.getHost();
    if (host) return `http://${host}:8000`;
    return environment.mapUrl;
  }

  // URL de la página del mapa que se carga en el <iframe>
  mapUrl(q: MapQuery): string {
    const params = new URLSearchParams({ user_id: String(q.userId), radio: String(q.radius) });
    if (q.lat != null && q.lng != null) {
      params.set('lat', q.lat.toFixed(6));
      params.set('lng', q.lng.toFixed(6));
    }
    // t= evita que el WebView muestre una versión en caché
    params.set('t', String(Date.now()));
    return `${this.baseUrl}/mapa?${params.toString()}`;
  }

  // ¿Responde el servicio de Python? (y su conexión a MySQL)
  async health(timeoutMs = 5000): Promise<'ok' | 'db-down' | 'down'> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/salud`, { signal: ctrl.signal, cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      return body?.db ? 'ok' : 'db-down';
    } catch {
      return 'down';
    } finally {
      clearTimeout(timer);
    }
  }
}
