import { Component, ChangeDetectorRef } from '@angular/core';
import { Router } from '@angular/router';
import axios from 'axios';
import { AuthService } from '../services/auth.service';
import { ApiConfigService } from '../services/api-config.service';

@Component({
  selector: 'app-login',
  templateUrl: './login.page.html',
  styleUrls: ['./login.page.scss'],
  standalone: false,
})
export class LoginPage {

  email = '';
  password = '';
  error = '';
  loading = false;

  // IP del servidor (se muestra en un campo del login y persiste)
  serverIp = '';

  // URL base ACTUAL de la API (dinámica)
  private get apiUrl(): string {
    return this.apiConfig.getBaseUrl();
  }

  constructor(
    private router: Router,
    private cdr: ChangeDetectorRef,
    private auth: AuthService,
    private apiConfig: ApiConfigService
  ) {
    this.serverIp = this.apiConfig.getHost();
  }

  async login(): Promise<void> {
    this.error = '';

    if (!this.email || !this.password) {
      this.error = 'Completa email y contraseña';
      return;
    }

    // Guarda la IP escrita para que TODA la app la use (persiste)
    if (this.serverIp.trim()) {
      this.apiConfig.setBaseUrl(this.serverIp.trim());
    }

    this.loading = true;

    try {
      const res = await axios.post(`${this.apiUrl}/login.php`, {
        email: this.email,
        password: this.password,
      });

      const data = res.data;
      if (data.ok) {
        this.auth.setUser(data.user);
        this.router.navigateByUrl('/tabs/tab2');
      } else {
        this.error = data.error || 'No se pudo iniciar sesión';
      }
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 401 || status === 422) {
        this.error = err.response?.data?.error || 'Credenciales incorrectas';
      } else if (!err.response) {
        this.error = 'No se pudo conectar con el servidor';
      } else {
        this.error = err.response?.data?.error || 'Ocurrió un error inesperado';
      }
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  goToRegister(): void {
    this.router.navigateByUrl('/tabs/tab1');
  }
}
