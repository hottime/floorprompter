import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        id: 'floorprompter-app', // ← 앱 이름이 바뀌어도 유지되는 고유 식별자
        name: 'FloorPrompter - AI 음성 추적 텔레프롬프터',
        short_name: 'FloorPrompter',
        description: '강사의 목소리를 실시간으로 인식해 부드럽게 스크롤되는 무료 웹 프롬프터',
        theme_color: '#0a0a0a',
        background_color: '#0a0a0a',
        display: 'standalone',
      },
    }),
  ],
});