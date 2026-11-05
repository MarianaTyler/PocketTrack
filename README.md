# PocketTracker

Aplicación móvil para registrar y organizar **gastos personales**. Está hecha con **Ionic + Angular (NgModules)** y se empaqueta para Android con **Capacitor**. Consume una **API REST en PHP** y un **endpoint GraphQL en Node.js**, ambos conectados a la misma base **MySQL/MariaDB**.

La app es **offline-first**: todo se guarda primero en el dispositivo y se sincroniza con el servidor cuando hay conexión.

**Versión:** 2.0 · **Autora:** Mariana Alondra Andrade Vargas · 9°C Ingeniería en Software BIS, Universidad Politécnica de Durango
**Materia:** Programación para Móviles II · **Profesor:** Fued Alejandro Majul Ramírez

---

## Contenido

1. [Funcionalidades](#-funcionalidades)
2. [Tecnologías](#️-tecnologías)
3. [Arquitectura](#️-arquitectura)
4. [Estructura del repositorio](#-estructura-del-repositorio)
5. [Instalación](#-instalación)
6. [API REST (PHP)](#-api-rest-php)
7. [Endpoint GraphQL (Node.js)](#-endpoint-graphql-nodejs)
8. [Persistencia local y sincronización](#-persistencia-local-y-sincronización)
9. [Manejo de errores de red](#-manejo-de-errores-de-red)
10. [Elemento multimedia](#-elemento-multimedia)
11. [Generar el APK](#-generar-el-apk)
12. [Problemas conocidos](#-problemas-conocidos)
13. [Historial de versiones](#-historial-de-versiones)

---

## ✨ Funcionalidades

| Pestaña | Qué hace |
|---|---|
| **Inicio** | Total del año y del mes, barra de estado de conexión, filtros persistentes por periodo y categoría, lista de gastos con editar (modal) y eliminar. |
| **Dashboard** | Tres gráficas 3D con Three.js: barras por categoría, pastel por método de pago y línea por mes. |
| **Tabla** | Tabla paginada de gastos leída de **SQLite**, con búsqueda, alta, edición y borrado con o sin conexión. Se sincroniza por **GraphQL** e incluye un indicador del estado de red. |
| **Agregar** | Formulario de gasto: descripción, monto, categoría, método de pago, fecha y nota. |
| **Editor** | Toma una foto con la cámara, la abre en PhotoEditor SDK y guarda la edición en el almacenamiento de la app. |
| **Perfil** | Editar o eliminar la cuenta, foto de perfil y sus metadatos EXIF en el desplegable "Detalles de imagen". |

Además:

- **Registro e inicio de sesión**, con contraseñas cifradas con `password_hash`.
- **CRUD remoto** con los verbos GET, POST, PUT, PATCH, DELETE, HEAD y OPTIONS.
- **Modo sin conexión**: los cambios hechos sin red se guardan en una cola y se envían al reconectar, sin duplicados.
- **Avisos de conexión**: "Sin conexión" (rojo), "De vuelta en línea" (verde), contador de pendientes y hora de la última sincronización.
- **Sonido y vibración** al agregar, editar y eliminar un gasto.
- **IP del servidor configurable** desde el login, sin recompilar.
- **Categoría personalizada**: el usuario puede renombrarla dentro de la app.

---

## 🛠️ Tecnologías

| Capa | Tecnología |
|---|---|
| Frontend | Ionic 9, Angular 22 (NgModules, modo zoneless), TypeScript, SCSS |
| Nativo | Capacitor 8 (Android) |
| Plugins de Capacitor | `@capacitor/camera`, `@capacitor/filesystem`, `@capacitor/preferences`, `@capacitor/network`, `@capacitor/haptics`, `@capacitor-community/sqlite` |
| Cliente HTTP | axios (en lugar de `HttpClient`) |
| Almacenamiento local | Ionic Storage (`@ionic/storage-angular`) y SQLite (`jeep-sqlite` + `sql.js` en navegador) |
| Gráficas | Three.js 0.186 |
| Editor de fotos | PhotoEditor SDK 5.20 (con React 18) |
| API REST | PHP 8.2 + PDO, en XAMPP / Apache (puerto 8080) |
| GraphQL | Node.js ≥ 20, `graphql-yoga` 5, `graphql` 16, `mysql2` (puerto 4000) |
| Base de datos | MariaDB 10.4, base `login_app` (puerto 3307) |
| Dispositivo de prueba | Google Pixel 7 Pro (Android) |

---

## 🏛️ Arquitectura

Es una arquitectura **cliente-servidor de tres capas**. El teléfono solo se comunica por HTTP con Apache (8080) y con Node (4000). El puerto de MySQL (3307) nunca se expone al móvil.

```
┌──────────────────────── App Ionic (Android / navegador) ────────────────────────┐
│  Páginas (Inicio, Dashboard, Tabla, Agregar, Editor, Perfil)                     │
│        │                                   │                                    │
│  ExpenseRepository                  ExpenseSqliteRepository                      │
│  Ionic Storage: caché + outbox      SQLite: expenses + outbox + meta             │
│        │                                   │                                    │
│  ExpenseService (axios)             ExpenseGraphqlService (axios)                │
│  ApiClientService + ApiConfigService GraphqlClientService                        │
└────────┼───────────────────────────────────┼────────────────────────────────────┘
         │ HTTP + JSON :8080                 │ HTTP + GraphQL :4000
┌────────▼──────────────┐          ┌─────────▼─────────────┐
│ API REST en PHP (PDO) │          │ GraphQL en Node.js    │
│ expenses, categories, │          │ graphql-yoga + mysql2 │
│ profile, login,       │          │                       │
│ register              │          │                       │
└────────┬──────────────┘          └─────────┬─────────────┘
         └──────────────┬────────────────────┘
               MariaDB · login_app (users, categories, expenses)
```

Las pantallas Inicio, Dashboard y Agregar usan la API PHP con su caché en Ionic Storage. La pestaña Tabla usa SQLite y GraphQL. Las dos rutas escriben en la misma tabla `expenses`, así que después de sincronizar muestran los mismos datos.

### Modelo de datos

- **users**: cuentas registradas.
- **categories**: categorías globales (Comida, Transporte, Entretenimiento, Hogar, Salud, Otros) más una "Personalizada".
- **expenses**: cada gasto pertenece a un usuario y a una categoría.

| Campo de `expenses` | Tipo | Notas |
|---|---|---|
| `id` | INT, PK | Autoincremental |
| `user_id` | INT, FK → users | `ON DELETE CASCADE` |
| `category_id` | INT, FK → categories | `ON DELETE RESTRICT` |
| `description` | VARCHAR(255) | |
| `amount` | DECIMAL(10,2) | Evita errores de redondeo |
| `note` | TEXT, opcional | |
| `payment_method` | ENUM | `efectivo`, `tarjeta`, `transferencia`, `otro` |
| `date` | DATE | `YYYY-MM-DD` |
| `created_at` | TIMESTAMP | Lo genera la base |

Las interfaces TypeScript están en `src/app/models/`: `Expense`, `NewExpense`, `Category`, `User`, `PaymentMethod` y `ApiResponse<T>`.

---

## 📁 Estructura del repositorio

```
projectmobile/
├─ src/
│  ├─ app/
│  │  ├─ models/            Interfaces del dominio
│  │  ├─ services/
│  │  │  ├─ api-client.service.ts         axios + interceptor de errores
│  │  │  ├─ api-config.service.ts         IP del servidor (localStorage)
│  │  │  ├─ expense.service.ts            un método por verbo HTTP
│  │  │  ├─ category.service.ts / profile.service.ts / auth.service.ts
│  │  │  ├─ expense.repository.ts         caché + outbox (Ionic Storage)
│  │  │  ├─ storage.service.ts
│  │  │  ├─ connection.service.ts         estado de red (@capacitor/network)
│  │  │  ├─ ui-feedback.service.ts        loading y toasts
│  │  │  ├─ save-feedback.service.ts      sonido + vibración
│  │  │  ├─ graphql-client.service.ts     cliente GraphQL (axios)
│  │  │  ├─ expense-graphql.service.ts    queries y mutations
│  │  │  ├─ sqlite.service.ts             conexión y transacciones SQLite
│  │  │  ├─ expense-sqlite.repository.ts  primera carga, paginación y sync
│  │  │  └─ edited-photo.service.ts / photo-editor.service.ts
│  │  ├─ tabs/  tab2/ (Inicio)  tab3/ (Agregar)  dashboard/
│  │  ├─ expenses-table/    Tabla paginada + indicador de red
│  │  ├─ photo-editor/      Editor de fotos
│  │  └─ profile/           Perfil y EXIF
│  ├─ assets/
│  │  ├─ sounds/            caja-registradora.mp3, eliminar.mp3
│  │  └─ db/                expenses.seed.json (primera carga de SQLite)
│  └─ environments/         apiUrl y graphqlUrl
├─ android/                 Proyecto nativo de Capacitor
└─ README.md

login-api/                  API REST en PHP (va en htdocs de XAMPP)
├─ db.php
└─ expenses.php  categories.php  profile.php  login.php  register.php

server/                     Endpoint GraphQL en Node.js
├─ src/  index.js  schema.js  resolvers.js  db.js  validation.js
├─ scripts/  sql-to-seed.js  smoke-test.js
└─ .env.example
```

---

## 🚀 Instalación

### Requisitos

- Node.js 20 o superior y npm
- Ionic CLI: `npm i -g @ionic/cli`
- XAMPP con Apache en el puerto **8080** y MySQL/MariaDB en el **3307**
- Android Studio, para compilar y ejecutar en el teléfono
- El teléfono y la PC conectados a la **misma red Wi-Fi**

### 1. Base de datos

1. Inicia Apache y MySQL en el panel de XAMPP.
2. En phpMyAdmin crea la base `login_app` e importa el script SQL del proyecto, que crea `users`, `categories` y `expenses` e inserta las categorías.

### 2. API REST (PHP)

1. Copia la carpeta `login-api/` en `C:\xampp\htdocs\`.
2. Revisa los datos de conexión en `db.php`: host, puerto 3307, usuario y contraseña.
3. Prueba en el navegador: `http://localhost:8080/login-api/categories.php`.

### 3. Servidor GraphQL (Node.js)

```bash
cd server
cp .env.example .env      # ajusta usuario y contraseña de MySQL si hace falta
npm install
npm start                 # http://localhost:4000/graphql
```

Variables de `.env`:

```env
DB_HOST=127.0.0.1
DB_PORT=3307
DB_USER=root
DB_PASSWORD=
DB_NAME=login_app
PORT=4000
HOST=0.0.0.0              # para que el celular pueda conectarse
CORS_ORIGIN=*
```

Si abres `http://localhost:4000/graphql` en el navegador aparece **GraphiQL**, donde puedes probar las consultas. El archivo `.env` no se sube al repositorio.

### 4. App Ionic

```bash
cd projectmobile
npm install
ionic serve               # navegador, http://localhost:8100
```

En el **login** escribe la IP de la PC que tiene XAMPP, por ejemplo `192.168.1.167`. La app arma `http://<IP>:8080/login-api` para la API REST y `http://<IP>:4000/graphql` para GraphQL.

### 5. Android

```bash
ionic build
npx cap sync android
npx cap open android      # luego ▶ Run en Android Studio
```

> Corre siempre `ionic build` **antes** de `npx cap sync`. Si no, el teléfono recibe la versión anterior.

---

## 🔌 API REST (PHP)

URL base: `http://<IP>:8080/login-api`

| Endpoint | Métodos | Uso |
|---|---|---|
| `/login.php` | POST | Iniciar sesión |
| `/register.php` | POST | Registrar usuario |
| `/expenses.php` | GET POST PUT PATCH DELETE HEAD OPTIONS | CRUD de gastos |
| `/categories.php` | GET HEAD OPTIONS | Catálogo de categorías |
| `/profile.php` | GET PUT PATCH DELETE HEAD OPTIONS | Perfil del usuario |

### `/expenses.php`

| Verbo | Parámetros | Acción | Éxito | Errores |
|---|---|---|---|---|
| GET | `?user_id=` o `?id=` | Lista los gastos de un usuario o devuelve uno | 200 | 404 |
| POST | cuerpo JSON | Crea un gasto | 201 | 422, 409 |
| PUT | `?id=` + cuerpo | Reemplaza el gasto completo | 200 | 404, 422, 409 |
| PATCH | `?id=` + cuerpo | Actualiza solo los campos enviados | 200 | 404, 422, 409 |
| DELETE | `?id=` | Elimina un gasto | 200 | 404 |
| HEAD | `?id=` | Comprueba si existe, sin cuerpo | 200 | 404 |
| OPTIONS | — | Preflight CORS | 200 | — |

### Formato de respuesta

Todas las respuestas usan la misma envoltura:

```ts
interface ApiResponse<T> {
  ok: boolean;
  message?: string;
  error?: string;
  data?: T;
}
```

```http
POST /login-api/expenses.php
Content-Type: application/json

{ "user_id": 1, "category_id": 1, "description": "Tacos", "amount": 120,
  "payment_method": "efectivo", "date": "2026-10-14", "note": null }
```

```json
{ "ok": true, "message": "Gasto creado",
  "data": { "id": 305, "user_id": 1, "category_id": 1, "description": "Tacos",
            "amount": 120, "payment_method": "efectivo", "date": "2026-10-14" } }
```

```json
{ "ok": false, "error": "La fecha debe tener formato YYYY-MM-DD" }
```

| Código | Significado |
|---|---|
| 200 | Operación correcta |
| 201 | Gasto creado |
| 404 | El gasto no existe |
| 405 | Verbo no soportado (incluye la cabecera `Allow`) |
| 409 | El `user_id` o `category_id` no existen |
| 422 | Datos inválidos: campo vacío, monto ≤ 0, método de pago o fecha incorrectos |
| 500 | Error interno del servidor |

---

## ◈ Endpoint GraphQL (Node.js)

URL: `http://<IP>:4000/graphql`. Los campos usan los mismos nombres que las columnas de MySQL (snake_case), así encajan directo en la interfaz `Expense` de la app.

### Queries

| Query | Para qué sirve |
|---|---|
| `health` | Ping del indicador de red: indica si responden el servidor (`ok`) y la base (`db`). |
| `expenses(user_id, page, pageSize, filter, sortBy, sortDir)` | Lista paginada. Devuelve `items`, `pageInfo` y `totalAmount`, que suma todos los registros filtrados y no solo la página. |
| `expense(id)` | Un gasto por id, o `null` si no existe. |
| `expensesSnapshot(user_id)` | Todos los gastos del usuario. Es la primera carga que la app guarda en SQLite. |

`filter` acepta `search` (busca en la descripción y la nota), `category_id`, `payment_method`, `dateFrom` y `dateTo`. `sortBy` acepta `date`, `amount`, `description`, `created_at` o `id`, y `sortDir` acepta `ASC` o `DESC`.

### Mutations

| Mutation | Para qué sirve |
|---|---|
| `createExpense(input)` | Crea un gasto. |
| `updateExpense(id, changes)` | Actualiza solo los campos enviados. |
| `deleteExpense(id)` | Elimina un gasto. |
| `syncExpenses(ops)` | Aplica en orden los cambios hechos sin conexión, cada uno en **su propia transacción** (máximo 500). Devuelve un resultado por cambio, identificado con `client_ref`. |

### Ejemplos

```graphql
query {
  expenses(user_id: 1, page: 1, pageSize: 10, filter: { search: "uber" }) {
    items { id description amount date payment_method }
    pageInfo { page total totalPages hasNextPage }
    totalAmount
  }
}
```

```graphql
mutation {
  syncExpenses(ops: [
    { client_ref: "a1", op: CREATE,
      create: { user_id: 1, category_id: 2, description: "Prueba offline",
                amount: 250, date: "2026-10-24" } },
    { client_ref: "a2", op: DELETE, id: 306 }
  ]) { client_ref ok error code expense { id } }
}
```

### Errores

Las validaciones regresan un `GraphQLError` con un mensaje claro y uno de estos códigos: `BAD_USER_INPUT`, `NOT_FOUND`, `CONFLICT` o `INTERNAL`. Los errores inesperados se ocultan al cliente (`maskedErrors`).

---

## 💾 Persistencia local y sincronización

### Ionic Storage (Inicio, Dashboard y Agregar)

| Clave | Contenido |
|---|---|
| `expenses_cache` | Gastos que se muestran en pantalla |
| `expenses_outbox` | Cola de operaciones pendientes (create, update, delete) |
| `expenses_last_sync` | Hora de la última sincronización exitosa |
| `categories` | Copia de las categorías para usarlas sin red |
| `home_filter` | Filtros elegidos en Inicio |

Cómo funciona:

1. Cada cambio se aplica primero a la caché y se agrega a la cola.
2. `flush()` envía la cola a la API con el verbo que corresponde. Un **candado** evita que dos sincronizaciones simultáneas creen gastos duplicados.
3. Un gasto creado sin conexión usa un **id temporal negativo**, que se cambia por el id real cuando la API responde.
4. Según la respuesta:
   - **2xx:** el cambio sale de la cola.
   - **Error de red:** se queda en la cola para reintentar.
   - **404 en un DELETE:** se toma como éxito.
   - **4xx/5xx:** se descarta, se revierte en la caché y se muestra el error.
5. Al final, `GET /expenses.php` reemplaza la caché con los datos del servidor, que es la fuente de verdad.

### SQLite (pestaña Tabla)

- Tablas locales: `expenses`, `outbox` y `meta`. Cada alta, edición o borrado guarda la fila y su entrada en `outbox` **en una sola transacción**.
- **Primera carga**, una vez por usuario en cada dispositivo:
  - Si el servidor responde, se usa `expensesSnapshot`.
  - Si no responde, se carga `assets/db/expenses.seed.json`, que es el dump de phpMyAdmin convertido con `server/scripts/sql-to-seed.js`.
- La tabla siempre lee de SQLite, con paginación `LIMIT/OFFSET` local.
- Con conexión, `syncExpenses` envía la cola y después se refresca SQLite sin pisar las filas que tienen cambios pendientes.
- Reintenta al reconectar, cada 20 segundos o con el botón ⟳.
- En Android se usa SQLite nativo. En el navegador se usa `jeep-sqlite`, que guarda con `sql.js` (WASM) en IndexedDB.

Para regenerar el seed después de exportar un dump nuevo:

```bash
node server/scripts/sql-to-seed.js expenses.sql src/assets/db/expenses.seed.json
```

---

## 📶 Manejo de errores de red

- `ConnectionService` detecta la red con `@capacitor/network`, porque `navigator.onLine` no es confiable dentro del WebView de Android. Al reconectar, la app sincroniza sola.
- El interceptor de `ApiClientService` convierte cualquier falla en un `ApiError` con un mensaje legible. Distingue un error de red, que se reintenta, de un rechazo del servidor, que se revierte.
- Las peticiones tienen un timeout de 10 segundos.

| Indicador | Dónde |
|---|---|
| Aviso rojo "Sin conexión" / verde "De vuelta en línea" | Toda la app |
| Barra "En línea / Sin conexión", "N pendiente(s)" y "Últ. sync HH:mm" | Inicio |
| Aviso de datos locales con botón Reintentar | Inicio |
| Indicador GraphQL: *Sin conexión*, *Servidor no disponible*, *Base de datos no disponible*, *Sincronizando…* o *En línea / Al día* | Tabla |

---

## 🔊 Elemento multimedia

`SaveFeedbackService` reproduce un sonido y hace vibrar el teléfono **solo cuando la acción se completó**, ya sea en el servidor o en la cola sin conexión. Si la API rechaza el cambio o el formulario está incompleto, no suena.

| Acción | Sonido | Vibración |
|---|---|---|
| Agregar o editar un gasto | `caja-registradora.mp3` (~0.9 s) | `ImpactStyle.Medium` |
| Eliminar un gasto | `eliminar.mp3` (~0.6 s, tono descendente) | `ImpactStyle.Light` |

Los sonidos se generaron por síntesis con Python y ffmpeg, así que no tienen derechos de terceros. Se precargan al iniciar el servicio.

> Si no se oye nada, sube el **volumen multimedia** del teléfono, no el del timbre. En el emulador y en el navegador no hay vibración.

---

## 📦 Generar el APK

En Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.

El archivo queda en:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

Para instalarlo en otro teléfono, activa "instalar apps de orígenes desconocidos". El APK necesita que XAMPP y el servidor GraphQL estén encendidos y en la misma red Wi-Fi.

---

## 🧩 Problemas conocidos

| Problema | Solución |
|---|---|
| La app no conecta desde el celular | Escribe en el login la IP de la PC, no `localhost`. Revisa que el teléfono y la PC estén en la misma Wi-Fi y que el firewall permita los puertos 8080 y 4000. |
| El login falla en Android aunque la IP sea correcta | Bloqueo de contenido mixto. `capacitor.config.ts` debe tener `androidScheme: 'http'` y el manifiesto `usesCleartextTraffic="true"`. |
| Error de Gradle sobre `InternalProblems` | El proyecto quedó en Gradle 9.x. Regresa a `gradle-8.14.3-all.zip` en `android/gradle/wrapper/gradle-wrapper.properties` y rechaza el "Upgrade Gradle" de Android Studio. |
| `sql-wasm.wasm` no encontrado en `ionic serve` | En `angular.json`, dentro de `assets`, agrega `{ "glob": "sql-wasm.wasm", "input": "node_modules/sql.js/dist", "output": "assets" }`. |
| El editor de fotos guarda con marca de agua | Es la versión de prueba de PhotoEditor SDK. Pega una licencia en `photoEditorLicense` de `environment.ts`. |
| PhotoEditor SDK falla con React 19 | Usa `react@18.3.1` y `react-dom@18.3.1`. |

---

## 🗓️ Historial de versiones

| Versión | Contenido |
|---|---|
| **1.0** (Unidad I) | Proyecto Ionic, navegación por pestañas, modelo de datos, CRUD, persistencia local, manejo de errores y operación offline básica. |
| **2.0** (Unidad II) | Arquitectura cliente-servidor, API REST con 7 verbos, CRUD remoto, sincronización con cola y candado, detección de red con `@capacitor/network`, IP configurable, despliegue en Android, dashboard 3D, editor de fotos, EXIF, sonido y vibración. |
| **2.1** | Endpoint GraphQL en Node.js y pestaña Tabla con paginación, SQLite offline con primera carga desde el dump SQL, sincronización transaccional e indicador de estado de red. |

---

## 🤖 Desarrollo asistido por IA

El proyecto se desarrolló con apoyo de Claude (Anthropic) para analizar código, proponer soluciones y diagnosticar errores de despliegue. Las decisiones de alcance, la compilación en Android Studio y las pruebas en el dispositivo las hizo la autora. El detalle está en la bitácora de IA del documento de entrega.
