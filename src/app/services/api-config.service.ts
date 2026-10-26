// ============================================================
//  ApiConfigService
//  Guarda y entrega la URL base de la API de forma DINÁMICA.
//  - Se guarda en localStorage (persiste al cerrar la app).
//  - Si no hay nada guardado, usa la del environment por defecto.
//  - El usuario puede escribir solo la IP (ej. 192.168.1.167) y
//    aquí se arma http://IP:8080/login-api; o una URL completa.
//
//  Nota: esta IP es la de la PC donde corre XAMPP/Apache (la API).
//  El puerto 3307 de MySQL NO va aquí: eso vive en db.php, del
//  lado del servidor; el celular solo habla con la API por HTTP.
// ============================================================
import { Injectable } from '@angular/core';
import { environment } from '../../environments/environment';

@Injectable({ providedIn: 'root' })
export class ApiConfigService {
  private readonly KEY = 'api_base_url';

  // URL base actual (guardada o, si no hay, la del environment)
  getBaseUrl(): string {
    const saved = localStorage.getItem(this.KEY);
    return saved && saved.trim() ? saved : environment.apiUrl;
  }

  // Guarda lo que escriba el usuario (IP sola o URL completa)
  setBaseUrl(value: string): void {
    const normalized = this.normalize(value);
    if (normalized) {
      localStorage.setItem(this.KEY, normalized);
    }
  }

  // Devuelve solo la IP/host, para mostrarla en el campo del login
  getHost(): string {
    const match = this.getBaseUrl().match(/^https?:\/\/([^:/]+)/);
    return match ? match[1] : '';
  }

  // Si el usuario escribe solo la IP -> http://IP:8080/login-api
  // Si escribe una URL completa (http://...) -> se respeta tal cual
  private normalize(value: string): string {
    const v = (value || '').trim().replace(/\/+$/, '');
    if (!v) return '';
    if (/^https?:\/\//i.test(v)) return v;
    return `http://${v}:8080/login-api`;
  }
}
