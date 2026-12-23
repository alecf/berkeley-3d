import { defineConfig } from 'cf/config'

// Static site only: `bun run deploy` builds and uploads dist/. The account comes from your `bunx cf auth login`.
export default defineConfig({
  worker: {
    name: 'berkeley-3d',
    compatibilityDate: '2026-12-22',
    domains: ['berkeley-3d.alecf.com'],
    workersDev: false,
  },
})
