import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import uploadHandler from './api/upload.js'

const apiMiddlewarePlugin = () => ({
  name: 'api-middleware',
  configureServer(server) {
    server.middlewares.use('/api/upload', uploadHandler)
  },
  configurePreviewServer(server) {
    server.middlewares.use('/api/upload', uploadHandler)
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), apiMiddlewarePlugin()],
})
