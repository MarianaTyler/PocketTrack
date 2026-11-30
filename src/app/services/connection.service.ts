// ============================================================
//  ConnectionService
//  Detecta el estado de conexión de forma CONFIABLE en el celular
//  usando el plugin @capacitor/network (los eventos online/offline
//  del navegador no son confiables dentro del WebView de Android).
//  En navegador (ionic serve) cae a navigator.onLine como respaldo.
//
//  Estados del aviso:
//    'online'  -> conectado (no se muestra nada)
//    'offline' -> sin conexión (aviso rojo, persiste)
//    'back'    -> acaba de reconectar (aviso verde, ~3s y se va)
//
//  onReconnect(): permite que otras partes de la app (p. ej. la
//  sincronización) reaccionen en el momento en que vuelve la red.
// ============================================================
import { Injectable, signal } from '@angular/core';
import { Network, ConnectionType } from '@capacitor/network';

export type ConnStatus = 'online' | 'offline' | 'back';

@Injectable({ providedIn: 'root' })
export class ConnectionService {
  // signal: en modo zoneless, la vista se actualiza sola al cambiarlo
  readonly status = signal<ConnStatus>('online');
  // Tipo de conexión: 'wifi' | 'cellular' | 'none' | 'unknown'
  // (lo usan las reglas de contexto, p. ej. ahorro de datos)
  readonly type = signal<ConnectionType>('unknown');

  // Estado actual (lo usa el repositorio para decidir si sincroniza)
  private connected = true;
  private backTimer: ReturnType<typeof setTimeout> | null = null;

  // Funciones a ejecutar cuando se recupera la conexión
  private reconnectHandlers = new Set<() => void>();

  constructor() {
    void this.init();
  }

  private async init(): Promise<void> {
    try {
      const s = await Network.getStatus();
      this.connected = s.connected;
      this.type.set(s.connected ? s.connectionType : 'none');
      this.status.set(s.connected ? 'online' : 'offline');

      // Escucha los cambios de red (confiable en Android/iOS y web)
      Network.addListener('networkStatusChange', (st) => {
        // El tipo puede cambiar sin perder la conexión (Wi-Fi -> datos)
        this.type.set(st.connected ? st.connectionType : 'none');
        if (st.connected) {
          // Si ya estaba conectado (solo cambió de Wi-Fi a datos), no se
          // muestra "De vuelta en línea"
          if (!this.connected) this.goBackOnline();
        } else {
          this.goOffline();
        }
      });
    } catch {
      // Respaldo para navegador si el plugin no estuviera disponible
      this.connected = navigator.onLine;
      this.status.set(navigator.onLine ? 'online' : 'offline');
      this.type.set(navigator.onLine ? 'unknown' : 'none');
      window.addEventListener('offline', () => this.goOffline());
      window.addEventListener('online', () => { this.type.set('unknown'); this.goBackOnline(); });
    }
  }

  // Registra una función que se ejecuta al recuperar la conexión.
  // Devuelve otra función para darse de baja (ngOnDestroy).
  onReconnect(handler: () => void): () => void {
    this.reconnectHandlers.add(handler);
    return () => this.reconnectHandlers.delete(handler);
  }

  // Lo consulta el repositorio (sincrónico, valor cacheado)
  isOnline(): boolean {
    return this.connected;
  }

  private goOffline(): void {
    this.connected = false;
    this.type.set('none');
    if (this.backTimer) {
      clearTimeout(this.backTimer);
      this.backTimer = null;
    }
    this.status.set('offline');
  }

  private goBackOnline(): void {
    const wasOffline = !this.connected;
    this.connected = true;
    this.status.set('back'); // aviso verde "De vuelta en línea"
    if (this.backTimer) clearTimeout(this.backTimer);
    this.backTimer = setTimeout(() => this.status.set('online'), 3000); // luego se oculta

    // Recuperación: avisa a quien esté escuchando (sincronización, vistas)
    if (wasOffline) {
      this.reconnectHandlers.forEach((h) => h());
    }
  }
}
