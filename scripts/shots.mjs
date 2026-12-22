// Renders the named views in headless Chromium with the real GPU. usage: node scripts/shots.mjs [outDir] [name ...]
import { chromium } from 'playwright'
import { mkdirSync } from 'fs'
export const VIEWS = {
  overview: { place: 0, time: 16.8 }, campanile: { place: 1, time: 16.5 }, stadium: { place: 2, time: 15 }, downtown: { place: 3, time: 10 }, telegraph: { place: 4, time: 11 }, fourth: { place: 5, time: 16 },
  marina: { place: 6, time: 17.6 }, solano: { place: 7, time: 9.5 }, hills: { place: 8, time: 18.4 }, claremont: { place: 9, time: 16 }, night: { place: 3, time: 20.2 }, sunset: { place: 1, time: 18.75 },
  fog: { place: 0, time: 8.2, fog: .55 }, mini: { place: 4, time: 15, mini: true }, walk: { place: 4, time: 15.5, mode: 'walk' }, ride: { place: 3, time: 16, mode: 'ride' },
  names: { view: { at: [-122.2690, 37.8705], dist: 1300, from: 10, pitch: 42 }, time: 14 }, blocks: { view: { at: [-122.2686, 37.8716], dist: 330, from: 20, pitch: 42 }, time: 13 }, corner: { view: { at: [-122.2588, 37.8672], dist: 75, from: 350, pitch: 24 }, time: 13 }, people: { view: { at: [-122.2589, 37.8676], dist: 26, from: 352, pitch: 14 }, time: 13 }, dark: { place: 3, time: 1.5 }, hood: { view: { at: [-122.2790, 37.8800], dist: 420, from: 100, pitch: 38 }, time: 11 },
}
const [out = 'docs/screenshots', ...names] = process.argv.slice(2), url = process.env.URL ?? 'http://localhost:5188/'
mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1600, height: 900 } }), logs = new Set()
p.on('console', m => ['error', 'warning'].includes(m.type()) && logs.size < 12 && logs.add(m.text().slice(0, 900))); p.on('pageerror', e => logs.add('PAGEERROR ' + e.stack?.slice(0, 600)))
const t0 = Date.now(); await p.goto(url); const ready = await p.waitForFunction('window.__city', null, { timeout: 50000 }).then(() => 1, () => 0)
if (ready) {
  console.log('ready in', ((Date.now() - t0) / 1000).toFixed(1), 's'); await p.waitForTimeout(1200)
  for (const n of names.length ? names : Object.keys(VIEWS)) { await p.evaluate(v => window.__city.shot(v), { day: '10-04', ...VIEWS[n] }); await p.waitForTimeout(1500); await p.evaluate(() => window.__city.step(8)); await p.waitForTimeout(300); await p.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 88 })
    const s = await p.evaluate(async () => { let n = 0; const t = performance.now(); await new Promise(r => { const f = () => (++n, performance.now() - t > 700 ? r() : requestAnimationFrame(f)); f() }); return { fps: Math.round(n / (performance.now() - t) * 1000), ...window.__city.stats() } }); console.log(n, JSON.stringify(s)) }
} else { console.log('NOT READY', await p.textContent('#loadmsg')); await p.screenshot({ path: `${out}/_fail.jpg` }) }
if (logs.size) console.log([...logs].join('\n---\n')); await b.close()
