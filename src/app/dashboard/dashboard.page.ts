import {
  Component, OnInit, AfterViewInit, OnDestroy,
  ElementRef, ViewChild, ChangeDetectorRef,
} from '@angular/core';
import { Router } from '@angular/router';
import * as THREE from 'three';
import { AuthService } from '../services/auth.service';
import { ExpenseRepository } from '../services/expense.repository';
import { CategoryRepository } from '../services/category.repository';
import { Expense } from '../models';

interface Slot {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  group: THREE.Group;
  canvas: HTMLCanvasElement;
}

@Component({
  selector: 'app-dashboard',
  templateUrl: 'dashboard.page.html',
  styleUrls: ['dashboard.page.scss'],
  standalone: false,
})
export class DashboardPage implements OnInit, AfterViewInit, OnDestroy {

  @ViewChild('barCanvas') barCanvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('pieCanvas') pieCanvas!: ElementRef<HTMLCanvasElement>;
  @ViewChild('lineCanvas') lineCanvas!: ElementRef<HTMLCanvasElement>;

  // Año y mes actuales (valores por defecto de los selectores)
  private readonly curYear = String(new Date().getFullYear());
  private readonly curMonth = String(new Date().getMonth() + 1).padStart(2, '0');

  // Dos filtros por gráfica: año y mes ('all' = todos los meses del año)
  yearCat = this.curYear;  monthCat = this.curMonth;
  yearPay = this.curYear;  monthPay = this.curMonth;
  yearLine = this.curYear; monthLine = this.curMonth;

  availableYears: string[] = [];
  monthOptions = [
    { v: 'all', n: 'Todos' },
    { v: '01', n: 'Ene' }, { v: '02', n: 'Feb' }, { v: '03', n: 'Mar' },
    { v: '04', n: 'Abr' }, { v: '05', n: 'May' }, { v: '06', n: 'Jun' },
    { v: '07', n: 'Jul' }, { v: '08', n: 'Ago' }, { v: '09', n: 'Sep' },
    { v: '10', n: 'Oct' }, { v: '11', n: 'Nov' }, { v: '12', n: 'Dic' },
  ];

  hasBars = false;
  hasPie = false;
  hasLine = false;

  private expenses: Expense[] = [];
  private catMap = new Map<number, string>();

  private slots: Record<string, Slot> = {};
  private animId = 0;
  private rendering = false;
  private ready = false;
  private dragKey: string | null = null;
  private lastX = 0;

  constructor(
    private auth: AuthService,
    private router: Router,
    private repo: ExpenseRepository,
    private categoryRepo: CategoryRepository,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {}

  async ngAfterViewInit(): Promise<void> {
    this.initThree();
    await this.refresh();
  }

  ionViewWillEnter(): void {
    this.rendering = true;
    if (this.ready) {
      this.resizeAll();
      this.startLoop();
      void this.refresh();
    }
  }

  ionViewWillLeave(): void {
    this.rendering = false;
    this.stopLoop();
  }

  ngOnDestroy(): void {
    this.disposeThree();
  }

  get lineTitle(): string {
    return this.monthLine !== 'all' ? 'Gasto por día' : 'Gasto por mes';
  }

  // ============================================================
  //  Datos
  // ============================================================
  private async refresh(): Promise<void> {
    const userId = this.auth.getUser()?.id ?? 0;
    const cats = await this.categoryRepo.list();
    this.catMap = new Map(cats.map((c) => [c.id, c.name]));
    this.expenses = await this.repo.list(userId);

    // Años disponibles (para los selectores de año); siempre incluye el actual
    const years = new Set<string>();
    years.add(this.curYear);
    for (const e of this.expenses) {
      const d = e.date || '';
      if (d.length >= 4) years.add(d.slice(0, 4));
    }
    this.availableYears = Array.from(years).sort().reverse();

    this.buildChart1();
    this.buildChart2();
    this.buildChart3();
  }

  // Arma el periodo a partir de año + mes
  private periodOf(year: string, month: string): string {
    if (!year) return 'all';
    return month === 'all' ? year : `${year}-${month}`;
  }

  private filterByPeriod(list: Expense[], period: string): Expense[] {
    if (period === 'all') return list;
    if (/^\d{4}$/.test(period)) return list.filter((e) => (e.date || '').slice(0, 4) === period);
    if (/^\d{4}-\d{2}$/.test(period)) return list.filter((e) => (e.date || '').slice(0, 7) === period);
    return list;
  }

  private aggregateBy(list: Expense[], keyFn: (e: Expense) => string): { label: string; value: number }[] {
    const groups = new Map<string, number>();
    for (const e of list) {
      const k = keyFn(e);
      groups.set(k, (groups.get(k) ?? 0) + (Number(e.amount) || 0));
    }
    return Array.from(groups, ([label, value]) => ({ label, value }));
  }

  private payLabel(p: string): string {
    const m: Record<string, string> = {
      efectivo: 'Efectivo', tarjeta: 'Tarjeta', transferencia: 'Transfer.', otro: 'Otro',
    };
    return m[p] ?? p;
  }

  // ---- handlers de los selectores ----
  onCatChange(): void { this.buildChart1(); }
  onPayChange(): void { this.buildChart2(); }
  onLineChange(): void { this.buildChart3(); }

  private buildChart1(): void {
    const f = this.filterByPeriod(this.expenses, this.periodOf(this.yearCat, this.monthCat));
    const rows = this.aggregateBy(f, (e) => this.catMap.get(e.category_id) ?? 'Sin cat.')
      .sort((a, b) => b.value - a.value);
    this.hasBars = rows.length > 0;
    if (this.slots['bar']) this.buildBars(this.slots['bar'], rows);
    this.cdr.detectChanges();
  }

  private buildChart2(): void {
    const f = this.filterByPeriod(this.expenses, this.periodOf(this.yearPay, this.monthPay));
    const rows = this.aggregateBy(f, (e) => this.payLabel(e.payment_method))
      .sort((a, b) => b.value - a.value);
    this.hasPie = rows.length > 0;
    if (this.slots['pie']) this.buildPie(this.slots['pie'], rows);
    this.cdr.detectChanges();
  }

  private buildChart3(): void {
    let rows: { label: string; value: number }[];
    let xIsDay = false;
    if (this.monthLine !== 'all') {
      // Mes específico -> desglose por DÍA
      const ym = `${this.yearLine}-${this.monthLine}`;
      const f = this.expenses.filter((e) => (e.date || '').slice(0, 7) === ym);
      rows = this.aggregateBy(f, (e) => (e.date || '').slice(8, 10))
        .sort((a, b) => Number(a.label) - Number(b.label));
      xIsDay = true;
    } else {
      // Todo el año -> por MES
      const f = this.filterByPeriod(this.expenses, this.yearLine);
      rows = this.aggregateBy(f, (e) => (e.date || '').slice(0, 7))
        .sort((a, b) => (a.label < b.label ? -1 : 1));
    }
    this.hasLine = rows.length > 0;
    if (this.slots['line']) this.buildLine(this.slots['line'], rows, xIsDay);
    this.cdr.detectChanges();
  }

  // ============================================================
  //  Three.js — infraestructura
  // ============================================================
  private initThree(): void {
    this.slots['bar'] = this.initSlot(this.barCanvas.nativeElement, [0, 6, 14], [0, 1.5, 0]);
    this.slots['pie'] = this.initSlot(this.pieCanvas.nativeElement, [0, 8, 8], [0, 0, 0]);
    this.slots['line'] = this.initSlot(this.lineCanvas.nativeElement, [0, 4, 14], [0, 2, 0]);

    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('resize', this.onResizeBound);

    this.ready = true;
    this.rendering = true;
    this.resizeAll();
    this.startLoop();
  }

  private initSlot(canvas: HTMLCanvasElement, pos: [number, number, number], look: [number, number, number]): Slot {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(pos[0], pos[1], pos[2]);
    camera.lookAt(look[0], look[1], look[2]);
    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dir = new THREE.DirectionalLight(0xffffff, 0.9);
    dir.position.set(6, 12, 8);
    scene.add(dir);
    const group = new THREE.Group();
    scene.add(group);
    return { renderer, scene, camera, group, canvas };
  }

  onDown(ev: PointerEvent, key: string): void {
    this.dragKey = key;
    this.lastX = ev.clientX;
  }
  private onPointerMove = (ev: PointerEvent) => {
    if (!this.dragKey) return;
    const slot = this.slots[this.dragKey];
    if (!slot) return;
    const dx = ev.clientX - this.lastX;
    this.lastX = ev.clientX;
    slot.group.rotation.y += dx * 0.01;
  };
  private onPointerUp = () => { this.dragKey = null; };
  private onResizeBound = () => this.resizeAll();

  private resizeAll(): void {
    for (const s of Object.values(this.slots)) {
      const w = s.canvas.clientWidth || 300;
      const h = s.canvas.clientHeight || 260;
      s.renderer.setSize(w, h, false);
      s.camera.aspect = w / h;
      s.camera.updateProjectionMatrix();
    }
  }

  private startLoop(): void {
    if (this.animId) return;
    const loop = () => {
      this.animId = requestAnimationFrame(loop);
      if (!this.rendering) return;
      for (const [key, s] of Object.entries(this.slots)) {
        if (this.dragKey !== key) s.group.rotation.y += 0.0025;
        s.renderer.render(s.scene, s.camera);
      }
    };
    this.animId = requestAnimationFrame(loop);
  }
  private stopLoop(): void {
    if (this.animId) { cancelAnimationFrame(this.animId); this.animId = 0; }
  }

  // ============================================================
  //  Three.js — las 3 gráficas
  // ============================================================
  private buildBars(slot: Slot, rows: { label: string; value: number }[]): void {
    this.clearGroup(slot.group);
    if (rows.length === 0) return;
    const n = rows.length, spacing = 1.4, maxH = 5;
    const maxV = Math.max(...rows.map((r) => r.value), 0);
    const startX = -((n - 1) * spacing) / 2;
    rows.forEach((row, i) => {
      const h = maxV > 0 ? Math.max((row.value / maxV) * maxH, 0.05) : 0.05;
      const x = startX + i * spacing;
      const geo = new THREE.BoxGeometry(0.8, h, 0.8);
      const color = new THREE.Color().setHSL(0.38 - (i % 6) * 0.03, 0.55, 0.45);
      const bar = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
      bar.position.set(x, h / 2, 0);
      slot.group.add(bar);
      const nm = this.makeTextSprite(this.short(row.label));
      nm.position.set(x, -0.5, 0);
      slot.group.add(nm);
      const vl = this.makeTextSprite(this.fmtMoney(row.value), '#1e8f4e');
      vl.position.set(x, h + 0.5, 0);
      slot.group.add(vl);
    });
  }

  private buildPie(slot: Slot, rows: { label: string; value: number }[]): void {
    this.clearGroup(slot.group);
    const total = rows.reduce((s, r) => s + r.value, 0);
    if (total <= 0) return;
    const radius = 3, thickness = 1.2;
    let start = 0;
    rows.forEach((row, i) => {
      const frac = row.value / total;
      const theta = frac * Math.PI * 2;
      const geo = new THREE.CylinderGeometry(radius, radius, thickness, 48, 1, false, start, theta);
      const color = new THREE.Color().setHSL((i * 0.14) % 1, 0.55, 0.5);
      const wedge = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color }));
      slot.group.add(wedge);
      const mid = start + theta / 2;
      const lx = (radius + 1.2) * Math.sin(mid);
      const lz = (radius + 1.2) * Math.cos(mid);
      const label = this.makeTextSprite(`${row.label} ${Math.round(frac * 100)}%`);
      label.position.set(lx, thickness / 2 + 0.3, lz);
      slot.group.add(label);
      start += theta;
    });
  }

  private buildLine(slot: Slot, rows: { label: string; value: number }[], xIsDay: boolean): void {
    this.clearGroup(slot.group);
    if (rows.length === 0) return;
    const maxV = Math.max(...rows.map((r) => r.value), 0);
    const span = 10, n = rows.length;
    const pts = rows.map((r, i) => {
      const x = n > 1 ? -span / 2 + (i / (n - 1)) * span : 0;
      const y = maxV > 0 ? (r.value / maxV) * 4 : 0;
      return new THREE.Vector3(x, y, 0);
    });

    if (pts.length >= 2) {
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.TubeGeometry(curve, Math.max(24, n * 8), 0.09, 8, false);
      slot.group.add(new THREE.Mesh(tube, new THREE.MeshStandardMaterial({ color: new THREE.Color('#1e8f4e') })));
    }

    pts.forEach((pt, i) => {
      const sph = new THREE.Mesh(
        new THREE.SphereGeometry(0.17, 16, 16),
        new THREE.MeshStandardMaterial({ color: new THREE.Color('#27ae60') }),
      );
      sph.position.copy(pt);
      slot.group.add(sph);
      // mes específico -> etiqueta solo el día; si no, el mes 'YY-MM'
      const text = xIsDay ? String(Number(rows[i].label)) : rows[i].label.slice(2);
      const lbl = this.makeTextSprite(text);
      lbl.position.set(pt.x, -0.6, 0);
      slot.group.add(lbl);
      const val = this.makeTextSprite(this.fmtMoney(rows[i].value), '#1e8f4e');
      val.position.set(pt.x, pt.y + 0.55, 0);
      slot.group.add(val);
    });
  }

  // ============================================================
  //  Helpers
  // ============================================================
  private makeTextSprite(text: string, color = '#1f2d3d'): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    ctx.fillStyle = color;
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 128, 34);
    const tex = new THREE.CanvasTexture(canvas);
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(1.9, 0.48, 1);
    return sprite;
  }

  private short(s: string): string { return s.length > 9 ? s.slice(0, 8) + '…' : s; }
  private fmtMoney(v: number): string { return '$' + Math.round(v).toLocaleString(); }

  private clearGroup(group: THREE.Group): void {
    for (let i = group.children.length - 1; i >= 0; i--) {
      const obj = group.children[i] as any;
      group.remove(obj);
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    }
  }

  private disposeThree(): void {
    this.stopLoop();
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('resize', this.onResizeBound);
    for (const s of Object.values(this.slots)) {
      this.clearGroup(s.group);
      s.renderer.dispose();
    }
    this.slots = {};
    this.ready = false;
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
