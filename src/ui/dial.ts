/** Time control: the city's real ground profile seen from the north (hills left, Bay right), so the sun rises over the hills and sets over the water. */
import type { City } from '../world/city'
export class Dial {
  private h: number[] = []; private alt: number[] = []
  constructor(private c: HTMLCanvasElement, city: City) { const m = city.m; for (let i = 0; i <= 260; i++) { const x = m.x0 + m.nx * m.tile - 1 - (i / 260) * (m.nx * m.tile - 2); let v = 0; for (let z = -300; z <= 500; z += 200) v += Math.max(0, city.ground.at(x, z)); this.h.push(v / 5) } }
  setDay(alt: number[]) { this.alt = alt }
  draw(min: number) {
    const c = this.c, d = Math.min(devicePixelRatio, 2), w = c.clientWidth, h = c.clientHeight; if (!w || !this.alt.length) return; if (c.width !== (w * d | 0)) { c.width = w * d; c.height = h * d }
    const x = c.getContext('2d')!; x.setTransform(d, 0, 0, d, 0, 0); x.clearRect(0, 0, w, h); const base = h - 24, X = (t: number) => (t / 1440) * w, Y = (a: number) => base - 5 - a * (base - 12) / 78, A = (t: number) => { const f = t / 10, i = Math.min(this.alt.length - 2, f | 0); return this.alt[i] + (this.alt[i + 1] - this.alt[i]) * (f - i) }
    x.lineWidth = 1.5; x.strokeStyle = 'rgba(255,214,150,.75)'; x.beginPath(); let on = false; for (let t = 0; t <= 1440; t += 6) { const a = A(t); if (a < 0) { on = false; continue } on ? x.lineTo(X(t), Y(a)) : x.moveTo(X(t), Y(a)); on = true } x.stroke()
    const a = A(min), px = X(min); if (a > -6) { const g = x.createRadialGradient(px, Y(a), 2, px, Y(a), 26); g.addColorStop(0, 'rgba(255,190,90,.85)'); g.addColorStop(1, 'rgba(255,170,60,0)'); x.fillStyle = g; x.fillRect(px - 30, Y(a) - 30, 60, 60); x.fillStyle = '#ffcf7a'; x.beginPath(); x.arc(px, Y(a), 7, 0, 7); x.fill() }
    x.fillStyle = '#e4eaea'; x.beginPath(); x.moveTo(0, base + 3); this.h.forEach((v, i) => { x.lineTo((i / 260) * w, base - Math.pow(Math.min(v, 420) / 420, .72) * (base - 26)) }); x.lineTo(w, base + 3); x.fill()
    if (a <= -6) { x.fillStyle = '#c9d8ee'; x.beginPath(); x.arc(px, 14, 5, 0, 7); x.fill() }
    x.fillStyle = '#f39a2d'; x.fillRect(px - 1, base - 2, 2, 9); x.font = '500 12px "Overpass Variable"'; x.fillStyle = 'rgba(228,234,234,.9)'; x.textAlign = 'center'; const step = w < 520 ? 6 : 3; for (let k = step; k < 24; k += step) x.fillText(k === 12 ? 'Noon' : `${k % 12 || 12} ${k < 12 ? 'am' : 'pm'}`, X(k * 60), h - 5)
  }
}
