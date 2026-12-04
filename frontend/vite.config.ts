import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const backendHttpTarget = process.env.VITE_BACKEND_TARGET || 'http://localhost:8000'
const backendWsTarget = backendHttpTarget.replace(/^http/, 'ws')

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Allow access from any host (needed for a public tunnel to the dev server).
    host: true,
    allowedHosts: true,
    proxy: {
      // The frontend only ever calls relative URLs; Vite forwards them to the
      // FastAPI backend so a single tunnel to this dev server works for phones.
      '/api': {
        target: backendHttpTarget,
        changeOrigin: true,
      },
      '/health': {
        target: backendHttpTarget,
        changeOrigin: true,
      },
      '/ws': {
        target: backendWsTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
})
