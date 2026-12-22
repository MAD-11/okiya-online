import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeManifestIcons: false,
      manifest: {
        id: '/',
        name: 'Окийя',
        short_name: 'Окийя',
        description: 'Онлайн-версия японской настольной игры Окийя: дуэли с другом, ботом и пазлы.',
        lang: 'ru',
        theme_color: '#0f0f14',
        background_color: '#0f0f14',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
        categories: ['games'],
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/socket\.io/, /^\/health/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            // Socket.IO — всегда сеть, никогда кэш
            urlPattern: /^https?:\/\/.*\/socket\.io/,
            handler: 'NetworkOnly',
          },
          {
            // Health check — сеть
            urlPattern: /\/health$/,
            handler: 'NetworkOnly',
          },
          {
            // Шрифты — кэш навсегда
            urlPattern: /\.(?:woff2|woff|ttf|otf)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'fonts',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
            },
          },
        ],
      },
    }),
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('socket.io') ||
            id.includes('engine.io') ||
            id.includes('/node_modules/ws/')
          ) {
            return 'realtime';
          }
          return 'vendor';
        },
      },
    },
  },
});