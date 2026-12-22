/** Many small figures from a few draw calls: the caller adds whoever is in range each frame; near ones get the full model, the rest a handful of boxes. */
import * as THREE from 'three'
import { cyclist, cyclistFar, modelMat, person, personFar } from './models'

const SHIRTS = ['#223a5e', '#8e3630', '#d9d5c8', '#26272a', '#5d7a62', '#c2963f', '#6d4661', '#8aa1b0', '#003262', '#fdb515', '#e9e9e6', '#3f4347', '#7c8790', '#2d5c5a'].map(c => new THREE.Color(c))

export class Crowd {
  private lod: { mesh: THREE.InstancedMesh; m: Float32Array; c: Float32Array; s: Float32Array; seed: THREE.InstancedBufferAttribute; n: number; cap: number }[]
  constructor(group: THREE.Group, kind: 'person' | 'cyclist', nearCap: number, farCap: number) {
    const mat = modelMat(kind, kind === 'person' ? 'walk' : 'pedal'), geos = kind === 'person' ? [person(), personFar()] : [cyclist(), cyclistFar()]
    this.lod = geos.map((g, i) => {
      const cap = i ? farCap : nearCap, mesh = new THREE.InstancedMesh(g, mat, cap), seed = new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2), col = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3)
      for (const a of [mesh.instanceMatrix, seed, col]) a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aWho', seed); mesh.instanceColor = col; mesh.frustumCulled = false; mesh.castShadow = !i; mesh.receiveShadow = true; mesh.count = 0; group.add(mesh)
      return { mesh, m: mesh.instanceMatrix.array as Float32Array, c: col.array as Float32Array, s: seed.array as Float32Array, seed, n: 0, cap }
    })
  }
  get drawn() { return this.lod[0].n + this.lod[1].n }
  begin() { for (const l of this.lod) l.n = 0 }
  /** seed (0-1) fixes someone's looks for good, whichever slot they land in; phase is where their legs are, in radians, so feet match distance covered */
  add(x: number, y: number, z: number, h: number, pitch: number, seed: number, near: boolean, phase: number) {
    let l = this.lod[near ? 0 : 1]; if (l.n >= l.cap) { l = this.lod[1]; if (l.n >= l.cap) return }
    const i = l.n++, o = i * 16, m = l.m, k = .91 + ((seed * 97) % 1) * .17, ch = Math.cos(h), sh = Math.sin(h), cp = Math.cos(pitch), sp = -Math.sin(pitch), c = SHIRTS[(seed * 1009 | 0) % SHIRTS.length]
    m[o] = ch * k; m[o + 1] = 0; m[o + 2] = -sh * k; m[o + 3] = 0; m[o + 4] = sh * sp * k; m[o + 5] = cp * k; m[o + 6] = ch * sp * k; m[o + 7] = 0
    m[o + 8] = sh * cp * k; m[o + 9] = -sp * k; m[o + 10] = ch * cp * k; m[o + 11] = 0; m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1
    l.c[i * 3] = c.r; l.c[i * 3 + 1] = c.g; l.c[i * 3 + 2] = c.b; l.s[i * 2] = seed; l.s[i * 2 + 1] = phase % 6.283185
  }
  end() {
    for (const l of this.lod) { l.mesh.count = l.n; l.mesh.visible = l.n > 0; if (!l.n) continue
      for (const [a, w] of [[l.mesh.instanceMatrix, 16], [l.mesh.instanceColor!, 3], [l.seed, 2]] as const) { a.clearUpdateRanges(); a.addUpdateRange(0, l.n * w); a.needsUpdate = true } }
  }
}
