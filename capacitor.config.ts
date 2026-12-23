import type { CapacitorConfig } from '@capacitor/cli';

// Ghi chú: Bạn có thể đổi `appId` (ví dụ theo tên miền tổ chức) TRƯỚC khi ký phát hành lần đầu.
const config: CapacitorConfig = {
  appId: 'vn.qlcn.tracuusach',
  appName: 'Tra cứu quy trình điều trị & thuốc theo sách',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#F3FAF8',
  },
};

export default config;
