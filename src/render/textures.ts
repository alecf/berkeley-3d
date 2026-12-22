/** Every surface texture in the city is painted here on a 2D canvas: albedo + height, from which normal/roughness are derived. */
import * as THREE from 'three'
import { rng } from '../world/data'

const S = 512
type Ctx = CanvasRenderingContext2D
const canvas = (w = S, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c.getContext('2d', { willReadFrequently: true })! }
const grey = (v: number) => `rgb(${v},${v},${v})`

/** One facade layer. a: albedo (tinted in shader, so walls are painted near-white), h: height, r: roughness, g: glass mask. */
interface Layer { a: Ctx; h: Ctx; r: Ctx; g: Ctx }
const layer = (wall: string, rough = 225): Layer => {
  const l = { a: canvas(), h: canvas(), r: canvas(), g: canvas() }
  l.a.fillStyle = wall; l.h.fillStyle = grey(128); l.r.fillStyle = grey(rough); l.g.fillStyle = '#000'
  for (const c of [l.a, l.h, l.r, l.g]) c.fillRect(0, 0, S, S)
  return l
}
const all = (l: Layer, x: number, y: number, w: number, h: number, a: string | null, ht: number | null, r: number | null = null, g: number | null = null) => {
  if (a) { l.a.fillStyle = a; l.a.fillRect(x, y, w, h) }
  if (ht !== null) { l.h.fillStyle = grey(ht); l.h.fillRect(x, y, w, h) }
  if (r !== null) { l.r.fillStyle = grey(r); l.r.fillRect(x, y, w, h) }
  if (g !== null) { l.g.fillStyle = grey(g); l.g.fillRect(x, y, w, h) }
}
function noise(c: Ctx, amt: number, seed: number, scale = 1) {
  const R = rng(seed), w = c.canvas.width, d = c.getImageData(0, 0, w, w), p = d.data
  const n = Math.ceil(w / scale), f = new Float32Array(n * n).map(() => (R() - .5) * amt)
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) { const v = f[((y / scale) | 0) * n + ((x / scale) | 0)], i = (y * w + x) * 4; p[i] += v; p[i + 1] += v; p[i + 2] += v }
  c.putImageData(d, 0, 0)
}
/** rain streaks and soot under sills */
function weather(c: Ctx, seed: number, n = 90, a = .05) {
  const R = rng(seed)
  for (let i = 0; i < n; i++) { const x = R() * S, y = R() * S, h = 20 + R() * 110, g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, `rgba(40,34,28,${a})`); g.addColorStop(1, 'rgba(40,34,28,0)'); c.fillStyle = g; c.fillRect(x, y, 1 + R() * 5, h) }
}
function win(l: Layer, x: number, y: number, w: number, h: number, o: { frame?: string; fw?: number; mx?: number; my?: number; sill?: boolean; glass?: string; arch?: boolean } = {}) {
  const { frame = '#f4f1ea', fw = 6, mx = 1, my = 1, sill = true, glass = '#26323a' } = o
  all(l, x - fw, y - fw, w + 2 * fw, h + 2 * fw, frame, 168, 170)
  const gr = l.a.createLinearGradient(x, y, x + w * .4, y + h); gr.addColorStop(0, '#54666f'); gr.addColorStop(.5, glass); gr.addColorStop(1, '#1b2429')
  l.a.fillStyle = gr; l.a.fillRect(x, y, w, h); all(l, x, y, w, h, null, 70, 22, 255)
  l.a.fillStyle = 'rgba(235,228,212,.35)'; l.a.fillRect(x, y, w, h * .22)                      // blind
  for (let i = 1; i <= mx; i++) all(l, x + (w * i) / (mx + 1) - 1.5, y, 3, h, frame, 130, 170, 0)
  for (let i = 1; i <= my; i++) all(l, x, y + (h * i) / (my + 1) - 1.5, w, 3, frame, 130, 170, 0)
  if (sill) { all(l, x - fw - 4, y + h + fw, w + 2 * fw + 8, 6, frame, 215, 190); l.a.fillStyle = 'rgba(0,0,0,.28)'; l.a.fillRect(x - fw - 2, y + h + fw + 6, w + 2 * fw + 4, 5) }
  l.a.fillStyle = 'rgba(0,0,0,.35)'; l.a.fillRect(x, y, w, 5); l.a.fillRect(x, y, 4, h)
}
const B = 128 // one bay x one floor
const cells = (f: (x: number, y: number, i: number, j: number) => void) => { for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) f(i * B, j * B, i, j) }

const FACADES: (() => Layer)[] = [
  /* 0 stucco house */ () => { const l = layer('#f0eee9'); noise(l.a, 20, 1, 3); noise(l.h, 34, 2, 2); weather(l.a, 3); cells((x, y, i, j) => (i + j) % 3 === 2 ? win(l, x + 46, y + 40, 36, 44, { mx: 0 }) : win(l, x + 32, y + 32, 64, 60, { mx: 1, my: (i + j) % 2 })); return l },
  /* 1 brown shingle */ () => {
    const l = layer('#d9cfc2', 235), R = rng(5)
    for (let y = 0; y < S; y += 10) { for (let x = -8; x < S;) { const w = 7 + R() * 10, v = 178 + R() * 62; all(l, x, y, w - 1, 10, `rgb(${v},${v * .95},${v * .88})`, 120 + R() * 40); x += w } l.a.fillStyle = 'rgba(20,12,6,.5)'; l.a.fillRect(0, y + 8, S, 2); l.h.fillStyle = grey(60); l.h.fillRect(0, y + 8, S, 2) }
    weather(l.a, 6, 120, .07); cells((x, y, i, j) => (i * 2 + j) % 4 === 3 ? win(l, x + 44, y + 38, 40, 46, { frame: '#e8e3d6', mx: 1, my: 2 }) : win(l, x + 28, y + 34, 72, 56, { frame: '#e8e3d6', mx: 2, my: 1 })); return l },
  /* 2 brick */ () => {
    const l = layer('#cfc6bd', 230), R = rng(8)
    for (let r = 0, y = 0; y < S; y += 8, r++) for (let x = (r % 2) * -10; x < S; x += 20) { const v = 165 + R() * 75; all(l, x, y, 18.5, 6.6, `rgb(${v},${v * (.84 + R() * .1)},${v * .78})`, 150 + R() * 30) }
    weather(l.a, 9); cells((x, y) => { all(l, x + 24, y + 18, 80, 9, '#ddd5c6', 200); win(l, x + 32, y + 30, 64, 72, { mx: 1, my: 1, fw: 4, frame: '#4a4742' }) }); return l },
  /* 3 modern office: ribbon glazing + concrete spandrels */ () => {
    const l = layer('#e3e2de', 190); noise(l.a, 12, 11, 4); weather(l.a, 12, 70, .06)
    cells((x, y, i, j) => { win(l, x + 5, y + 26, B - 10, 74, { mx: 1, my: 0, fw: 3, sill: false, frame: '#5b6266', glass: (i * 7 + j * 3) % 5 ? '#2c4049' : '#3d525a' }); all(l, x, y + 108, B, 3, '#b5b3ad', 80); all(l, x, y + 14, B, 5, '#cfcdc7', 180) }); return l },
  /* 4 corrugated industrial */ () => {
    const l = layer('#dcdcd8', 140); for (let x = 0; x < S; x += 8) { const v = 205 + (x % 16 ? 26 : 0); all(l, x, 0, 4, S, grey(v), 190); all(l, x + 4, 0, 4, S, grey(v - 28), 70) }
    weather(l.a, 14, 160, .1); cells((x, y, i, j) => { if (j % 2 === 0 && i % 2) win(l, x + 16, y + 34, 96, 38, { mx: 3, my: 0, frame: '#8d8f8c', sill: false, fw: 3 }) }); return l },
  /* 5 campus: granite, tall windows, spandrels */ () => {
    const l = layer('#ebe5d8', 205), R = rng(16)
    for (let r = 0, y = 0; y < S; y += 21.33, r++) for (let x = (r % 2) * -21; x < S; x += 42.66) { const v = 218 + R() * 28; all(l, x, y, 41, 20, `rgb(${v},${v * .97},${v * .9})`, 150 + R() * 14) }
    noise(l.a, 12, 17, 2); weather(l.a, 18, 60); cells((x, y) => { all(l, x, y, 12, B, '#efe9dc', 215); win(l, x + 40, y + 20, 56, 84, { mx: 1, my: 2, frame: '#7e8a80', fw: 5 }) }); return l },
  /* 6 garage: lap siding, no glass */ () => { const l = layer('#e8e6e0'); for (let y = 0; y < S; y += 12) { all(l, 0, y, S, 10, '#eceae4', 150); all(l, 0, y + 10, S, 2, '#a7a49c', 60) } weather(l.a, 20, 110, .06); return l },
  /* 7 apartments: balconies + sliders */ () => {
    const l = layer('#efece5'); noise(l.a, 16, 21, 3); noise(l.h, 20, 22, 2); weather(l.a, 23)
    cells((x, y, i) => { if (i % 2) { win(l, x + 20, y + 22, 88, 84, { mx: 1, my: 0, frame: '#60605c', sill: false, fw: 4 }); all(l, x + 10, y + 78, 108, 4, '#494a48', 235); for (let k = 0; k < 14; k++) all(l, x + 12 + k * 8, y + 82, 2, 28, '#55565a', 220, 120, 0); all(l, x + 8, y + 110, 112, 8, '#d0ccc3', 245) } else win(l, x + 34, y + 34, 60, 56, { mx: 1, my: 0, frame: '#dcd8ce' }) }); return l },
  /* 8 ground floor: storefronts */ () => {
    const l = layer('#d8d2c7'), aw = ['#7c2f28', '#24504a', '#c58a2b', '#30435f', '#5a5148', '#8c4a2f']; noise(l.a, 12, 31, 3)
    cells((x, y, i, j) => { win(l, x + 8, y + 40, B - 16, 74, { mx: (i + j) % 3 === 0 ? 1 : 2, my: 0, frame: '#35322e', sill: false, fw: 4 }); all(l, x + 4, y + 114, B - 8, 14, '#6a635a', 190); const c = aw[(i * 5 + j * 3) % aw.length]
      if ((i + j) % 2) { all(l, x + 2, y + 22, B - 4, 22, c, 250, 230, 0); for (let k = 0; k < 8; k++) if (k % 2) { l.a.fillStyle = 'rgba(255,250,235,.55)'; l.a.fillRect(x + 2 + k * 15.5, y + 22, 15.5, 22) } } else { all(l, x + 6, y + 14, B - 12, 20, '#2d2b29', 215); l.a.fillStyle = '#efe6cf'; for (let k = 0; k < 7; k++) l.a.fillRect(x + 22 + k * 12, y + 20, 7, 9) } }); return l },
  /* 9 ground floor: house with doors + garage doors */ () => {
    const l = layer('#f0eee9'); noise(l.a, 18, 41, 3); noise(l.h, 24, 42, 2); weather(l.a, 43)
    const dc = ['#6b2f22', '#2f4a4c', '#5b4632', '#86632b']; cells((x, y, i, j) => { const k = (i + j * 3) % 4
      if (k === 0) { all(l, x + 38, y + 26, 52, 102, '#f3f0e8', 175); all(l, x + 44, y + 32, 40, 96, dc[j], 110, 120); win(l, x + 52, y + 40, 24, 24, { mx: 0, my: 0, sill: false, fw: 1 }); all(l, x + 30, y + 122, 68, 6, '#a9a398', 220) }
      else if (k === 2 && j % 2) { all(l, x + 12, y + 32, 104, 96, '#dedad0', 100); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) all(l, x + 17 + c * 25, y + 38 + r * 22, 21, 17, '#cbc6ba', 130) }
      else win(l, x + 30, y + 38, 68, 54, { mx: 2, my: k === 1 ? 1 : 0 }) }); return l },
  /* 10 ground floor: roll-up doors */ () => {
    const l = layer('#d6d5d0', 150); for (let x = 0; x < S; x += 8) all(l, x, 0, 4, S, grey(222), 175); weather(l.a, 51, 150, .1)
    cells((x, y, i, j) => { if ((i + j) % 2) { all(l, x + 10, y + 16, 108, 112, '#8f938f', 90, 120); for (let k = 0; k < 14; k++) all(l, x + 10, y + 16 + k * 8, 108, 2, '#5f635f', 60) } else if (j % 2) { all(l, x + 48, y + 34, 38, 94, '#4b5a63', 100, 150) } }); return l },
]
export const FACADE_LAYERS = FACADES.length

function sobel(h: Uint8ClampedArray, w: number, strength: number, out: Uint8Array, off: number, rough: Uint8ClampedArray | number) {
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const g = (a: number, b: number) => h[(((y + b + w) % w) * w + ((x + a + w) % w)) * 4]
    const dx = (g(-1, 0) - g(1, 0)) * strength, dy = (g(0, 1) - g(0, -1)) * strength, inv = 1 / Math.hypot(dx, dy, 1), i = off + (y * w + x) * 4
    out[i] = 127.5 + dx * inv * 127.5; out[i + 1] = 127.5 + dy * inv * 127.5; out[i + 2] = typeof rough === 'number' ? rough : rough[(y * w + x) * 4]; out[i + 3] = 255
  }
}

/** albedo.a = glass mask, nr.rg = tangent normal, nr.b = roughness */
export function facadeArrays(aniso: number) {
  const n = FACADES.length, A = new Uint8Array(S * S * 4 * n), N = new Uint8Array(S * S * 4 * n)
  FACADES.forEach((f, k) => {
    const l = f(), px = (c: Ctx) => c.getImageData(0, 0, S, S).data, a = px(l.a), g = px(l.g), off = k * S * S * 4
    A.set(a, off); for (let i = 0; i < S * S; i++) A[off + i * 4 + 3] = g[i * 4]
    sobel(px(l.h), S, .012, N, off, px(l.r))
  })
  const mk = (d: Uint8Array, srgb: boolean) => {
    const t = new THREE.DataArrayTexture(d as Uint8Array<ArrayBuffer>, S, S, n); t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t
  }
  return { albedo: mk(A, true), nr: mk(N, false) }
}

export interface PBR { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture }
function pbr(paint: (a: Ctx, h: Ctx, r: Ctx) => void, strength: number, aniso: number, w = 512): PBR {
  const a = canvas(w), h = canvas(w), r = canvas(w); h.fillStyle = grey(128); h.fillRect(0, 0, w, w); r.fillStyle = grey(230); r.fillRect(0, 0, w, w); paint(a, h, r)
  const n = new Uint8Array(w * w * 4), hp = h.getImageData(0, 0, w, w).data; sobel(hp, w, strength, n, 0, 255)
  for (let i = 0; i < w * w; i++) { const x = n[i * 4] / 127.5 - 1, y = n[i * 4 + 1] / 127.5 - 1; n[i * 4 + 1] = 255 - n[i * 4 + 1]; n[i * 4 + 2] = 127.5 + 127.5 * Math.sqrt(Math.max(0, 1 - x * x - y * y)) }
  const nt = new THREE.DataTexture(n, w, w); nt.magFilter = THREE.LinearFilter; nt.minFilter = THREE.LinearMipmapLinearFilter; nt.generateMipmaps = true
  const out = { map: new THREE.CanvasTexture(a.canvas) as THREE.Texture, normalMap: nt as THREE.Texture, roughnessMap: new THREE.CanvasTexture(r.canvas) as THREE.Texture }
  out.map.colorSpace = THREE.SRGBColorSpace
  for (const t of Object.values(out)) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.flipY = false; t.anisotropy = aniso; t.needsUpdate = true }
  return out
}
const blob = (c: Ctx, x: number, y: number, r: number, col: string, col0: string) => { for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); g.addColorStop(0, col); g.addColorStop(1, col0); c.fillStyle = g; c.fillRect(x + ox - r, y + oy - r, 2 * r, 2 * r) } }
export const asphalt = (an: number) => pbr((a, h, r) => {
  const R = rng(61); a.fillStyle = '#57585a'; a.fillRect(0, 0, S, S); for (let i = 0; i < 40; i++) blob(a, R() * S, R() * S, 40 + R() * 90, R() > .5 ? 'rgba(30,30,32,.22)' : 'rgba(140,138,132,.16)', 'rgba(80,80,80,0)')
  noise(a, 46, 62); noise(h, 120, 63); noise(h, 40, 64, 2)
  for (const c of [a, h, r]) { const Q = rng(65); c.lineWidth = 2; for (let i = 0; i < 9; i++) { c.strokeStyle = c === a ? 'rgba(22,22,24,.75)' : c === h ? grey(90) : grey(150); c.beginPath(); let x = Q() * S, y = Q() * S; c.moveTo(x, y); for (let k = 0; k < 9; k++) c.lineTo((x += (Q() - .5) * 70), (y += (Q() - .4) * 60)); c.stroke() } }
  a.fillStyle = 'rgba(36,36,38,.4)'; a.fillRect(300, 90, 120, 64)
}, .006, an)
export const concrete = (an: number) => pbr((a, h) => {
  const R = rng(71); a.fillStyle = '#aaa79f'; a.fillRect(0, 0, S, S); for (let i = 0; i < 60; i++) blob(a, R() * S, R() * S, 30 + R() * 70, R() > .5 ? 'rgba(90,84,74,.12)' : 'rgba(225,222,212,.14)', 'rgba(150,150,150,0)')
  noise(a, 22, 72); noise(h, 40, 73); for (let k = 0; k < 4; k++) for (const c of [a, h]) { c.fillStyle = c === a ? 'rgba(70,66,58,.7)' : grey(40); c.fillRect(k * 128, 0, 3, S); c.fillRect(0, k * 128, S, 3) }
}, .008, an)
export const roofShingle = (an: number) => pbr((a, h) => {
  const R = rng(81); a.fillStyle = '#999'; a.fillRect(0, 0, S, S); for (let y = 0, k = 0; y < S; y += 16, k++) { for (let x = (k % 2) * -14; x < S; x += 28) { a.fillStyle = grey(165 + R() * 75); a.fillRect(x, y, 27, 16); h.fillStyle = grey(120 + R() * 40); h.fillRect(x, y, 27, 16) } a.fillStyle = 'rgba(0,0,0,.4)'; a.fillRect(0, y + 13, S, 3); h.fillStyle = grey(50); h.fillRect(0, y + 13, S, 3) } noise(a, 30, 82)
}, .01, an)
export const waterNormal = (an: number) => {
  const c = canvas(), R = rng(91), d = c.createImageData(S, S), waves = Array.from({ length: 46 }, () => { const m = 1 + Math.floor(R() * R() * 26), t = R() * 6.283; return [Math.round(Math.cos(t) * m), Math.round(Math.sin(t) * m), R() * 6.283, 1 / (1 + m * .55)] })
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const [a, b, p, w] of waves) v += w * Math.sin(((a * x + b * y) / S) * 6.28318 + p); const i = (y * S + x) * 4; d.data[i] = d.data[i + 1] = d.data[i + 2] = 128 + v * 22; d.data[i + 3] = 255 }
  c.putImageData(d, 0, 0); return pbr((_, h) => h.drawImage(c.canvas, 0, 0), .045, an).normalMap
}
/** soft radial falloff used for street-light pools and lamp glows */
export function glow() {
  const c = canvas(128), g = c.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,255,255,.45)'); g.addColorStop(.6, 'rgba(255,255,255,.1)'); g.addColorStop(1, 'rgba(255,255,255,0)')
  c.fillStyle = g; c.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c.canvas)
}
export function tracks(an: number) {
  return pbr((a, h) => { const R = rng(95); a.fillStyle = '#77706a'; a.fillRect(0, 0, S, S); noise(a, 90, 96, 4); noise(h, 160, 97, 4); for (let k = 0; k < 8; k++) { a.fillStyle = `rgb(${84 + R() * 20},${72 + R() * 12},${60})`; a.fillRect(70, k * 64 + 16, 372, 26); h.fillStyle = grey(200); h.fillRect(70, k * 64 + 16, 372, 26) } for (const x of [136, 362]) { a.fillStyle = '#b9b4ad'; a.fillRect(x, 0, 12, S); a.fillStyle = '#5d4030'; a.fillRect(x + 12, 0, 5, S); h.fillStyle = '#fff'; h.fillRect(x, 0, 13, S) } }, .008, an)
}
