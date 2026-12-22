import { defineConfig } from 'vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
// `npm run lan` serves over self-signed HTTPS: phones only share their location with secure pages
export default defineConfig(({ mode }) => ({ base: './', plugins: mode === 'lan' ? [basicSsl()] : [], build: { target: 'es2023', chunkSizeWarningLimit: 8000 }, server: { port: 5188 }, preview: { port: 5189 } }))
