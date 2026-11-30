// This file can be replaced during build by using the `fileReplacements` array.
// `ng build` replaces `environment.ts` with `environment.prod.ts`.
// The list of file replacements can be found in `angular.json`.

export const environment = {
  production: false,
  // URL base de la API PHP (XAMPP). Un solo lugar para el host.
  apiUrl: 'http://192.168.1.167:8080/login-api',
  // Endpoint GraphQL (Node.js, carpeta server/). Si en el login se
  // configuró otra IP, la app usa http://<esa IP>:4000/graphql.
  graphqlUrl: 'http://192.168.1.167:4000/graphql',
  // Servicio de mapas en Python con leafmap (carpeta geo-map/).
  // Si en el login se configuró otra IP, la app usa http://<esa IP>:8000.
  mapUrl: 'http://192.168.1.167:8000',
  // Licencia de PhotoEditor SDK (img.ly). Vacía = funciona con marca de agua.
  // Pega aquí el contenido del archivo license.json como string.
  photoEditorLicense: '',
};
