import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { Router } from '@angular/router';
import { AlertController } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  cameraOutline, chevronDownOutline, chevronUpOutline,
  bluetoothOutline, closeOutline, phonePortraitOutline,
  searchOutline, sendOutline, radioOutline, checkmarkCircleOutline,
} from 'ionicons/icons';
import { Camera, CameraResultType, CameraSource, Photo } from '@capacitor/camera';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Capacitor } from '@capacitor/core';
import exifr from 'exifr';
import { AuthService } from '../services/auth.service';
import { ProfileService, ProfileUpdate } from '../services/profile.service';
import { StorageService } from '../services/storage.service';
import { BleShareService, MetaPayload, FoundDevice } from '../services/ble-share.service';
import { SaveFeedbackService } from '../services/save-feedback.service';

@Component({
  selector: 'app-profile',
  templateUrl: 'profile.page.html',
  styleUrls: ['profile.page.scss'],
  standalone: false,
})
export class ProfilePage implements OnInit {

  form = {
    first_name: '',
    last_name: '',
    phone: '',
    address: '',
    email: '',
    password: '',
  };

  saving = false;
  message = '';
  messageType: 'success' | 'error' | '' = '';

  // ----- Foto de perfil (local) + metadata EXIF -----
  photoDataUrl = '';
  photoLoading = false;
  exif: { label: string; value: string }[] = [];
  noExif = false;
  showExif = false; // desplegable "Detalles de imagen"

  // ----- Compartir metadata por Bluetooth (BLE) -----
  bleOpen = false;                       // modal abierto/cerrado
  bleMode: 'send' | 'receive' = 'send';  // segmento Enviar / Recibir
  bleBusy = false;                       // operación en curso
  bleLog: string[] = [];                 // mensajes de estado (más reciente arriba)
  foundDevices: FoundDevice[] = [];      // dispositivos encontrados (celular A)
  receivedMeta: MetaPayload | null = null; // metadata recibida (celular B)

  constructor(
    private auth: AuthService,
    private router: Router,
    private profile: ProfileService,
    private storage: StorageService,
    private alertCtrl: AlertController,
    private cdr: ChangeDetectorRef,
    private bleShare: BleShareService,
    private feedback: SaveFeedbackService,
  ) {
    addIcons({
      cameraOutline, chevronDownOutline, chevronUpOutline,
      bluetoothOutline, closeOutline, phonePortraitOutline,
      searchOutline, sendOutline, radioOutline, checkmarkCircleOutline,
    });
  }

  ngOnInit(): void {
    void this.loadProfile();
    void this.loadPhoto();
  }

  ionViewWillEnter(): void {
    void this.loadProfile();
    void this.loadPhoto();
  }

  // ============================================================
  //  FOTO DE PERFIL (se guarda en el dispositivo con Filesystem)
  // ============================================================

  // Nombre del archivo por usuario (así cada cuenta tiene su foto)
  // Prueba del motor de vibración (Haptics.vibrate, 150 ms)
  testVibration(): void {
    void this.feedback.testVibration();
  }

  private photoFileName(): string {
    const id = this.auth.getUser()?.id;
    return id ? `profile_${id}.jpg` : 'profile.jpg';
  }

  // Carga la foto guardada en el dispositivo (si existe) y su metadata
  private async loadPhoto(): Promise<void> {
    try {
      const file = await Filesystem.readFile({
        path: this.photoFileName(),
        directory: Directory.Data,
      });
      const base64 = file.data as string;
      this.photoDataUrl = 'data:image/jpeg;base64,' + base64;
      await this.readExif(base64);
    } catch {
      this.photoDataUrl = '';
      this.exif = [];
      this.noExif = false;
    }
    this.cdr.detectChanges();
  }

  // Abre cámara/galería, guarda la imagen en el dispositivo y lee su EXIF
  async changePhoto(): Promise<void> {
    this.photoLoading = true;
    this.cdr.detectChanges();
    try {
      const photo = await Camera.getPhoto({
        resultType: CameraResultType.Uri,
        source: CameraSource.Prompt,
        allowEditing: false,
        quality: 100, // sin recomprimir, para conservar la metadata
      });

      const base64 = await this.readAsBase64(photo);

      // Guardar en el dispositivo (persiste al cerrar la app)
      await Filesystem.writeFile({
        path: this.photoFileName(),
        data: base64,
        directory: Directory.Data,
      });

      this.photoDataUrl = 'data:image/jpeg;base64,' + base64;
      await this.readExif(base64);
    } catch {
      // El usuario canceló o hubo un error: no se hace nada
    } finally {
      this.photoLoading = false;
      this.cdr.detectChanges();
    }
  }

  // Quita la foto guardada
  async removePhoto(): Promise<void> {
    try {
      await Filesystem.deleteFile({
        path: this.photoFileName(),
        directory: Directory.Data,
      });
    } catch { /* no existía */ }
    this.photoDataUrl = '';
    this.exif = [];
    this.noExif = false;
    this.cdr.detectChanges();
  }

  // Lee los bytes originales de la foto (sin recomprimir) como base64
  private async readAsBase64(photo: Photo): Promise<string> {
    if (Capacitor.getPlatform() !== 'web' && photo.path) {
      const file = await Filesystem.readFile({ path: photo.path });
      return file.data as string;
    }
    // Respaldo para navegador
    const resp = await fetch(photo.webPath!);
    const blob = await resp.blob();
    return this.blobToBase64(blob);
  }

  private blobToBase64(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const result = reader.result as string; // data:...;base64,xxxx
        resolve(result.split(',')[1] || '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  private base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  // ============================================================
  //  METADATA con exifr
  // ============================================================
  private async readExif(base64: string): Promise<void> {
    this.exif = [];
    this.noExif = false;
    try {
      const data = await exifr.parse(this.base64ToBytes(base64), {
        tiff: true, exif: true, gps: true,
      });
      if (!data || Object.keys(data).length === 0) {
        this.noExif = true;
        return;
      }
      this.exif = this.formatExif(data);
      if (this.exif.length === 0) this.noExif = true;
    } catch {
      this.noExif = true;
    }
  }

  // Arma una lista legible con los campos EXIF más comunes
  private formatExif(d: any): { label: string; value: string }[] {
    const rows: { label: string; value: string }[] = [];
    const add = (label: string, v: any) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        rows.push({ label, value: String(v) });
      }
    };

    add('Cámara', [d.Make, d.Model].filter(Boolean).join(' '));
    const fecha = d.DateTimeOriginal || d.CreateDate || d.ModifyDate;
    add('Fecha de captura', fecha ? new Date(fecha).toLocaleString() : '');
    const w = d.ExifImageWidth || d.ImageWidth;
    const h = d.ExifImageHeight || d.ImageHeight;
    if (w && h) add('Dimensiones', `${w} × ${h}`);
    add('Orientación', d.Orientation);
    add('ISO', d.ISO);
    add('Apertura', d.FNumber ? `f/${d.FNumber}` : '');
    add('Exposición', d.ExposureTime ? `${d.ExposureTime} s` : '');
    add('Distancia focal', d.FocalLength ? `${d.FocalLength} mm` : '');
    add('Software', d.Software);
    if (typeof d.latitude === 'number' && typeof d.longitude === 'number') {
      add('Ubicación (GPS)', `${d.latitude.toFixed(5)}, ${d.longitude.toFixed(5)}`);
    }

    // Si no coincidió ninguno de los comunes, muestra lo que haya (primitivos)
    if (rows.length === 0) {
      for (const [k, v] of Object.entries(d)) {
        if (v !== null && typeof v !== 'object') add(k, v as any);
      }
    }
    return rows;
  }

  // ============================================================
  //  COMPARTIR METADATA POR BLUETOOTH (BLE)
  // ============================================================

  // Abre el modal de compartir
  openBle(): void {
    this.resetBle();
    this.bleMode = 'send';
    this.bleOpen = true;
    this.cdr.detectChanges();
  }

  // Cierra el modal (y detiene la recepción si estaba activa)
  async closeBle(): Promise<void> {
    await this.stopReceive();
    this.bleOpen = false;
    this.cdr.detectChanges();
  }

  onBleModeChange(): void {
    // Al cambiar de pestaña, limpia el estado de la anterior
    void this.stopReceive();
    this.foundDevices = [];
    this.receivedMeta = null;
    this.bleLog = [];
    this.bleBusy = false;
    this.cdr.detectChanges();
  }

  private resetBle(): void {
    this.bleLog = [];
    this.foundDevices = [];
    this.receivedMeta = null;
    this.bleBusy = false;
  }

  private log(msg: string): void {
    this.bleLog.unshift(msg);   // el más reciente arriba
    this.cdr.detectChanges();
  }

  // ----- CELULAR A: buscar y enviar -----
  async bleScan(): Promise<void> {
    if (!this.exif.length) {
      this.log('No hay metadata para enviar. Agrega una foto con EXIF primero.');
      return;
    }
    this.foundDevices = [];
    this.bleBusy = true;
    this.cdr.detectChanges();
    try {
      await this.bleShare.initialize();
      await this.bleShare.scan((d) => {
        if (!this.foundDevices.some((x) => x.id === d.id)) {
          this.foundDevices.push(d);
          this.cdr.detectChanges();
        }
      }, (m) => this.log(m));
    } catch (e: any) {
      this.log('Error: ' + (e?.message || e));
    } finally {
      this.bleBusy = false;
      this.cdr.detectChanges();
    }
  }

  async bleSendTo(dev: FoundDevice): Promise<void> {
    this.bleBusy = true;
    this.cdr.detectChanges();
    try {
      const payload: MetaPayload = {
        from: `${this.form.first_name || 'Usuario'} ${this.form.last_name || ''}`.trim(),
        when: new Date().toLocaleString(),
        rows: this.exif,
      };
      await this.bleShare.connectAndSend(dev.id, payload, (m) => this.log(m));
    } catch (e: any) {
      this.log('Error: ' + (e?.message || e));
    } finally {
      this.bleBusy = false;
      this.cdr.detectChanges();
    }
  }

  // ----- CELULAR B: pedir permiso, esperar y mostrar -----
  async bleReceive(): Promise<void> {
    // 1) Pregunta el permiso de conexión en la propia app
    const alert = await this.alertCtrl.create({
      header: 'Permiso de conexión',
      message: '¿Permitir que otro dispositivo se conecte por Bluetooth para enviarte la metadata de una imagen?',
      buttons: [
        { text: 'Rechazar', role: 'cancel' },
        { text: 'Aceptar', handler: () => { void this.startReceive(); } },
      ],
    });
    await alert.present();
  }

  private async startReceive(): Promise<void> {
    this.receivedMeta = null;
    this.bleBusy = true;
    this.cdr.detectChanges();
    try {
      await this.bleShare.startReceiving((payload) => {
        // 2) Al aceptar y recibir, se despliega la metadata
        this.receivedMeta = payload;
        this.bleBusy = false;
        this.cdr.detectChanges();
      }, (m) => this.log(m));
    } catch (e: any) {
      this.log('Error: ' + (e?.message || e));
      this.bleBusy = false;
      this.cdr.detectChanges();
    }
  }

  async stopReceive(): Promise<void> {
    try {
      await this.bleShare.stopReceiving((m) => this.log(m));
    } catch { /* ignorar */ }
  }

  // ============================================================
  //  PERFIL (igual que antes)
  // ============================================================
  private async loadProfile(): Promise<void> {
    const id = this.auth.getUser()?.id;
    if (id) {
      try {
        const user = await this.profile.getProfile(id);
        if (user) {
          const current = this.auth.getUser() ?? {};
          this.auth.setUser({ ...current, ...user });
          this.fillFrom(user);
          this.clearMessage();
          return;
        }
      } catch {
        // sin conexión: respaldo local
      }
    }
    this.fillFrom(this.auth.getUser());
    this.clearMessage();
  }

  private fillFrom(u: any): void {
    this.form.first_name = u?.first_name ?? '';
    this.form.last_name = u?.last_name ?? '';
    this.form.phone = u?.phone ?? '';
    this.form.address = u?.address ?? '';
    this.form.email = u?.email ?? '';
    this.form.password = '';
  }

  private clearMessage(): void {
    this.message = '';
    this.messageType = '';
    this.cdr.detectChanges();
  }

  async save(): Promise<void> {
    this.message = '';
    this.messageType = '';

    const id = this.auth.getUser()?.id;
    if (!id) {
      this.message = 'Sesión no válida, vuelve a iniciar sesión';
      this.messageType = 'error';
      return;
    }
    if (!this.form.email.trim()) {
      this.message = 'El correo es obligatorio';
      this.messageType = 'error';
      return;
    }

    const data: ProfileUpdate = {
      first_name: this.form.first_name.trim(),
      last_name: this.form.last_name.trim(),
      phone: this.form.phone.trim(),
      address: this.form.address.trim(),
      email: this.form.email.trim(),
    };
    if (this.form.password.trim()) {
      data.password = this.form.password.trim();
    }

    this.saving = true;
    this.cdr.detectChanges();

    try {
      const updated = await this.profile.updateProfile(id, data);
      const current = this.auth.getUser() ?? {};
      this.auth.setUser({ ...current, ...updated });
      this.form.password = '';
      this.message = 'Perfil actualizado ✅';
      this.messageType = 'success';
    } catch (err: any) {
      // ApiError: trae el mensaje de la API o el de falta de conexión
      this.message = err?.message || 'No se pudo actualizar';
      this.messageType = 'error';
    } finally {
      this.saving = false;
      this.cdr.detectChanges();
    }
  }

  async confirmDelete(): Promise<void> {
    const alert = await this.alertCtrl.create({
      header: 'Eliminar perfil',
      message: 'Esto borrará tu cuenta y todos tus gastos. Esta acción no se puede deshacer. ¿Continuar?',
      buttons: [
        { text: 'Cancelar', role: 'cancel' },
        { text: 'Eliminar', role: 'destructive', handler: () => { void this.doDelete(); } },
      ],
    });
    await alert.present();
  }

  private async doDelete(): Promise<void> {
    const id = this.auth.getUser()?.id;
    if (!id) return;
    try {
      await this.profile.deleteProfile(id);
      await this.storage.remove('expenses_cache');
      await this.storage.remove('expenses_outbox');
      this.auth.logout();
      this.router.navigateByUrl('/login');
    } catch (err: any) {
      this.message = err?.message || 'No se pudo eliminar';
      this.messageType = 'error';
      this.cdr.detectChanges();
    }
  }

  logout(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }
}
