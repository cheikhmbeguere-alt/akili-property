import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true, // expose sur le réseau local (0.0.0.0)
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true
      },
      // Connecteur Claude : OAuth à la racine du serveur (comme en production)
      '/oauth': { target: 'http://localhost:3000', changeOrigin: true },
      '/.well-known/oauth-': { target: 'http://localhost:3000', changeOrigin: true },
    }
  }
})
