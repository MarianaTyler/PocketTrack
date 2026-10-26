// ============================================================
//  ApiClientService + ApiError
//
//  Punto ÚNICO por donde salen todas las peticiones a la API.
//  - Crea la instancia de axios con la URL base actual (dinámica),
//    cabeceras JSON y un tiempo límite.
//  - Un interceptor de RESPUESTA revisa cada resultado:
//      * 2xx con { ok: true }  -> pasa tal cual.
//      * 2xx con { ok: false } -> se convierte en error.
//      * 4xx / 5xx / sin red   -> se convierte en ApiError con un
//                                 mensaje claro para el usuario.
//  Así cada servicio (gastos, categorías, perfil) recibe siempre
//  el mismo tipo de error y la UI solo muestra `err.message`.
// ============================================================
import { Injectable } from '@angular/core';
import axios, { AxiosInstance, AxiosResponse } from 'axios';
import { ApiConfigService } from './api-config.service';
import { ApiResponse } from '../models';

// Error normalizado de la API
export class ApiError extends Error {
  constructor(
    message: string,
    /** Código HTTP (0 = no hubo respuesta del servidor) */
    public readonly status: number,
    /** true = falla de red / servidor apagado / timeout */
    public readonly isNetwork: boolean,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// Mensajes por defecto si la API no manda `error`
const STATUS_MESSAGES: Record<number, string> = {
  400: 'Solicitud inválida',
  401: 'No autorizado',
  404: 'El recurso no existe',
  405: 'Método no permitido',
  409: 'Conflicto con los datos (usuario o categoría inexistente)',
  422: 'Datos inválidos',
  500: 'Error interno del servidor',
};

// Convierte cualquier error (axios u otro) en ApiError
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;

  if (axios.isAxiosError(err)) {
    // Sin respuesta: servidor apagado, IP incorrecta, sin internet o timeout
    if (!err.response) {
      const msg = err.code === 'ECONNABORTED'
        ? 'El servidor tardó demasiado en responder'
        : 'No se pudo conectar con el servidor. Revisa tu conexión o la IP de la API';
      return new ApiError(msg, 0, true);
    }
    // Hubo respuesta con código de error: se usa el mensaje de la API
    const status = err.response.status;
    const body = err.response.data as ApiResponse | undefined;
    const msg = body?.error || STATUS_MESSAGES[status] || `Error ${status} en el servidor`;
    return new ApiError(msg, status, false);
  }

  return new ApiError((err as any)?.message || 'Ocurrió un error inesperado', -1, false);
}

@Injectable({ providedIn: 'root' })
export class ApiClientService {
  private readonly TIMEOUT_MS = 10000;

  constructor(private apiConfig: ApiConfigService) {}

  // Instancia nueva en cada uso: respeta la IP que el usuario
  // haya configurado en el login.
  get http(): AxiosInstance {
    const instance = axios.create({
      baseURL: this.apiConfig.getBaseUrl(),
      headers: { 'Content-Type': 'application/json' },
      timeout: this.TIMEOUT_MS,
    });

    instance.interceptors.response.use(
      (res: AxiosResponse) => {
        // Respuesta 2xx pero la API indica ok:false
        const body = res.data as ApiResponse | undefined;
        if (body && typeof body === 'object' && body.ok === false) {
          return Promise.reject(
            new ApiError(body.error || 'La API rechazó la solicitud', res.status, false),
          );
        }
        return res;
      },
      (err) => Promise.reject(toApiError(err)),
    );

    return instance;
  }
}
