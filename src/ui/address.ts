/** Offline address search over OpenStreetMap address points. No network, no DOM. */
export interface AddressFile { city: number[]; streets: Record<string, (string | number)[]> }
export interface Hit { label: string; note: string; x: number; z: number }
interface Street { name: string; words: string[]; nums: { n: string; v: number; x: number; z: number }[] }

const ABBR: Record<string, string> = { st: 'street', str: 'street', ave: 'avenue', av: 'avenue', blvd: 'boulevard', rd: 'road', dr: 'drive', ln: 'lane', ct: 'court', pl: 'place', ter: 'terrace', terr: 'terrace', cir: 'circle', hwy: 'highway', sq: 'square', pkwy: 'parkway', wy: 'way', n: 'north', s: 'south', e: 'east', w: 'west', jr: 'junior', mt: 'mount',
  '1st': 'first', '2nd': 'second', '3rd': 'third', '4th': 'fourth', '5th': 'fifth', '6th': 'sixth', '7th': 'seventh', '8th': 'eighth', '9th': 'ninth', '10th': 'tenth' }
const words = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f.'’]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const value = (n: string) => parseInt(n, 10) || 0

export class AddressBook {
  private streets: Street[]
  private f: AddressFile
  constructor(f: AddressFile) {
    this.f = f
    const by = new Map<string, Street>()          // "4th Street" and "Fourth Street" are one street; keep the commoner spelling
    for (const [name, a] of Object.entries(f.streets).sort((p, q) => q[1].length - p[1].length)) {
      const w = words(name).map(t => ABBR[t] ?? t), key = w.join(' '), s = by.get(key) ?? { name, words: w, nums: [] }; by.set(key, s)
      for (let i = 0; i < a.length; i += 3) { const n = String(a[i]), x = a[i + 1] as number, z = a[i + 2] as number; if (!s.nums.some(p => p.n === n && Math.hypot(p.x - x, p.z - z) < 80)) s.nums.push({ n, v: value(n), x, z }) }
    }
    this.streets = [...by.values()]; for (const s of this.streets) s.nums.sort((p, q) => p.v - q.v || p.n.localeCompare(q.n))
  }
  /** inside the official city limits? (even-odd test, scene coordinates) */
  inCity(x: number, z: number) { const c = this.f.city; let r = false; for (let i = 0, j = c.length - 2; i < c.length; j = i, i += 2) if (c[i + 1] > z !== c[j + 1] > z && x < ((c[j] - c[i]) * (z - c[i + 1])) / (c[j + 1] - c[i + 1]) + c[i]) r = !r; return r }

  search(query: string, max = 6): Hit[] {
    const q = query.split(',')[0].replace(/#.*$/, '').replace(/\b(apt|apartment|unit|suite|ste)\b.*$/i, '').replace(/\bberkeley\b(\s+(ca|california))?(\s+\d{5}(-\d{4})?)?\s*$/i, '').replace(/\bmlk\b/i, 'martin luther king'), m = /^\s*(\d+)\s*([a-z])?(?=\s|$)(?:\s+1\/2)?/i.exec(q)
    const num = m ? m[1] + (m[2] ?? '').toUpperCase() : '', w = words(m ? q.slice(m[0].length) : q); if (!w.length) return []
    const fits = (s: Street) => { let score = 0; for (const [i, t] of w.entries()) { const k = s.words.findIndex(x => x.startsWith(t) || ABBR[t] === x); if (k < 0) return 0; score += (k === i ? 3 : 1) + (s.words[k] === t || ABBR[t] === s.words[k] ? 1 : 0) } return score }
    const found = this.streets.map(s => ({ s, k: fits(s) })).filter(a => a.k).sort((a, b) => b.k - a.k || b.s.nums.length - a.s.nums.length), out: Hit[] = [], city = (p: { x: number; z: number }) => (this.inCity(p.x, p.z) ? 'Berkeley' : 'Just outside Berkeley')
    if (!num) return found.slice(0, max).map(({ s }) => { const p = s.nums[s.nums.length >> 1]; return { label: s.name, note: `Middle of the mapped addresses, ${city(p)}`, x: p.x, z: p.z } })
    const want = value(num), rows = found.flatMap(({ s, k }) => s.nums.map(p => ({ s, p, k, exact: p.n.toUpperCase() === num ? 2 : p.v === want ? 1 : 0 })))
    for (const r of rows.filter(r => r.exact).sort((a, b) => b.exact - a.exact || b.k - a.k || +this.inCity(b.p.x, b.p.z) - +this.inCity(a.p.x, a.p.z))) out.push({ label: `${r.p.n} ${r.s.name}`, note: city(r.p), x: r.p.x, z: r.p.z })
    if (!out.length && found.length) for (const { s } of found.slice(0, 3)) { const gap = (v: number) => Math.abs(v - want) + ((v ^ want) & 1 ? 3 : 0), p = s.nums.reduce((a, b) => (gap(b.v) < gap(a.v) ? b : a)); if (Math.abs(p.v - want) <= 100) out.push({ label: `${p.n} ${s.name}`, note: `Closest mapped address to ${num}`, x: p.x, z: p.z }) }
    if (out.length < max) for (const r of rows) if (!r.exact && r.p.n.startsWith(num) && !out.some(o => o.label === `${r.p.n} ${r.s.name}`)) { out.push({ label: `${r.p.n} ${r.s.name}`, note: city(r.p), x: r.p.x, z: r.p.z }); if (out.length >= max) break }
    return out.slice(0, max)
  }
}
