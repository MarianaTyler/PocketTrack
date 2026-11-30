// ============================================================
//  MapPage (pestaña "Mapa")
//
//  1. Mi ubicación: pide permiso, obtiene latitud/longitud y las
//     muestra con su precisión. Indica si estás dentro de una geocerca.
//  2. Cerca de ti (funcionalidad basada en ubicación): cuántos gastos
//     y cuánto dinero hay dentro del radio elegido. Funciona sin red.
//  3. Mapa de gastos: página generada con leafmap por el servicio
//     de Python (geo-map/map_server.py), cargada en un <iframe>.
//  4. Geocercas: el usuario toca el mapa para crear nodos conectados,
//     cierra la valla perimetral, le da etiqueta y color, y la activa
//     o desactiva para verla u ocultarla sobre el mapa.
//
//  La app y el mapa (iframe) se comunican con postMessage:
//    app -> mapa: draw-start, draw-undo, draw-color, draw-stop,
//                 geofence-visible, geofence-focus
//    mapa -> app: pt-map-ready, pt-draw-nodes
// ============================================================
import { Component, ChangeDetectorRef, ElementRef, ViewChild, effect } from '@angular/core';
import { Router } from '@angular/router';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { AlertController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  locateOutline, locationOutline, refreshOutline, warningOutline, mapOutline, cloudOfflineOutline,
  shapesOutline, addOutline, arrowUndoOutline, closeOutline, checkmarkOutline, createOutline,
  trashOutline, scanOutline, enterOutline, cellularOutline,
} from 'ionicons/icons';

import { AuthService } from '../services/auth.service';
import { ExpenseRepository } from '../services/expense.repository';
import { CategoryRepository } from '../services/category.repository';
import { ConnectionService } from '../services/connection.service';
import { LocationService, LocationError, GeoFix } from '../services/location.service';
import { MapConfigService } from '../services/map-config.service';
import {
  GeofenceService, Geofence, LatLng, GEOFENCE_COLORS, GEOFENCE_MIN_NODES,
} from '../services/geofence.service';
import { ContextService } from '../services/context.service';
import { RulesService } from '../services/rules.service';
import { Expense } from '../models';

interface NearbyItem {
  expense: Expense;
  distance: number;      // metros
  category: string;
}

type MapState = 'idle' | 'checking' | 'loading' | 'ready' | 'offline' | 'down' | 'db-down' | 'data-saver';

interface GeofencePanel {
  mode: 'create' | 'edit';
  editId: number | null;
  name: string;
  color: string;
  saving: boolean;
  error: string;
}

@Component({
  selector: 'app-map',
  templateUrl: 'map.page.html',
  styleUrls: ['map.page.scss', 'map-geofences.scss'],
  standalone: false,
})
export class MapPage {
  @ViewChild('mapFrame') mapFrame?: ElementRef<HTMLIFrameElement>;
  @ViewChild('mapCard', { read: ElementRef }) mapCard?: ElementRef<HTMLElement>;

  // ---- Ubicación ----
  locState: 'idle' | 'locating' | 'ok' | 'error' = 'idle';
  fix: GeoFix | null = null;
  locError: LocationError | null = null;

  // ---- Cerca de ti ----
  readonly radii = [500, 1000, 5000];
  radius = 1000;
  expenses: Expense[] = [];
  withLocationCount = 0;
  nearby: NearbyItem[] = [];
  nearbyTotal = 0;
  private categoryNames = new Map<number, string>();

  // ---- Mapa (leafmap) ----
  mapState: MapState = 'idle';
  mapSrc: SafeResourceUrl | null = null;
  mapUrlText = '';
  mapReady = false;           // el iframe avisó que ya puede recibir mensajes
  dataApproved = false;       // R3: la persona aceptó cargar el mapa con datos móviles
  gfFromCache = false;        // R2: la lista viene de la copia del teléfono (solo lectura)
  private entered = false;

  // ---- Geocercas ----
  readonly colors = GEOFENCE_COLORS;
  readonly minNodes = GEOFENCE_MIN_NODES;
  geofences: Geofence[] = [];
  gfState: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  gfError = '';
  gfMessage = '';
  drawing = false;            // modo "toca el mapa para agregar nodos"
  draftNodes: LatLng[] = [];  // nodos que el mapa reporta mientras se dibuja
  panelOpen = false;          // panel de etiqueta y color
  panel: GeofencePanel = this.emptyPanel();
  insideNames: string[] = []; // geocercas activas que contienen mi ubicación

  private readonly onMessage = (ev: MessageEvent) => this.handleMapMessage(ev);

  constructor(
    private auth: AuthService,
    private router: Router,
    private expenseRepo: ExpenseRepository,
    private categoryRepo: CategoryRepository,
    private connection: ConnectionService,
    private location: LocationService,
    private mapConfig: MapConfigService,
    private geofenceService: GeofenceService,
    private alertCtrl: AlertController,
    private sanitizer: DomSanitizer,
    private cdr: ChangeDetectorRef,
    readonly context: ContextService,
    readonly rules: RulesService,
  ) {
    // Reglas R2 y R3: cuando cambia la conexión, el mapa se adapta solo
    let prev = '';
    effect(() => {
      const r2 = this.rules.isActive('R2');
      const r3 = this.rules.isActive('R3');
      const key = `${r2}-${r3}`;
      if (key === prev) return;
      prev = key;
      if (!this.entered) return;
      if (r2) {
        // R2: sin conexión -> se quita el mapa y la lista pasa a la copia local
        if (this.drawing) this.cancelDrawing(false);
        this.mapSrc = null;
        this.mapReady = false;
        this.mapState = 'offline';
        void this.loadGeofences();
      } else {
        // Volvió la red (o cambió entre Wi-Fi y datos): se reevalúa R3
        void this.refreshMap();
        if (this.gfFromCache) void this.loadGeofences();
      }
      this.cdr.detectChanges();
    });
    addIcons({
      locateOutline, locationOutline, refreshOutline, warningOutline, mapOutline, cloudOfflineOutline,
      shapesOutline, addOutline, arrowUndoOutline, closeOutline, checkmarkOutline, createOutline,
      trashOutline, scanOutline, enterOutline, cellularOutline,
    });
  }

  async ionViewWillEnter(): Promise<void> {
    this.entered = true;
    window.addEventListener('message', this.onMessage);
    await this.loadExpenses();

    // Si ya hay permiso se ubica solo; si no, espera al botón
    const perm = await this.location.checkPermission();
    if (perm === 'granted' || perm === 'approximate') {
      await this.locate(false);
    } else if (perm === 'disabled') {
      this.setLocError(new LocationError('disabled',
        'La ubicación del teléfono está apagada. Actívala para ver tu posición y los gastos cercanos.'));
    }
    await Promise.all([this.refreshMap(), this.loadGeofences()]);
  }

  ionViewWillLeave(): void {
    this.entered = false;
    window.removeEventListener('message', this.onMessage);
    if (this.drawing) this.cancelDrawing();
  }

  // ---------- Ubicación ----------

  async locate(reloadMap = true): Promise<void> {
    this.locState = 'locating';
    this.locError = null;
    this.cdr.detectChanges();
    try {
      this.fix = await this.location.getCurrentPosition();
      this.locState = 'ok';
      this.computeNearby();
      this.computeInside();
    } catch (err) {
      this.fix = null;
      this.setLocError(err instanceof LocationError
        ? err : new LocationError('unavailable', 'No se pudo obtener tu ubicación.'));
    } finally {
      this.cdr.detectChanges();
    }
    if (reloadMap) await this.refreshMap();
  }

  private setLocError(err: LocationError): void {
    this.locError = err;
    this.locState = 'error';
    this.nearby = [];
    this.nearbyTotal = 0;
    this.insideNames = [];
    this.cdr.detectChanges();
  }

  fixAge(): string {
    if (!this.fix) return '';
    const s = Math.max(0, Math.round((Date.now() - this.fix.timestamp) / 1000));
    return s < 60 ? `hace ${s} s` : `hace ${Math.round(s / 60)} min`;
  }

  // ---------- Cerca de ti ----------

  private async loadExpenses(): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId) return;
    try {
      const [items, cats] = await Promise.all([
        this.expenseRepo.list(userId),   // servidor o, sin red, copia local
        this.categoryRepo.list().catch(() => []),
      ]);
      this.expenses = items;
      this.categoryNames = new Map(cats.map((c) => [c.id, c.name]));
    } catch {
      this.expenses = [];
    }
    this.withLocationCount = this.expenses.filter((e) => e.latitude != null && e.longitude != null).length;
    this.computeNearby();
  }

  async setRadius(r: number): Promise<void> {
    if (r === this.radius) return;
    this.radius = r;
    this.computeNearby();
    await this.refreshMap();
  }

  private computeNearby(): void {
    if (!this.fix) { this.nearby = []; this.nearbyTotal = 0; return; }
    const { latitude, longitude } = this.fix;
    this.nearby = this.expenses
      .filter((e) => e.latitude != null && e.longitude != null)
      .map((e) => ({
        expense: e,
        distance: LocationService.distanceMeters(latitude, longitude, e.latitude!, e.longitude!),
        category: this.categoryNames.get(e.category_id) ?? 'Sin categoría',
      }))
      .filter((n) => n.distance <= this.radius)
      .sort((a, b) => a.distance - b.distance);
    this.nearbyTotal = this.nearby.reduce((sum, n) => sum + Number(n.expense.amount), 0);
    this.cdr.detectChanges();
  }

  formatDistance(m: number): string {
    return LocationService.formatDistance(m);
  }

  // ---------- Mapa (leafmap) ----------

  async refreshMap(): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId) return;

    // Recargar el mapa borra el dibujo en curso
    if (this.drawing) this.cancelDrawing(false);
    this.mapReady = false;

    if (!this.connection.isOnline()) {
      this.mapState = 'offline';
      this.mapSrc = null;
      this.cdr.detectChanges();
      return;
    }

    // Regla R3: con datos móviles el mapa no se carga solo
    if (this.rules.isActive('R3') && !this.dataApproved) {
      this.mapState = 'data-saver';
      this.mapSrc = null;
      this.cdr.detectChanges();
      return;
    }

    this.mapState = 'checking';
    this.cdr.detectChanges();

    const health = await this.mapConfig.health();
    if (health !== 'ok') {
      this.mapState = health;     // 'down' | 'db-down'
      this.mapSrc = null;
      this.mapUrlText = this.mapConfig.baseUrl;
      this.cdr.detectChanges();
      return;
    }

    const url = this.mapConfig.mapUrl({
      userId,
      lat: this.fix?.latitude,
      lng: this.fix?.longitude,
      radius: this.radius,
    });
    this.mapUrlText = this.mapConfig.baseUrl;
    this.mapSrc = this.sanitizer.bypassSecurityTrustResourceUrl(url);
    this.mapState = 'loading';
    this.cdr.detectChanges();
  }

  // R3: la persona acepta usar sus datos móviles para el mapa
  async loadMapWithData(): Promise<void> {
    this.dataApproved = true;
    await this.refreshMap();
  }

  onMapLoaded(): void {
    if (this.mapState === 'loading') {
      this.mapState = 'ready';
      this.cdr.detectChanges();
    }
  }

  // Mensajes que llegan desde el mapa (iframe)
  private handleMapMessage(ev: MessageEvent): void {
    const expectedOrigin = this.safeOrigin(this.mapConfig.baseUrl);
    if (expectedOrigin && ev.origin !== expectedOrigin) return;
    const d = ev.data as { source?: string; type?: string; points?: LatLng[] };
    if (!d || d.source !== 'pt-map') return;

    if (d.type === 'pt-map-ready') {
      this.mapReady = true;
      if (this.mapState === 'loading') this.mapState = 'ready';
    } else if (d.type === 'pt-draw-nodes' && this.drawing && Array.isArray(d.points)) {
      this.draftNodes = d.points;
    }
    this.cdr.detectChanges();
  }

  private postToMap(msg: Record<string, unknown>): boolean {
    const win = this.mapFrame?.nativeElement.contentWindow;
    if (!win || !this.mapReady) return false;
    win.postMessage({ ...msg, target: 'pt-map' }, this.safeOrigin(this.mapConfig.baseUrl) || '*');
    return true;
  }

  private safeOrigin(url: string): string {
    try { return new URL(url).origin; } catch { return ''; }
  }

  private scrollToMap(): void {
    this.mapCard?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // ---------- Geocercas: lista ----------

  async loadGeofences(): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId) return;
    // Regla R2: sin conexión se muestra la copia guardada en el teléfono (solo lectura)
    if (!this.connection.isOnline()) {
      const cached = this.context.cachedFences();
      this.geofences = cached.map((g) => ({
        ...g, user_id: userId, count: -1, total: 0, created_at: '', updated_at: '',
      }));
      this.gfFromCache = true;
      this.gfState = 'ready';
      this.computeInside();
      this.cdr.detectChanges();
      return;
    }
    this.gfState = 'loading';
    this.cdr.detectChanges();
    try {
      this.geofences = await this.geofenceService.list(userId);
      this.gfFromCache = false;
      this.gfState = 'ready';
      this.context.setFences(this.geofences);   // caché para las reglas sin conexión
      this.computeInside();
    } catch (err) {
      this.gfState = 'error';
      this.gfError = (err as Error).message;
    }
    this.cdr.detectChanges();
  }

  private computeInside(): void {
    if (!this.fix) { this.insideNames = []; return; }
    const { latitude, longitude } = this.fix;
    this.insideNames = this.geofences
      .filter((g) => g.active && GeofenceService.contains(g.points, latitude, longitude))
      .map((g) => g.name);
  }

  isInside(g: Geofence): boolean {
    return !!this.fix && GeofenceService.contains(g.points, this.fix.latitude, this.fix.longitude);
  }

  area(points: LatLng[]): string {
    return GeofenceService.formatArea(GeofenceService.areaM2(points));
  }

  // Mostrar / ocultar sobre el mapa (se guarda en el servidor)
  async toggleGeofence(g: Geofence, active: boolean): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId || g.active === active) return;
    const previous = g.active;
    g.active = active;                                   // la vista responde al instante
    this.postToMap({ type: 'geofence-visible', id: g.id, visible: active });
    this.computeInside();
    this.cdr.detectChanges();
    try {
      await this.geofenceService.update(userId, g.id, { active });
      this.context.setFences(this.geofences);
    } catch (err) {
      g.active = previous;                               // si falla, se revierte
      this.postToMap({ type: 'geofence-visible', id: g.id, visible: previous });
      this.computeInside();
      this.flash((err as Error).message);
    }
    this.cdr.detectChanges();
  }

  focusGeofence(g: Geofence): void {
    if (!g.active) void this.toggleGeofence(g, true);
    this.postToMap({ type: 'geofence-focus', id: g.id });
    this.scrollToMap();
  }

  async deleteGeofence(g: Geofence): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId) return;
    const alert = await this.alertCtrl.create({
      header: 'Eliminar geocerca',
      message: `¿Eliminar "${g.name}"? Esta acción no se puede deshacer.`,
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Eliminar', role: 'destructive' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    if (role !== 'destructive') return;
    try {
      await this.geofenceService.remove(userId, g.id);
      this.geofences = this.geofences.filter((x) => x.id !== g.id);
      this.context.setFences(this.geofences);
      this.computeInside();
      this.flash(`Geocerca "${g.name}" eliminada`);
      await this.refreshMap();
    } catch (err) {
      this.flash((err as Error).message);
    }
  }

  // ---------- Geocercas: crear (nodos conectados) ----------

  get canDraw(): boolean {
    return this.mapReady && this.gfState !== 'loading' && !this.rules.isActive('R2');
  }

  startDrawing(): void {
    if (!this.canDraw) return;
    this.panel = this.emptyPanel();
    this.panel.color = this.nextColor();
    this.draftNodes = [];
    this.drawing = this.postToMap({ type: 'draw-start', color: this.panel.color });
    this.cdr.detectChanges();
    setTimeout(() => this.scrollToMap(), 50);
  }

  undoNode(): void {
    this.postToMap({ type: 'draw-undo' });
  }

  cancelDrawing(notifyMap = true): void {
    if (notifyMap) this.postToMap({ type: 'draw-stop' });
    this.drawing = false;
    this.draftNodes = [];
    this.panelOpen = false;
    this.cdr.detectChanges();
  }

  // Cierra la figura y abre el panel de etiqueta y color
  closeFence(): void {
    if (this.draftNodes.length < this.minNodes) return;
    this.panel.mode = 'create';
    this.panel.error = '';
    this.panelOpen = true;
    this.cdr.detectChanges();
  }

  editGeofence(g: Geofence): void {
    if (this.drawing) this.cancelDrawing();
    this.panel = { mode: 'edit', editId: g.id, name: g.name, color: g.color, saving: false, error: '' };
    this.panelOpen = true;
    this.cdr.detectChanges();
  }

  pickColor(color: string): void {
    this.panel.color = color;
    if (this.drawing) this.postToMap({ type: 'draw-color', color });
    this.cdr.detectChanges();
  }

  get panelPoints(): LatLng[] {
    if (this.panel.mode === 'create') return this.draftNodes;
    return this.geofences.find((g) => g.id === this.panel.editId)?.points ?? [];
  }

  async savePanel(): Promise<void> {
    const userId = this.auth.getUser()?.id;
    if (!userId || this.panel.saving) return;
    const name = this.panel.name.trim();
    if (!name) {
      this.panel.error = 'Escribe una etiqueta para la geocerca.';
      this.cdr.detectChanges();
      return;
    }
    this.panel.saving = true;
    this.panel.error = '';
    this.cdr.detectChanges();
    try {
      if (this.panel.mode === 'create') {
        const g = await this.geofenceService.create(userId, {
          name, color: this.panel.color, points: this.draftNodes,
        });
        this.geofences = [...this.geofences, g];
        this.flash(`Geocerca "${g.name}" creada`);
      } else {
        const g = await this.geofenceService.update(userId, this.panel.editId!, { name, color: this.panel.color });
        this.geofences = this.geofences.map((x) => (x.id === g.id ? g : x));
        this.flash(`Geocerca "${g.name}" actualizada`);
      }
      this.panelOpen = false;
      this.drawing = false;
      this.draftNodes = [];
      this.context.setFences(this.geofences);
      this.computeInside();
      await this.refreshMap();               // el mapa vuelve a dibujar las vallas con su color
    } catch (err) {
      this.panel.error = (err as Error).message;
    } finally {
      this.panel.saving = false;
      this.cdr.detectChanges();
    }
  }

  // Cerrar el panel sin guardar: en modo crear se sigue dibujando
  onPanelDismiss(): void {
    this.panelOpen = false;
    this.cdr.detectChanges();
  }

  private nextColor(): string {
    const used = new Set(this.geofences.map((g) => g.color.toLowerCase()));
    return (this.colors.find((c) => !used.has(c.value)) ?? this.colors[0]).value;
  }

  private emptyPanel(): GeofencePanel {
    return { mode: 'create', editId: null, name: '', color: GEOFENCE_COLORS[0].value, saving: false, error: '' };
  }

  private flashTimer?: ReturnType<typeof setTimeout>;
  private flash(text: string): void {
    this.gfMessage = text;
    this.cdr.detectChanges();
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => { this.gfMessage = ''; this.cdr.detectChanges(); }, 3500);
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
