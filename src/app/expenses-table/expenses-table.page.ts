// ============================================================
//  ExpensesTablePage
//  Tabla paginada de gastos leída SIEMPRE de SQLite (offline-first).
//  Alta / edición / borrado funcionan con y sin conexión; los cambios
//  se sincronizan con MySQL a través del endpoint GraphQL.
// ============================================================
import { Component, computed, effect, OnDestroy, signal } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline, createOutline, trashOutline, chevronBackOutline, chevronForwardOutline,
  playSkipBackOutline, playSkipForwardOutline, searchOutline, closeOutline, timeOutline,
} from 'ionicons/icons';
import { AuthService } from '../services/auth.service';
import { CategoryRepository } from '../services/category.repository';
import { ExpenseSqliteRepository, LocalPage, SqliteSyncReport } from '../services/expense-sqlite.repository';
import { UiFeedbackService } from '../services/ui-feedback.service';
import { Category, Expense, PaymentMethod } from '../models';
import { localDate } from '../utils/date';

type Row = LocalPage['items'][number];

@Component({
  selector: 'app-expenses-table',
  templateUrl: 'expenses-table.page.html',
  styleUrls: ['expenses-table.page.scss'],
  standalone: false,
})
export class ExpensesTablePage implements OnDestroy {
  readonly pageSizes = [10, 20, 50];
  readonly methods: PaymentMethod[] = ['efectivo', 'tarjeta', 'transferencia', 'otro'];

  // ---- Estado de la tabla ----
  readonly page = signal(1);
  readonly pageSize = signal(10);
  readonly search = signal('');
  readonly data = signal<LocalPage | null>(null);
  readonly loading = signal(true);
  readonly initError = signal<string | null>(null);
  readonly categories = signal<Category[]>([]);

  readonly rangeText = computed(() => {
    const d = this.data();
    if (!d || d.total === 0) return 'Sin registros';
    const from = (d.page - 1) * d.pageSize + 1;
    const to = Math.min(d.page * d.pageSize, d.total);
    return `${from}–${to} de ${d.total}`;
  });

  // Números de página con "…" (p. ej. 1 … 4 5 6 … 29)
  readonly pageButtons = computed<(number | '…')[]>(() => {
    const d = this.data();
    if (!d) return [];
    const { page, totalPages: n } = d;
    const set = new Set([1, n, page - 1, page, page + 1].filter((p) => p >= 1 && p <= n));
    const sorted = [...set].sort((a, b) => a - b);
    const out: (number | '…')[] = [];
    sorted.forEach((p, i) => {
      if (i > 0 && p - (sorted[i - 1] as number) > 1) out.push('…');
      out.push(p);
    });
    return out;
  });

  // ---- Modal alta/edición ----
  readonly formOpen = signal(false);
  readonly saving = signal(false);
  readonly formError = signal('');
  form = this.emptyForm();

  private userId: number | null = null;
  private catMap = new Map<number, string>();
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private loadSeq = 0;

  constructor(
    private auth: AuthService,
    public repo: ExpenseSqliteRepository,
    private categoryRepo: CategoryRepository,
    private alertCtrl: AlertController,
    private ui: UiFeedbackService,
  ) {
    addIcons({
      addOutline, createOutline, trashOutline, chevronBackOutline, chevronForwardOutline,
      playSkipBackOutline, playSkipForwardOutline, searchOutline, closeOutline, timeOutline,
    });

    // Recarga la página actual cuando cambian los datos locales
    // (guardado, sincronización) o la paginación/búsqueda.
    effect(() => {
      this.repo.version();
      this.page();
      this.pageSize();
      this.search();
      if (this.userId != null) void this.reload();
    });
  }

  // ---------- Ciclo de vida (Ionic) ----------
  async ionViewWillEnter(): Promise<void> {
    const id = Number(this.auth.getUser()?.id);
    if (!id) {
      this.initError.set('No hay sesión activa');
      this.loading.set(false);
      return;
    }
    this.userId = id;
    void this.loadCategories();

    try {
      this.loading.set(true);
      await this.repo.ensureLoaded(id);     // primera carga en SQLite
      this.initError.set(null);
      await this.reload();
      this.repo.startMonitoring(id);       // ping al servidor + auto-sync
    } catch (err) {
      console.error(err);
      this.initError.set('No se pudo abrir la base de datos local (SQLite)');
      this.loading.set(false);
    }
  }

  ionViewWillLeave(): void {
    this.repo.stopMonitoring();
  }

  ngOnDestroy(): void {
    this.repo.stopMonitoring();
  }

  private async loadCategories(): Promise<void> {
    const cats = await this.categoryRepo.list();
    this.categories.set(cats);
    this.catMap = new Map(cats.map((c) => [c.id, c.name]));
  }

  private async reload(): Promise<void> {
    if (this.userId == null) return;
    const seq = ++this.loadSeq;   // ignora respuestas viejas
    const d = await this.repo.page(this.userId, this.page(), this.pageSize(), this.search());
    if (seq !== this.loadSeq) return;
    this.data.set(d);
    if (d.page !== this.page()) this.page.set(d.page); // p. ej. al borrar el último de la página
    this.loading.set(false);
  }

  // ---------- Paginación / búsqueda ----------
  goTo(p: number | '…'): void {
    if (p === '…') return;
    const max = this.data()?.totalPages ?? 1;
    this.page.set(Math.min(Math.max(p, 1), max));
  }

  setPageSize(size: number): void {
    this.pageSize.set(Number(size));
    this.page.set(1);
  }

  onSearch(value: string | null | undefined): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.search.set((value ?? '').toString());
      this.page.set(1);
    }, 250);
  }

  categoryName(id: number): string {
    return this.catMap.get(id) ?? `#${id}`;
  }

  trackRow = (_: number, r: Row) => r.id;

  // ---------- Sincronización manual ----------
  async syncNow(): Promise<void> {
    if (this.userId == null) return;
    this.report(await this.repo.sync(this.userId));
  }

  private report(r: SqliteSyncReport): void {
    if (r.errors.length) void this.ui.error(r.errors.join(' · '));
    else if (r.offline && r.pending) void this.ui.info(`${r.pending} cambio(s) guardados en el dispositivo; se enviarán al reconectar`);
    else if (r.synced) void this.ui.success(`${r.synced} cambio(s) sincronizados con MySQL`);
  }

  // ---------- Alta / edición ----------
  private emptyForm() {
    return {
      id: null as number | null,
      description: '',
      amount: null as number | null,
      category_id: null as number | null,
      payment_method: 'efectivo' as PaymentMethod,
      date: localDate(), // YYYY-MM-DD local (utils/date.ts)
      note: '',
    };
  }

  openNew(): void {
    this.form = this.emptyForm();
    this.formError.set('');
    this.formOpen.set(true);
  }

  openEdit(e: Expense): void {
    this.form = {
      id: e.id,
      description: e.description,
      amount: e.amount,
      category_id: e.category_id,
      payment_method: e.payment_method,
      date: e.date,
      note: e.note ?? '',
    };
    this.formError.set('');
    this.formOpen.set(true);
  }

  async save(): Promise<void> {
    const f = this.form;
    const amount = Number(f.amount);
    if (!f.description.trim()) { this.formError.set('Escribe una descripción'); return; }
    if (!amount || amount <= 0) { this.formError.set('El monto debe ser mayor a 0'); return; }
    if (!f.category_id) { this.formError.set('Elige una categoría'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) { this.formError.set('Fecha inválida'); return; }
    if (this.userId == null) return;

    const data = {
      category_id: Number(f.category_id),
      description: f.description.trim(),
      amount: Math.round(amount * 100) / 100,
      payment_method: f.payment_method,
      date: f.date,
      note: f.note.trim() || null,
    };

    this.saving.set(true);
    try {
      if (f.id == null) {
        await this.repo.add({ ...data, user_id: this.userId });
        this.page.set(1); // lo nuevo aparece arriba (orden por fecha)
      } else {
        await this.repo.update(f.id, this.userId, data);
      }
      this.formOpen.set(false);
      void this.ui.success(this.repo.serverStatus() === 'ok' ? 'Guardado' : 'Guardado en el dispositivo');
    } catch (err) {
      console.error(err);
      this.formError.set('No se pudo guardar en SQLite');
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- Borrado ----------
  async confirmDelete(e: Expense): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Eliminar gasto',
      message: `¿Eliminar "${e.description}"?`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        {
          text: 'Eliminar',
          role: 'destructive',
          handler: () => {
            if (this.userId != null) void this.repo.remove(e.id, this.userId);
          },
        },
      ],
    });
    await alert.present();
  }

  async refresh(ev: CustomEvent): Promise<void> {
    await this.syncNow();
    (ev.target as HTMLIonRefresherElement).complete();
  }
}
