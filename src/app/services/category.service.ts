// ============================================================
//  CategoryService
//  Lectura de las categorías (solo GET). Sirve para llenar el
//  selector de categorías del formulario de gastos.
// ============================================================
import { Injectable } from '@angular/core';
import { ApiClientService } from './api-client.service';
import { ApiResponse, Category } from '../models';

@Injectable({
  providedIn: 'root',
})
export class CategoryService {

  constructor(private client: ApiClientService) {}

  // GET -> todas las categorías (globales, incluida "Personalizada")
  async getCategories(): Promise<Category[]> {
    const res = await this.client.http.get<ApiResponse<Category[]>>('/categories.php');
    return res.data.data ?? [];
  }
}
