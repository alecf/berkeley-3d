/** Bay water, the wider Bay Area backdrop, and hand-built landmarks OSM and lidar can't give us in detail. */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { dataUrl, loadPacked, type Meta } from './data'
import type { City } from './city'
import { waterNormal } from '../render/textures'
import { HASH, patch, U } from '../render/shared'
import { box, modelMat, part } from '../sim/models'

export const project = (m: Meta, lon: number, lat: number) => { const my = (a: number) => Math.log(Math.tan(Math.PI / 4 + (a * Math.PI) / 360)); return new THREE.Vector2(m.r * m.k * ((lon - m.lon) * Math.PI) / 180, -m.r * m.k * (my(lat) - my(m.lat))) }

export function water(aniso: number) {
  const n = waterNormal(aniso), m = new THREE.MeshStandardMaterial({ color: 0x0f3138, roughness: .16, metalness: .02 })
  patch(m, 'water', { tN: { value: n }, ...U }, { head: 'varying vec3 vW;', at: { begin_vertex: 'vW=(modelMatrix*vec4(position,1.)).xyz;' } }, { head: `uniform sampler2D tN; uniform float uTime; varying vec3 vW; ${HASH}`, at: {
    color_fragment: 'float sw=vn(vW.xz*.0011+7.)*.6+vn(vW.xz*.0047)*.4; diffuseColor.rgb=mix(vec3(.022,.07,.075),vec3(.075,.12,.1),sw);',
    normal_fragment_maps: `{ float d=length(vViewPosition); float t=uTime; vec2 p=vW.xz; vec3 a=texture2D(tN,p/61.+vec2(t*.012,t*.007)).xyz*2.-1.; vec3 b=texture2D(tN,p.yx/23.+vec2(-t*.021,t*.016)).xyz*2.-1.; vec3 c=texture2D(tN,p/410.+vec2(t*.003,-t*.004)).xyz*2.-1.;
      vec2 s=(a.xy*.5+b.xy*.4)/(1.+d*.0011)+c.xy*.35/(1.+d*.00022); normal=normalize((viewMatrix*vec4(normalize(vec3(s.x*.32,1.,s.y*.32)),0.)).xyz); }`,
    lights_fragment_end: 'reflectedLight.directSpecular=reflectedLight.directSpecular/(1.+dot(reflectedLight.directSpecular,vec3(.33))*9.);',
    roughnessmap_fragment: 'roughnessFactor=mix(.1,.34,smoothstep(300.,9000.,length(vViewPosition)));',
  } })
  const g = new THREE.CircleGeometry(68000, 96).rotateX(-Math.PI / 2), o = new THREE.Mesh(g, m); o.position.y = .3; o.receiveShadow = true; return o
}

export async function outer(m: Meta) {
  const g = new THREE.Group(), p = await loadPacked('outer.bin'), n: number = p.meta.n, [e0, e1, n0, n1] = p.meta.ext as number[], h = p.i16('h'), pos = new Float32Array(n * n * 3), uv = new Float32Array(n * n * 2), idx: number[] = []
  const X0 = m.x0, X1 = m.x0 + m.nx * m.tile, Z0 = m.z0, Z1 = m.z0 + m.ny * m.tile, dx = (e1 - e0) / n, dz = (n1 - n0) / n
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) { const k = r * n + c, x = e0 + (c + .5) * dx, z = -(n1 - (r + .5) * dz), inn = Math.min(x - X0, X1 - x, z - Z0, Z1 - z); const y = h[k] / 8, drop = (x * x + z * z) / (2 * 6371000); pos.set([x, inn > 330 ? Math.min(y - 60, 0) - 30 : inn > 0 ? y - 14 : y - 2 - drop * .6, z], k * 3); uv.set([(c + .5) / n, 1 - (r + .5) / n], k * 2) }
  const ins = (k: number) => { const x = pos[k * 3], z = pos[k * 3 + 2]; return Math.min(x - X0, X1 - x, z - Z0, Z1 - z) >330 }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const a = r * n + c, b = a + 1, d = a + n, e = d + 1; if (ins(a) && ins(b) && ins(d) && ins(e)) continue; if (Math.max(h[a], h[b], h[d], h[e]) < -80) continue; idx.push(a, d, b, b, d, e) }
  const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(pos, 3)); q.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); q.setIndex(idx); q.computeVertexNormals()
  const t = await new THREE.TextureLoader().loadAsync(dataUrl('outer.webp')); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const mat = new THREE.MeshStandardMaterial({ map: t, roughness: 1 })
  patch(mat, 'outer', { ...U }, { head: 'varying vec3 vW;', at: { begin_vertex: 'vW=position;' } }, { head: `varying vec3 vW; uniform float uNight,uGlow; ${HASH}`, at: { emissivemap_fragment: 'float urb=smoothstep(.1,.2,dot(diffuseColor.rgb,vec3(.33)))*(1.-smoothstep(60.,240.,vW.y)); vec2 lc=floor(vW.xz/38.); float s=step(.8,h21(lc)); vec2 lf=fract(vW.xz/38.)-.5; totalEmissiveRadiance+=vec3(1.,.66,.36)*urb*s*smoothstep(.3,.05,length(lf))*uGlow*1.1*smoothstep(.15,.6,uNight);' } }); g.add(new THREE.Mesh(q, mat))
  // San Francisco / Oakland towers, from OSM heights
  const sk = p.f32('sky'), cnt = sk.length / 6, tm = new THREE.MeshStandardMaterial({ color: 0xaeb4b6, roughness: .5, metalness: .1 }); patch(tm, 'tower', { ...U }, { head: 'varying vec3 vP; varying vec3 vS;', at: { begin_vertex: 'vS=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)); vP=position*vS+instanceMatrix[3].x;' } }, { head: `varying vec3 vP; varying vec3 vS; uniform float uNight,uGlow; ${HASH}`, at: { color_fragment: 'float fl=fract(vP.y/4.); diffuseColor.rgb*=mix(.5,1.,step(.5,fl));', emissivemap_fragment: 'vec2 q=floor(vec2((vP.x+vP.z)/5.,vP.y/4.)); totalEmissiveRadiance+=vec3(1.,.8,.55)*step(.62,h21(q))*step(.45,fract(vP.y/4.))*uGlow*.8*smoothstep(.1,.5,uNight);' } })
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), tm, cnt), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0)
  for (let i = 0; i < cnt; i++) { const [x, z, w, d, ht, a] = sk.subarray(i * 6, i * 6 + 6); M.compose(new THREE.Vector3(x, 0, z), Q.setFromAxisAngle(Y, a), new THREE.Vector3(w, ht + 10, d)); im.setMatrixAt(i, M) } im.frustumCulled = false; g.add(im)
  g.add(bridges(m)); return g
}

function bridges(m: Meta) {
  const g = new THREE.Group(), span = (a: THREE.Vector2, b: THREE.Vector2, towers: number[], H: number, deck: number, color: number, tw: number) => {
    const L = a.distanceTo(b), parts: THREE.BufferGeometry[] = [new THREE.BoxGeometry(L, 7, 27).translate(L / 2, deck, 0)], tx = towers.map(t => t * L)
    for (const x of tx) { for (const s of [-1, 1]) parts.push(new THREE.BoxGeometry(tw, H, tw * .8).translate(x, H / 2, s * 14)); for (const y of [.42, .62, .8, .97]) parts.push(new THREE.BoxGeometry(tw * .8, 8, 28).translate(x, H * y, 0)) }
    const ends = [tx[0] - (tx.length > 1 ? (tx[1] - tx[0]) * .27 : L * .3), ...tx, tx[tx.length - 1] + (tx.length > 1 ? (tx[1] - tx[0]) * .27 : L * .3)]
    for (let i = 0; i < ends.length - 1; i++) for (const s of [-14, 14]) { const y0 = i === 0 ? deck : H, y1 = i === ends.length - 2 ? deck : H, pts: THREE.Vector3[] = []; for (let k = 0; k <= 16; k++) { const t = k / 16, sag = 4 * t * (1 - t) * (i === 0 || i === ends.length - 2 ? H * .12 : H - deck - 8); pts.push(new THREE.Vector3(ends[i] + (ends[i + 1] - ends[i]) * t, y0 + (y1 - y0) * t - sag, s)); if (k % 1 === 0 && k) parts.push(new THREE.BoxGeometry(.9, Math.max(.1, pts[k].y - deck), .9).translate(pts[k].x, (pts[k].y + deck) / 2, s)) } parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, 1.3, 5)) }
    const o = new THREE.Mesh(mergeGeometries(parts.map(q => { const k = q.index ? q.toNonIndexed() : q; k.deleteAttribute('uv'); return k }))!, new THREE.MeshStandardMaterial({ color, roughness: .6 })); o.position.set(a.x, 0, a.y); o.rotation.y = -Math.atan2(b.y - a.y, b.x - a.x); g.add(o)
  }
  span(project(m, -122.4752, 37.8077), project(m, -122.4796, 37.8327), [.24, .7], 227, 70, 0xb8391f, 10)                       // Golden Gate
  span(project(m, -122.3887, 37.7867), project(m, -122.3660, 37.8080), [.16, .4, .64, .88], 155, 60, 0x9aa3a8, 8)              // Bay Bridge west span
  const e0 = project(m, -122.3620, 37.8133), e1 = project(m, -122.3300, 37.8225); span(e0, e1, [.17], 160, 50, 0xe6e8e8, 9)     // east span
  return g
}

function clockFace() { const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d')!; x.fillStyle = '#efe9d8'; x.beginPath(); x.arc(128, 128, 126, 0, 7); x.fill(); x.strokeStyle = '#3a3326'; x.lineWidth = 7; x.stroke(); x.fillStyle = '#3a3326'; x.font = '600 30px Georgia'; x.textAlign = 'center'; x.textBaseline = 'middle'; ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'].forEach((n, i) => { const a = i * Math.PI / 6 - Math.PI / 2; x.save(); x.translate(128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98); x.rotate(a + Math.PI / 2); x.fillText(n, 0, 0); x.restore() }); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t }

export class Landmarks {
  readonly group = new THREE.Group(); private hands: THREE.Object3D[][] = []
  constructor(m: Meta, city: City) { this.campanile(m, city); this.satherGate(m, city) }
  /** Sather Tower, 93.6 m: tapered granite shaft, clock stage, arcaded belfry, obelisks, marble spire and lantern */
  private campanile(m: Meta, city: City) {
    const p = project(m, -122.25783, 37.87206), y = city.ground.at(p.x, p.y), S = 0xb9b2a2, D = 0x9a9383, a: THREE.BufferGeometry[] = [], W = 10.6
    const sq = (w0: number, w1: number, h: number, y0: number, c: number) => part(new THREE.CylinderGeometry(w1 / Math.SQRT2, w0 / Math.SQRT2, h, 4, 1).toNonIndexed().rotateY(Math.PI / 4).translate(0, y0 + h / 2, 0), c, 0, .8)
    a.push(part(box(16, 1.2, 16, 0, .4, 0), D, 0, .9), part(box(13, 1, 13, 0, 1.4, 0), S, 0, .85), sq(W + .9, W + .7, 5, 1.8, S), sq(W, W - .9, 52, 6.8, S))
    for (const s of [0, 1, 2, 3]) { const r = (g: THREE.BufferGeometry) => g.rotateY(s * Math.PI / 2); for (const x of [-4.1, 4.1]) a.push(part(r(box(1.3, 52, .5, x, 32.8, 4.95)), S, 0, .85)); for (const x of [-1.55, 0, 1.55]) a.push(part(r(box(.42, 44, .12, x, 33, 4.98)), 0x3e4146, 0, .4)); for (const x of [-2.4, -.78, .78, 2.4]) a.push(part(r(box(.35, 48, .3, x, 33, 5)), S, 0, .85))
      for (const x of [-4.3, -1.45, 1.45, 4.3]) a.push(part(r(box(.95, 9.4, .95, x, 71, 4.35)), S, 0, .85)); for (const x of [-2.87, 0, 2.87]) a.push(part(r(new THREE.TorusGeometry(1.1, .38, 4, 10, Math.PI).translate(x, 74.6, 4.35)), S, 0, .85)); a.push(part(r(new THREE.ConeGeometry(.55, 5.2, 4).translate(4.5, 81.2, 4.5)), S, 0, .85)) }
    a.push(sq(11.4, 11.4, .8, 58.8, D), sq(9.9, 9.9, 6, 59.6, S), sq(11.2, 11.2, .7, 65.6, D), sq(5, 5, 9, 66.3, 0x55524a), sq(10.6, 10.6, 1.5, 75.9, S), sq(11.6, 11.6, .9, 77.4, D), sq(8.6, 2, 11.2, 78.3, 0xc4bfb2), sq(1.9, 1.7, 2.2, 89.3, D), part(new THREE.ConeGeometry(1.1, 2.2, 4).rotateY(Math.PI / 4).translate(0, 92.5, 0), 0xb48a3c, 1, .3))
    const o = new THREE.Mesh(mergeGeometries(a)!, modelMat('tower')); o.position.set(p.x, y, p.y); o.rotation.y = -.16; o.castShadow = o.receiveShadow = true; this.group.add(o)
    const ft = clockFace(), fm = new THREE.MeshStandardMaterial({ map: ft, emissiveMap: ft, emissive: 0xffe6b8, emissiveIntensity: 0, roughness: .6 }); this.face = fm
    for (let s = 0; s < 4; s++) { const f = new THREE.Group(); f.rotation.y = s * Math.PI / 2; const d = new THREE.Mesh(new THREE.CircleGeometry(2.6, 40), fm); d.position.set(0, 62.6, 5.02); f.add(d); const hs = [1.4, 2.1].map((l, i) => { const h = new THREE.Mesh(new THREE.BoxGeometry(.26 - i * .08, l, .06).translate(0, l / 2, 0), new THREE.MeshStandardMaterial({ color: 0x2a251c })); h.position.set(0, 62.6, 5.1 + i * .04); f.add(h); return h }); this.hands.push(hs); o.add(f) }
  }
  private face!: THREE.MeshStandardMaterial
  private satherGate(m: Meta, city: City) {
    const p = project(m, -122.25948, 37.87023), y = city.ground.at(p.x, p.y), a: THREE.BufferGeometry[] = []; for (const [x, h] of [[-7.5, 5.2], [-3, 7], [3, 7], [7.5, 5.2]]) { a.push(part(box(1.5, h, 1.5, x, h / 2, 0), 0xe2dac7, 0, .85), part(box(1.9, .4, 1.9, x, h, 0), 0xd0c7b2, 0, .85), part(new THREE.SphereGeometry(.55, 12, 9).translate(x, h + .75, 0), 0xfff1cf, 1, .3)) }
    const br = 0x4f8a76; a.push(part(new THREE.TorusGeometry(2.6, .16, 5, 20, Math.PI).translate(0, 6, 0), br, 0, .5), part(new THREE.TorusGeometry(2, .1, 5, 20, Math.PI).translate(0, 6, 0), br, 0, .5), part(box(6, .5, .3, 0, 6, 0), br, 0, .5)); for (let i = -2; i <= 2; i++) a.push(part(box(.1, 2.4 - Math.abs(i) * .5, .1, i * .9, 7.2, 0), br, 0, .5)); for (const x of [-5.25, 5.25]) a.push(part(box(3, .3, .25, x, 4.6, 0), br, 0, .5), part(new THREE.TorusGeometry(1.4, .1, 5, 14, Math.PI).translate(x, 4.6, 0), br, 0, .5))
    const o = new THREE.Mesh(mergeGeometries(a)!, modelMat('gate')); o.position.set(p.x, y, p.y); o.rotation.y = -.16; o.castShadow = o.receiveShadow = true; this.group.add(o)
  }
  update(hours: number) { this.hands.forEach(([h, m]) => { h.rotation.z = -(hours % 12) / 12 * Math.PI * 2; m.rotation.z = -(hours % 1) * Math.PI * 2 }); this.face.emissiveIntensity = U.uNight.value * 1.2 * U.uGlow.value }
}
