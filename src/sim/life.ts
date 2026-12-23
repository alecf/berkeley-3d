/** Everything that moves (or parks): traffic on the real street graph, signals, trains, boats, pedestrians, street lighting. */
import * as THREE from 'three'
import { rng, type GraphData } from '../world/data'
import type { City } from '../world/city'
import { patch, U } from '../render/shared'
import { glow, tracks } from '../render/textures'
import { lampPost, modelMat, railcar, sailboat, signalPole, simpleCar, VEHICLES } from './models'
import { Crowd } from './crowd'

interface Edge { id: number; a: number; b: number; cls: number; one: boolean; w: number; name: number; p: Float32Array; s: Float32Array; L: number; lanes: number; bike: number; busy: number; steep: number; cell: Cell }
/** A 250 m block of the city: the unit that decides how often its traffic is simulated. */
interface Cell { x: number; z: number; y: number; r: number; cars: Car[]; due: number; seen: boolean; d: number }
/** kind: 0-2 cars, 3 bus, 4 bicycle */
interface Car { on: boolean; rank: number; paint: THREE.Color; /** clock at its last step */ t: number; cell: Cell; ci: number; /** bikes: metres pedalled */ crank: number; e: number; d: 1 | -1; s: number; v: number; lane: number; kind: number; slot: number; next: number; nd: 1 | -1; nl: number; x: number; y: number; z: number; h: number; pitch: number; cruise: number }
const SPEED = [27, 17, 12.5, 12, 11, 8.5, 5], BIKE = 4, BIKE_LANE = 7
/** radians of leg swing per metre: a bike rolls about 4.6 m per turn of the pedals */
const PEDAL = 2 * Math.PI / 4.6, STRIDE = 5
/** paint and its share of US cars on the road, in percent (after iSeeCars, 2022): white 26, black 22, gray 18, silver 12, blue 9.5, red 8.6, then a long tail */
const PAINT_MIX: [string, number][] = [['#eceded', 15], ['#dfe0dc', 10.8], ['#101214', 13], ['#1c1f23', 9.3], ['#54585c', 7], ['#6b7074', 6], ['#3b3f43', 5.4], ['#b4b8bb', 7], ['#9ca1a5', 5.1], ['#1d3a66', 4.5], ['#2b5688', 3], ['#6f8fa6', 2], ['#690713', 5], ['#4b0711', 3.6], ['#2f4a3c', .9], ['#66745f', .5], ['#b0a07f', .7], ['#56432f', .5], ['#c2571f', .5], ['#d9b02c', .2]]
const PAINTS = PAINT_MIX.map(p => p[0]), MIX = PAINT_MIX.reduce<number[]>((a, p) => [...a, (a.at(-1) ?? 0) + p[1]], [])
const paint = (r: number) => MIX.findIndex(m => r * MIX.at(-1)! < m)
/** share of the daytime crowd that is out at each hour, midnight to midnight */
const OUT = { feet: [.2, .12, .08, .06, .06, .1, .25, .5, .8, .9, .95, 1, 1, 1, 1, 1, 1, 1, .95, .85, .7, .55, .4, .28, .2], cars: [.18, .12, .1, .1, .14, .25, .5, .85, 1, .95, .9, .9, .95, .95, .95, 1, 1, 1, .95, .8, .65, .5, .4, .28, .18] }
const outAt = (a: number[], h: number) => { const i = Math.min(23, Math.max(0, h | 0)); return a[i] + (a[i + 1] - a[i]) * (h - i) }
const tmp = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(), p: new THREE.Vector3(), s: new THREE.Vector3(1, 1, 1), c: new THREE.Color() }

export class Life {
  readonly group = new THREE.Group()
  readonly edges: Edge[] = []; readonly cars: Car[] = []
  private out: number[][] = []; private R = rng(4)
  private vm: THREE.InstancedMesh[] = []; private lanes = new Map<number, Car[]>(); private cells = new Map<number, Cell>(); private clock = 0; stepped = 0
  private trains: { path: Float32Array; s: Float32Array; L: number; pos: number; v: number; dir: 1 | -1; first: number; n: number; mesh: THREE.InstancedMesh; head?: THREE.InstancedMesh; gap: number }[] = []
  /** where people walk and ride off the car lanes. Positions are a function of the clock, so everyone out of sight costs nothing. */
  private strolls: { p: number[]; s: number[]; L: number; x: number; z: number; r: number; bike: boolean; who: { pos: number; v: number; off: number; seed: number; rank: number }[] }[] = []
  private feet!: Crowd; private bikes!: Crowd; ridden = -1
  private sail!: THREE.InstancedMesh; private sails: { x: number; z: number; r: number; a: number; w: number; s: number }[] = []
  private lampsR!: THREE.InstancedMesh
  private lights: { hx: number; hz: number; node: number; ax: number }[] = []; private phase = new Map<number, { ref: number; off: number }>()
  private park: { x: number; y: number; z: number; h: number; c: number; k: number }[] = []; private pgrid = new Map<number, number[]>(); private pnear: THREE.InstancedMesh[] = []; private plast = new THREE.Vector3(1e9)
  constructor(private g: GraphData, private city: City) {
    for (const [a, b, cls, one, w, name, f, bike, busy] of g.edges) {
      const n = f.length / 3, p = new Float32Array(f), s = new Float32Array(n); for (let i = 1; i < n; i++) s[i] = s[i - 1] + Math.hypot(p[i * 3] - p[i * 3 - 3], p[i * 3 + 2] - p[i * 3 - 1])
      const e: Edge = { id: this.edges.length, a, b, cls, one: !!one, w, name, p, s, L: s[n - 1], lanes: cls === 0 ? Math.max(3, Math.round((w - 4) / 3.7)) : cls === 2 || cls === 3 ? 2 : 1, bike, busy, steep: Math.abs(p[n * 3 - 2] - p[1]) / Math.max(12, s[n - 1]), cell: this.cellAt(p[(n >> 1) * 3], p[(n >> 1) * 3 + 1], p[(n >> 1) * 3 + 2]) }
      this.edges.push(e); this.out[a] ??= []; this.out[a].push(e.id); this.out[b] ??= []; this.out[b].push(e.id)
    }
  }
  private cellAt(x: number, y: number, z: number) { const S = 250, i = Math.floor(x / S), j = Math.floor(z / S), k = (i + 500) * 1000 + j + 500; let c = this.cells.get(k); if (!c) { c = { x: (i + .5) * S, z: (j + .5) * S, y, r: S * .71 + 90, cars: [], due: 0, seen: true, d: 0 }; this.cells.set(k, c) } return c }
  nameOf(e: Edge) { return this.g.names[e.name] }

  build(nCars: number, nBikes: number) { this.traffic(nCars, nBikes); this.signals(); this.parked(); this.lamps(); this.rail(); this.boats(); this.walkers(); this.piers() }

  private inst(g: THREE.BufferGeometry, m: THREE.Material, n: number, cast = true) { const o = new THREE.InstancedMesh(g, m, Math.max(1, n)); o.castShadow = cast; o.receiveShadow = true; o.frustumCulled = false; this.group.add(o); return o }
  private set(o: THREE.InstancedMesh, i: number, x: number, y: number, z: number, h: number, pitch = 0, sc = 1) { tmp.e.set(-pitch, h, 0, 'YXZ'); tmp.q.setFromEuler(tmp.e); tmp.s.setScalar(sc); tmp.m.compose(tmp.p.set(x, y, z), tmp.q, tmp.s); o.setMatrixAt(i, tmp.m) }

  /** point at arc length s from the edge start, displaced to the right of travel direction d */
  private at(p: Float32Array, S: ArrayLike<number>, s: number, d: number, off: number, o: { x: number; y: number; z: number; h: number; g: number }) {
    let lo = 0, hi = S.length - 2; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (S[m] <= s) lo = m; else hi = m - 1 }
    const t = Math.min(1, Math.max(0, (s - S[lo]) / (S[lo + 1] - S[lo] || 1))), i = lo * 3, dx = p[i + 3] - p[i], dy = p[i + 4] - p[i + 1], dz = p[i + 5] - p[i + 2], l = Math.hypot(dx, dz) || 1
    const fx = (dx / l) * d, fz = (dz / l) * d; o.x = p[i] + dx * t - fz * off; o.z = p[i + 2] + dz * t + fx * off; o.y = p[i + 1] + dy * t; o.h = Math.atan2(fx, fz); o.g = (dy / l) * d; return o
  }
  private laneOff(e: Edge, lane: number) { if (lane === BIKE_LANE) return Math.max(e.w * .22, e.w / 2 - 2.6); if (e.cls === 0) return (lane - (e.lanes - 1) / 2) * 3.7; if (e.one) return e.lanes > 1 ? (lane - .5) * 3.3 : 0; return e.cls === 6 ? 1.1 : e.lanes > 1 ? 1.75 + lane * 3.1 : e.cls === 4 ? 2 : 1.7 }

  private pickNext(c: Car) {
    const e = this.edges[c.e], node = c.d === 1 ? e.b : e.a, o = this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, {} as any); let best = -1, bd: 1 | -1 = 1, sum = 0
    for (const id of this.out[node]) {
      if (id === c.e) continue; const n = this.edges[id], d: 1 | -1 = n.a === node ? 1 : -1; if (n.one && d < 0) continue; if (n.cls === 6 && (c.kind === BIKE || this.R() < .93)) continue; if (n.cls < 2 && c.kind === BIKE) continue
      const q = this.at(n.p, n.s, d === 1 ? 0 : n.L, d, 0, {} as any), turn = Math.cos(q.h - o.h); if (turn < -.75) continue
      const w = c.kind === BIKE ? (turn > .8 ? 4 : 1) * [.25, 2.5, 7][n.bike] * (n.cls === 5 ? 3 : 1) * (n.steep > .07 ? .1 : 1) : (turn > .8 ? 5 : 1) * (c.kind === 3 && n.cls > 4 ? .03 : 1) * [4, 1.2, 3, 2.6, 2, 1, .2][n.cls] * (e.cls === 0 && n.cls === 0 ? 5 : 1); sum += w; if (this.R() * sum < w) { best = id; bd = d }
    }
    if (best < 0 && !e.one) { best = c.e; bd = -c.d as 1 | -1 } c.next = best; c.nd = bd; if (best >= 0) c.nl = c.kind === BIKE ? BIKE_LANE : Math.min(c.lane, this.edges[best].lanes - 1)
  }
  private spawn(c: Car, pool: number[]) { c.e = pool[(this.R() * pool.length) | 0]; const e = this.edges[c.e]; c.d = e.one || this.R() < .5 ? 1 : -1; c.s = this.R() * e.L; c.lane = c.kind === BIKE ? BIKE_LANE : (this.R() * e.lanes) | 0; c.v = c.kind === BIKE ? 4 : SPEED[e.cls] * .6; this.pickNext(c) }
  private pool: number[] = []; private entry: number[] = []; private bpool: number[] = []
  private traffic(n: number, nBikes: number) {
    const W = [16, 4, 11, 8, 4.5, .8, 0]; for (const e of this.edges) { const k = Math.round((e.L / 25) * W[e.cls]); for (let i = 0; i < k; i++) this.pool.push(e.id); if (e.cls < 4 && e.L > 40 && e.one) for (let i = 0; i < (e.cls === 0 ? 6 : 1); i++) this.entry.push(e.id) }
    for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || e.steep > .07) continue; const k = Math.round((e.L / 25) * [1, 4, 9][e.bike] * (1 + Math.min(1.5, e.busy / 6))); for (let i = 0; i < k; i++) this.bpool.push(e.id) }
    const slots = [0, 0, 0, 0], geos = VEHICLES(), mat = modelMat('car')
    for (let i = 0; i < n; i++) { const r = this.R(), c = { kind: r < .42 ? 0 : r < .8 ? 1 : r < .97 ? 2 : 3, cruise: .82 + this.R() * .36, on: true, rank: i / n } as Car; this.spawn(c, this.pool); c.slot = slots[c.kind]++; this.cars.push(c) }
    // slots 0-3: full models near the camera; 4: a plain box car for the distance
    ;[...geos, simpleCar()].forEach((g, k) => { const m = this.inst(g, mat, k === 4 ? n : slots[k], k < 4); m.count = 0; m.setColorAt(0, tmp.c.set('#fff')); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.vm.push(m) }); for (const c of this.cars) c.paint = new THREE.Color(c.kind === 3 ? '#fff' : PAINTS[paint(this.R())])
    for (let i = 0; i < nBikes; i++) { const c = { kind: BIKE, cruise: 4.2 + this.R() * 2.6, on: true, rank: i / nBikes, slot: i, crank: i } as Car; this.spawn(c, this.bpool); this.cars.push(c) }
    for (const c of this.cars) { c.t = 0; this.join(c); this.place(c, 0) }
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
    const pole = this.inst(signalPole(), modelMat('pole'), heads.length); heads.forEach((h, i) => { this.set(pole, i, h.x, h.y, h.z, h.h) })
    const mat = new THREE.MeshBasicMaterial(); patch(mat, 'lamp', { ...U }, {}, { head: 'uniform float uGlow;', at: { color_fragment: 'diffuseColor.rgb*=uGlow*2.;' } })
    this.lampsR = this.inst(new THREE.CircleGeometry(.13, 8), mat, heads.length * 2, false); this.lampsR.receiveShadow = false
    heads.forEach((h, i) => { const c = Math.cos(h.h), s = Math.sin(h.h); this.set(this.lampsR, i * 2, h.x - 4.1 * c + .14 * s, h.y + 5.35, h.z + 4.1 * s + .14 * c, h.h); this.set(this.lampsR, i * 2 + 1, h.x + .34 * s, h.y + 3.3, h.z + .34 * c, h.h); this.lampsR.setColorAt(i * 2, tmp.c.set('red')); this.lampsR.setColorAt(i * 2 + 1, tmp.c) })
  }
  /** 0 green, 1 yellow, 2 red */
  private light(node: number, ax: number) { const p = this.phase.get(node); if (!p) return 0; const t = (U.uTime.value + p.off) % 40, u = ax ? (t + 20) % 40 : t; return u < 16 ? 0 : u < 18.5 ? 1 : 2 }

  private parked() {
    const R = rng(77), per = new Map<string, number[]>(), m = this.city.m
    for (const e of this.edges) { if (e.cls < 3 || e.cls > 5 || e.L < 34) continue; const off = e.w / 2 - 1.05, fill = e.cls === 5 ? .46 : .6
      for (const d of [1, -1] as const) for (let s = 13 + R() * 4; s < e.L - 13; s += 6.3 + R() * .8) { if (R() > fill) continue; const o = this.at(e.p, e.s, s, d, off, {} as any), id = this.park.length; this.park.push({ x: o.x, y: this.city.ground.at(o.x, o.z) + .13, z: o.z, h: o.h, c: paint(R()), k: R() < .5 ? 0 : R() < .8 ? 1 : 2 })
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
    const post = this.inst(lampPost(), modelMat('post'), L.length); L.forEach((l, i) => { this.set(post, i, l.x, l.y, l.z, l.h) })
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
    const b = this.g.boats, m = modelMat('boat'), o = this.inst(sailboat(false), m, b.length); b.forEach(([x, z, a, L], i) => { this.set(o, i, x, .3, z, a + Math.PI / 2 + (i % 2 ? Math.PI : 0), 0, L) })
    const R = rng(9); for (let i = 0; i < 42; i++) this.sails.push({ x: -6200 - R() * 5200, z: -3500 + R() * 8500, r: 120 + R() * 500, a: R() * 6.28, w: (.006 + R() * .01) * (R() < .5 ? -1 : 1), s: 8 + R() * 7 }); this.sail = this.inst(sailboat(true), m, this.sails.length)
  }
  private piers() {
    const m = new THREE.MeshStandardMaterial({ color: 0x8d8273, roughness: .95 }), geos: THREE.BufferGeometry[] = []
    for (const [p, closed, w] of this.g.piers) { if (closed) { const s = new THREE.Shape(); for (let i = 0; i < p.length; i += 2) i ? s.lineTo(p[i], -p[i + 1]) : s.moveTo(p[i], -p[i + 1]); geos.push(new THREE.ExtrudeGeometry(s, { depth: .5, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, .75, 0).toNonIndexed()) } else for (let i = 0; i < p.length - 2; i += 2) { const dx = p[i + 2] - p[i], dz = p[i + 3] - p[i + 1], l = Math.hypot(dx, dz); geos.push(new THREE.BoxGeometry(Math.max(1.6, w), .4, l).rotateY(Math.atan2(dx, dz)).translate((p[i] + p[i + 2]) / 2, .95, (p[i + 1] + p[i + 3]) / 2).toNonIndexed()) } }
    for (const g of geos) { const q = new THREE.Mesh(g, m); q.castShadow = q.receiveShadow = true; this.group.add(q) }
  }

  private walkers() {
    const R = rng(31), add = (p: number[], n: number, off: number, bike = false) => {
      const s = [0]; let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let i = 0; i < p.length; i += 2) { if (i) s.push(s[s.length - 1] + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])); x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]) }
      const L = s[s.length - 1]; if (n > 0) this.strolls.push({ p, s, L, bike, x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0) / 2, who: Array.from({ length: n }, () => ({ pos: R() * L * 2, v: bike ? 3.4 + R() * 2 : 1.05 + R() * .7, off: bike ? .8 : off * (R() < .5 ? 1 : -1) + (R() - .5) * 1.1, seed: R(), rank: R() })) }) }
    for (const [bike, core, w] of this.g.walks) { let L = 0; for (let i = 2; i < w.length; i += 2) L += Math.hypot(w[i] - w[i - 2], w[i + 1] - w[i - 1]); add(w, Math.floor(L / (core ? 13 : 70) + R()), 0); if (bike) add(w, Math.floor(L / 110 + R()), 0, true) }
    // sidewalks: a few neighbours everywhere, plus a crowd in proportion to the shops, cafes and venues on the block
    for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || e.L < 25) continue; const x = e.p[0], z = e.p[2], core = x > -500 && x < 1100 && z > -900 && z < 1500, n = Math.floor(Math.min(e.L / 2.2, e.L * (core ? 1 / 14 : e.cls < 5 ? 1 / 55 : 1 / 110) + e.busy * 4) + R()); if (!n) continue; const p: number[] = []; for (let i = 0; i < e.p.length; i += 3) p.push(e.p[i], e.p[i + 2]); add(p, n, e.w / 2 + 1.35) }
    this.feet = new Crowd(this.group, 'person', 1800, 7000); this.bikes = new Crowd(this.group, 'cyclist', 260, 900)
  }
  get population() { let walk = 0, ride = 0; for (const s of this.strolls) if (s.bike) ride += s.who.length; else walk += s.who.length; for (const c of this.cars) if (c.kind === BIKE) ride++; return { walk, ride, drive: this.cars.length - (this.cars.filter(c => c.kind === BIKE).length), drawn: [this.feet.drawn, this.bikes.drawn] } }

  /** place whoever is near enough to see: full figures close by, simple ones farther out, nobody from high up */
  private stroll(cam: THREE.Vector3, agl: number, hour: number, view?: THREE.Frustum) {
    const F = this.feet, B = this.bikes, far = agl > 1100 ? 0 : agl > 300 ? 1500 : 800, near = 150, now = U.uTime.value, share = outAt(OUT.feet, hour), G = this.city.ground; F.begin(); B.begin()
    if (far) {
      for (const w of this.strolls) {
        if (Math.hypot(w.x - cam.x, w.z - cam.z) - w.r > far || !this.inView(view, cam, w.x, G.at(w.x, w.z), w.z, w.r + 12)) continue
        for (const q of w.who) {
          if (q.rank > share) continue; const t0 = (q.pos + q.v * now) % (w.L * 2), back = t0 > w.L, s = back ? 2 * w.L - t0 : t0; let i = 0; while (i < w.s.length - 2 && w.s[i + 1] < s) i++
          const t = (s - w.s[i]) / (w.s[i + 1] - w.s[i] || 1), ax = w.p[i * 2], az = w.p[i * 2 + 1], dx = w.p[i * 2 + 2] - ax, dz = w.p[i * 2 + 3] - az, l = Math.hypot(dx, dz) || 1, off = w.bike && back ? -q.off : q.off, x = ax + dx * t - (dz / l) * off, z = az + dz * t + (dx / l) * off, d = Math.hypot(x - cam.x, z - cam.z)
          if (d < far) (w.bike ? B : F).add(x, G.at(x, z) + (Math.abs(off) > 2 ? .28 : .12), z, Math.atan2(back ? -dx : dx, back ? -dz : dz), 0, q.seed, Math.hypot(d, agl) < near, (q.pos + q.v * now) * (w.bike ? PEDAL : STRIDE))
        }
      }
      for (const cell of this.cells.values()) if (cell.seen && cell.d < far) for (const c of cell.cars) if (c.kind === BIKE) { const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (d < far) B.add(c.x, c.y, c.z, c.h, c.pitch, (c.slot * .61803) % 1, Math.hypot(d, agl) < near, c.crank * PEDAL) }
    }
    F.end(); B.end()
  }

  private hourWas = -1
  /** fewer cars and bikes late at night. They come and go only out of the viewer's sight, except when the clock jumps. */
  private shift(hour: number, cam: THREE.Vector3) {
    const jump = this.hourWas >= 0 && Math.min(Math.abs(hour - this.hourWas), 24 - Math.abs(hour - this.hourWas)) > .2, f = outAt(OUT.cars, hour), b = outAt(OUT.feet, hour); this.hourWas = hour
    if (!jump) { this.shiftIn -= 1; if (this.shiftIn > 0) return }
    this.shiftIn = 20
    this.cars.forEach((c, i) => { const want = c.rank < (c.kind === BIKE ? b : f) || i === this.ridden; if (want === c.on || (!jump && Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) < 500)) return; c.on = want; if (want) { c.t = this.clock; this.join(c) } else this.leave(c) })
  }
  private shiftIn = 0

  private acc = 0
  /** hour: Berkeley clock; view: what the camera sees (leave it out to treat the whole city as visible) */
  update(dt: number, cam: THREE.Vector3, agl: number, hour = 12, view?: THREE.Frustum) {
    dt = Math.min(dt, .1); this.shift(hour, cam); this.drive(dt, cam, view); this.show(cam, view); this.stroll(cam, agl, hour, view); this.updateParked(cam, agl); this.pool2.visible = U.uNight.value > .12
    this.acc += dt; if (this.acc > .25) { this.acc = 0; const C = ['#2cff7a', '#ffb52e', '#ff2a1c']; this.lights.forEach((l, i) => { tmp.c.set(C[this.light(l.node, l.ax)]); this.lampsR.setColorAt(i * 2, tmp.c); this.lampsR.setColorAt(i * 2 + 1, tmp.c) }); this.lampsR.instanceColor!.needsUpdate = true }
    const o = {} as any
    for (const t of this.trains) { t.pos += t.v * t.dir * dt; const len = (t.n + (t.head ? 1 : 0)) * t.gap; if (t.pos > t.L + len) t.pos = -200; if (t.pos < -len) t.pos = t.L + 200
      for (let i = 0; i < t.n + (t.head ? 1 : 0); i++) { const s = t.pos - i * t.gap * t.dir, on = s > 12 && s < t.L - 12; this.at(t.path, t.s, Math.min(Math.max(s, 0), t.L - .1), t.dir, 0, o); const m = t.head && i === 0 ? t.head : t.mesh, k = t.head ? (i === 0 ? 0 : i - 1) : i; this.set(m, k, o.x, o.y, o.z, o.h, Math.atan(o.g), on ? 1 : 0) } t.mesh.instanceMatrix.needsUpdate = true; if (t.head) t.head.instanceMatrix.needsUpdate = true }
    this.sails.forEach((b, i) => { b.a += b.w * dt * 2; this.set(this.sail, i, b.x + Math.cos(b.a) * b.r, .3 + Math.sin(U.uTime.value * .8 + i) * .12, b.z + Math.sin(b.a) * b.r, -b.a + (b.w > 0 ? 0 : Math.PI), Math.sin(U.uTime.value * .7 + i) * .03, b.s) }); this.sail.instanceMatrix.needsUpdate = true
  }

  private ball = new THREE.Sphere()
  private inView(view: THREE.Frustum | undefined, cam: THREE.Vector3, x: number, y: number, z: number, r: number) { if (!view || Math.hypot(x - cam.x, z - cam.z) < r + 60) return true; this.ball.center.set(x, y, z); this.ball.radius = r; return view.intersectsSphere(this.ball) }

  // Cars stay in their lane's queue (rearmost first) and their block's list, so nothing is regrouped or sorted each frame.
  private lane(e: number, d: number, lane: number) { return e * 16 + (d > 0 ? 8 : 0) + lane }
  private join(c: Car) {
    const k = this.lane(c.e, c.d, c.lane); let a = this.lanes.get(k); if (!a) { a = []; this.lanes.set(k, a) } let i = 0; while (i < a.length && (a[i].s - c.s) * c.d < 0) i++; a.splice(i, 0, c)
    c.cell = this.edges[c.e].cell; c.ci = c.cell.cars.push(c) - 1
  }
  private leave(c: Car) { const a = this.lanes.get(this.lane(c.e, c.d, c.lane))!; a.splice(a.indexOf(c), 1); const l = c.cell.cars, z = l.pop()!; if (z !== c) { l[c.ci] = z; z.ci = c.ci } }

  /** Simulation level of detail. A block is stepped once its cars would have moved about a pixel, so close traffic runs every frame, distant traffic a few times a second, and traffic nobody can see twice a second. */
  private drive(dt: number, cam: THREE.Vector3, view?: THREE.Frustum) {
    this.clock += dt; this.stepped = 0; const go: Car[] = []
    for (const q of this.cells.values()) {
      const was = q.seen; q.seen = this.inView(view, cam, q.x, q.y, q.z, q.r); q.d = Math.max(0, Math.hypot(q.x - cam.x, q.y - cam.y, q.z - cam.z) - q.r)
      if (!q.cars.length || (this.clock < q.due && (was || !q.seen))) continue
      const every = q.seen ? Math.min(.25, q.d / 16000) : .5; q.due = this.clock + every * (.8 + .4 * this.R());   // staggered, so blocks don't all fall due together
      for (const c of q.cars) go.push(c)
    }
    for (const c of go) this.steer(c, this.clock - c.t)
    for (const c of go) { this.place(c, this.clock - c.t); c.t = this.clock } this.stepped = go.length
  }

  private o1 = {} as any; private o2 = {} as any
  /** choose a speed from the road, the vehicle ahead, the signal and the coming turn, then roll forward */
  private steer(c: Car, dt: number) {
    if (dt <= 0) return; const { o1, o2 } = this, a = this.lanes.get(this.lane(c.e, c.d, c.lane))!, i = a.indexOf(c), bike = c.kind === BIKE, e = this.edges[c.e], left = c.d === 1 ? e.L - c.s : c.s, len = bike ? 1.8 : c.kind === 3 ? 12.5 : 5
    let vmax = bike ? c.cruise * THREE.MathUtils.clamp(1 - c.pitch * 7, .4, 1.8) : SPEED[e.cls] * c.cruise, gap = 1e3
    if (i + 1 < a.length) gap = (a[i + 1].s - c.s) * c.d - (bike ? 2 : a[i + 1].kind === 3 ? 9 : 5)
    else if (c.next >= 0 && left < 45) { const f = this.lanes.get(this.lane(c.next, c.nd, c.nl))?.[0]; if (f && f !== c) gap = left + (c.nd === 1 ? f.s : this.edges[c.next].L - f.s) - (bike ? 2 : 5.5) }
    const node = c.d === 1 ? e.b : e.a, stop = left - 8 - len / 2
    if (stop > -1 && stop < 60 && e.cls > 0) { const ph = this.phase.get(node); if (ph) { this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, o1); const st = this.light(node, Math.abs(Math.cos(o1.h - ph.ref)) > .7 ? 0 : 1); if (st === 2 || (st === 1 && stop > 12)) gap = Math.min(gap, stop + 1) } }
    if (c.next >= 0 && left < 30) { const n = this.edges[c.next]; this.at(e.p, e.s, c.d === 1 ? e.L : 0, c.d, 0, o1); this.at(n.p, n.s, c.nd === 1 ? 0 : n.L, c.nd, 0, o2); if (Math.cos(o1.h - o2.h) < .6) vmax = Math.min(vmax, 5 + left * .25) }
    const want = Math.min(vmax, Math.max(0, (gap - 2) * .75)), was = c.v; c.v += Math.max(-7 * dt, Math.min(2.6 * dt, want - c.v)); if (c.v < .02) c.v = 0
    let go = c.v * dt; if (dt > .12) go = Math.min(go, Math.max(0, gap - 1)); c.s += go * c.d          // long steps must not run through the car or light ahead
    if (bike && c.v >= was - .3 * dt && c.pitch > -.035) c.crank += go * (c.pitch > .03 ? 1.5 : 1)       // coast downhill and while braking, shift down uphill
  }

  /** move on to the next street at a junction, then ease the visible position toward the lane */
  private place(c: Car, dt: number) {
    const { o1: p1, o2: p2 } = this; let e = this.edges[c.e]
    if ((c.d === 1 && c.s >= e.L) || (c.d === -1 && c.s <= 0)) {
      this.leave(c)
      if (c.next < 0) { this.spawn(c, c.kind === BIKE ? this.bpool : this.entry); c.s = c.d === 1 ? 1 : this.edges[c.e].L - 1; e = this.edges[c.e] }
      else { const over = c.d === 1 ? c.s - e.L : -c.s; c.e = c.next; c.d = c.nd; c.lane = c.nl; e = this.edges[c.e]; c.s = c.d === 1 ? Math.min(over, e.L * .5) : Math.max(e.L - over, e.L * .5); this.pickNext(c) }
      this.join(c)
    }
    this.at(e.p, e.s, c.s, c.d, this.laneOff(e, c.lane), p1)
    // ease through junctions: blend toward the next lane as we near the node, and low-pass the result
    const left = c.d === 1 ? e.L - c.s : c.s, r = Math.min(9, e.L * .45); if (c.next >= 0 && left < r) { const n = this.edges[c.next]; this.at(n.p, n.s, c.nd === 1 ? Math.min(n.L, 3) : Math.max(0, n.L - 3), c.nd, this.laneOff(n, c.nl), p2); const t = (1 - left / r) ** 2 * .5; p1.x += (p2.x - p1.x) * t; p1.z += (p2.z - p1.z) * t; p1.y += (p2.y - p1.y) * t }
    if (c.x === undefined || Math.hypot(p1.x - c.x, p1.z - c.z) > 25) { c.x = p1.x; c.y = p1.y; c.z = p1.z; c.h = p1.h; c.pitch = 0 }
    else { const k = 1 - Math.exp(-dt * 7), ox = c.x, oz = c.z; c.x += (p1.x - c.x) * k; c.z += (p1.z - c.z) * k; c.y += (p1.y - c.y) * k; const mv = Math.hypot(c.x - ox, c.z - oz); if (mv > .004) { let dh = Math.atan2(c.x - ox, c.z - oz) - c.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); c.h += dh * Math.min(1, dt * 6 + mv * .35) } c.pitch += (Math.atan(p1.g) - c.pitch) * k }
    c.y = Math.max(c.y, this.city.ground.at(c.x, c.z) + .13)   // street profiles are sampled every 12 m and can cut into steep hillsides
  }

  /** hand only the vehicles in view to the graphics chip */
  private show(cam: THREE.Vector3, view?: THREE.Frustum) {
    const n = [0, 0, 0, 0, 0]
    for (const q of this.cells.values()) if (q.seen && q.cars.length) for (const c of q.cars) {
      if (c.kind === BIKE || !this.inView(view, cam, c.x, c.y, c.z, 14)) continue; const k = c.kind === 3 || Math.hypot(c.x - cam.x, c.y - cam.y, c.z - cam.z) < 260 ? c.kind : 4, i = n[k]++; this.set(this.vm[k], i, c.x, c.y, c.z, c.h, c.pitch); this.vm[k].setColorAt(i, c.paint)
    }
    this.vm.forEach((m, k) => { m.count = n[k]; m.visible = n[k] > 0; if (!n[k]) return; for (const [a, w] of [[m.instanceMatrix, 16], [m.instanceColor!, 3]] as const) { a.clearUpdateRanges(); a.addUpdateRange(0, n[k] * w); a.needsUpdate = true } })
  }

  nearestPoint(x: number, z: number) { let best = 150 ** 2, r: { x: number; z: number } | null = null; for (const e of this.edges) { if (e.cls < 2 || e.cls > 5 || Math.abs(e.p[0] - x) > 600 || Math.abs(e.p[2] - z) > 600) continue; for (let i = 0; i < e.p.length - 3; i += 3) { const ax = e.p[i], az = e.p[i + 2], dx = e.p[i + 3] - ax, dz = e.p[i + 5] - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2; if (d < best) { best = d; r = { x: px, z: pz } } } } return r }
  nearestStreet(x: number, z: number): string { let best = 60, n = ''; for (const e of this.edges) { const nm = this.g.names[e.name]; if (!nm || Math.abs(e.p[0] - x) > 500 || Math.abs(e.p[2] - z) > 500) continue; for (let i = 0; i < e.p.length - 3; i += 3) { const dx = e.p[i + 3] - e.p[i], dz = e.p[i + 5] - e.p[i + 2], t = Math.min(1, Math.max(0, ((x - e.p[i]) * dx + (z - e.p[i + 2]) * dz) / (dx * dx + dz * dz || 1))), d = Math.hypot(e.p[i] + dx * t - x, e.p[i + 2] + dz * t - z); if (d < best) { best = d; n = nm } } } return n }
}
