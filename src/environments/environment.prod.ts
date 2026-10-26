export const environment = {
  production: true,
  // En producción, cambia esto por la URL real del servidor.
  apiUrl: 'http://192.168.1.167:8080/login-api',
  // Endpoint GraphQL (Node.js, carpeta server/). Si en el login se
  // configuró otra IP, la app usa http://<esa IP>:4000/graphql.
  graphqlUrl: 'http://192.168.1.167:4000/graphql',
  // Licencia de PhotoEditor SDK (img.ly). Vacía = funciona con marca de agua.
  // Pega aquí el contenido del archivo license.json como string.
  photoEditorLicense: '',
};
