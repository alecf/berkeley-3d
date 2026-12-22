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
/** +z is forward. Painted shell + inset glass so pillars and roof stay body-coloured. */
function car(kind: 0 | 1 | 2) {
  const L = [4.6, 4.5, 5.3][kind], h = L / 2, W = 1.82, hi = [0, .1, .16][kind], f = h - .82, r = -h + .85
  const arch = (z: number): [number, number][] => [0, 1, 2, 3, 4].map(k => { const a = Math.PI * (1 - k / 4); return [z + Math.cos(a) * -.4 * -1, .3 + Math.sin(a) * .36 + .04] as [number, number] })
  const body: [number, number][] = [[-h + .04, .32], ...arch(r), ...arch(f), [h - .06, .3], [h, .5], [h - .03, .68 + hi / 2], [h - .3, .82 + hi / 2], [h - 1.15, .95 + hi], [-h + .3, 1 + hi], [-h + .03, .92 + hi], [-h, .6]]
  const b = .95 + hi, cab: [number, number][] = kind === 0 ? [[-h + .5, b], [h - 1.08, b], [h - 1.95, 1.38], [h - 2.3, 1.45], [-h + 1.65, 1.45], [-h + 1.25, 1.38]] : kind === 1 ? [[-h + .06, b], [h - 1.05, b], [h - 1.8, 1.62], [h - 2.1, 1.7], [-h + .7, 1.7], [-h + .4, 1.62]] : [[-h + 1.75, b], [h - 1.2, b], [h - 1.9, 1.74], [h - 2.2, 1.82], [-h + 2.05, 1.82], [-h + 1.85, 1.74]]
  const cx = cab.reduce((s, p) => s + p[0], 0) / 6, cy = b + .28, top = cab[2][1], side = cab.map(([z, y]) => [cx + (z - cx) * .86, Math.min(cy + (y - cy) * .74, top - .1)] as [number, number])
  const pane = (p: [number, number], q: [number, number], out: number) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), g = new THREE.BoxGeometry(W * .74, .05, l * .82); g.rotateX(-Math.atan2(q[1] - p[1], q[0] - p[0])); return g.translate(0, (p[1] + q[1]) / 2 + .03, (p[0] + q[0]) / 2 + out) }
  const mid = (cab[0][0] + cab[1][0]) / 2, a = [part(shell(body, W, .8, .05), 0xffffff, 0, .28), part(shell(cab, W - .1, b, .3), 0xffffff, 0, .28), part(shell(side, W - .02, b, .32), 0x0d1216, 0, .08), part(pane(cab[1], cab[2], .04), 0x0d1216, 0, .08), part(pane(cab[0], cab[5], -.04), 0x0d1216, 0, .08), ...wheels(W / 2 - .09, f, r),
    part(box(W - .1, .16, .1, 0, .42, h - .01), 0x1c1f22, 0, .7), part(box(W - .1, .16, .1, 0, .42, -h + .01), 0x1c1f22, 0, .7), part(box(.86, .12, .05, 0, .64 + hi / 2, h + .02), 0x101214, 0, .4), part(box(.46, .13, .03, 0, .66, -h - .02), 0xe9ebe6, 0, .6)]
  a.push(part(box(W - .02, .32, .035, 0, .72, mid), 0x33373a, 0, .6)); if (kind === 2) a.push(part(box(W - .34, .04, 1.45, 0, 1.0 + hi, -h + .95), 0x1d1f21, 0, .9))
  for (const x of [-.64, .64]) { a.push(part(box(.4, .15, .08, x, .7 + hi / 2, h - .02), 0xfff6e0, 1, .15)); a.push(part(box(.36, .17, .08, x, .82 + hi / 2, -h + .0), 0x8a1010, 2, .2)); a.push(part(box(.2, .13, .1, x * 1.52, b + .05, h - 1.5), 0xffffff, 0, .3)) }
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
/** People. White takes the shirt colour. emi 4/5: left/right leg (trousers), 6: skin, 7: hair or helmet, 8: bike frame. */
const rod = (a: number[], b: number[], r: number, sides = 4) => { const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p); return new THREE.CylinderGeometry(r, r, d.length(), sides, 1, true).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2) }
export const person = () => merge([part(new THREE.CapsuleGeometry(.17, .42, 2, 7).scale(1.12, 1, .8).translate(0, 1.13, 0), 0xffffff, 0, .9), part(new THREE.SphereGeometry(.115, 7, 6).translate(0, 1.62, .01), 0xffffff, 6, .8), part(new THREE.SphereGeometry(.128, 7, 4, 0, 6.29, 0, 1.75).translate(0, 1.645, -.015), 0xffffff, 7, .9),
  part(rod([-.22, 1.36, 0], [-.25, .84, .03], .045), 0xffffff, 0, .9), part(rod([.22, 1.36, 0], [.25, .84, .03], .045), 0xffffff, 0, .9), part(box(.13, .82, .15, -.09, .41, 0), 0xffffff, 4, .9), part(box(.13, .82, .15, .09, .41, 0), 0xffffff, 5, .9)])
export const personFar = () => merge([part(box(.42, .62, .26, 0, 1.13, 0), 0xffffff, 0, .9), part(box(.21, .26, .21, 0, 1.62, 0), 0xffffff, 6, .8), part(box(.3, .82, .17, 0, .41, 0), 0xffffff, 4, .9)])
export function cyclist() {
  const f = .53, r = .34, a: THREE.BufferGeometry[] = []
  for (const z of [-f, f]) a.push(part(new THREE.TorusGeometry(r, .022, 4, 16).rotateY(Math.PI / 2).translate(0, r + .02, z), 0x17191b, 0, .8), part(rod([0, r + .02 - r, z], [0, r + .02 + r, z], .006, 3), 0x9da3a6), part(rod([0, r + .02, z - r], [0, r + .02, z + r], .006, 3), 0x9da3a6))
  const bb = [0, .32, -.06], seat = [0, .86, -.24], head = [0, .84, .36]; for (const [p, q] of [[bb, seat], [bb, [0, .74, .4]], [[0, .8, -.22], head], [bb, [0, .36, -f]], [[0, .8, -.22], [0, .36, -f]], [head, [0, .36, f]]]) a.push(part(rod(p, q, .02), 0xffffff, 8, .35))
  a.push(part(box(.13, .05, .26, 0, .91, -.25), 0x1b1b1d), part(rod([-.24, .98, .36], [.24, .98, .36], .016), 0x222426), part(rod([0, .84, .36], [0, .98, .36], .016), 0x222426), part(box(.05, .05, .04, 0, .9, .42), 0xfff6e0, 1), part(box(.05, .06, .03, 0, .8, -.34), 0xc01818, 2))
  a.push(part(new THREE.CapsuleGeometry(.155, .38, 2, 7).scale(1.12, 1, .85).rotateX(.5).translate(0, 1.22, -.08), 0xffffff, 0, .9), part(new THREE.SphereGeometry(.11, 7, 6).translate(0, 1.62, .15), 0xffffff, 6, .8), part(new THREE.SphereGeometry(.14, 7, 4, 0, 6.29, 0, 1.6).scale(.9, .85, 1.15).translate(0, 1.65, .13), 0xffffff, 7, .4))
  for (const x of [-1, 1]) { a.push(part(rod([x * .19, 1.42, .06], [x * .22, 1.0, .35], .042), 0xffffff, 0, .9)); const e = x < 0 ? 4 : 5; a.push(part(rod([x * .09, .95, -.2], [x * .1, .72, .16], .068, 5), 0xffffff, e, .9), part(rod([x * .1, .74, .16], [x * .1, .34, -.02], .052, 5), 0xffffff, e, .9), part(box(.09, .07, .24, x * .1, .3, .02), 0x202326, e, .8)) }
  return merge(a)
}
export const cyclistFar = () => { const a = [part(box(.4, .58, .3, 0, 1.2, -.06), 0xffffff, 0, .9), part(box(.21, .27, .24, 0, 1.63, .14), 0xffffff, 7, .8), part(box(.28, .6, .3, 0, .66, 0), 0xffffff, 4, .9), part(box(.04, .06, .8, 0, .78, .05), 0xffffff, 8, .5)]; for (const z of [-.53, .53]) a.push(part(new THREE.CylinderGeometry(.35, .35, .035, 8).rotateZ(Math.PI / 2).translate(0, .36, z), 0x3a3d40, 0, .8)); return merge(a) }
export const lampPost = () => merge([part(new THREE.CylinderGeometry(.06, .1, 7.6, 5).translate(0, 3.8, 0), 0x59615f), part(box(.07, .07, 2, 0, 7.55, .95), 0x59615f), part(box(.24, .1, .6, 0, 7.5, 1.9), 0x7b817f), part(box(.2, .03, .5, 0, 7.43, 1.9), 0xffe2b0, 1)])
export const signalPole = () => merge([part(new THREE.CylinderGeometry(.08, .11, 5.6, 5).translate(0, 2.8, 0), 0x4e5553), part(box(4.4, .09, .09, -2.2, 5.5, 0), 0x4e5553), part(box(.36, 1, .24, -4.1, 5.35, 0), 0x1b1d1c), part(box(.36, 1, .24, 0, 3.3, .2), 0x1b1d1c)])

/** legs: swing them for walkers, turn the pedals for cyclists. Also picks skin, hair, trousers and frame colours per person. */
const FIGURE = (legs: 'walk' | 'pedal') => `vE=emi; float leg=emi.x>4.5?1.:-1., ph=uTime*${legs === 'walk' ? '7.' : '8.'}+aSeed*40.;
  #define pick(k) fract(aSeed*k)
  if(emi.x>3.5&&emi.x<5.5){ float t=pick(17.3); if(emi.y>.85) vColor.rgb=t<.35?vec3(.03,.045,.09):t<.6?vec3(.02):t<.75?vec3(.16,.13,.09):t<.9?vec3(.1,.11,.12):vec3(.33,.3,.24); ${legs === 'walk' ? 'transformed.z+=sin(ph)*leg*(.8-position.y)*.42;' : 'float low=1.-smoothstep(.28,.95,position.y); transformed.y+=sin(ph+leg*1.571)*low*.13; transformed.z+=cos(ph+leg*1.571)*low*.13;'} }
  else if(emi.x>5.5&&emi.x<6.5) vColor.rgb=mix(vec3(.62,.39,.27),vec3(.1,.05,.03),pow(pick(29.7),1.3));
  else if(emi.x>6.5&&emi.x<7.5){ float t=pick(41.9); vColor.rgb=${legs === 'walk' ? 't<.55?vec3(.012,.009,.008):t<.8?vec3(.07,.035,.018):t<.93?vec3(.3,.19,.08):vec3(.42)' : 't<.4?vec3(.7):t<.7?vec3(.02):t<.85?vec3(.5,.03,.03):vec3(.04,.16,.42)'}; }
  else if(emi.x>7.5){ float t=pick(53.1); vColor.rgb=t<.4?vec3(.02):t<.6?vec3(.5):t<.75?vec3(.04,.13,.3):t<.88?vec3(.4,.03,.03):vec3(.05,.22,.16); }
  ${legs === 'walk' ? 'transformed.y+=abs(cos(ph))*.03;' : ''}`
export function modelMat(key: string, legs?: 'walk' | 'pedal') {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: .05 })
  return patch(m, 'model' + (legs ?? key), { ...U }, { head: `attribute vec2 emi; varying vec2 vE; uniform float uTime; ${legs ? 'attribute float aSeed;' : ''}`, at: { begin_vertex: legs ? FIGURE(legs) : 'vE=emi;' } }, {
    head: 'varying vec2 vE; uniform float uNight,uGlow;', at: { roughnessmap_fragment: 'roughnessFactor=max(vE.y,.2);', emissivemap_fragment: 'float on=smoothstep(.12,.5,uNight); if(vE.x>.5&&vE.x<1.5) totalEmissiveRadiance+=vec3(1.,.88,.68)*3.2*on*uGlow; else if(vE.x>1.5&&vE.x<2.5) totalEmissiveRadiance+=vec3(1.,.04,.02)*1.7*on*uGlow; else if(vE.x>2.5&&vE.x<3.5) totalEmissiveRadiance+=vec3(1.,.85,.6)*.45*on*uGlow;' },
  }) as THREE.MeshStandardMaterial
}
