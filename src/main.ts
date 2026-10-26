import { enableProdMode } from '@angular/core';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';
import { defineCustomElements } from '@ionic/pwa-elements/loader';
import { defineCustomElements as defineJeepSqlite } from 'jeep-sqlite/loader';
import { Capacitor } from '@capacitor/core';

import { AppModule } from './app/app.module';
import { environment } from './environments/environment';

if (environment.production) {
  enableProdMode();
}

// Call the element loader before bootstrapping
defineCustomElements(window);

// SQLite en navegador (ionic serve): registra <jeep-sqlite>, que usa
// sql.js (WASM) + IndexedDB. En Android/iOS se usa SQLite nativo.
if (Capacitor.getPlatform() === 'web') {
  defineJeepSqlite(window);
  const jeep = document.createElement('jeep-sqlite');
  jeep.setAttribute('autoSave', 'true');
  document.body.appendChild(jeep);
}

platformBrowserDynamic()
  .bootstrapModule(AppModule)
  .catch((err: any) => console.error(err));
