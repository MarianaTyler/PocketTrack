import { Component, OnInit, ChangeDetectorRef, effect } from '@angular/core';
import { AlertController } from '@ionic/angular';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { ExpenseRepository } from '../services/expense.repository';
import { CategoryRepository } from '../services/category.repository';
import { UiFeedbackService } from '../services/ui-feedback.service';
import { SaveFeedbackService } from '../services/save-feedback.service';
import { LocationService, LocationError, GeoFix } from '../services/location.service';
import { ContextService } from '../services/context.service';
import { RulesService, UNUSUAL_AMOUNT } from '../services/rules.service';
import { GeofenceService, ZoneSummary, FrequentExpense } from '../services/geofence.service';
import { Category, NewExpense, PaymentMethod } from '../models';
import { addIcons } from 'ionicons';
import { localDate } from '../utils/date';
import { locateOutline, locationOutline, refreshOutline, warningOutline, flashOutline, cloudOfflineOutline } from 'ionicons/icons';

@Component({
  selector: 'app-tab3',
  templateUrl: 'tab3.page.html',
  styleUrls: ['tab3.page.scss', 'tab3-rules.scss'],
  standalone: false,
})
export class Tab3Page implements OnInit {

  categories: Category[] = [];

  form = {
    description: '',
    amount: null as number | null,
    category_id: null as number | null,
    payment_method: 'efectivo' as PaymentMethod,
    date: this.today(),
    note: '',
  };

  saving = false;
  message = '';

  // ---- Geolocalización del gasto ----
  useLocation = true;                       // interruptor "Guardar ubicación"
  locState: 'idle' | 'locating' | 'ok' | 'error' = 'idle';
  fix: GeoFix | null = null;                // última lectura
  locError: LocationError | null = null;    // por qué no se pudo

  // ---- Reglas de contexto ----
  zoneSummary: ZoneSummary | null = null;   // R1: datos de la zona actual
  zoneSummaryError = '';
  private summaryForId: number | null = null;
  messageType: 'success' | 'error' | '' = '';

  constructor(
    private auth: AuthService,
    private router: Router,
    private expenseRepo: ExpenseRepository,
    private categoryRepo: CategoryRepository,
    private ui: UiFeedbackService,
    private saveFeedback: SaveFeedbackService,
    private cdr: ChangeDetectorRef,
    private location: LocationService,
    readonly context: ContextService,
    readonly rules: RulesService,
    private geofences: GeofenceService,
    private alertCtrl: AlertController,
  ) {
    addIcons({ locateOutline, locationOutline, refreshOutline, warningOutline, flashOutline, cloudOfflineOutline });

    // R1: cuando la regla se activa (o cambias de zona), se trae el resumen de esa zona
    effect(() => {
      const ctx = this.context.context();
      const zoneId = this.rules.isActive('R1') && ctx.zone.kind === 'inside' ? ctx.zone.fences[0].id : null;
      if (zoneId !== this.summaryForId) {
        this.summaryForId = zoneId;
        void this.loadZoneSummary(zoneId);
      }
    });
  }

  // R1: total del mes y gastos frecuentes dentro de la zona (viene del servidor)
  private async loadZoneSummary(zoneId: number | null): Promise<void> {
    this.zoneSummary = null;
    this.zoneSummaryError = '';
    const userId = this.auth.getUser()?.id;
    if (zoneId == null || !userId) { this.cdr.detectChanges(); return; }
    try {
      const data = await this.geofences.summary(userId, zoneId);
      if (this.summaryForId === zoneId) this.zoneSummary = data;
    } catch (err) {
      this.zoneSummaryError = (err as Error).message;
    }
    this.cdr.detectChanges();
  }

  // R1: un toque llena el formulario con un gasto frecuente de la zona
  useFrequent(f: FrequentExpense): void {
    this.form.description = f.description;
    this.form.amount = f.amount;
    this.form.category_id = f.category_id;
    this.form.payment_method = f.payment_method;
    this.form.date = this.today();
    this.message = `Formulario llenado con "${f.description}". Revisa y toca Guardar.`;
    this.messageType = 'success';
    this.cdr.detectChanges();
  }

  monthName(ym: string): string {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('es-MX', { month: 'long' });
  }

  // R4: pide confirmar un gasto alto de noche fuera de tus zonas
  private async confirmUnusual(amount: number): Promise<boolean> {
    if (!this.rules.isActive('R4') || amount <= UNUSUAL_AMOUNT) return true;
    const ctx = this.context.context();
    const hh = String(ctx.hour).padStart(2, '0');
    const mm = String(ctx.minute).padStart(2, '0');
    const alert = await this.alertCtrl.create({
      header: 'Gasto inusual',
      message: `Son las ${hh}:${mm} y estás fuera de tus zonas. ¿Confirmas guardar un gasto de $${amount.toFixed(2)}?`,
      buttons: [
        { text: 'Revisar', role: 'cancel' },
        { text: 'Sí, guardar', role: 'confirm' },
      ],
      backdropDismiss: false,
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'confirm';
  }

  // Al entrar a la pestaña: si YA hay permiso, se lee la ubicación sin
  // preguntar nada. Si no, se espera a que la persona toque
  // "Usar mi ubicación" (el permiso se pide en contexto, no al abrir).
  async ionViewWillEnter(): Promise<void> {
    void this.context.refreshFences();   // zona actualizada para las reglas
    if (!this.useLocation || this.locState === 'locating') return;
    const perm = await this.location.checkPermission();
    if (perm === 'granted' || perm === 'approximate') {
      await this.locate();
    } else if (perm === 'disabled') {
      this.locState = 'error';
      this.locError = new LocationError('disabled',
        'La ubicación del teléfono está apagada. Actívala para guardar dónde hiciste el gasto.');
      this.cdr.detectChanges();
    }
  }

  // Obtiene la latitud y longitud actuales (pide permiso si hace falta)
  async locate(): Promise<void> {
    this.locState = 'locating';
    this.locError = null;
    this.cdr.detectChanges();
    try {
      this.fix = await this.location.getCurrentPosition();
      this.locState = 'ok';
    } catch (err) {
      this.fix = null;
      this.locError = err instanceof LocationError
        ? err
        : new LocationError('unavailable', 'No se pudo obtener tu ubicación.');
      this.locState = 'error';
    } finally {
      this.cdr.detectChanges();
    }
  }

  onToggleLocation(): void {
    if (this.useLocation && this.locState !== 'ok') void this.locate();
    this.cdr.detectChanges();
  }

  // Texto "hace X s" para la hora de la lectura
  fixAge(): string {
    if (!this.fix) return '';
    const s = Math.max(0, Math.round((Date.now() - this.fix.timestamp) / 1000));
    return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
  }

  async ngOnInit(): Promise<void> {
    try {
      this.categories = await this.categoryRepo.list();
    } catch {
      this.message = 'No se pudieron cargar las categorías';
      this.messageType = 'error';
    } finally {
      this.cdr.detectChanges();
    }
  }

  private today(): string {
    return localDate(); // fecha del teléfono, no UTC
  }

  async save(): Promise<void> {
    this.message = '';
    this.messageType = '';

    const userId = this.auth.getUser()?.id;
    if (!userId) {
      this.message = 'Sesión no válida, vuelve a iniciar sesión';
      this.messageType = 'error';
      return;
    }

    const amount = Number(this.form.amount);
    if (!this.form.description.trim() || !amount || amount <= 0 || !this.form.category_id) {
      this.message = 'Completa descripción, monto y categoría';
      this.messageType = 'error';
      return;
    }

    // Regla R4 (noche + fuera de tus zonas + monto alto)
    if (!(await this.confirmUnusual(amount))) {
      this.message = 'Gasto no guardado: revisa el monto antes de confirmarlo.';
      this.messageType = 'error';
      this.cdr.detectChanges();
      return;
    }

    const payload: NewExpense = {
      user_id: userId,
      category_id: this.form.category_id,
      description: this.form.description.trim(),
      amount,
      payment_method: this.form.payment_method,
      date: this.form.date,
      note: this.form.note.trim() || null,
      // Coordenadas solo si el interruptor está activo y hay lectura
      latitude: this.useLocation && this.fix ? Number(this.fix.latitude.toFixed(6)) : null,
      longitude: this.useLocation && this.fix ? Number(this.fix.longitude.toFixed(6)) : null,
    };
    const withLocation = payload.latitude != null;

    this.saving = true;
    this.cdr.detectChanges();

    try {
      // POST /expenses.php  con loading en pantalla
      // (guarda local + envía a la API; si no hay red, queda en cola)
      const sync = await this.ui.withLoading('Guardando gasto...', () =>
        this.expenseRepo.add(payload),
      );

      if (sync.errors.length) {
        // La API rechazó el gasto (422 / 409 / 500): se muestra su mensaje
        this.message = sync.errors.join(' · ');
        this.messageType = 'error';
        await this.ui.error(this.message);
      } else {
        this.message = (sync.offline || sync.pending > 0
          ? 'Sin conexión: el gasto se enviará al reconectar'
          : 'Gasto guardado en el servidor ✅')
          + (withLocation ? ' · con ubicación 📍' : ' · sin ubicación');
        this.messageType = 'success';
        // Sonido de caja registradora + vibración ligera (no se espera)
        void this.saveFeedback.playSaved();
        await this.ui.report(sync, 'Gasto guardado');
        this.resetForm();
      }
    } catch (err: any) {
      this.message = 'No se pudo guardar el gasto';
      this.messageType = 'error';
    } finally {
      this.saving = false;
      this.cdr.detectChanges();
    }
  }

  private resetForm(): void {
    this.form = {
      description: '',
      amount: null,
      category_id: null,
      payment_method: 'efectivo',
      date: this.today(),
      note: '',
    };
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
