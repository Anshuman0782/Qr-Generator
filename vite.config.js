import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import uploadHandler from './api/upload.js'
import shortenHandler from './api/shorten.js'

const apiMiddlewarePlugin = () => ({
  name: 'api-middleware',
  configureServer(server) {
    server.middlewares.use('/api/upload', uploadHandler)
    server.middlewares.use('/api/shorten', shortenHandler)
  },
  configurePreviewServer(server) {
    server.middlewares.use('/api/upload', uploadHandler)
    server.middlewares.use('/api/shorten', shortenHandler)
  },
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), apiMiddlewarePlugin()],
})
