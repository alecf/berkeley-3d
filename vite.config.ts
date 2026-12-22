import { defineConfig } from 'vite'
export default defineConfig({ base: './', build: { target: 'es2023', chunkSizeWarningLimit: 8000 }, server: { port: 5188 }, preview: { port: 5189 } })
