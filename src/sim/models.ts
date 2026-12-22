/** Procedural low-poly models. Vertex colour white = takes instance paint. `emi` attribute: 1 headlight, 2 taillight, 3 cabin light. */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { patch, U } from '../render/shared'

export function part(g: THREE.BufferGeometry, color: number | string, emi = 0, rough = .5): THREE.BufferGeometry {
  let q = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(q.attributes)) if (!['position', 'normal'].includes(k)) q.deleteAttribute(k)
  const n = q.attributes.position.count, c = new THREE.Color(color), a = new Float32Array(n * 3), e = new Float32Array(n * 2)
  for (let i = 0; i < n; i++) { a.set([c.r, c.g, c.b], i * 3); e[i * 2] = emi; e[i * 2 + 1] = rough } q.setAttribute('color', new THREE.BufferAttribute(a, 3)); q.setAttribute('emi', new THREE.BufferAttribute(e, 2)); return q
}
export const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z)
const merge = (a: THREE.BufferGeometry[]) => mergeGeometries(a)!

/** profile extruded across the car's width, tapering the greenhouse inward */
function shell(pts: [number, number][], width: number, taperFrom: number, taper: number) {
  const s = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), g = new THREE.ExtrudeGeometry(s, { depth: width - .16, bevelEnabled: true, bevelSize: .06, bevelThickness: .08, bevelSegments: 1, steps: 1 }); g.translate(0, 0, -(width - .16) / 2); g.rotateY(-Math.PI / 2)
  const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > taperFrom) p.setX(i, p.getX(i) * (1 - taper * (p.getY(i) - taperFrom))); g.computeVertexNormals(); return g
}
function wheels(half: number, f: number, b: number, r = .33) { const o: THREE.BufferGeometry[] = []; for (const z of [f, b]) for (const x of [-half, half]) { o.push(part(new THREE.CylinderGeometry(r, r, .24, 10).rotateZ(Math.PI / 2).translate(x, r, z), 0x15161a, 0, .9)); o.push(part(new THREE.CylinderGeometry(r * .55, r * .55, .26, 8).rotateZ(Math.PI / 2).translate(x, r, z), 0x9aa0a6, 0, .3)) } return o }
/** +z is forward */
function car(kind: 0 | 1 | 2) {
  const L = [4.6, 4.5, 5.4][kind], h = L / 2, W = 1.84
  const body: [number, number][] = [[-h, .35], [h, .35], [h, .68], [h - .25, .82], [h - 1.25, .95], [-h + .2, 1.0], [-h, .85]]
  const cab: [number, number][] = kind === 0 ? [[-h + .55, .98], [h - 1.25, .93], [h - 2.1, 1.42], [-h + 1.35, 1.45]] : kind === 1 ? [[-h + .12, .98], [h - 1.15, .93], [h - 1.9, 1.62], [-h + .45, 1.64]] : [[-h + 1.9, .98], [h - 1.35, .93], [h - 2.05, 1.72], [-h + 2.0, 1.74]]
  const roof: [number, number][] = cab.slice(2).reverse() as any; const t = roof[0][1]
  const a = [part(shell(body, W, .9, .06), 0xffffff, 0, .28), part(shell(cab, W - .1, .95, .32), 0x141a20, 0, .06), part(box(W * .76, .06, Math.abs(roof[1][0] - roof[0][0]) + .1, 0, t + .05, (roof[0][0] + roof[1][0]) / 2), 0xffffff, 0, .28), ...wheels(W / 2 - .1, h - .85, -h + .85)]
  if (kind === 2) a.push(part(box(W - .3, .05, 1.7, 0, 1.0, -h + 1), 0x2a2c2e))
  for (const x of [-.62, .62]) { a.push(part(box(.42, .16, .06, x, .68, h + .05), 0xfff6e0, 1)); a.push(part(box(.4, .14, .06, x, .78, -h - .05), 0x8a1010, 2)) }
  return merge(a)
}
function bus() { // AC Transit livery: white, green + black band
  const L = 12, a = [part(new RoundedBoxGeometry(2.55, 2.65, L, 2, .18).translate(0, 1.72, 0), 0xf3f4f0, 0, .35), part(box(2.6, .92, L - .9, 0, 2.1, 0), 0x182026, 3, .08), part(box(2.4, 1.3, .06, 0, 1.95, L / 2 + .02), 0x182026, 3, .08), part(box(2.6, .3, L - .5, 0, .85, 0), 0x0c7a4d), part(box(1.6, .28, .08, 0, 2.82, L / 2 + .02), 0xffa21f, 1), part(box(1.7, .3, 3, 0, 3.18, -2), 0xdadcd8), ...wheels(1.12, L / 2 - 2.6, -L / 2 + 3, .48)]
  for (const x of [-.95, .95]) { a.push(part(box(.36, .2, .06, x, .75, L / 2 + .04), 0xfff6e0, 1)); a.push(part(box(.3, .3, .06, x, 1, -L / 2 - .04), 0x8a1010, 2)) } return merge(a)
}
export const VEHICLES = () => [car(0), car(1), car(2), bus()]
export const simpleCar = () => merge([part(box(1.84, .62, 4.5, 0, .66, 0), 0xffffff, 0, .3), part(new THREE.CylinderGeometry(1.02, 1.28, .55, 4, 1).rotateY(Math.PI / 4).scale(.95, 1, 1.45).translate(0, 1.22, -.2), 0x20272d, 0, .08)])
export function railcar(kind: 'amtrak' | 'loco' | 'bart') {
  const [w, h, L] = kind === 'bart' ? [3.2, 2.9, 21.3] : [3.1, 4.4, kind === 'loco' ? 19 : 25.5], a: THREE.BufferGeometry[] = [part(box(w * .8, .6, L * .9, 0, .75, 0), 0x2b2c2e)]
  a.push(part(new RoundedBoxGeometry(w, h, L, 2, .3).translate(0, 1.05 + h / 2, 0), kind === 'bart' ? 0xe4e8ea : 0xc6cccf, 0, .3))
  if (kind === 'bart') { a.push(part(box(w + .04, .85, L - 1.2, 0, 2.75, 0), 0x1a2228, 3, .08), part(box(w + .05, .28, L - .6, 0, 1.65, 0), 0x0a78c2)) }
  else if (kind === 'loco') a.push(part(box(w + .05, 1.3, L - .5, 0, 2.6, 0), 0x17457d), part(box(w - .5, 1, .1, 0, 4.4, L / 2), 0x151b20, 0, .1), part(box(1.4, .35, .1, 0, 3.4, L / 2 + .02), 0xfff6e0, 1))
  else for (const y of [2.2, 4.2]) a.push(part(box(w + .04, .7, L - 2, 0, y, 0), 0x1a2228, 3, .08)), a.push(part(box(w + .05, .22, L - .4, 0, 3.2, 0), 0xe0a32c), part(box(w + .05, .3, L - .4, 0, 2.95, 0), 0x17457d))
  return merge(a)
}
export function sailboat(up: boolean) {
  const s = new THREE.Shape(); s.moveTo(-1, -.5); s.quadraticCurveTo(-1.05, .25, 0, 1); s.quadraticCurveTo(1.05, .25, 1, -.5); s.lineTo(.7, -1); s.lineTo(-.7, -1); s.closePath()
  const hull = new THREE.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, curveSegments: 5 }); hull.rotateX(Math.PI / 2).scale(.16, .1, .5).translate(0, .085, 0)
  const a = [part(hull, 0xffffff, 0, .3), part(box(.17, .05, .4, 0, .1, -.05), 0xdfe3e2), part(box(.18, .025, .3, 0, .105, -.05), 0x22303a, 0, .1), part(new THREE.CylinderGeometry(.006, .009, 1.15, 5).translate(0, .66, .08), 0xb9bfc2, 0, .3), part(new THREE.CylinderGeometry(.005, .005, .42, 4).rotateX(Math.PI / 2).translate(0, .22, -.14), 0xb9bfc2)]
  if (up) { const tri = (p: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...p, ...p.slice(0, 3), ...p.slice(6, 9), ...p.slice(3, 6)], 3)); g.computeVertexNormals(); return g }; a.push(part(tri([.01, .24, .06, .07, .24, -.36, .01, 1.2, .07]), 0xfaf8f0, 0, .8), part(tri([0, .14, .5, .06, .18, .1, 0, 1.05, .1]), 0xfaf8f0, 0, .8)) }
  return merge(a) // unit length along z
}
export const person = () => merge([part(new THREE.CapsuleGeometry(.17, .42, 2, 6).translate(0, 1.13, 0), 0xffffff, 0, .9), part(new THREE.SphereGeometry(.12, 6, 5).translate(0, 1.62, 0), 0xb98a6a, 0, .8), part(box(.13, .8, .15, -.09, .4, 0), 0x2b3340, 4, .9), part(box(.13, .8, .15, .09, .4, 0), 0x2b3340, 5, .9)])
export const lampPost = () => merge([part(new THREE.CylinderGeometry(.06, .1, 7.6, 5).translate(0, 3.8, 0), 0x59615f), part(box(.07, .07, 2, 0, 7.55, .95), 0x59615f), part(box(.24, .1, .6, 0, 7.5, 1.9), 0x7b817f), part(box(.2, .03, .5, 0, 7.43, 1.9), 0xffe2b0, 1)])
export const signalPole = () => merge([part(new THREE.CylinderGeometry(.08, .11, 5.6, 5).translate(0, 2.8, 0), 0x4e5553), part(box(4.4, .09, .09, -2.2, 5.5, 0), 0x4e5553), part(box(.36, 1, .24, -4.1, 5.35, 0), 0x1b1d1c), part(box(.36, 1, .24, 0, 3.3, .2), 0x1b1d1c)])

export function modelMat(key: string, walk = false) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .05 })
  return patch(m, 'model' + key, { ...U }, { head: `attribute vec2 emi; varying vec2 vE; uniform float uTime;`, at: { begin_vertex: `vE=emi; ${walk ? 'float ph=uTime*7.+instanceMatrix[3].x*3.+instanceMatrix[3].z; if(emi.x>3.5&&emi.x<5.5){ float s=emi.x>4.5?1.:-1.; transformed.z+=sin(ph)*s*(.8-position.y)*.42; } transformed.y+=abs(cos(ph))*.03;' : ''}` } }, {
    head: 'varying vec2 vE; uniform float uNight,uGlow;', at: { roughnessmap_fragment: 'roughnessFactor=vE.y;', emissivemap_fragment: 'float on=smoothstep(.12,.5,uNight); if(vE.x>.5&&vE.x<1.5) totalEmissiveRadiance+=vec3(1.,.88,.68)*3.2*on*uGlow; else if(vE.x>1.5&&vE.x<2.5) totalEmissiveRadiance+=vec3(1.,.04,.02)*1.7*on*uGlow; else if(vE.x>2.5&&vE.x<3.5) totalEmissiveRadiance+=vec3(1.,.85,.6)*.45*on*uGlow;' },
  }) as THREE.MeshStandardMaterial
}
