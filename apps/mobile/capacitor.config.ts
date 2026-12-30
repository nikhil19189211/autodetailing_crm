import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.apexdetail.crm',
  appName: 'DetailingCRM',
  webDir: '../web/dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
