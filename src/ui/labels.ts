/** Place names that appear as you get closer: districts first, then parks and landmarks, then shops and cafes. */
import * as THREE from 'three'
import { loadJSON } from '../world/data'
import type { City } from '../world/city'

type Raw = [name: string, x: number, z: number, style: 'area' | 'park' | 'transit' | 'landmark' | 'local', reach: number]
interface Label { name: string; x: number; z: number; top: number; style: Raw[3]; reach: number; w: number; el?: HTMLElement; on: boolean; sx: number; sy: number }
/** letter width and line height in px, for collision boxes (matches style.css) */
const SIZE: Record<Raw[3], [number, number]> = { area: [10.2, 24], park: [7.6, 19], transit: [7.9, 22], landmark: [7.9, 20], local: [6.9, 17] }

export class PlaceNames {
  private all: Label[] = []; private shown = new Set<Label>(); private wait = 0; private v = new THREE.Vector3(); on = true
  constructor(private box: HTMLElement, private city: City) {}
  async load() { this.all = (await loadJSON<Raw[]>('labels.json')).map(([name, x, z, style, reach]) => ({ name, x, z, style, reach, top: NaN, w: name.length * SIZE[style][0] + 10, on: false, sx: 0, sy: 0 })) }
  toggle(on: boolean) { this.on = on; this.wait = 0; this.box.hidden = !on }
  get visible() { return [...this.shown].map(l => l.name) }

  /** street: on foot or riding, where only the immediate surroundings matter */
  update(dt: number, cam: THREE.PerspectiveCamera, agl: number, street: boolean) {
    street ||= agl < 25
    if (!this.on || !this.all.length) return; this.wait -= dt
    if (this.wait <= 0) { this.wait = .2; this.choose(cam, agl, street) }
    for (const l of this.shown) { this.project(l, cam, street); l.el!.style.transform = `translate(${l.sx.toFixed(1)}px,${l.sy.toFixed(1)}px) translate(-50%,-100%)` }
  }
  private project(l: Label, cam: THREE.PerspectiveCamera, street: boolean) {
    if (Number.isNaN(l.top)) { const g = Math.max(0, this.city.ground.at(l.x, l.z)); l.top = l.style === 'area' ? g + 22 : l.style === 'park' ? g + 9 : (this.city.buildingAt(l.x, g + 1, l.z)?.y ?? g + 5) + 3 }
    const p = cam.position, y = street ? Math.min(l.top, p.y + 1.5 + Math.hypot(l.x - p.x, l.z - p.z) * .16) : l.top, v = this.v.set(l.x, y, l.z).project(cam); l.sx = (v.x + 1) / 2 * innerWidth; l.sy = (1 - v.y) / 2 * innerHeight; return v.z < 1 && v.z > -1
  }
  private hidden(l: Label, p: THREE.Vector3) { const G = this.city.ground; for (let i = 1; i < 24; i++) { const t = i / 24, y = p.y + (l.top + 4 - p.y) * t; if (G.at(p.x + (l.x - p.x) * t, p.z + (l.z - p.z) * t) > y + 3) return true } return false }

  private choose(cam: THREE.PerspectiveCamera, agl: number, street: boolean) {
    const p = cam.position, near: [number, Label][] = []
    for (const l of this.all) {
      const d = Math.hypot(l.x - p.x, l.z - p.z, agl), reach = (street ? Math.min(170, l.reach * .3) : l.reach) * (l.on ? 1.08 : 1)
      if (d > reach || (l.style === 'area' && (street || d < 420))) continue; near.push([l.reach * (l.on ? 1.25 : 1) * (1.35 - .5 * d / reach), l])
    }
    near.sort((a, b) => b[0] - a[0])
    // keep clear of the controls, then let the most prominent names claim their space first
    const taken: number[][] = [...document.querySelectorAll('header, #places, #find, #modes, #layers, #help, #dial, #when, #about')].map(e => e.getBoundingClientRect()).map(r => [r.left - 6, r.top - 4, r.right + 6, r.bottom + 4]), next = new Set<Label>(), max = innerWidth < 820 ? 16 : 42
    for (const [, l] of near) {
      if (next.size >= max) break; if (!this.project(l, cam, street)) continue; const h = SIZE[l.style][1], b = [l.sx - l.w / 2 - 5, l.sy - h - 3, l.sx + l.w / 2 + 5, l.sy + 3]
      if (b[0] < 0 || b[2] > innerWidth || b[1] < 0 || b[3] > innerHeight - 20 || taken.some(t => b[0] < t[2] && b[2] > t[0] && b[1] < t[3] && b[3] > t[1]) || this.hidden(l, p)) continue
      taken.push(b); next.add(l)
    }
    for (const l of this.shown) if (!next.has(l)) { l.on = false; l.el!.classList.remove('on') }
    for (const l of next) { if (!l.el) { l.el = document.createElement('span'); l.el.className = l.style; l.el.textContent = l.name; this.box.append(l.el); void l.el.offsetWidth } l.on = true; l.el.classList.add('on') }
    this.shown = next; if (this.box.childElementCount > 400) for (const l of this.all) if (l.el && !l.on) { l.el.remove(); l.el = undefined }
  }
}
