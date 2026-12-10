import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.veil.explore',
  appName: 'VEIL',
  webDir: 'dist',
  android: {
    backgroundColor: '#07080b',
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
