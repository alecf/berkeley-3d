export interface Meta { x0: number; z0: number; tile: number; nx: number; ny: number; gs: number; q: number; lat: number; lon: number; r: number; k: number }
export interface Packed { meta: any; i16: (k: string) => Int16Array; u16: (k: string) => Uint16Array; u8: (k: string) => Uint8Array; f32: (k: string) => Float32Array }
/** edge: [nodeA, nodeB, class, oneway, width, nameIdx, flat xyz polyline, bike level 0-2, shops and venues along it] */
export type RawEdge = [number, number, number, number, number, number, number[], number, number]
export interface GraphData {
  nodes: [number, number, number][]; edges: RawEdge[]; names: string[]
  rail: { kind: 'rail' | 'subway'; bridge: boolean; len: number; p: number[] }[]
  places: [string, number, number, string][]; boats: [number, number, number, number][]; piers: [number[], number, number][]
  /** paths off the street grid: [1 if bikes use it, 1 in the busy core, flat xz] */
  walks: [number, number, number[]][]
}

declare const __DATA_HASH__: Record<string, string>
const HASH = __DATA_HASH__
/** URL of a city data file, with its content hash so a browser never pairs new code with an old cached file */
export const dataUrl = (f: string) => `${import.meta.env.BASE_URL}data/${f}${HASH[f] ? `?v=${HASH[f]}` : ''}`

async function ok(url: string) {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`)
  return r
}
export const loadJSON = async <T>(f: string) => (await ok(dataUrl(f))).json() as Promise<T>

export async function loadPacked(file: string): Promise<Packed> {
  const buf = await (await ok(dataUrl(file))).arrayBuffer()
  const n = new Uint32Array(buf, 0, 1)[0]
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)))
  const view = <T>(C: { new (b: ArrayBuffer, o: number, n: number): T }) => (k: string): T => {
    const [, off, len] = meta.arrays[k]
    return new C(buf, 4 + n + off, len)
  }
  return { meta, i16: view(Int16Array), u16: view(Uint16Array), u8: view(Uint8Array), f32: view(Float32Array) }
}

/** Height field shared by everything that stands on the ground. Matches the terrain mesh triangulation exactly. */
export class Ground {
  private h: Float32Array
  readonly w: number
  readonly rows: number
  constructor(readonly m: Meta) {
    this.w = (m.nx * m.tile) / m.gs + 1; this.rows = (m.ny * m.tile) / m.gs + 1
    this.h = new Float32Array(this.w * this.rows)
  }
  add(i: number, j: number, t: Int16Array) {
    const s = this.m.tile / this.m.gs
    for (let r = 0; r <= s; r++) for (let c = 0; c <= s; c++) this.h[(j * s + r) * this.w + i * s + c] = t[r * (s + 1) + c] / this.m.q
  }
  at(x: number, z: number): number {
    const { m, w, h } = this
    const fx = Math.min(Math.max((x - m.x0) / m.gs, 0), w - 1.001), fz = Math.min(Math.max((z - m.z0) / m.gs, 0), this.rows - 1.001)
    const c = fx | 0, r = fz | 0, u = fx - c, v = fz - r, k = r * w + c
    const a = h[k], b = h[k + 1], d = h[k + w], e = h[k + w + 1]
    return u + v <= 1 ? a + u * (b - a) + v * (d - a) : e + (1 - u) * (d - e) + (1 - v) * (b - e)
  }
  inside(x: number, z: number) { const m = this.m; return x > m.x0 && z > m.z0 && x < m.x0 + m.nx * m.tile && z < m.z0 + m.ny * m.tile }
}

export function rng(seed: number) {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
