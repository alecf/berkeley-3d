/** Lidar-detected trees. Far: 2-triangle impostors baked from ez-tree models at 4 elevation angles. Near: the real instanced meshes. */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Tree, TreePreset } from '@dgreenheck/ez-tree'
import type { City } from './city'
import { patch, U } from '../render/shared'

const ELEV = [2, 28, 55, 88], CELL = 256, KINDS = 4
const NEAR_MAX = 420

function species(): THREE.Group[] {
  const mk = (preset: string, seed: number, leaves: number, size: number, tint: number) => {
    const t = new Tree() as any; t.loadFromJson(structuredClone((TreePreset as any)[preset])); const o = t.options; o.seed = seed
    o.leaves.count = Math.max(2, Math.round(o.leaves.count * leaves)); o.leaves.size *= size; o.leaves.tint = tint
    for (const k of Object.keys(o.branch.sections)) { o.branch.sections[k] = Math.max(2, Math.ceil(o.branch.sections[k] * .45)); o.branch.segments[k] = Math.max(3, Math.ceil(o.branch.segments[k] * .5)) }
    t.generate(); return t as THREE.Group
  }
  return [mk('Oak Medium', 7, .45, 1.55, 0xb9c79a), mk('Pine Medium', 12, .5, 1.6, 0x9db596), mk('Aspen Medium', 21, .8, 1.7, 0xa9b89a), mk('Bush 1', 3, .5, 1.5, 0xb4c293)]
}

export class Trees {
  readonly group = new THREE.Group()
  count = 0
  private near: { bark: THREE.InstancedMesh; leaf: THREE.InstancedMesh }[] = []
  private grid = new Map<number, number[]>()
  private P: number[] = []; private last = new THREE.Vector3(1e9, 0, 0)
  constructor(private r: THREE.WebGLRenderer, private city: City) {}

  async build() {
    const sp = species(), maps: THREE.Texture[] = []; for (const t of sp) t.traverse(o => { const m = (o as THREE.Mesh).material as THREE.MeshPhongMaterial | undefined; if (m?.map) maps.push(m.map) })
    for (let k = 0; k < 200 && maps.some(t => !(t.image as HTMLImageElement)?.width); k++) await new Promise(r => setTimeout(r, 25))   // ez-tree loads its embedded textures async
    const geos = sp.map(t => {
      const g: THREE.BufferGeometry[] = [], mats: THREE.MeshStandardMaterial[] = []; t.updateMatrixWorld(true)
      t.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.geometry.attributes.position?.count) { const q = m.geometry.clone().applyMatrix4(m.matrixWorld); g.push(q); mats.push(m.material as any) } })
      const box = new THREE.Box3(); g.forEach(x => { x.computeBoundingBox(); box.union(x.boundingBox!) }); const s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()), R = Math.max(s.x, s.z) / 2
      g.forEach(x => { x.translate(-c.x, -box.min.y, -c.z); x.scale(1 / R, 1 / s.y, 1 / R) }); return { g, mats }   // unit height, unit radius
    })
    const atlas = this.bake(geos)
    this.far(atlas)
    geos.forEach(({ g, mats }) => {
      const leafSrc = mats[mats.length - 1], leafMat = new THREE.MeshStandardMaterial({ map: leafSrc.map, alphaTest: .45, side: THREE.DoubleSide, roughness: .8 }), barkMat = new THREE.MeshStandardMaterial({ map: mats[0].map, color: 0x9c8f80, roughness: 1 })
      patch(leafMat, 'leafnear', { ...U }, { head: 'uniform float uTime;', at: { begin_vertex: 'vec3 wp=instanceMatrix[3].xyz; transformed.xz+=.012*vec2(sin(uTime*1.7+wp.x+position.y*9.),cos(uTime*1.3+wp.z+position.x*8.))*position.y; vNormal=normalize(normalMatrix*mat3(instanceMatrix)*normalize(vec3(position.x,position.y-.45,position.z)));' } },
        { at: { normal_fragment_begin: 'normal=normalize(vNormal); nonPerturbedNormal=normal;' } })
      const im = (a: THREE.BufferGeometry, m: THREE.Material) => { const o = new THREE.InstancedMesh(a, m, NEAR_MAX); o.count = 0; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; this.group.add(o); return o }
      const leaf = g[g.length - 1], bark = g.length > 2 ? mergeGeometries(g.slice(0, -1)) : g[0]
      this.near.push({ bark: im(bark, barkMat), leaf: im(leaf, leafMat) })
    })
  }

  private bake(geos: { g: THREE.BufferGeometry[]; mats: THREE.MeshStandardMaterial[] }[]) {
    const W = CELL * ELEV.length, H = CELL * KINDS, rt = new THREE.WebGLRenderTarget(W, H, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, samples: 4 }); rt.texture.anisotropy = 4
    const r = this.r, cam = new THREE.OrthographicCamera(-1.25, 1.25, 1.25, -1.25, .1, 20), sc = new THREE.Scene(), old = r.getClearColor(new THREE.Color()), oa = r.getClearAlpha(), ac = r.autoClear
    r.setClearColor(0x4c5a32, 0); r.setRenderTarget(rt); r.clear(); r.autoClear = false
    geos.forEach(({ g, mats }, k) => {
      sc.clear(); g.forEach((x, i) => { const leaf = i === g.length - 1; const m = new THREE.MeshBasicMaterial({ map: mats[i].map, alphaTest: leaf ? .4 : 0, side: THREE.DoubleSide, color: leaf ? 0xffffff : 0x8a7d6e })
        if (leaf) patch(m, 'bakeleaf', {}, { head: 'varying float vD;', at: { begin_vertex: 'vD=clamp(.38+.62*(length(vec3(position.x,(position.y-.5)*1.6,position.z))),.3,1.05)*mix(.7,1.08,position.y);' } }, { head: 'varying float vD;', at: { map_fragment: 'diffuseColor.rgb*=vD;' } })
        const o = new THREE.Mesh(x, m); o.scale.set(1, 2, 1); o.position.y = -1; sc.add(o) })
      ELEV.forEach((e, c) => { const a = THREE.MathUtils.degToRad(e); cam.position.set(0, Math.sin(a) * 6, Math.cos(a) * 6); cam.up.set(0, e > 80 ? 0 : 1, e > 80 ? -1 : 0); cam.lookAt(0, 0, 0); rt.viewport.set(c * CELL, k * CELL, CELL, CELL); rt.scissor.copy(rt.viewport); rt.scissorTest = true; r.setRenderTarget(rt); r.clearDepth(); r.render(sc, cam) })
    })
    r.setRenderTarget(null); r.setClearColor(old, oa); r.autoClear = ac; return rt.texture
  }

  private impostorVertex(ortho: boolean) { // expects: iP (xyz base), iS (height, radius, kind, rnd)
    return `vec4 c4=modelMatrix*vec4(iP.xyz,1.); vec3 ctr=c4.xyz+vec3(0.,iS.x*.5,0.);
      ${ortho ? '' : 'float dn=distance(c4.xz,uFocus.xz); float keep=step(uNear*(.92+.08*iS.w),dn);'}
      vec3 toC=${ortho ? 'normalize(vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]))' : 'normalize(cameraPosition-ctr)'};
      float el=asin(clamp(toC.y,0.,1.))*57.2958; float fr=el<15.?0.:el<41.?1.:el<71.?2.:3.;
      vec3 rt=normalize(cross(vec3(0.,1.,0.),toC)+vec3(1e-5,0.,0.)); vec3 up=cross(toC,rt);
      float cs=cos(radians(fr<.5?2.:fr<1.5?28.:fr<2.5?55.:88.)),sn=sqrt(1.-cs*cs); float hv=1.25*(iS.x*.5*cs+iS.y*sn);
      vec2 q=position.xy; q.x*=iS.w>.5?1.:-1.; vec3 wpos=ctr+rt*position.x*iS.y*1.25+up*position.y*hv ${ortho ? '' : '+toC*iS.y*.3'}; ${ortho ? '' : 'wpos=mix(ctr,wpos,keep);'}
      vU=(vec2(fr,iS.z)+clamp(q*.5+.5,.01,.99))/vec2(4.,4.);`
  }
  private far(atlas: THREE.Texture) {
    const head = 'attribute vec3 iP; attribute vec4 iS; attribute vec3 iC; varying vec2 vU; varying vec3 vCol; varying vec2 vQ; varying vec3 vRt,vUp,vTo; uniform vec3 uFocus; uniform float uNear,uTime;'
    const mat = new THREE.MeshStandardMaterial({ roughness: .9, side: THREE.DoubleSide })
    patch(mat, 'impostor', { tAtlas: { value: atlas }, ...U }, { head, at: {
      begin_vertex: this.impostorVertex(false) + 'transformed=wpos; vCol=iC; vQ=position.xy; vRt=mat3(viewMatrix)*rt; vUp=mat3(viewMatrix)*vec3(0.,1.,0.); vTo=mat3(viewMatrix)*toC;',
      project_vertex: 'mvPosition=viewMatrix*vec4(transformed,1.); gl_Position=projectionMatrix*mvPosition;', worldpos_vertex: '#if defined(USE_SHADOWMAP) || defined(USE_ENVMAP)\nworldPosition=vec4(transformed,1.);\n#endif',
    } }, { head: 'uniform sampler2D tAtlas; varying vec2 vU; varying vec3 vCol; varying vec2 vQ; varying vec3 vRt,vUp,vTo;', at: {
      map_fragment: 'vec4 tx=texture2D(tAtlas,vU); if(tx.a<.38) discard; vec3 tc=tx.rgb/max(tx.a,.4); float tl=dot(tc,vec3(.33)); diffuseColor.rgb=mix(tc*vec3(.85,.9,.7),vCol*(.45+4.2*tl),.62);',
      normal_fragment_begin: 'normal=normalize(vRt*vQ.x*.95+vUp*(.45+vQ.y*.75)+vTo*.55); nonPerturbedNormal=normal;',
    } })
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide })
    patch(depth, 'impostorDepth', { tAtlas: { value: atlas }, ...U }, { head: 'attribute vec3 iP; attribute vec4 iS; varying vec2 vU;', at: { begin_vertex: this.impostorVertex(true) + 'transformed=wpos;', project_vertex: 'mvPosition=viewMatrix*vec4(transformed,1.); gl_Position=projectionMatrix*mvPosition;' } },
      { head: 'uniform sampler2D tAtlas; varying vec2 vU;', at: { map_fragment: 'if(texture2D(tAtlas,vU).a<.38) discard;' } })
    const base = new THREE.PlaneGeometry(2, 2), m = this.city.m, tint = new THREE.Color()
    for (const { i, j, p } of this.city.packs) {
      const tp = p.i16('treeP'), ts = p.u8('treeS'), tc = p.u8('treeC'), n = tp.length / 3; if (!n) continue
      const P = new Float32Array(n * 3), Sz = new Float32Array(n * 4), C = new Float32Array(n * 3), ox = m.x0 + i * 1000, oz = m.z0 + j * 1000; let top = 0
      for (let k = 0; k < n; k++) {
        const x = tp[k * 3] / m.q, y = tp[k * 3 + 1] / m.q, z = tp[k * 3 + 2] / m.q, h = ts[k * 3] / 4, rd = ts[k * 3 + 1] / 20, kd = ts[k * 3 + 2], rr = ((k * 2654435761) >>> 0) / 4294967296, rad = rd * (kd === 1 ? .72 : kd === 2 ? .8 : 1.08) * (.9 + rr * .25)
        P.set([x, y, z], k * 3); Sz.set([h, rad, kd, rr], k * 4); tint.setRGB(tc[k * 3] / 255, tc[k * 3 + 1] / 255, tc[k * 3 + 2] / 255, THREE.SRGBColorSpace); C.set([Math.min(tint.r, tint.g * .84), tint.g, Math.min(tint.b, tint.g * .6)], k * 3); top = Math.max(top, y + h)
        const id = this.P.length / 9; this.P.push(ox + x, y, oz + z, h, rad, kd, C[k * 3], C[k * 3 + 1], C[k * 3 + 2]); const key = this.key(ox + x, oz + z); (this.grid.get(key) ?? this.grid.set(key, []).get(key)!).push(id)
      }
      const g = new THREE.InstancedBufferGeometry(); g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('normal', base.attributes.normal); g.setAttribute('uv', base.attributes.uv)
      g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 3)); g.setAttribute('iS', new THREE.InstancedBufferAttribute(Sz, 4)); g.setAttribute('iC', new THREE.InstancedBufferAttribute(C, 3)); g.instanceCount = n
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(500, top / 2, 500), Math.hypot(720, top / 2))
      const o = new THREE.Mesh(g, mat); o.customDepthMaterial = depth; o.position.set(ox, 0, oz); o.castShadow = o.receiveShadow = true; this.group.add(o); this.count += n
    }
  }
  private key(x: number, z: number) { return Math.floor((x + 1e4) / 60) * 4096 + Math.floor((z + 1e4) / 60) }

  /** swap impostors for full meshes around the viewer when close to the ground */
  update(cam: THREE.Vector3, agl: number) {
    const R = agl > 160 ? 0 : 150; U.uFocus.value.copy(cam)
    if (this.last.distanceTo(cam) < 6 && (R > 0) === (U.uNear.value > 0)) { U.uFocus.value.copy(this.last); return } this.last.copy(cam)
    const n = [0, 0, 0, 0], mt = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color(); let near = R
    if (R) {
      const ids: [number, number][] = []; for (let x = cam.x - R; x <= cam.x + R + 60; x += 60) for (let z = cam.z - R; z <= cam.z + R + 60; z += 60) for (const id of this.grid.get(this.key(x, z)) ?? []) { const d = Math.hypot(this.P[id * 9] - cam.x, this.P[id * 9 + 2] - cam.z); if (d < R) ids.push([d, id]) }
      ids.sort((a, b) => a[0] - b[0])
      for (const [d, id] of ids) {
        const o = id * 9, k = this.P[o + 5]; if (n[k] >= NEAR_MAX) { near = d; break }
        q.setFromAxisAngle(up, id * 2.4); mt.compose(new THREE.Vector3(this.P[o], this.P[o + 1], this.P[o + 2]), q, new THREE.Vector3(this.P[o + 4], this.P[o + 3], this.P[o + 4]))
        this.near[k].bark.setMatrixAt(n[k], mt); this.near[k].leaf.setMatrixAt(n[k], mt); const l = Math.max(.05, this.P[o + 7]); c.setRGB(.45 + this.P[o + 6] / l * .4, .55 + .35 * Math.min(1, l * 4), .42); this.near[k].leaf.setColorAt(n[k], c); n[k]++
      }
    }
    U.uNear.value = near; this.near.forEach((m, k) => { for (const o of [m.bark, m.leaf]) { o.count = n[k]; o.visible = n[k] > 0; o.instanceMatrix.needsUpdate = true; if (o.instanceColor) o.instanceColor.needsUpdate = true } })
  }
}
