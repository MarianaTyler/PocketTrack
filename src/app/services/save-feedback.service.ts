// ============================================================
//  SaveFeedbackService
//  Retroalimentación multimedia de las acciones sobre gastos:
//  - playSaved():   caja registradora + 1 vibración de 150 ms
//                   (al agregar y al editar un gasto).
//  - playDeleted(): sonido descendente + 2 vibraciones cortas
//                   (al eliminar un gasto).
//
//  Por qué Haptics.vibrate() y no Haptics.impact():
//  en Android, impact(Medium) es un pulso de solo 43 ms a
//  intensidad 180/255; en el Pixel 7 Pro casi no se siente.
//  vibrate({ duration }) usa la intensidad por defecto del
//  teléfono (la más fuerte) y una duración que sí se percibe.
//  Si algo falla (sin audio, sin motor de vibración, navegador
//  sin soporte) se ignora: nunca debe bloquear la operación.
// ============================================================
import { Injectable } from '@angular/core';
import { Haptics } from '@capacitor/haptics';

@Injectable({ providedIn: 'root' })
export class SaveFeedbackService {
  private readonly savedAudio = this.preload('assets/sounds/caja-registradora.mp3');
  private readonly deletedAudio = this.preload('assets/sounds/eliminar.mp3');

  /** Gasto agregado o editado. */
  async playSaved(): Promise<void> {
    await Promise.all([this.play(this.savedAudio), this.vibrate([150])]);
  }

  /** Gasto eliminado. */
  async playDeleted(): Promise<void> {
    await Promise.all([this.play(this.deletedAudio), this.vibrate([70, 110, 70])]);
  }

  // Se precarga cada sonido una sola vez para que suene sin retraso
  private preload(url: string): HTMLAudioElement | null {
    try {
      const audio = new Audio(url);
      audio.preload = 'auto';
      audio.volume = 0.8;
      audio.load();
      return audio;
    } catch {
      return null;
    }
  }

  private async play(audio: HTMLAudioElement | null): Promise<void> {
    if (!audio) return;
    try {
      audio.currentTime = 0; // permite repetirlo aunque siga sonando
      await audio.play();
    } catch (err) {
      console.warn('[SaveFeedback] no se pudo reproducir el sonido', err);
    }
  }

  /** Prueba manual (por ejemplo, desde Perfil o en el video). */
  async testVibration(): Promise<void> {
    await this.vibrate([150]);
  }

  /**
   * Patrón: [vibra, pausa, vibra, pausa, ...] en milisegundos.
   * Cada pulso se pide al motor nativo con Haptics.vibrate().
   */
  private async vibrate(pattern: number[]): Promise<void> {
    try {
      for (let i = 0; i < pattern.length; i++) {
        if (i % 2 === 0) {
          await Haptics.vibrate({ duration: pattern[i] });
          await this.wait(pattern[i]);      // vibrate() no espera a que termine
        } else {
          await this.wait(pattern[i]);
        }
      }
    } catch (err) {
      // Navegador sin motor de vibración o API bloqueada: no detiene nada
      console.warn('[SaveFeedback] vibración no disponible', err);
    }
  }

  private wait(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}
