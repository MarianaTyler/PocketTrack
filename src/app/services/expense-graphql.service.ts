// ============================================================
//  ExpenseGraphqlService
//  Queries y mutations del endpoint GraphQL de `expenses`.
// ============================================================
import { Injectable } from '@angular/core';
import { GraphqlClientService } from './graphql-client.service';
import { Expense, NewExpense } from '../models';

const FIELDS = 'id user_id category_id description amount note payment_method date created_at';

export type SyncOpType = 'CREATE' | 'UPDATE' | 'DELETE';

export interface SyncOpInput {
  client_ref: string;
  op: SyncOpType;
  id?: number;
  create?: NewExpense;
  changes?: Partial<NewExpense>;
}

export interface SyncResult {
  client_ref: string;
  ok: boolean;
  error: string | null;
  code: string | null;
  expense: Expense | null;
}

export interface ExpensePageResult {
  items: Expense[];
  totalAmount: number;
  pageInfo: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasNextPage: boolean;
    hasPreviousPage: boolean;
  };
}

@Injectable({ providedIn: 'root' })
export class ExpenseGraphqlService {
  constructor(private gql: GraphqlClientService) {}

  // ¿Responde el servidor y su base de datos? (timeout corto: es un ping)
  async health(): Promise<{ ok: boolean; db: boolean }> {
    const r = await this.gql.request<{ health: { ok: boolean; db: boolean } }>(
      '{ health { ok db } }', undefined, 4000,
    );
    return r.health;
  }

  // Todos los gastos del usuario -> primera carga / refresco de SQLite
  async snapshot(userId: number): Promise<Expense[]> {
    const r = await this.gql.request<{ expensesSnapshot: Expense[] }>(
      `query($u:Int!){ expensesSnapshot(user_id:$u){ ${FIELDS} } }`,
      { u: userId },
      20000,
    );
    return r.expensesSnapshot;
  }

  // Paginación del lado del servidor (disponible si se quiere consultar sin SQLite)
  async page(userId: number, page: number, pageSize: number, search?: string): Promise<ExpensePageResult> {
    const r = await this.gql.request<{ expenses: ExpensePageResult }>(
      `query($u:Int,$p:Int,$s:Int,$f:ExpenseFilter){
         expenses(user_id:$u, page:$p, pageSize:$s, filter:$f){
           items{ ${FIELDS} } totalAmount
           pageInfo{ page pageSize total totalPages hasNextPage hasPreviousPage }
         }
       }`,
      { u: userId, p: page, s: pageSize, f: search ? { search } : null },
    );
    return r.expenses;
  }

  // Envía en lote los cambios hechos offline
  async sync(ops: SyncOpInput[]): Promise<SyncResult[]> {
    const r = await this.gql.request<{ syncExpenses: SyncResult[] }>(
      `mutation($ops:[SyncOpInput!]!){
         syncExpenses(ops:$ops){ client_ref ok error code expense{ ${FIELDS} } }
       }`,
      { ops },
      30000,
    );
    return r.syncExpenses;
  }
}
