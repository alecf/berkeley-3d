/** Builds the static city, one 1 km tile at a time: aerial-draped terrain, facade walls, lidar roofs, kerbed streets. */
import * as THREE from 'three'
import { dataUrl, Ground, loadPacked, rng, type Meta, type Packed } from './data'
import { asphalt, concrete, facadeArrays, roofShingle, type PBR } from '../render/textures'
import { HASH, patch, U } from '../render/shared'

const srgb = (h: string) => new THREE.Color(h)
// Wall paints by facade class: Berkeley stucco pastels, brown-shingle, brick, concrete, warehouse, campus granite, garage, apartments
const PAINT = [
  ['#e9dfc9', '#dfe3dc', '#d9c3a4', '#c9d3d2', '#e6d6b0', '#d7a98f', '#b9c4ad', '#efe9dd', '#a9b7bd', '#d8c9c0'], ['#7a5236', '#6a4a35', '#8a6243', '#5b4436', '#6f6a52', '#94785a'],
  ['#a8583f', '#b56a4a', '#8f4c3a', '#c9a37d', '#9c6b52'], ['#d8d5cc', '#c4c6c4', '#b8b2a6', '#e0dcd2'], ['#c9cbc6', '#a9b3b5', '#b7a58c', '#8f9c98', '#d5d0c2', '#7f8f96'],
  ['#e8dfca', '#dcd3bf', '#e4dccd', '#cfc4ae'], ['#dcd7ca', '#c3c8c4', '#b59a7c', '#e6e1d4'], ['#e2d8c4', '#cdbfa6', '#c4cbc6', '#d9b99a', '#b8a48c', '#e8e4da'],
].map(a => a.map(srgb))
const GROUND_LAYER = [9, 9, 8, 8, 10, 5, 6, 7]
/** landmarks whose real finish is well known: [name, wall colour, facade class] */
const NAMED: [RegExp, string, number][] = [[/Claremont Resort/, '#f4f2ec', 7], [/Doe Memorial|Wheeler Hall|California Hall|Durant Hall|Hearst Memorial Mining/, '#e6decd', 5], [/Haas Pavilion/, '#c9d2d4', 3], [/South Hall/, '#9c4f3c', 2], [/Evans Hall/, '#c9c4b4', 3], [/Hearst Memorial Gym/, '#dccdb4', 5]]
const BAY = [3.4, 3.4, 3.6, 3.6, 5, 3.6, 3, 3.8], FLOOR = [3, 3, 3.7, 3.6, 4.5, 4, 3, 3]

export interface Pick { name: string; height: number; x: number; y: number; z: number }
interface Tile { i: number; j: number; cx: number; cz: number; base: THREE.Texture; hi?: THREE.Texture; state: 0 | 1 | 2; mats: { map: { value: THREE.Texture } }[]; wall?: THREE.Mesh; roof?: THREE.Mesh; info?: { prism: Int16Array; names: Record<string, string> } }

export class City {
  readonly group = new THREE.Group()
  readonly ground: Ground
  readonly packs: { i: number; j: number; p: Packed }[] = []
  private tiles: Tile[] = []
  private tl = new THREE.TextureLoader()
  private wallMat: THREE.MeshStandardMaterial
  private roadMat: THREE.MeshStandardMaterial; private walkMat: THREE.MeshStandardMaterial; private pathMat: THREE.MeshStandardMaterial
  private markMat: THREE.MeshStandardMaterial; private deckMat: THREE.MeshStandardMaterial
  private shingle: PBR; private asphaltT: PBR

  constructor(readonly m: Meta, private aniso: number) {
    this.ground = new Ground(m)
    const f = facadeArrays(Math.min(8, aniso)); this.shingle = roofShingle(aniso); this.asphaltT = asphalt(aniso); const c = concrete(aniso)
    this.wallMat = this.makeWall(f)
    const std = (t: PBR, color: number, off: number) => new THREE.MeshStandardMaterial({ ...t, color, roughness: 1, polygonOffset: true, polygonOffsetFactor: off, polygonOffsetUnits: off })
    this.roadMat = this.dirty(std(this.asphaltT, 0xcfcfd2, -2), 'road'); this.walkMat = this.dirty(std(c, 0xf2efe8, -2), 'walk'); this.pathMat = this.dirty(std(c, 0xe2d6c2, -1), 'path')
    this.markMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, roughnessMap: this.asphaltT.roughnessMap })
    patch(this.markMat, 'mark', {}, { head: 'varying vec3 vW;', at: { begin_vertex: 'vW=(modelMatrix*vec4(position,1.)).xyz;' } }, { head: `varying vec3 vW;${HASH}`, at: { color_fragment: 'float w1=vn(vW.xz*7.)*.6+vn(vW.xz*1.3)*.4; diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.1),smoothstep(.5,.85,w1)*.65);' } })
    this.deckMat = std(this.asphaltT, 0xffffff, 0); this.deckMat.vertexColors = true
  }

  /** breaks tiling with large-scale value noise (oil, repairs, wear) */
  private dirty(m: THREE.MeshStandardMaterial, key: string) {
    patch(m, key, {}, { head: 'varying vec3 vW;', at: { begin_vertex: 'vW=(modelMatrix*vec4(position,1.)).xyz;' } }, { head: `varying vec3 vW;${HASH}`, at: { map_fragment: 'diffuseColor.rgb*=.72+.36*vn(vW.xz*.045)+.2*vn(vW.xz*.31);' } }); return m
  }

  private makeWall(f: ReturnType<typeof facadeArrays>) {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide })
    patch(m, 'wall', { tA: { value: f.albedo }, tN: { value: f.nr }, ...U }, {
      head: 'attribute vec2 fuv; attribute vec4 info; varying vec2 vF; flat varying vec4 vI; varying vec3 vW;',
      at: { begin_vertex: 'vF=fuv; vI=info; vW=(modelMatrix*vec4(position,1.)).xyz;' },
    }, {
      head: `precision highp sampler2DArray; uniform sampler2DArray tA,tN; uniform float uNight,uGlow; varying vec2 vF; flat varying vec4 vI; varying vec3 vW; vec4 fA,fN; float glassM; ${HASH}`,
      at: {
        color_fragment: `@@
          { float lay=vF.y<1.?vI.y:vI.x; vec2 uv=vec2((vF.x+floor(vI.w))/4.,-(max(vF.y,.01)+vI.z)/4.); vec2 dx=dFdx(vF)/4.,dy=dFdy(vF)/4.;
            fA=textureGrad(tA,vec3(uv.x,uv.y,lay),dx,dy); fN=textureGrad(tN,vec3(uv.x,uv.y,lay),dx,dy); glassM=fA.a;
            vec3 tint=diffuseColor.rgb; vec3 wall=fA.rgb*tint*1.12; diffuseColor.rgb=mix(wall,fA.rgb,smoothstep(.0,.5,glassM));
            float lum=dot(fA.rgb,vec3(.33)); float neutral=1.-smoothstep(.0,.12,abs(fA.r-fA.b)); diffuseColor.rgb=mix(diffuseColor.rgb,fA.rgb,(1.-smoothstep(.015,.06,lum))*neutral);
            diffuseColor.rgb*=.82+.3*vn(vW.xz*.21+vW.y*.17); diffuseColor.rgb*=mix(.62,1.,smoothstep(-.3,.45,vF.y)); }`,
        roughnessmap_fragment: 'roughnessFactor=mix(fN.b,.16,glassM);',
        metalnessmap_fragment: 'metalnessFactor=glassM*.35;',
        normal_fragment_maps: `{ vec3 q0=dFdx(-vViewPosition),q1=dFdy(-vViewPosition); vec2 s0=dFdx(vF),s1=dFdy(vF); vec3 N=normal; vec3 q1p=cross(q1,N),q0p=cross(N,q0);
            vec3 T=q1p*s0.x+q0p*s1.x, Bt=q1p*s0.y+q0p*s1.y; float d=max(dot(T,T),dot(Bt,Bt)); float s=d==0.?0.:inversesqrt(d); vec2 n2=fN.rg*2.-1.; normal=normalize(T*n2.x*s+Bt*n2.y*s+N*sqrt(max(.05,1.-dot(n2,n2)))); }`,
        emissivemap_fragment: `{ vec2 c=floor(vF); float r=h21(c+vI.zw*17.+floor(vI.w*131.)); float r2=h21(c.yx*3.1+vI.w*91.);
            float ground=step(vF.y,1.); float want=mix(.36,.7,ground*step(7.5,vI.y)*step(vI.y,8.5)); float lit=smoothstep(0.,.08,want*uNight-r*1.0+.0);
            vec3 warm=mix(vec3(1.,.55,.22),vec3(1.,.82,.58),r2); warm=mix(warm,vec3(.7,.85,1.),step(.93,r2)); vec2 g=fract(vF); float inner=.55+.45*vn(vF*vec2(5.,4.)+vI.w*9.)*smoothstep(1.,.3,g.y);
            totalEmissiveRadiance+=warm*glassM*lit*inner*uGlow*(.25+.75*r2); }`,
      },
    })
    return m
  }

  /** aerial photo as albedo for ground (kind 0) and roofs (kind 1). The map uniform is swapped as detail streams in. */
  private aerialMat(t: Tile, roof: boolean) {
    const map = { value: t.base }, m = new THREE.MeshStandardMaterial({ roughness: roof ? .82 : .96, side: roof ? THREE.DoubleSide : THREE.FrontSide, vertexColors: roof })
    t.mats.push({ map })
    patch(m, roof ? 'roof' : 'terrain', { tAir: map, tDet: { value: this.shingle.map }, tGrit: { value: this.asphaltT.map }, ...U }, {
      head: `varying vec2 vT; varying vec3 vW; ${roof ? 'attribute float kind; varying float vK;' : ''}`, at: { begin_vertex: `vT=position.xz/1000.; vW=(modelMatrix*vec4(position,1.)).xyz; ${roof ? 'vK=kind;' : ''}` },
    }, {
      head: `uniform sampler2D tAir,tDet,tGrit; varying vec2 vT; varying vec3 vW; ${roof ? 'varying float vK;' : ''} ${HASH}`,
      at: {
        color_fragment: roof ? `
          vec3 air=texture2D(tAir,vec2(vT.x,1.-vT.y)).rgb; float lum=dot(air,vec3(.3,.59,.11)); float green=smoothstep(.0,.03,air.g-max(air.r,air.b)); air=mix(air,vec3(lum)*vec3(1.05,.95,.86)*1.25+.02,green);
          if(vK>1.5){ diffuseColor.rgb=vColor.rgb*.9; }
          else if(vK>.5){ vec3 n0=normalize(cross(dFdx(vW),dFdy(vW))); vec2 h=normalize(n0.xz+1e-4); vec2 suv=vec2(dot(vW.xz,vec2(-h.y,h.x)),vW.y*2.1)/3.; diffuseColor.rgb=air*(.55+.62*texture2D(tDet,suv).r); }
          else { diffuseColor.rgb=air*(.78+.5*texture2D(tGrit,vW.xz*.22).g/.12*.12*2.); }
          diffuseColor.rgb=clamp(diffuseColor.rgb,.015,.82);` : `
          vec3 air=texture2D(tAir,vec2(vT.x,1.-vT.y)).rgb; { float al=dot(air,vec3(.3,.59,.11)); float blue=smoothstep(.0,.05,air.b-air.r)*(1.-smoothstep(.12,.3,al)); air=mix(air,al*vec3(1.12,1.,.84)+.035,blue*.85); } float dist=length(vViewPosition); float near=1.-smoothstep(60.,520.,dist);
          float green=smoothstep(-.01,.03,air.g-max(air.r*.98,air.b)); float n=vn(vW.xz*2.3)*.5+vn(vW.xz*9.)*.3+vn(vW.xz*.4)*.2;
          vec3 veg=mix(vec3(.055,.085,.022),vec3(.17,.19,.07),n); vec3 soil=air*(.72+.55*n); vec3 det=mix(soil,mix(air,veg,.55)*(.7+.6*n),green);
          diffuseColor.rgb=mix(air,det,near*.85);`,
      },
    })
    return m
  }

  async load(progress: (f: number) => void) {
    const { nx, ny } = this.m, jobs: [number, number][] = []
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) jobs.push([i, j])
    let done = 0
    const queue = jobs.slice(), worker = async () => { for (let t = queue.shift(); t; t = queue.shift()) { const [i, j] = t; const [p, base] = await Promise.all([loadPacked(`t_${i}_${j}.bin`), this.aerial(`b_${i}_${j}.webp`)]); this.ground.add(i, j, p.i16('terrain')); this.packs.push({ i, j, p }); this.tiles.push({ i, j, cx: this.m.x0 + (i + .5) * 1000, cz: this.m.z0 + (j + .5) * 1000, base, state: 0, mats: [] }); progress(++done / jobs.length * .7) } }
    await Promise.all(Array.from({ length: 8 }, worker))
    for (let k = 0; k < this.packs.length; k++) { this.build(this.tiles[k], this.packs[k].p); if (k % 4 === 3) { progress(.7 + .3 * k / this.packs.length); await new Promise(r => setTimeout(r)) } }
  }
  private async aerial(f: string) { const t = await this.tl.loadAsync(dataUrl(f)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = this.aniso; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; return t }

  private mesh(t: Tile, g: THREE.BufferGeometry, m: THREE.Material, cast: boolean, recv = true, order = 0) {
    const o = new THREE.Mesh(g, m); o.position.set(this.m.x0 + t.i * 1000, 0, this.m.z0 + t.j * 1000); o.castShadow = cast; o.receiveShadow = recv; o.renderOrder = order; o.matrixAutoUpdate = false; o.updateMatrix(); this.group.add(o); return o
  }
  private tri(a: Int16Array, up: boolean) {
    const g = new THREE.BufferGeometry(), p = new Float32Array(a.length), n = new Float32Array(a.length), q = 1 / this.m.q; for (let i = 0; i < a.length; i++) p[i] = a[i] * q
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); const uv = new Float32Array((a.length / 3) * 2)
    for (let i = 0, k = 0; i < p.length; i += 3) { uv[k++] = p[i] / 6; uv[k++] = p[i + 2] / 6 }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3))
    if (up) for (let i = 1; i < n.length; i += 3) n[i] = 1; else g.computeVertexNormals()
    g.computeBoundingSphere(); return g
  }

  private build(t: Tile, p: Packed) {
    const q = 1 / this.m.q, s = this.m.tile / this.m.gs, w = s + 1
    { // terrain with a skirt; normals from the shared height field so tile seams vanish
      const h = p.i16('terrain'), pos = new Float32Array((w * w + 4 * w) * 3), nor = new Float32Array(pos.length), idx: number[] = [], gs = this.m.gs, ox = this.m.x0 + t.i * 1000, oz = this.m.z0 + t.j * 1000
      for (let r = 0, k = 0; r < w; r++) for (let c = 0; c < w; c++, k += 3) {
        const x = c * gs, z = r * gs; pos[k] = x; pos[k + 1] = h[r * w + c] * q; pos[k + 2] = z
        const G = this.ground, nx = G.at(ox + x - gs, oz + z) - G.at(ox + x + gs, oz + z), nz = G.at(ox + x, oz + z - gs) - G.at(ox + x, oz + z + gs), l = Math.hypot(nx, 2 * gs, nz); nor[k] = nx / l; nor[k + 1] = 2 * gs / l; nor[k + 2] = nz / l
      }
      for (let r = 0; r < s; r++) for (let c = 0; c < s; c++) { const a = r * w + c; idx.push(a, a + w, a + 1, a + 1, a + w, a + w + 1) }
      let v = w * w; const edge = (f: (k: number) => number, flip: boolean) => { const v0 = v; for (let k = 0; k < w; k++, v++) { const a = f(k) * 3; pos.set([pos[a], pos[a + 1] - 45, pos[a + 2]], v * 3); nor.set([nor[a], nor[a + 1], nor[a + 2]], v * 3); if (k) { const A = f(k - 1), B = f(k), C = v0 + k - 1, D = v0 + k; flip ? idx.push(A, B, C, B, D, C) : idx.push(A, C, B, B, C, D) } } }
      if (t.j === 0) edge(k => k, true); if (t.j === this.m.ny - 1) edge(k => s * w + k, false); if (t.i === 0) edge(k => k * w, false); if (t.i === this.m.nx - 1) edge(k => k * w + s, true)
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, v * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor.slice(0, v * 3), 3)); g.setIndex(idx)
      this.mesh(t, g, this.aerialMat(t, false), t.i > 4)
    }
    // ---- walls: one quad per footprint edge, facade bays snapped to whole numbers
    const prism = p.i16('prism'), rn = p.u16('ringN'), rx = p.i16('ringXZ'), np = prism.length / 5; let quads = 0; for (let i = 0; i < rn.length; i += 2) quads += rn[i]
    const color = new Float32Array(np * 3), inf = new Float32Array(np * 4)
    for (let k = 0; k < np; k++) { const cls = prism[k * 5 + 3], R = rng(prism[k * 5 + 4] * 7919 + 13), pal = PAINT[cls], c = pal[(R() * pal.length) | 0], j = .88 + R() * .2; color.set([c.r * j, c.g * j, c.b * j], k * 3); inf.set([cls, GROUND_LAYER[cls], (R() * 4) | 0, ((R() * 4) | 0) + R() * .98], k * 4) }
    for (const [k, name] of Object.entries(p.meta.names as Record<string, string>)) { const o = NAMED.find(([r]) => r.test(name)); if (!o) continue; const c = srgb(o[1]); for (let i = +k; i < np && prism[i * 5 + 4] === prism[+k * 5 + 4] && prism[i * 5 + 2] === prism[+k * 5 + 2]; i++) { color.set([c.r, c.g, c.b], i * 3); inf.set([o[2], GROUND_LAYER[o[2]]], i * 4) } }
    t.info = { prism, names: p.meta.names }
    const pos = new Float32Array(quads * 12), nor = new Float32Array(quads * 12), col = new Float32Array(quads * 12), fuv = new Float32Array(quads * 8), info = new Float32Array(quads * 16), idx = new Uint32Array(quads * 6)
    for (let r = 0, o = 0, v = 0; r < rn.length; r += 2) {
      const n = rn[r], k = rn[r + 1], y0 = prism[k * 5] * q, y1 = prism[k * 5 + 1] * q, gy = prism[k * 5 + 2] * q, cls = prism[k * 5 + 3], top = y1 + (cls === 6 || cls < 2 ? 0 : .5), fl = Math.max(1, Math.round((y1 - gy) / FLOOR[cls])), fh = Math.max(2.4, (y1 - gy) / fl)
      for (let e = 0; e < n; e++, v++) {
        const a = o + e * 2, b = o + ((e + 1) % n) * 2, ax = rx[a] * q, az = rx[a + 1] * q, bx = rx[b] * q, bz = rx[b + 1] * q, L = Math.hypot(bx - ax, bz - az), bays = L < 2 ? .02 : Math.max(1, Math.round(L / BAY[cls])), nx = -(bz - az) / (L || 1), nz = (bx - ax) / (L || 1)
        pos.set([ax, y0, az, bx, y0, bz, bx, top, bz, ax, top, az], v * 12); const f0 = (y0 - gy) / fh, f1 = (top - gy) / fh; fuv.set([0, f0, bays, f0, bays, f1, 0, f1], v * 8)
        for (let c = 0; c < 4; c++) { nor.set([nx, 0, nz], v * 12 + c * 3); col.set(color.subarray(k * 3, k * 3 + 3), v * 12 + c * 3); info.set(inf.subarray(k * 4, k * 4 + 4), v * 16 + c * 4) }
        const i0 = v * 4; idx.set([i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3], v * 6)
      }
      o += n * 2
    }
    if (quads) {
      const g = new THREE.BufferGeometry(); for (const [n, a, k] of [['position', pos, 3], ['normal', nor, 3], ['color', col, 3], ['fuv', fuv, 2], ['info', info, 4]] as const) g.setAttribute(n, new THREE.BufferAttribute(a, k)); g.setIndex(new THREE.BufferAttribute(idx, 1)); t.wall = this.mesh(t, g, this.wallMat, true)
      const rf = p.i16('roof'), rk = p.u8('roofKind'), rp = p.u16('roofPrism'), rg = this.tri(rf, false), kind = new Float32Array(rf.length / 3), rc = new Float32Array(rf.length)
      for (let i = 0; i < rk.length; i++) for (let c = 0; c < 3; c++) { kind[i * 3 + c] = rk[i]; const k = rp[i] * 3; rc[i * 9 + c * 3] = color[k]; rc[i * 9 + c * 3 + 1] = color[k + 1]; rc[i * 9 + c * 3 + 2] = color[k + 2] }
      rg.setAttribute('kind', new THREE.BufferAttribute(kind, 1)); rg.setAttribute('color', new THREE.BufferAttribute(rc, 3)); t.roof = this.mesh(t, rg, this.aerialMat(t, true), true)
    }
    const bowl = p.i16('bowl'); if (bowl.length) { const g = this.tri(bowl, false), n = bowl.length / 3; g.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(n), 1)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3)); this.mesh(t, g, this.aerialMat(t, true), true) }
    for (const [k, m, up] of [['path', this.pathMat, true], ['side', this.walkMat, true], ['curb', this.walkMat, false], ['road', this.roadMat, true]] as const) { const a = p.i16(k); if (a.length) this.mesh(t, this.tri(a, up), m, false) }
    const mk = p.i16('mark'); if (mk.length) { const g = this.tri(mk, true), mc = p.u8('markCol'), c = new Float32Array(mk.length); for (let i = 0; i < mc.length; i++) for (let v = 0; v < 3; v++) c.set(mc[i] ? [.78, .5, .06] : [.8, .8, .76], i * 9 + v * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); this.mesh(t, g, this.markMat, false, true, 1) }
    const br = p.i16('bridge'); if (br.length) { const g = this.tri(br, false), bk = p.u8('bridgeKind'), c = new Float32Array(br.length); for (let i = 0; i < bk.length; i++) c.fill(bk[i] ? 2.4 : .82, i * 9, i * 9 + 9); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); this.mesh(t, g, this.deckMat, true) }
  }

  /** stream 2048 px aerials for the tiles nearest the viewer, release the far ones */
  stream(x: number, z: number, height: number) {
    const reach = height > 2600 ? 0 : 1500
    for (const t of this.tiles) {
      const d = Math.max(Math.abs(t.cx - x), Math.abs(t.cz - z)) - 500
      if (t.state === 0 && d < reach * .55) { t.state = 1; this.aerial(`a_${t.i}_${t.j}.webp`).then(h => { t.hi = h; t.state = 2; t.mats.forEach(m => { m.map.value = h }) }, () => { t.state = 0 }) }
      else if (t.state === 2 && d > Math.max(reach, 900) + 300) { t.mats.forEach(m => { m.map.value = t.base }); t.hi!.dispose(); t.hi = undefined; t.state = 0 }
    }
  }

  /** which building is under a world-space point? Point-in-footprint against the packed rings. */
  buildingAt(x: number, y: number, z: number): Pick | null {
    const i = Math.floor((x - this.m.x0) / 1000), j = Math.floor((z - this.m.z0) / 1000); let best = null as Pick | null
    for (const t of this.tiles) {
      if (Math.abs(t.i - i) > 1 || Math.abs(t.j - j) > 1) continue
      const p = this.packs[this.tiles.indexOf(t)].p, rn = p.u16('ringN'), rx = p.i16('ringXZ'), pr = p.i16('prism'), Q = this.m.q, lx = (x - this.m.x0 - t.i * 1000) * Q, lz = (z - this.m.z0 - t.j * 1000) * Q
      for (let r = 0, o = 0; r < rn.length; o += rn[r] * 2, r += 2) {
        const n = rn[r], k = rn[r + 1]; let c = false
        for (let a = 0, b = n - 1; a < n; b = a++) { const ax = rx[o + a * 2], az = rx[o + a * 2 + 1], bx = rx[o + b * 2], bz = rx[o + b * 2 + 1]; if (az > lz !== bz > lz && lx < ((bx - ax) * (lz - az)) / (bz - az) + ax) c = !c }
        if (c && y < pr[k * 5 + 1] / Q + 6) { let y1 = pr[k * 5 + 1]; for (const st of [-1, 1]) for (let i = k + st; i >= 0 && i * 5 < pr.length && pr[i * 5 + 4] === pr[k * 5 + 4] && pr[i * 5 + 2] === pr[k * 5 + 2]; i += st) y1 = Math.max(y1, pr[i * 5 + 1])   // tiers of one building
          const h = (y1 - pr[k * 5 + 2]) / Q, nm = p.meta.names[k]; if (!best || nm || h > best.height) best = { name: nm ?? best?.name ?? '', height: Math.max(h, best?.height ?? 0), x, y: pr[k * 5 + 1] / Q, z } }
      }
    }
    return best
  }
}
