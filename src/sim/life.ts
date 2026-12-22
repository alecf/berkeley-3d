/** Everything that moves (or parks): traffic on the real street graph, signals, trains, boats, pedestrians, street lighting. */
import * as THREE from 'three'
import { rng, type GraphData } from '../world/data'
import type { City } from '../world/city'
import { patch, U } from '../render/shared'
import { glow, tracks } from '../render/textures'
import { lampPost, modelMat, person, railcar, sailboat, signalPole, simpleCar, VEHICLES } from './models'

interface Edge { id: number; a: number; b: number; cls: number; one: boolean; w: number; name: number; p: Float32Array; s: Float32Array; L: number; lanes: number }
interface Car { e: number; d: 1 | -1; s: number; v: number; lane: number; kind: number; slot: number; next: number; nd: 1 | -1; nl: number; x: number; y: number; z: number; h: number; pitch: number; cruise: number }
const SPEED = [27, 17, 12.5, 12, 11, 8.5, 5], PAINTS = ['#e8e9ea', '#d5d8da', '#1a1c1f', '#6f7579', '#a9adb0', '#8b1e1e', '#1f3a5f', '#2f4f46', '#c9b48a', '#5c6b7a', '#f2f2ee', '#3a3d41', '#b5542a', '#7fa3b5']
const tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }

export class Life {
  readonly group = new THREE.Group()
  readonly edges: Edge[] = []; readonly cars: Car[] = []
  private out: number[][] = []; private R = rng(4)
  private vm: THREE.InstancedMesh[] = []; private lanes = new Map<number, Car[]>()
  private trains: { path: Float32Array; s: Float32Array; L: number; pos: number; v: number; dir: 1 | -1; first: number; n: number; mesh: THREE.InstancedMesh; head?: THREE.InstancedMesh; gap: number }[] = []
  private people: { p: number[]; s: number[]; L: number; pos: number; v: number; off: number }[] = []; private pm!: THREE.InstancedMesh
  private sail!: THREE.InstancedMesh; private sails: { x: number; z: number; r: number; a: number; w: number; s: number }[] = []
  private lampsR!: THREE.InstancedMesh
  private lights: { hx: number; hz: number; node: number; ax: number }[] = []; private phase = new Map<number, { ref: number; off: number }>()
  private park: { x: number; y: number; z: number; h: number; c: number; k: number }[] = []; private pgrid = new Map<number, number[]>(); private pnear: THREE.InstancedMesh[] = []; private plast = new THREE.Vector3(1e9)
  constructor(private g: GraphData, private city: City) {
    for (const [a, b, cls, one, w, name, f] of g.edges) {
      const n = f.length / 3, p = new Float32Array(f), s = new Float32Array(n); for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 2] - p[i * 3 - 1])
      const e: Edge = { id: this.edges.length, a, b, cls, one: !!one, w, name, p, s, L: s[n - 1], lanes: cls === 0 ? Math.max(3, Math.round((w - 4) / 3.7)) : cls === 2 || cls === 3 ? 2 : 1 }
      this.edges.push(e); (this.out[a] ??= []).push(e.id); (this.out[b] ??= []).push(e.id)
    }
  }
  nameOf(e: Edge) { return this.g.names[e.name] }

  build(nCars: number) { this.traffic(nCars); this.signals(); this.parked(); this.lamps(); this.rail(); this.boats(); this.walkers(); this.piers() }

  private inst(g: THREE.BufferGeometry, m: THREE.Material, n: number, cast = true) { const o = new THREE.InstancedMesh(g, m, Math.max(1, n)); o.castShadow = cast; o.receiveShadow = true; o.frustumCulled = false; this.group.add(o); return o }
  private set(o: THREE.InstancedMesh, i: number, x: number, y: number, z: number, h: number, pitch = 0, sc = 1) { tmp.e.set(-pitch, h, 0, 'YXZ'); tmp.q.setFromEuler(tmp.e); tmp.s.setScalar(sc); tmp.m.compose(tmp.p.set(x, y, z), tmp.q, tmp.s); o.setMatrixAt(i, tmp.m) }

  /** point at arc length s from the edge start, displaced to the right of travel direction d */
  private at(p: Float32Array, S: ArrayLike<number>, s: number, d: number, off: number, o: { x: number; y: number; z: number; h: number; g: number }) {
    let lo = 0, hi = S.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= s) lo = m; else hi = m - 1 }
    const t = Math.min(1, Math.max(0, (s - S[lo]) / (S[lo + 1] - S[lo] || 1))), i = lo * 3, dx = p[i + 3] - p[i], dy = p[i + 4] - p[i + 1], dz = p[i + 5] - p[i + 2], l = Math.hypot(dx, dz) || 1
    const fx = (dx / l) * d, fz = (dz / l) * d; o.x = p[i] + dx * t - fz * off; o.z = p[i + 2] + dz * t + fx * off; o.y = p[i + 1] + dy * t; o.h = Math.atan2(fx, fz); o.g = (dy / l) * d; return o
  }
  private laneOff(e: Edge, lane: number) { if (e.cls === 0) return (lane - (e.lanes - 1) / 2) * 3.7; if (e.one) return e.lanes > 1 ? (lane - .5) * 3.3 : 0; return e.cls === 6 ? 1.1 : e.lanes > 1 ? 1.75 + lane * 3.1 : e.cls === 4 ? 2 : 1.7 }

  private pickNext(c: Car) {
    const e = this.edges[c.e], node = c.d === 1 ? e.b : e.a, o = this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, {} as any); let best = -1, bd: 1 | -1 = 1, sum = 0
    for (const id of this.out[node]) {
      if (id === c.e) continue; const n = this.edges[id], d: 1 | -1 = n.a === node ? 1 : -1; if (n.one && d < 0) continue; if (n.cls === 6 && this.R() < .93) continue
      const q = this.at(n.p, n.s, d === 1 ? 0 : n.L, d, 0, {} as any), turn = Math.cos(q.h - o.h); if (turn < -.75) continue
      const w = (turn > .8 ? 5 : 1) * (c.kind === 3 && n.cls > 4 ? .03 : 1) * [4, 1.2, 3, 2.6, 2, 1, .2][n.cls] * (e.cls === 0 && n.cls === 0 ? 5 : 1); sum += w; if (this.R() * sum < w) { best = id; bd = d }
    }
    if (best < 0 && !e.one) { best = c.e; bd = -c.d as 1 | -1 } c.next = best; c.nd = bd; if (best >= 0) c.nl = Math.min(c.lane, this.edges[best].lanes - 1)
  }
  private spawn(c: Car, pool: number[]) { c.e = pool[(this.R() * pool.length) | 0]; const e = this.edges[c.e]; c.d = e.one || this.R() < .5 ? 1 : -1; c.s = this.R() * e.L; c.lane = (this.R() * e.lanes) | 0; c.v = SPEED[e.cls] * .6; this.pickNext(c) }
  private pool: number[] = []; private entry: number[] = []
  private traffic(n: number) {
    const W = [16, 4, 11, 8, 4.5, .8, 0]; for (const e of this.edges) { const k = Math.round((e.L / 25) * W[e.cls]); for (let i = 0; i < k; i++) this.pool.push(e.id); if (e.cls < 4 && e.L > 40 && e.one) for (let i = 0; i < (e.cls === 0 ? 6 : 1); i++) this.entry.push(e.id) }
    const slots = [0, 0, 0, 0], geos = VEHICLES(), mat = modelMat('car')
    for (let i = 0; i < n; i++) { const r = this.R(), c = { kind: r < .42 ? 0 : r < .8 ? 1 : r < .97 ? 2 : 3, cruise: .82 + this.R() * .36 } as Car; this.spawn(c, this.pool); c.slot = slots[c.kind]++; this.cars.push(c) }
    geos.forEach((g, k) => { const m = this.inst(g, mat, slots[k]); this.vm.push(m); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage) }); for (const c of this.cars) this.vm[c.kind].setColorAt(c.slot, tmp.c.set(c.kind === 3 ? '#fff' : PAINTS[(this.R() * PAINTS.length) | 0]))
  }

  private signals() {
    const heads: { x: number; y: number; z: number; h: number }[] = []
    this.g.nodes.forEach(([, , s], n) => {
      if (!s || !this.out[n]) return; let ref: number | null = null
      for (const id of this.out[n]) {
        const e = this.edges[id]; if (e.cls > 5 || e.L < 8) continue; const into: 1 | -1 = e.b === n ? 1 : -1; if (e.one && into < 0) continue
        const o = this.at(e.p, e.s, into === 1 ? e.L - Math.min(e.L * .4, 9) : Math.min(e.L * .4, 9), into, e.w / 2 + .7, {} as any); ref ??= o.h; const ax = Math.abs(Math.cos(o.h - ref)) > .7 ? 0 : 1
        heads.push({ x: o.x, y: this.city.ground.at(o.x, o.z), z: o.z, h: o.h + Math.PI }); this.lights.push({ hx: 0, hz: 0, node: n, ax })
      }
      if (ref !== null) this.phase.set(n, { ref, off: (n * 7.3) % 40 })
    })
    const pole = this.inst(signalPole(), modelMat('pole'), heads.length); heads.forEach((h, i) => this.set(pole, i, h.x, h.y, h.z, h.h))
    const mat = new THREE.MeshBasicMaterial(); patch(mat, 'lamp', { ...U }, {}, { head: 'uniform float uGlow;', at: { color_fragment: 'diffuseColor.rgb*=uGlow*2.;' } })
    this.lampsR = this.inst(new THREE.CircleGeometry(.13, 8), mat, heads.length * 2, false); this.lampsR.receiveShadow = false
    heads.forEach((h, i) => { const c = Math.cos(h.h), s = Math.sin(h.h); this.set(this.lampsR, i * 2, h.x - 4.1 * c + .14 * s, h.y + 5.35, h.z + 4.1 * s + .14 * c, h.h); this.set(this.lampsR, i * 2 + 1, h.x + .34 * s, h.y + 3.3, h.z + .34 * c, h.h); this.lampsR.setColorAt(i * 2, tmp.c.set('red')); this.lampsR.setColorAt(i * 2 + 1, tmp.c) })
  }
  /** 0 green, 1 yellow, 2 red */
  private light(node: number, ax: number) { const p = this.phase.get(node); if (!p) return 0; const t = (U.uTime.value + p.off) % 40, u = ax ? (t + 20) % 40 : t; return u < 16 ? 0 : u < 18.5 ? 1 : 2 }

  private parked() {
    const R = rng(77), per = new Map<string, number[]>(), m = this.city.m
    for (const e of this.edges) { if (e.cls < 3 || e.cls > 5 || e.L < 34) continue; const off = e.w / 2 - 1.05, fill = e.cls === 5 ? .56 : .7
      for (const d of [1, -1] as const) for (let s = 13 + R() * 4; s < e.L - 13; s += 6.3 + R() * .8) { if (R() > fill) continue; const o = this.at(e.p, e.s, s, d, off, {} as any), id = this.park.length; this.park.push({ x: o.x, y: this.city.ground.at(o.x, o.z) + .13, z: o.z, h: o.h, c: (R() * PAINTS.length) | 0, k: R() < .5 ? 0 : R() < .8 ? 1 : 2 })
        const key = Math.floor((o.x + 1e4) / 80) * 4096 + Math.floor((o.z + 1e4) / 80); (this.pgrid.get(key) ?? this.pgrid.set(key, []).get(key)!).push(id); const tk = `${Math.floor((o.x - m.x0) / 1000)}_${Math.floor((o.z - m.z0) / 1000)}`; (per.get(tk) ?? per.set(tk, []).get(tk)!).push(id) } }
    const far = modelMat('parkfar'), base = far.onBeforeCompile; far.onBeforeCompile = (s, r) => { base.call(far, s, r); s.uniforms.uPF = this.uPF; s.vertexShader = 'uniform vec4 uPF;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n if(distance(instanceMatrix[3].xz,uPF.xy)<uPF.z) transformed*=0.;') }
    const g = simpleCar(); for (const ids of per.values()) { const o = this.inst(g, far, ids.length, false); ids.forEach((id, i) => { const c = this.park[id]; this.set(o, i, c.x, c.y, c.z, c.h); o.setColorAt(i, tmp.c.set(PAINTS[c.c])) }); o.computeBoundingSphere(); o.frustumCulled = true }
    const nm = modelMat('parknear'); this.pnear = VEHICLES().slice(0, 3).map(g => { const o = this.inst(g, nm, 700); o.count = 0; o.setColorAt(0, tmp.c); return o })
  }
  private uPF = { value: new THREE.Vector4() }
  private updateParked(cam: THREE.Vector3, agl: number) {
    const R = agl > 350 ? 0 : 260; if (this.plast.distanceTo(cam) < 10) return; this.plast.copy(cam); const n = [0, 0, 0]
    if (R) for (let x = cam.x - R; x < cam.x + R + 80; x += 80) for (let z = cam.z - R; z < cam.z + R + 80; z += 80) for (const id of this.pgrid.get(Math.floor((x + 1e4) / 80) * 4096 + Math.floor((z + 1e4) / 80)) ?? []) { const c = this.park[id]; if (Math.hypot(c.x - cam.x, c.z - cam.z) >= R || n[c.k] >= 700) continue; this.set(this.pnear[c.k], n[c.k], c.x, c.y, c.z, c.h); this.pnear[c.k].setColorAt(n[c.k]++, tmp.c.set(PAINTS[c.c])) }
    this.uPF.value.set(cam.x, cam.z, R, 0); this.pnear.forEach((m, k) => { m.count = n[k]; m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true })
  }

  private lamps() {
    const L: { x: number; y: number; z: number; h: number }[] = []; for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || e.L < 24) continue; const gap = e.cls < 5 ? 38 : 62; let k = e.id % 2; for (let s = 12; s < e.L - 8; s += gap, k++) { const d = k % 2 ? 1 : -1 as 1 | -1, o = this.at(e.p, e.s, s, d, e.w / 2 + .5, {} as any); L.push({ x: o.x, y: this.city.ground.at(o.x, o.z) + .2, z: o.z, h: o.h - Math.PI / 2 }) } }
    const post = this.inst(lampPost(), modelMat('post'), L.length); L.forEach((l, i) => this.set(post, i, l.x, l.y, l.z, l.h))
    const mat = new THREE.MeshBasicMaterial({ map: glow(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 })
    patch(mat, 'pool', { ...U }, {}, { head: 'uniform float uNight,uGlow;', at: { map_fragment: 'float gl=diffuseColor.a*texture2D(map,vMapUv).r; diffuseColor=vec4(vec3(1.,.62,.3)*gl*uGlow*.1*smoothstep(.12,.5,uNight),1.);' } })
    const pg = new THREE.PlaneGeometry(26, 26).rotateX(-Math.PI / 2), pool = this.inst(pg, mat, L.length, false); pool.receiveShadow = false; pool.renderOrder = 3
    const G = this.city.ground, up = new THREE.Vector3(0, 1, 0), nn = new THREE.Vector3(); L.forEach((l, i) => { const x = l.x + Math.sin(l.h) * 1.9, z = l.z + Math.cos(l.h) * 1.9; nn.set(G.at(x - 5, z) - G.at(x + 5, z), 10, G.at(x, z - 5) - G.at(x, z + 5)).normalize(); tmp.q.setFromUnitVectors(up, nn); tmp.m.compose(tmp.p.set(x, G.at(x, z) + .45, z), tmp.q, tmp.s.setScalar(1)); pool.setMatrixAt(i, tmp.m) }); this.pool2 = pool
  }
  private pool2!: THREE.InstancedMesh

  private rail() {
    const t = tracks(8), mat = new THREE.MeshStandardMaterial({ ...t, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide }), conc = new THREE.MeshStandardMaterial({ color: 0xb8b4aa, roughness: .9, side: THREE.DoubleSide })
    const am = modelMat('rail'), loco = railcar('loco'), coach = railcar('amtrak'), bart = railcar('bart')
    this.g.rail.forEach((r, ri) => {
      const p = new Float32Array(r.p), n = p.length / 3, s = new Float32Array(n); for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 2] - p[i * 3 - 1])
      const pos: number[] = [], uv: number[] = [], idx: number[] = [], dp: number[] = [], di: number[] = [], o = {} as any
      for (let i = 0; i < n; i++) { this.at(p, s, Math.min(s[i], s[n - 1] - .01), 1, 0, o); const rx = -Math.cos(o.h), rz = Math.sin(o.h); for (const k of [-1.75, 1.75]) { pos.push(p[i * 3] + rx * k, p[i * 3 + 1], p[i * 3 + 2] + rz * k); uv.push(k > 0 ? 1 : 0, s[i] / 5) } if (i) { const a = i * 2 - 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) }
        const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2]; if (y - this.city.ground.at(x, z) > 2.2) { const b = dp.length / 3; dp.push(x - rx * 2.3, y - .1, z - rz * 2.3, x + rx * 2.3, y - .1, z + rz * 2.3, x - rx * 1.2, y - 1.6, z - rz * 1.2, x + rx * 1.2, y - 1.6, z + rz * 1.2); if (b && i && this.lastDeck === i - 1) for (const [u, v] of [[0, 1], [0, 2], [1, 3], [2, 3]]) di.push(b - 4 + u, b + u, b - 4 + v, b - 4 + v, b + u, b + v); this.lastDeck = i; if (i % 3 === 0) { const gy = this.city.ground.at(x, z), c = new THREE.Mesh(new THREE.CylinderGeometry(.75, .75, y - gy - 1, 10), conc); c.position.set(x, (y + gy - 1.2) / 2, z); c.castShadow = c.receiveShadow = true; this.group.add(c) } } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; this.group.add(m)
      if (di.length) { const d = new THREE.BufferGeometry(); d.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3)); d.setIndex(di); d.computeVertexNormals(); const q = new THREE.Mesh(d, conc); q.castShadow = q.receiveShadow = true; this.group.add(q) }
      const L = s[n - 1]; if (L < 500 || this.trains.filter(q => q.path && r.kind === this.g.rail[ri].kind).length > 7) return; const isB = r.kind === 'subway', cnt = isB ? Math.min(8, Math.floor(L / 60)) : 6
      const mesh = this.inst(isB ? bart : coach, am, cnt), head = isB ? undefined : this.inst(loco, am, 1); this.trains.push({ path: p, s, L, pos: L * ((ri * .37) % 1), v: isB ? 19 : 24, dir: ri % 2 ? 1 : -1, first: 0, n: cnt, mesh, head, gap: isB ? 21.9 : 26.3 })
    })
  }
  private lastDeck = -9

  private boats() {
    const b = this.g.boats, m = modelMat('boat'), o = this.inst(sailboat(false), m, b.length); b.forEach(([x, z, a, L], i) => this.set(o, i, x, .3, z, a + Math.PI / 2 + (i % 2 ? Math.PI : 0), 0, L))
    const R = rng(9); for (let i = 0; i < 42; i++) this.sails.push({ x: -6200 - R() * 5200, z: -3500 + R() * 8500, r: 120 + R() * 500, a: R() * 6.28, w: (.006 + R() * .01) * (R() < .5 ? -1 : 1), s: 8 + R() * 7 }); this.sail = this.inst(sailboat(true), m, this.sails.length)
  }
  private piers() {
    const m = new THREE.MeshStandardMaterial({ color: 0x8d8273, roughness: .95 }), geos: THREE.BufferGeometry[] = []
    for (const [p, closed, w] of this.g.piers) { if (closed) { const s = new THREE.Shape(); for (let i = 0; i < p.length; i += 2) i ? s.lineTo(p[i], -p[i + 1]) : s.moveTo(p[i], -p[i + 1]); geos.push(new THREE.ExtrudeGeometry(s, { depth: .5, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, .75, 0).toNonIndexed()) } else for (let i = 0; i < p.length - 2; i += 2) { const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], l = Math.hypot(dx, dz); geos.push(new THREE.BoxGeometry(Math.max(1.6, w), .4, l).rotateY(Math.atan2(dx, dz)).translate((p[i] + p[i + 2]) / 2, .95, (p[i + 1] + p[i + 3]) / 2).toNonIndexed()) } }
    for (const g of geos) { const q = new THREE.Mesh(g, m); q.castShadow = q.receiveShadow = true; this.group.add(q) }
  }

  private walkers() {
    const R = rng(31), add = (p: number[], n: number, off: number) => { const s = [0]; for (let i = 2; i < p.length; i += 2) s.push(s[s.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])); const L = s[s.length - 1]; for (let k = 0; k < n; k++) this.people.push({ p, s, L, pos: R() * L * 2, v: 1.05 + R() * .7, off: off * (R() < .5 ? 1 : -1) + (R() - .5) * 1.1 }) }
    for (const w of this.g.walks) { let L = 0; for (let i = 2; i < w.length; i += 2) L += Math.hypot(w[i] - w[i - 2], w[i + 1] - w[i - 1]); add(w, Math.floor(L / 26 + R()), 0) }
    for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || e.L < 25) continue; const x = e.p[0], z = e.p[2], core = x > -500 && x < 1100 && z > -900 && z < 1500, d = core ? 1 / 24 : e.cls < 5 ? 1 / 95 : 1 / 260, n = Math.floor(e.L * d + R()); if (!n) continue; const p: number[] = []; for (let i = 0; i < e.p.length; i += 3) p.push(e.p[i], e.p[i + 2]); add(p, n, e.w / 2 + 1.35) }
    this.pm = this.inst(person(), modelMat('person', true), this.people.length); const cl = ['#223a5e', '#b8443a', '#e4ddcb', '#2f2f33', '#5d7a62', '#d9a441', '#7a4a6b', '#8aa1b0', '#003262', '#fdb515']; this.people.forEach((_, i) => this.pm.setColorAt(i, tmp.c.set(cl[(R() * cl.length) | 0])))
  }

  private acc = 0
  update(dt: number, cam: THREE.Vector3, agl: number) {
    dt = Math.min(dt, .1); this.drive(dt); this.updateParked(cam, agl); this.pool2.visible = U.uNight.value > .12
    this.acc += dt; if (this.acc > .25) { this.acc = 0; const C = ['#2cff7a', '#ffb52e', '#ff2a1c']; this.lights.forEach((l, i) => { tmp.c.set(C[this.light(l.node, l.ax)]); this.lampsR.setColorAt(i * 2, tmp.c); this.lampsR.setColorAt(i * 2 + 1, tmp.c) }); this.lampsR.instanceColor!.needsUpdate = true }
    const o = {} as any
    for (const t of this.trains) { t.pos += t.v * t.dir * dt; const len = (t.n + (t.head ? 1 : 0)) * t.gap; if (t.pos > t.L + len) t.pos = -200; if (t.pos < -len) t.pos = t.L + 200
      for (let i = 0; i < t.n + (t.head ? 1 : 0); i++) { const s = t.pos - i * t.gap * t.dir, on = s > 12 && s < t.L - 12; this.at(t.path, t.s, Math.min(Math.max(s, 0), t.L - .1), t.dir, 0, o); const m = t.head && i === 0 ? t.head : t.mesh, k = t.head ? (i === 0 ? 0 : i - 1) : i; this.set(m, k, o.x, o.y, o.z, o.h, Math.atan(o.g), on ? 1 : 0) } t.mesh.instanceMatrix.needsUpdate = true; if (t.head) t.head.instanceMatrix.needsUpdate = true }
    this.sails.forEach((b, i) => { b.a += b.w * dt * 2; this.set(this.sail, i, b.x + Math.cos(b.a) * b.r, .3 + Math.sin(U.uTime.value * .8 + i) * .12, b.z + Math.sin(b.a) * b.r, -b.a + (b.w > 0 ? 0 : Math.PI), Math.sin(U.uTime.value * .7 + i) * .03, b.s) }); this.sail.instanceMatrix.needsUpdate = true
    if (agl < 900) { const far = agl > 300 ? 1400 : 700; let n = 0; for (const w of this.people) { w.pos = (w.pos + w.v * dt) % (w.L * 2); const back = w.pos > w.L, s = back ? 2 * w.L - w.pos : w.pos; let i = 0; while (i < w.s.length - 2 && w.s[i + 1] < s) i++; const t = (s - w.s[i]) / (w.s[i + 1] - w.s[i] || 1), ax = w.p[i * 2], az = w.p[i * 2 + 1], dx = w.p[i * 2 + 2] - ax, dz = w.p[i * 2 + 3] - az, l = Math.hypot(dx, dz) || 1, x = ax + dx * t - (dz / l) * w.off, z = az + dz * t + (dx / l) * w.off; if (Math.abs(x - cam.x) > far || Math.abs(z - cam.z) > far) continue; this.set(this.pm, n++, x, this.city.ground.at(x, z) + (Math.abs(w.off) > 2 ? .28 : .12), z, Math.atan2(back ? -dx : dx, back ? -dz : dz)) } this.pm.count = n; this.pm.instanceMatrix.needsUpdate = true }
    this.pm.visible = agl < 900
  }

  private drive(dt: number) {
    const L = this.lanes; L.clear(); for (const c of this.cars) { const k = c.e * 16 + (c.d > 0 ? 8 : 0) + c.lane, a = L.get(k); a ? a.push(c) : L.set(k, [c]) }
    for (const a of L.values()) a.sort((p, q) => (p.s - q.s) * p.d)
    const o1 = {} as any, o2 = {} as any
    for (const a of L.values()) for (let i = 0; i < a.length; i++) {
      const c = a[i], e = this.edges[c.e], left = c.d === 1 ? e.L - c.s : c.s; let vmax = SPEED[e.cls] * c.cruise, gap = 1e3; const len = c.kind === 3 ? 12.5 : 5
      if (i + 1 < a.length) gap = (a[i + 1].s - c.s) * c.d - (a[i + 1].kind === 3 ? 9 : 5)
      else if (c.next >= 0 && left < 45) { const nx = L.get(c.next * 16 + (c.nd > 0 ? 8 : 0) + c.nl); if (nx?.length && nx[0] !== c) { const f = nx[0], fs = c.nd === 1 ? f.s : this.edges[c.next].L - f.s; gap = left + fs - 5.5 } }
      const node = c.d === 1 ? e.b : e.a, stop = left - 8 - len / 2
      if (stop > -1 && stop < 60 && e.cls > 0) { const ph = this.phase.get(node); if (ph) { this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, o1); const st = this.light(node, Math.abs(Math.cos(o1.h - ph.ref)) > .7 ? 0 : 1); if (st === 2 || (st === 1 && stop > 12)) gap = Math.min(gap, stop + 1) } }
      if (c.next >= 0 && left < 30) { const n = this.edges[c.next]; this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, o1); this.at(n.p, n.s, c.nd === 1 ? 0 : n.L, c.nd, 0, o2); const t = Math.cos(o1.h - o2.h); vmax = Math.min(vmax, t < .6 ? 5 + left * .25 : vmax) }
      const want = Math.min(vmax, Math.max(0, (gap - 2) * .75)); c.v += Math.max(-7 * dt, Math.min(2.6 * dt, want - c.v)); if (c.v < .02) c.v = 0; c.s += c.v * c.d * dt
    }
    const p1 = {} as any, p2 = {} as any
    for (const c of this.cars) {
      let e = this.edges[c.e]
      if ((c.d === 1 && c.s >= e.L) || (c.d === -1 && c.s <= 0)) {
        if (c.next < 0) { this.spawn(c, this.entry); c.s = c.d === 1 ? 1 : this.edges[c.e].L - 1; e = this.edges[c.e] }
        else { const over = c.d === 1 ? c.s - e.L : -c.s; c.e = c.next; c.d = c.nd; c.lane = c.nl; e = this.edges[c.e]; c.s = c.d === 1 ? Math.min(over, e.L * .5) : Math.max(e.L - over, e.L * .5); this.pickNext(c); }
      }
      this.at(e.p, e.s, c.s, c.d, this.laneOff(e, c.lane), p1); const first = c.x === undefined
      // ease through junctions: blend toward the next lane as we near the node, and low-pass the result
      const left = c.d === 1 ? e.L - c.s : c.s, r = Math.min(9, e.L * .45); if (c.next >= 0 && left < r) { const n = this.edges[c.next]; this.at(n.p, n.s, c.nd === 1 ? Math.min(n.L, 3) : Math.max(0, n.L - 3), c.nd, this.laneOff(n, c.nl), p2); const t = (1 - left / r) ** 2 * .5; p1.x += (p2.x - p1.x) * t; p1.z += (p2.z - p1.z) * t; p1.y += (p2.y - p1.y) * t }
      if (first || Math.hypot(p1.x - c.x, p1.z - c.z) > 25) { c.x = p1.x; c.y = p1.y; c.z = p1.z; c.h = p1.h; c.pitch = 0 }
      else { const k = 1 - Math.exp(-dt * 7), ox = c.x, oz = c.z; c.x += (p1.x - c.x) * k; c.z += (p1.z - c.z) * k; c.y += (p1.y - c.y) * k; const mv = Math.hypot(c.x - ox, c.z - oz); if (mv > .004) { let dh = Math.atan2(c.x - ox, c.z - oz) - c.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); c.h += dh * Math.min(1, dt * 6 + mv * .35) } c.pitch += (Math.atan(p1.g) - c.pitch) * k }
      c.y = Math.max(c.y, this.city.ground.at(c.x, c.z) + .13)   // street profiles are sampled every 12 m and can cut into steep hillsides
      this.set(this.vm[c.kind], c.slot, c.x, c.y, c.z, c.h, c.pitch)
    }
    this.vm.forEach(m => (m.instanceMatrix.needsUpdate = true))
  }

  nearestPoint(x: number, z: number) { let best = 150 ** 2, r: { x: number; z: number } | null = null; for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || Math.abs(e.p[0] - x) > 600 || Math.abs(e.p[2] - z) > 600) continue; for (let i = 0; i < e.p.length - 3; i += 3) { const ax = e.p[i], az = e.p[i + 2], dx = e.p[i + 3] - ax, dz = e.p[i + 5] - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2; if (d < best) { best = d; r = { x: px, z: pz } } } } return r }
  nearestStreet(x: number, z: number): string { let best = 60, n = ''; for (const e of this.edges) { const nm = this.g.names[e.name]; if (!nm || Math.abs(e.p[0] - x) > 500 || Math.abs(e.p[2] - z) > 500) continue; for (let i = 0; i < e.p.length - 3; i += 3) { const dx = e.p[i + 3] - e.p[i], dz = e.p[i + 5] - e.p[i + 2], t = Math.min(1, Math.max(0, ((x - e.p[i]) * dx + (z - e.p[i + 2]) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(e.p[i] + dx * t - x, e.p[i + 2] + dz * t - z); if (d < best) { best = d; n = nm } } } return n }
}
