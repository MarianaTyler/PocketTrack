# PocketTracker 💸

**Aplicación móvil de gastos personales que se adapta al contexto: dónde estás, qué conexión tienes y qué hora es.**

Versión **3.0** · Proyecto académico · Autora: **Mariana Andrade**

Ionic 9 · Angular 22 (NgModules) · TypeScript · Capacitor 8 · PHP + MySQL · GraphQL (Node.js) · Python + leafmap

---

## Contenido

1. [Qué hace](#qué-hace)
2. [Arquitectura](#arquitectura)
3. [Tecnologías](#tecnologías)
4. [Estructura del proyecto](#estructura-del-proyecto)
5. [Instalación y ejecución](#instalación-y-ejecución)
6. [API REST (PHP)](#api-rest-php)
7. [API GraphQL (Node.js)](#api-graphql-nodejs)
8. [Servicio de mapas (Python)](#servicio-de-mapas-python)
9. [Base de datos](#base-de-datos)
10. [Trabajo offline y recuperación de conexión](#trabajo-offline-y-recuperación-de-conexión)
11. [Comportamiento dependiente del contexto](#comportamiento-dependiente-del-contexto)
12. [Permisos](#permisos)
13. [Manejo de errores](#manejo-de-errores)
14. [Pruebas](#pruebas)
15. [Desarrollo con IA](#desarrollo-con-ia)
16. [Historial de versiones](#historial-de-versiones)

---

## Qué hace

| Pestaña | Función |
|---|---|
| **Inicio** | Lista de gastos con totales del mes y del año, filtros por fecha y categoría, edición y borrado. Indicador de conexión y de cambios pendientes. |
| **Dashboard** | Tres gráficas 3D con Three.js (barras, pastel y línea), con selector de año y mes. |
| **Tabla** | Tabla paginada que hace la primera carga desde MySQL por GraphQL y después funciona offline con SQLite. |
| **Mapa** | Mapa de gastos hecho con leafmap, geocercas que dibuja el usuario y resumen de lo gastado en cada zona. |
| **Agregar** | Alta de gastos con ubicación GPS, sonido y vibración al guardar, gastos frecuentes de la zona (R1) y confirmación de gastos inusuales (R4). |
| **Editor** | Editor de fotos (PhotoEditor SDK) para las fotos tomadas con la cámara. |
| **Perfil** | Datos del usuario, foto de perfil con metadatos EXIF, envío de EXIF por Bluetooth LE y panel de reglas de contexto. |

También incluye **login** y **registro en 3 pasos**, con `AuthGuard` para proteger las pestañas.

---

## Arquitectura

Arquitectura **cliente-servidor**. La app es el cliente y habla con tres servicios que corren en la misma PC. Los tres usan la base de datos MySQL. La IP del servidor se escribe en la pantalla de login, así que si cambia la red no hay que recompilar.

```mermaid
flowchart LR
  subgraph Phone["📱 App Ionic (Android · Capacitor 8)"]
    direction TB
    UI["Páginas<br/>Inicio · Dashboard · Tabla · Mapa<br/>Agregar · Editor · Perfil"]
    SRV["Servicios Angular<br/>ExpenseRepository · ContextService<br/>RulesService · ConnectionService"]
    LOCAL[("Persistencia local<br/>Ionic Storage · SQLite<br/>Preferences · Filesystem")]
    NATIVE["Plugins nativos<br/>GPS · Cámara · Red · Haptics<br/>Bluetooth LE"]
    UI --> SRV
    SRV --> LOCAL
    SRV --> NATIVE
  end

  subgraph PC["💻 Servidor (PC con XAMPP)"]
    direction TB
    PHP["API REST · PHP + PDO<br/>:8080 /login-api"]
    GQL["API GraphQL · Node.js<br/>:4000 /graphql"]
    PY["Servicio de mapas<br/>Python + leafmap · :8000"]
    DB[("MySQL / MariaDB<br/>login_app · :3307")]
    PHP --> DB
    GQL --> DB
    PY --> DB
  end

  SRV -- "axios · JSON<br/>CRUD, login, perfil" --> PHP
  SRV -- "GraphQL<br/>paginación y sync" --> GQL
  SRV -- "geocercas (REST)" --> PY
  UI -- "iframe /mapa" --> PY
```

**Patrón offline-first.** Las pantallas nunca llaman directo a la API. Hablan con un repositorio (`ExpenseRepository` o `ExpenseSqliteRepository`), que guarda primero en el teléfono y después sincroniza con el servidor.

```
Página  →  Repositorio  →  Almacén local (siempre)
                       ↘  Cola de cambios  →  API (cuando hay conexión)
```

---

## Tecnologías

| Capa | Tecnología |
|---|---|
| Frontend | Ionic 9, Angular 22 con NgModules, TypeScript 6, SCSS (paleta verde `#27ae60`) |
| Nativo | Capacitor 8: Geolocation, Camera, Network, Haptics, Filesystem, Preferences, StatusBar · Bluetooth LE (`@capacitor-community/bluetooth-le` + `cordova-plugin-ble-peripheral`) |
| Persistencia local | `@ionic/storage-angular`, `@capacitor-community/sqlite` (`jeep-sqlite` en el navegador), Preferences, Filesystem |
| HTTP | axios (por requisito, en lugar de `HttpClient`) |
| Gráficas y multimedia | Three.js, PhotoEditor SDK, exifr |
| API REST | PHP 8.2 con PDO, en XAMPP (Apache, puerto 8080) |
| API GraphQL | Node.js (carpeta `server/`) |
| Mapas | Python + leafmap (carpeta `geo-map/`) |
| Base de datos | MariaDB 10.4 (puerto 3307) |

---

## Estructura del proyecto

```
projectmobile/
├── src/app/
│   ├── login/             Inicio de sesión e IP del servidor
│   ├── tab1/              Registro en 3 pasos
│   ├── tab2/              Inicio: lista, filtros, totales
│   ├── tab3/              Agregar gasto
│   ├── dashboard/         Gráficas 3D (Three.js)
│   ├── expenses-table/    Tabla GraphQL + SQLite
│   ├── map/               Mapa (iframe a leafmap) y geocercas
│   ├── photo-editor/      Editor de fotos
│   ├── profile/           Perfil, EXIF, Bluetooth y panel de reglas
│   ├── tabs/              Barra de pestañas
│   ├── models/            Interfaces (Expense, Category, ApiResponse<T>…)
│   ├── services/          Lógica: repositorios, API, red, GPS, contexto, reglas
│   └── utils/date.ts      Fechas en la hora local del teléfono
├── src/assets/
│   ├── sounds/            Sonidos al guardar
│   └── db/expenses.seed.json   Semilla para la primera carga de SQLite
├── pruebas/               Pruebas automatizadas de la lógica (npm run test:logica)
├── server/                API GraphQL (Node.js)
├── geo-map/               Servicio de mapas (Python + leafmap)
├── android/               Proyecto nativo de Android (Capacitor)
└── login-api/             API REST en PHP · se copia a C:\xampp\htdocs\login-api
```

---

## Instalación y ejecución

### Requisitos

- Node.js 22 o más reciente y npm
- Ionic CLI: `npm install -g @ionic/cli`
- XAMPP (Apache y MySQL)
- Python 3.10 o más reciente
- Android Studio, para generar el APK

### 1. Base de datos

1. Inicia **MySQL** en XAMPP.
2. En phpMyAdmin (`http://localhost:8080/phpmyadmin`), importa `login_app.sql`.
3. Si partes de una base anterior, corre también `login-api/geolocalizacion.sql` y `login-api/geocercas.sql`.

### 2. API REST (PHP)

1. Copia la carpeta `login-api/` a `C:\xampp\htdocs\`.
2. Revisa los datos de conexión en `login-api/db.php` (host `127.0.0.1`, puerto `3307`, base `login_app`).
3. Inicia **Apache**. Para probarla: `http://localhost:8080/login-api/categories.php`.

### 3. API GraphQL (Node.js)

```bash
cd server
npm install
cp .env.example .env      # pon aquí tus datos de MySQL
npm start                 # http://localhost:4000/graphql
```

### 4. Servicio de mapas (Python)

```bash
cd geo-map
python -m venv .venv
.venv\Scripts\activate          # En Mac/Linux: source .venv/bin/activate
pip install -r requirements.txt
python map_server.py            # http://localhost:8000
```

### 5. App

```bash
npm install
ionic serve                     # en el navegador: http://localhost:8100
```

En la pantalla de login, escribe la **IP de tu PC** (con `ipconfig`, en "Dirección IPv4"). La app arma sola las tres direcciones: `:8080/login-api`, `:4000/graphql` y `:8000`.

### 6. Android (APK)

```bash
ionic build
npx cap sync android
npx cap open android
```

En Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**. El archivo queda en `android/app/build/outputs/apk/debug/app-debug.apk`.

> El teléfono debe estar en la **misma red Wi-Fi** que la PC. Con datos móviles no llega al servidor local; ese caso lo maneja la regla R3.

---

## API REST (PHP)

Base: `http://<IP>:8080/login-api`. Todas las respuestas tienen la misma forma, que coincide con la interface `ApiResponse<T>` del frontend:

```json
{ "ok": true, "data": { }, "message": "Gasto creado", "error": null }
```

| Endpoint | Métodos | Descripción |
|---|---|---|
| `login.php` | POST | Inicia sesión (`password_verify`) |
| `register.php` | POST | Crea un usuario (`password_hash`) |
| `profile.php` | GET, HEAD, PUT, PATCH, DELETE | Ver, editar o eliminar la cuenta (`?id=`) |
| `categories.php` | GET, HEAD | Lista de categorías |
| `expenses.php` | GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS | CRUD de gastos. `?user_id=` para listar, `?id=` para uno. Acepta `latitude` y `longitude` opcionales. |

Las consultas usan **sentencias preparadas de PDO** y `db.php` responde el preflight `OPTIONS` de CORS.

| Código | Cuándo |
|---|---|
| 200 / 201 | Éxito / recurso creado |
| 400 / 422 | Datos faltantes o inválidos (por ejemplo, un método de pago fuera del ENUM) |
| 401 | Credenciales incorrectas |
| 404 | No existe el recurso |
| 405 | Método HTTP no permitido en ese endpoint |
| 409 | El correo ya está registrado |
| 500 | Error de conexión a la base de datos |

---

## API GraphQL (Node.js)

Endpoint: `http://<IP>:4000/graphql`. Lo usa la pestaña **Tabla**:

- **`expenses(...)`**: consulta paginada para la primera carga en SQLite.
- **`syncExpenses`**: mutación que envía en un solo lote los cambios hechos sin conexión.

---

## Servicio de mapas (Python)

Base: `http://<IP>:8000`.

| Ruta | Método | Descripción |
|---|---|---|
| `/mapa?user_id=&radio=&lat=&lng=` | GET | Página HTML del mapa (leafmap), que se carga en un `<iframe>` |
| `/salud` | GET | Estado del servicio y de su conexión a MySQL |
| `/geocercas?user_id=` | GET, POST | Lista o crea geocercas |
| `/geocercas/{id}` | PATCH, DELETE | Edita o borra una geocerca |
| `/geocercas/{id}/resumen` | GET | Total gastado dentro de la geocerca |

El mapa y la app se comunican con `postMessage`, y la app revisa el origen de cada mensaje antes de usarlo.

---

## Base de datos

`login_app` (MariaDB 10.4):

| Tabla | Contenido |
|---|---|
| `users` | Cuentas; contraseña cifrada con `password_hash` |
| `categories` | 7 categorías (Comida, Transporte, Entretenimiento, Hogar, Salud, Otros, Personalizada) |
| `expenses` | Gastos: monto, categoría, método de pago (ENUM), fecha, nota, `latitude`, `longitude` |
| `geofences` | Geocercas por usuario: nombre, color, puntos (JSON) y si está activa |

Llaves foráneas con `ON DELETE CASCADE`: al eliminar un usuario se borran sus gastos y sus geocercas.

---

## Trabajo offline y recuperación de conexión

- **Detección de red:** `ConnectionService` con `@capacitor/network` distingue Wi-Fi, datos móviles y sin conexión.
- **Avisos:** barra de estado y avisos flotantes "Sin conexión" (rojo) y "De vuelta en línea" (verde).
- **Cola de cambios:** cada alta, edición o borrado se guarda en el teléfono y se encola. Al reconectar, la cola se envía sola.
- **Ids temporales:** los gastos creados sin conexión usan un id negativo hasta que la API devuelve el real.
- **Protecciones:**
  - Un candado evita que dos sincronizaciones envíen lo mismo dos veces.
  - Un candado de almacenamiento evita que un cambio hecho a media sincronización se pierda.
  - Si un gasto se edita o borra mientras su alta va en camino, el cambio se convierte en `update` o `delete` sobre el id real.
- **Tabla:** SQLite con su propia cola (`outbox`) que se sincroniza por GraphQL con `syncExpenses`.

---

## Comportamiento dependiente del contexto

`ContextService` junta tres señales y `RulesService` decide qué reglas están activas:

| Señal | Fuente |
|---|---|
| **Zona** | GPS (sensor de ubicación) + geocercas: dentro o fuera de cada zona, con algoritmo de punto en polígono |
| **Conexión** | Wi-Fi, datos móviles o sin conexión |
| **Hora** | Día o noche, con la hora local del teléfono |

| Regla | Cuándo | Qué hace |
|---|---|---|
| **R1** | Dentro de una zona y con internet | En Agregar muestra "Estás en Casa · llevas $…" y botones con los gastos frecuentes de esa zona |
| **R2** | Sin conexión | Modo sin conexión en Agregar y Mapa; todo se guarda local |
| **R3** | Datos móviles | Ahorro de datos: el mapa no se carga hasta que el usuario lo pide |
| **R4** | De noche y fuera de tus zonas | Pide confirmar los gastos mayores a $500 ("Gasto inusual") |

En **Perfil → Reglas de contexto** se ve en vivo el estado de cada señal y qué reglas están activas.

---

## Permisos

| Permiso | Para qué | Si se niega |
|---|---|---|
| Ubicación | Guardar dónde se hizo cada gasto y calcular la zona. Revisa primero con `checkPermissions()` y solo pregunta si hace falta. Distingue ubicación precisa, aproximada (Android 12+) y GPS apagado | El gasto se guarda sin coordenadas y las reglas de zona no se activan |
| Cámara y fotos | Foto de perfil y editor | Capacitor muestra el diálogo del sistema; si se niega, no se cambia la foto |
| Bluetooth (`BLUETOOTH_SCAN`, `BLUETOOTH_CONNECT`) | Compartir EXIF entre dos teléfonos (Android 12+) | La función se desactiva con un aviso |

Los permisos se piden en el momento de usar la función, no al abrir la app.

---

## Manejo de errores

- **`toApiError()`** convierte cualquier error de axios en un objeto uniforme `{ status, message, isNetwork }`. Si es de red, el cambio se encola; si es de validación, se muestra el mensaje que manda la API.
- **Timeouts** en todas las llamadas: la app no se queda cargando para siempre.
- **Validación** de formularios antes de enviar, y de nuevo en el servidor.
- **Sesión dañada** en el almacenamiento: se trata como "sin sesión" en vez de dejar la app en blanco.
- **Servicio de mapas caído:** se revisa `/salud` y se muestra un aviso en lugar del mapa.

---

## Pruebas

### Pruebas automatizadas de la lógica

```bash
npm run test:logica
```

19 pruebas que corren en la PC, sin teléfono ni XAMPP. Usan datos reales de la base:

| Grupo | Pruebas |
|---|---|
| Fechas en hora local | T01–T02 |
| Sincronización offline (con 40 repeticiones con tiempos distintos) | T03–T07 |
| Geocercas (punto en polígono) | T08–T10 |
| Reglas R1–R4 | T11–T14 |
| Errores de la API y URL dinámica | T15–T17 |
| Sesión y cambio de usuario | T18–T19 |

En la auditoría de la v3.0, el código original pasaba **12 de 19**; con las correcciones pasan **19 de 19**.

### Pruebas funcionales

Probadas en un Pixel 7 Pro: registro, login, CRUD con y sin conexión, sincronización al reconectar, filtros, dashboard, cámara y editor, mapa y geocercas, y los cuatro escenarios de las reglas R1–R4.

---

## Desarrollo con IA

El proyecto se desarrolló con **Claude (Anthropic)** como asistente de programación. La IA propuso el diseño y escribió la primera versión de la mayoría de los servicios. Todo el código se revisó, se probó en el dispositivo y se ajustó.

- **Cómo identificarlo:** los archivos generados con IA empiezan con un encabezado de comentario enmarcado (`// ======`) que explica qué hace el archivo.
- **Cómo se verificó:** compilación en modo estricto (`strictTemplates`), pruebas en el teléfono para cada función y las pruebas automatizadas de `pruebas/`.
- **Errores de la IA que se encontraron y corrigieron:**
  - Fecha calculada en UTC con `toISOString()`: los gastos de la noche quedaban con fecha del día siguiente.
  - Gastos perdidos por una condición de carrera en la sincronización.
  - Ids temporales repetidos en Windows.
  - Una librería de Node (`better-sqlite3`) instalada en la app móvil.

El detalle de cada unidad está en la **Bitácora de desarrollo con IA**.

---

## Historial de versiones

| Versión | Contenido |
|---|---|
| **1.0** | Login y registro, CRUD de gastos, persistencia offline, tolerancia a fallos, perfil con EXIF, dashboard 3D |
| **2.0** | API REST completa, GraphQL + SQLite, sincronización, multimedia (sonido, vibración, editor de fotos), Bluetooth LE |
| **3.0** | Geolocalización, mapa con leafmap, geocercas, reglas de contexto R1–R4, auditoría técnica y pruebas automatizadas |

---

Mariana Andrade · 2026
