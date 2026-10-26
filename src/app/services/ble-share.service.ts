// ============================================================
//  BleShareService
//  Comparte la metadata (EXIF) de la foto de perfil entre dos
//  celulares por Bluetooth Low Energy.
//
//  - CELULAR A (emisor / rol CENTRAL):
//      usa @capacitor-community/bluetooth-le -> escanea,
//      se conecta al periférico y ESCRIBE la metadata.
//
//  - CELULAR B (receptor / rol PERIFÉRICO - servidor GATT):
//      usa cordova-plugin-ble-peripheral -> crea el servicio,
//      se anuncia, acepta la conexión y RECIBE la metadata.
//
//  NOTA: @capacitor-community/bluetooth-le NO implementa el rol
//  periférico (no puede anunciar un servidor GATT). Por eso el
//  celular B usa cordova-plugin-ble-peripheral. El acceso a ese
//  plugin está aislado aquí y es defensivo (tolera variantes de
//  nombres de la API). Si tu versión difiere, solo editas este
//  archivo.
// ============================================================
import { Injectable } from '@angular/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

// UUIDs propios de PocketTracker (servicio + característica de intercambio)
export const PT_SERVICE_UUID = '0000aa10-0000-1000-8000-00805f9b34fb';
export const PT_CHAR_UUID    = '0000aa11-0000-1000-8000-00805f9b34fb';

// Lo que viaja de A -> B
export interface MetaPayload {
  from: string;                                   // nombre del emisor
  when: string;                                   // fecha/hora del envío
  rows: { label: string; value: string }[];      // metadata EXIF
}

export interface FoundDevice {
  id: string;
  name: string;
}

type Logger = (msg: string) => void;

@Injectable({ providedIn: 'root' })
export class BleShareService {

  private enc = new TextEncoder();
  private dec = new TextDecoder();

  // ----------------------------------------------------------
  //  Framing: [4 bytes de longitud big-endian] + [cuerpo JSON]
  //  Permite reensamblar aunque el envío llegue en varios chunks.
  // ----------------------------------------------------------
  private frame(payload: MetaPayload): Uint8Array {
    const body = this.enc.encode(JSON.stringify(payload));
    const out = new Uint8Array(4 + body.length);
    new DataView(out.buffer).setUint32(0, body.length, false); // big-endian
    out.set(body, 4);
    return out;
  }

  // ==========================================================
  //  CELULAR A  —  ENVIAR (rol CENTRAL con bluetooth-le)
  // ==========================================================

  // Prepara el adaptador y pide permisos (escaneo/conexión).
  async initialize(): Promise<void> {
    await BleClient.initialize({ androidNeverForLocation: true });
  }

  // Busca periféricos que anuncien el servicio de PocketTracker.
  // Llama onFound por cada dispositivo encontrado (sin duplicar).
  async scan(onFound: (d: FoundDevice) => void, log: Logger): Promise<void> {
    log('Buscando dispositivos PocketTracker...');
    await BleClient.requestLEScan(
      { services: [PT_SERVICE_UUID] },   // solo los que exponen nuestro servicio
      (result) => {
        const name = result.localName || result.device?.name || 'Dispositivo';
        if (result.device?.deviceId) {
          onFound({ id: result.device.deviceId, name });
        }
      },
    );
    // El escaneo se detiene solo a los 8 s para no gastar batería.
    setTimeout(() => {
      void BleClient.stopLEScan().catch(() => {});
      log('Búsqueda finalizada');
    }, 8000);
  }

  async stopScan(): Promise<void> {
    await BleClient.stopLEScan().catch(() => {});
  }

  // Se conecta al dispositivo elegido y le escribe la metadata.
  async connectAndSend(deviceId: string, payload: MetaPayload, log: Logger): Promise<void> {
    await this.stopScan();
    log('Conectando...');
    await BleClient.connect(deviceId, () => log('Se cerró la conexión'));

    // Tamaño de chunk según el MTU negociado (fallback 20 bytes).
    let chunk = 20;
    try {
      const anyBle = BleClient as any;
      if (typeof anyBle.getMtu === 'function') {
        const mtu = await anyBle.getMtu(deviceId);
        if (mtu && mtu > 23) chunk = mtu - 3;
      }
    } catch { /* se queda con 20 */ }

    const data = this.frame(payload);
    log(`Enviando ${data.length} bytes...`);
    for (let i = 0; i < data.length; i += chunk) {
      const slice = data.subarray(i, Math.min(i + chunk, data.length));
      const view = new DataView(slice.buffer, slice.byteOffset, slice.byteLength);
      await BleClient.write(deviceId, PT_SERVICE_UUID, PT_CHAR_UUID, view);
    }

    log('Metadata enviada ✅');
    await BleClient.disconnect(deviceId).catch(() => {});
  }

  // ==========================================================
  //  CELULAR B  —  RECIBIR (rol PERIFÉRICO con ble-peripheral)
  // ==========================================================

  // Devuelve el objeto global del plugin de periférico (Cordova).
  private peripheral(): any {
    const p = (window as any).blePeripheral;
    if (!p) {
      throw new Error(
        'Plugin de periférico no disponible. Instala cordova-plugin-ble-peripheral ' +
        'y ejecuta la app en el dispositivo (no en el navegador).'
      );
    }
    return p;
  }

  // Pide los permisos de Bluetooth de Android 12+ (BLUETOOTH_SCAN,
  // BLUETOOTH_CONNECT, BLUETOOTH_ADVERTISE). Son OBLIGATORIOS para el
  // rol periférico: sin BLUETOOTH_CONNECT, openGattServer() devuelve
  // null y addService() falla con NullPointerException.
  // Usa cordova-plugin-android-permissions si está instalado.
  // Devuelve true solo si BLUETOOTH_CONNECT quedó concedido (es el que
  // necesita openGattServer; sin él el servidor GATT es null).
  private requestAndroidPermissions(log: Logger): Promise<boolean> {
    return new Promise((resolve) => {
      const perms = (window as any).cordova?.plugins?.permissions;
      if (!perms || typeof perms.requestPermissions !== 'function') {
        log('Falta cordova-plugin-android-permissions. Instálalo o concede "Dispositivos cercanos" a mano.');
        resolve(false);
        return;
      }
      const CONNECT = 'android.permission.BLUETOOTH_CONNECT';
      const list = [
        'android.permission.BLUETOOTH_SCAN',
        CONNECT,
        'android.permission.BLUETOOTH_ADVERTISE',
        'android.permission.ACCESS_FINE_LOCATION', // Android <= 11
      ];
      perms.requestPermissions(
        list,
        (status: any) => {
          // Verifica explícitamente CONNECT tras el diálogo
          perms.checkPermission(
            CONNECT,
            (res: any) => resolve(!!res?.hasPermission),
            () => resolve(!!status?.hasPermission),
          );
        },
        () => resolve(false),
      );
    });
  }

  // Crea el servidor GATT, se anuncia y queda a la espera de datos.
  // Cuando llega la metadata completa, llama onComplete(payload).
  async startReceiving(onComplete: (p: MetaPayload) => void, log: Logger): Promise<void> {
    // 1) Permisos de Bluetooth ANTES de abrir el servidor GATT.
    log('Solicitando permisos de Bluetooth...');
    const granted = await this.requestAndroidPermissions(log);
    if (!granted) {
      log('Sin permiso BLUETOOTH_CONNECT no se puede abrir el servidor GATT.');
      log('Concede "Dispositivos cercanos" en Ajustes y CIERRA y reabre la app.');
      return;
    }
    // 2) Asegura que el adaptador esté listo.
    try { await BleClient.initialize({ androidNeverForLocation: true }); } catch { /* ya inicializado */ }

    const p = this.peripheral();

    // Buffer de reensamblado
    let chunks: number[] = [];
    let expected = -1;

    const handleWrite = (req: any) => {
      // El plugin puede entregar un ArrayBuffer directo o { value: ArrayBuffer }
      const buf: ArrayBuffer = (req && req.value) ? req.value : req;
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i++) chunks.push(bytes[i]);

      // Leer la longitud declarada (primeros 4 bytes)
      if (expected < 0 && chunks.length >= 4) {
        const head = new Uint8Array(chunks.slice(0, 4));
        expected = new DataView(head.buffer).getUint32(0, false);
        log(`Recibiendo ${expected} bytes...`);
      }

      // ¿Ya llegó todo el cuerpo?
      if (expected >= 0 && chunks.length >= 4 + expected) {
        const body = new Uint8Array(chunks.slice(4, 4 + expected));
        const text = this.dec.decode(body);
        chunks = [];
        expected = -1;
        try {
          const payload = JSON.parse(text) as MetaPayload;
          log('Metadata recibida ✅');
          onComplete(payload);
        } catch {
          log('Error al interpretar la metadata recibida');
        }
      }
    };

    // Registrar el listener de escrituras ANTES de anunciar.
    // (nombre según cordova-plugin-ble-peripheral)
    if (typeof p.onWriteRequest === 'function') {
      p.onWriteRequest(handleWrite, (e: any) => log('Error de escritura BLE'));
    } else if (typeof p.setCharacteristicValueChangedListener === 'function') {
      p.setCharacteristicValueChangedListener(handleWrite);
    } else {
      throw new Error('El plugin no expone un listener de escritura reconocido.');
    }

    // Propiedades y permisos de la característica (con fallback numérico
    // por si el plugin no expone los objetos de constantes).
    const props =
      ((p.properties?.WRITE ?? 0x08) | (p.properties?.READ ?? 0x02));
    const perms =
      ((p.permissions?.WRITEABLE ?? 0x10) | (p.permissions?.READABLE ?? 0x01));

    log('Preparando servicio GATT...');
    await p.createService(PT_SERVICE_UUID);
    await p.addCharacteristic(PT_SERVICE_UUID, PT_CHAR_UUID, props, perms);
    await p.publishService(PT_SERVICE_UUID);
    await p.startAdvertising(PT_SERVICE_UUID, 'PocketTracker');
    log('Esperando conexión del otro dispositivo...');
  }

  // Deja de anunciarse y limpia el servicio.
  async stopReceiving(log?: Logger): Promise<void> {
    try {
      const p = (window as any).blePeripheral;
      if (p) {
        await p.stopAdvertising?.();
        await p.removeAllServices?.();
      }
    } catch { /* ignorar */ }
    log?.('Recepción detenida');
  }
}
