// ============================================================
//  SaveFeedbackService
//  Retroalimentación multimedia de las acciones sobre gastos:
//  - playSaved():   caja registradora + vibración media
//                   (al agregar y al editar un gasto).
//  - playDeleted(): sonido descendente + vibración ligera
//                   (al eliminar un gasto).
//  Si algo falla (sin audio, sin motor de vibración, navegador
//  sin soporte) se ignora: nunca debe bloquear la operación.
// ============================================================
import { Injectable } from '@angular/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

@Injectable({ providedIn: 'root' })
export class SaveFeedbackService {
  private readonly savedAudio = this.preload('assets/sounds/caja-registradora.mp3');
  private readonly deletedAudio = this.preload('assets/sounds/eliminar.mp3');

  /** Gasto agregado o editado. */
  async playSaved(): Promise<void> {
    await Promise.all([this.play(this.savedAudio), this.vibrate(ImpactStyle.Medium)]);
  }

  /** Gasto eliminado. */
  async playDeleted(): Promise<void> {
    await Promise.all([this.play(this.deletedAudio), this.vibrate(ImpactStyle.Light)]);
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

  private async vibrate(style: ImpactStyle): Promise<void> {
    try {
      await Haptics.impact({ style });
    } catch (err) {
      console.warn('[SaveFeedback] vibración no disponible', err);
    }
  }
}
