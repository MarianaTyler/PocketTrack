// ============================================================
//  ExpenseService
//  Acceso a datos de gastos: un método por cada verbo HTTP del
//  endpoint expenses.php (GET, POST, PUT, PATCH, DELETE, HEAD,
//  OPTIONS). Usa la instancia de axios de ApiClientService, que
//  ya convierte cualquier falla en un ApiError con mensaje claro.
// ============================================================
import { Injectable } from '@angular/core';
import { AxiosInstance, AxiosResponse } from 'axios';
import { ApiClientService, ApiError } from './api-client.service';
import { ApiResponse, Expense, NewExpense } from '../models';

@Injectable({
  providedIn: 'root',
})
export class ExpenseService {

  constructor(private client: ApiClientService) {}

  private get api(): AxiosInstance {
    return this.client.http;
  }

  // Saca `data` de la envoltura { ok, data, message, error }.
  // Si la API respondió 2xx pero sin `data`, se trata como error.
  private unwrap<T>(res: AxiosResponse<ApiResponse<T>>): T {
    if (res.data?.data === undefined || res.data?.data === null) {
      throw new ApiError('La API respondió sin datos', res.status, false);
    }
    return res.data.data;
  }

  // GET -> lista de gastos de un usuario
  async getExpenses(userId: number): Promise<Expense[]> {
    const res = await this.api.get<ApiResponse<Expense[]>>('/expenses.php', {
      params: { user_id: userId },
    });
    return res.data.data ?? [];
  }

  // GET -> un solo gasto por id (null si no existe)
  async getExpense(id: number): Promise<Expense | null> {
    try {
      const res = await this.api.get<ApiResponse<Expense>>('/expenses.php', {
        params: { id },
      });
      return this.unwrap(res);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return null;
      throw err;
    }
  }

  // POST -> crear un gasto (la API responde 201 + el gasto creado)
  async createExpense(payload: NewExpense): Promise<Expense> {
    const res = await this.api.post<ApiResponse<Expense>>('/expenses.php', payload);
    return this.unwrap(res);
  }

  // PUT -> reemplazar por completo (hay que mandar TODOS los campos)
  async replaceExpense(id: number, payload: NewExpense): Promise<Expense> {
    const res = await this.api.put<ApiResponse<Expense>>('/expenses.php', payload, {
      params: { id },
    });
    return this.unwrap(res);
  }

  // PATCH -> actualizar SOLO algunos campos
  async updateExpense(id: number, changes: Partial<NewExpense>): Promise<Expense> {
    const res = await this.api.patch<ApiResponse<Expense>>('/expenses.php', changes, {
      params: { id },
    });
    return this.unwrap(res);
  }

  // DELETE -> borrar un gasto
  async deleteExpense(id: number): Promise<void> {
    await this.api.delete<ApiResponse<{ id: number }>>('/expenses.php', {
      params: { id },
    });
  }

  // HEAD -> saber si un gasto existe sin traer sus datos
  async expenseExists(id: number): Promise<boolean> {
    try {
      await this.api.head('/expenses.php', { params: { id } });
      return true; // 200 => existe
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) return false;
      throw err;
    }
  }

  // OPTIONS -> normalmente el navegador lo manda solo (preflight)
  // antes de un PATCH/PUT/DELETE. Se incluye de forma explícita solo
  // para demostrar el verbo; devuelve true si el servidor responde.
  async preflightOk(): Promise<boolean> {
    const res = await this.api.options('/expenses.php');
    return res.status === 200;
  }
}
