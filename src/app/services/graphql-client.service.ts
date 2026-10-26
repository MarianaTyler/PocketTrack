// ============================================================
//  GraphqlClientService
//  Cliente mínimo de GraphQL sobre axios (sin Apollo).
//
//  URL del endpoint (en este orden):
//    1. La guardada en localStorage ('graphql_url'), si existe.
//    2. http://<IP configurada en el login>:4000/graphql
//       (misma PC donde corre XAMPP; Node escucha en el puerto 4000).
//    3. environment.graphqlUrl
//
//  Errores: todo se convierte en ApiError (el mismo tipo que usa el
//  resto de la app), así la UI siempre muestra `err.message`.
//    - isNetwork = true  -> no hubo respuesta (sin red / servidor apagado)
//    - isNetwork = false -> el servidor respondió con un error
// ============================================================
import { Injectable } from '@angular/core';
import axios from 'axios';
import { ApiConfigService } from './api-config.service';
import { ApiError } from './api-client.service';
import { environment } from '../../environments/environment';

interface GraphqlResponse<T> {
  data?: T | null;
  errors?: { message: string; extensions?: { code?: string } }[];
}

const CODE_TO_STATUS: Record<string, number> = {
  BAD_USER_INPUT: 422,
  NOT_FOUND: 404,
  CONFLICT: 409,
  DB_UNAVAILABLE: 503,
  INTERNAL: 500,
};

@Injectable({ providedIn: 'root' })
export class GraphqlClientService {
  private readonly KEY = 'graphql_url';
  private readonly TIMEOUT_MS = 10000;

  constructor(private apiConfig: ApiConfigService) {}

  get url(): string {
    const saved = localStorage.getItem(this.KEY);
    if (saved?.trim()) return saved.trim();
    const host = this.apiConfig.getHost();
    if (host) return `http://${host}:4000/graphql`;
    return environment.graphqlUrl;
  }

  // Permite fijar otra URL (p. ej. desde Perfil). Vacío = volver a la automática.
  setUrl(value: string): void {
    if (value?.trim()) localStorage.setItem(this.KEY, value.trim());
    else localStorage.removeItem(this.KEY);
  }

  async request<T>(query: string, variables?: Record<string, unknown>, timeoutMs = this.TIMEOUT_MS): Promise<T> {
    let body: GraphqlResponse<T>;
    try {
      const res = await axios.post<GraphqlResponse<T>>(
        this.url,
        { query, variables },
        { headers: { 'Content-Type': 'application/json' }, timeout: timeoutMs },
      );
      body = res.data;
    } catch (err) {
      if (axios.isAxiosError(err)) {
        if (!err.response) {
          const msg = err.code === 'ECONNABORTED'
            ? 'El servidor GraphQL tardó demasiado en responder'
            : 'No se pudo conectar con el servidor GraphQL';
          throw new ApiError(msg, 0, true);
        }
        // GraphQL suele responder 200 incluso con errores, pero por si acaso
        body = err.response.data as GraphqlResponse<T>;
        if (!body?.errors?.length) {
          throw new ApiError(`Error ${err.response.status} en el servidor GraphQL`, err.response.status, false);
        }
      } else {
        throw new ApiError((err as Error)?.message || 'Error inesperado', -1, false);
      }
    }

    if (body?.errors?.length) {
      const first = body.errors[0];
      const code = first.extensions?.code ?? 'INTERNAL';
      throw new ApiError(first.message, CODE_TO_STATUS[code] ?? 400, false);
    }
    if (body?.data == null) {
      throw new ApiError('El servidor GraphQL respondió sin datos', 500, false);
    }
    return body.data;
  }
}
