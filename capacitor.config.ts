import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: "io.ionic.demo.pg.cap.ng",
  appName: "PocketTracker",
  npmClient: "npm",
  webDir: "www",
  server: {
    androidScheme: "http"
  }
};

export default config;