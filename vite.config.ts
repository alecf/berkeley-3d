import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
// A short content hash for each city data file. It goes in the file's URL, so new code never gets an old cached copy
const dir = new URL('public/data/', import.meta.url)
const hashes = Object.fromEntries(readdirSync(dir).map(f => [f, createHash('sha256').update(readFileSync(new URL(f, dir))).digest('hex').slice(0, 8)]))
// `npm run lan` serves over self-signed HTTPS: phones only share their location with secure pages
export default defineConfig(({ mode }) => ({ base: './', define: { __DATA_HASH__: JSON.stringify(hashes) }, plugins: mode === 'lan' ? [basicSsl()] : [], build: { target: 'es2023', chunkSizeWarningLimit: 8000, rolldownOptions: { input: ['index.html', 'how-it-works.html'] } }, server: { port: 5188 }, preview: { port: 5189 } }))
