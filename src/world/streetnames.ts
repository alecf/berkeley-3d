/** Street names painted flat on the road. Each letter is its own quad, so names bend with the street and lie on the hills; the whole city is one mesh. */
import * as THREE from 'three'
import type { City } from './city'
import type { Life } from '../sim/life'
import { patch, U } from '../render/shared'

const CELL = 96, COLS = 12, FONT = "750 72px 'Overpass Variable', sans-serif"
/** by street class: letter size (m), metres between repeats, distance at which it fades in and out */
const LOCAL: Record<number, [number, number, number, number]> = { 2: [7, 330, 0, 1050], 3: [6.4, 300, 0, 950], 4: [5.6, 270, 0, 820], 5: [4.6, 240, 0, 640] }
const AFAR: Record<number, [number, number, number, number]> = { 2: [22, 1000, 900, 5200], 3: [18, 900, 850, 3600], 4: [14, 900, 750, 2300] }

function glyphs(chars: string[]) {
  const c = document.createElement('canvas'), rows = Math.ceil(chars.length / COLS); c.width = COLS * CELL; c.height = rows * CELL; const x = c.getContext('2d')!; x.font = FONT; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineJoin = 'round'
  const m = new Map<string, { u: number; v: number; w: number }>(); chars.forEach((ch, i) => { const cx = i % COLS, cy = (i / COLS) | 0; const px = (cx + .5) * CELL, py = (cy + .5) * CELL + 4; x.strokeStyle = 'rgba(9,18,22,.3)'; for (const w of [16, 11, 6]) { x.lineWidth = w; x.strokeText(ch, px, py) } x.fillStyle = '#fff'; x.fillText(ch, px, py); m.set(ch, { u: cx / COLS, v: cy / rows, w: x.measureText(ch).width / 72 }) })
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return { t, m, du: 1 / COLS, dv: 1 / rows }
}

export class StreetNames {
  readonly mesh: THREE.Mesh; count = 0; private up = { value: new THREE.Vector2(0, -1) }
  static async create(life: Life, city: City) { await document.fonts.load(FONT, 'Aa').catch(() => {}); return new StreetNames(life, city) }
  private constructor(life: Life, city: City) {
    const byName = new Map<string, typeof life.edges>(); for (const e of life.edges) { const n = life.nameOf(e); if (n && e.cls > 1 && e.cls < 6) (byName.get(n) ?? byName.set(n, []).get(n)!).push(e) }
    const G = glyphs([...new Set([...byName.keys()].join(''))]), pos: number[] = [], uv: number[] = [], dir: number[] = [], fade: number[] = [], idx: number[] = [], ground = city.ground
    for (const [name, edges] of byName) {
      const width = [...name].reduce((s, c) => s + G.m.get(c)!.w + .05, 0), placed: [number, number][][] = [[], []]
      for (const run of chains(edges)) for (const [layer, spec] of [LOCAL[run.cls], AFAR[run.cls]].entries()) {
        if (!spec) continue; let [em] = spec; const [, gap, near, far] = spec; if (run.L < 30) continue; if (width * em > run.L - 6) { em = (run.L - 6) / width; if (em < spec[0] * .6) continue }
        const half = width * em / 2, n = Math.max(1, Math.round(run.L / gap))
        for (let k = 0; k < n; k++) {
          const want = (k + .5) * run.L / n, lo = half + 2, hi = run.L - half - 2; let best = -1, cost = 1e9
          for (const c of [want, ...run.mids.filter(m => Math.abs(m - want) < gap * .45)]) { if (c < lo || c > hi) continue; const bend = Math.abs(turn(run, c - half, c + half)), v = bend * 3 + Math.abs(c - want) / gap + (c === want ? .6 : 0); if (v < cost) { cost = v; best = c } }   // prefer the middle of a straight block
          if (best < 0) best = Math.min(hi, Math.max(lo, want)); if (Math.abs(turn(run, best - half, best + half)) > 1.3) continue
          const c = at(run, best); if (placed[layer].some(q => Math.hypot(q[0] - c.x, q[1] - c.z) < gap * .4)) continue; placed[layer].push([c.x, c.z]); this.count++
          for (const sgn of [1, -1]) {                       // one copy per reading direction; the shader shows whichever is upright
            let s = best - sgn * half; const u0 = at(run, best), ux = u0.tz * sgn, uz = -u0.tx * sgn
            for (const ch of name) {
              const g = G.m.get(ch)!, adv = (g.w + .05) * em; s += sgn * adv / 2; if (ch !== ' ') {
                const p = at(run, s, em * .5), tx = p.tx * sgn, tz = p.tz * sgn, h = em * CELL / 72 / 2, v = pos.length / 3
                for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const x = p.x + tx * a * h + tz * b * h, z = p.z + tz * a * h - tx * b * h, gy = ground.at(x, z); pos.push(x, (p.y - gy > 1.2 ? p.y : gy) + .24, z); uv.push(g.u + (a + 1) / 2 * G.du, g.v + (1 - b) / 2 * G.dv); dir.push(ux, uz); fade.push(near, far) }
                idx.push(v, v + 1, v + 2, v, v + 2, v + 3) }
              s += sgn * adv / 2
            }
          }
        }
      }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('aUp', new THREE.Float32BufferAttribute(dir, 2)); g.setAttribute('aFade', new THREE.Float32BufferAttribute(fade, 2)); g.setIndex(idx)
    const m = new THREE.MeshStandardMaterial({ map: G.t, color: 0xffffff, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 })
    patch(m, 'streetnames', { uUp: this.up, uNight: U.uNight, uGlow: U.uGlow }, { head: 'attribute vec2 aUp,aFade; uniform vec2 uUp; varying float vA;', at: { project_vertex: 'float dd=distance(cameraPosition,transformed); vA=(1.-smoothstep(aFade.y*.72,aFade.y,dd))*(aFade.x>0.?smoothstep(aFade.x*.85,aFade.x*1.15,dd):1.); mvPosition.xyz*=1.-min(.5,max(0.,dd-70.)*.075/dd); gl_Position=projectionMatrix*mvPosition; if(dot(aUp,uUp)<=0.||vA<.01) gl_Position=vec4(2.,2.,2.,1.);' } },
      { head: 'varying float vA; uniform float uNight,uGlow;', at: { map_fragment: 'vec4 ink=texture2D(map,vMapUv); diffuseColor=vec4(ink.rgb,ink.a*vA*.94);', emissivemap_fragment: 'totalEmissiveRadiance+=ink.r*vec3(.95,.97,1.)*mix(.035,.3*uGlow,uNight);' } })
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 4
  }
  // the shader also draws distant names slightly toward the camera (same place on screen), so treetops don't cover them but hills and buildings do
  /** keep names the right way up for whichever way the camera faces */
  update(cam: THREE.Camera) { const e = cam.matrixWorld.elements; this.up.value.set(e[4] - e[8], e[6] - e[10]).normalize() }
}

interface Run { p: number[]; s: number[]; L: number; mids: number[]; cls: number }
function at(r: Run, s: number, soft = 0): { x: number; y: number; z: number; tx: number; tz: number } {
  s = Math.min(r.L, Math.max(0, s)); let lo = 0, hi = r.s.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (r.s[m] <= s) lo = m; else hi = m - 1 } const i = lo * 3, t = (s - r.s[lo]) / (r.s[lo + 1] - r.s[lo] || 1), P = r.p
  let tx = P[i + 3] - P[i], tz = P[i + 5] - P[i + 2]; const o = { x: P[i] + tx * t, y: P[i + 1] + (P[i + 4] - P[i + 1]) * t, z: P[i + 2] + tz * t }
  if (soft) { const a = at(r, s - soft), b = at(r, s + soft); if (Math.hypot(b.x - a.x, b.z - a.z) > .1) { tx = b.x - a.x; tz = b.z - a.z } } const l = Math.hypot(tx, tz) || 1; return { ...o, tx: tx / l, tz: tz / l }
}
const turn = (r: Run, a: number, b: number) => { const p = at(r, a), q = at(r, b); return Math.atan2(p.tx * q.tz - p.tz * q.tx, p.tx * q.tx + p.tz * q.tz) }

/** join a street's blocks end to end, going straight on where it forks */
function chains(edges: Life['edges']): Run[] {
  const node = new Map<number, typeof edges>(), used = new Set<number>(), out: Run[] = []; for (const e of edges) for (const n of [e.a, e.b]) (node.get(n) ?? node.set(n, []).get(n)!).push(e)
  const pts = (e: typeof edges[0], fwd: boolean) => { const a: number[][] = []; for (let i = 0; i < e.p.length; i += 3) a.push([e.p[i], e.p[i + 1], e.p[i + 2]]); return fwd ? a : a.reverse() }
  const head = (a: number[], b: number[]) => { const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1; return [(b[0] - a[0]) / l, (b[2] - a[2]) / l] }
  for (const first of [...edges].sort((a, b) => b.L - a.L)) {
    if (used.has(first.id)) continue; used.add(first.id); let P = pts(first, true); const ends = [first.a, first.b]; let marks = [P.length - 1]
    for (const side of [1, 0]) for (;;) {
      const tip = side ? P[P.length - 1] : P[0], prev = side ? P[P.length - 2] : P[1], h = head(prev, tip); let best: typeof first | null = null, bd = .5, q: number[][] = []
      for (const e of node.get(ends[side]) ?? []) { if (used.has(e.id)) continue; const c = pts(e, e.a === ends[side]), k = head(c[0], c[1]), d = h[0] * k[0] + h[1] * k[1]; if (d > bd) { bd = d; best = e; q = c } }
      if (!best) break; used.add(best.id); ends[side] = best.a === ends[side] ? best.b : best.a; if (side) { P = P.concat(q.slice(1)); marks.push(P.length - 1) } else { const add = q.length - 1; P = q.slice(1).reverse().concat(P); marks = [add, ...marks.map(m => m + add)] }
    }
    const s = [0]; for (let i = 1; i < P.length; i++) s.push(s[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][2] - P[i - 1][2])); const cuts = [0, ...marks.map(m => s[m])]
    out.push({ p: P.flat(), s, L: s[s.length - 1], mids: cuts.slice(1).map((c, i) => (c + cuts[i]) / 2), cls: first.cls })
  }
  return out
}
