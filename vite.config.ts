import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tw from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
export default defineConfig({ plugins: [react(), tw(), VitePWA({ registerType: 'autoUpdate', manifest: {
  name: 'SETUP+ Manager', short_name: 'SETUP+', lang: 'ar', dir: 'rtl', display: 'standalone', background_color: '#eef2f9', theme_color: '#0b1a3a',
  icons: [192, 512].map(s => ({ src: `icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })) } })] });
