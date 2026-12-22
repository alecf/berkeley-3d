/** "Jump to an address" box and the use-my-location button. Both work entirely on the device. */
import { loadJSON } from '../world/data'
import { AddressBook, type AddressFile, type Hit } from './address'

interface Host { go(h: Hit): void; toScene(lon: number, lat: number): { x: number; y: number }; modelled(x: number, z: number): boolean; centre: { lat: number; lon: number } }
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

export function setupFind(host: Host) {
  const q = $<HTMLInputElement>('q'), list = $('hits'), msg = $('findmsg'), here = $<HTMLButtonElement>('here')
  let book: Promise<AddressBook> | null = null, hits: Hit[] = [], sel = 0, run = 0
  const load = () => (book ??= loadJSON<AddressFile>('addresses.json').then(f => new AddressBook(f)).catch(e => { book = null; throw e }))
  const say = (t: string) => { msg.textContent = t; msg.hidden = !t; if (t) close() }
  const close = () => { list.hidden = true; q.setAttribute('aria-expanded', 'false'); q.removeAttribute('aria-activedescendant') }
  const mark = () => { [...list.children].forEach((li, i) => { li.setAttribute('aria-selected', String(i === sel)); if (i === sel) { li.scrollIntoView({ block: 'nearest' }); q.setAttribute('aria-activedescendant', li.id) } }) }
  const pick = (h: Hit) => { run++; q.value = h.label; say(''); close(); q.blur(); host.go(h) }
  async function search() {
    const id = ++run; msg.hidden = true; if (!q.value.trim()) { hits = []; close(); return }
    let b: AddressBook; try { b = await load() } catch { if (id === run) say('The address list did not load. Check your connection and try again.'); return }
    if (id !== run) return; hits = b.search(q.value); sel = 0
    list.replaceChildren(...hits.map((h, i) => { const li = document.createElement('li'), s = document.createElement('small'); li.id = `hit${i}`; li.setAttribute('role', 'option'); s.textContent = h.note; li.append(h.label, s); li.onpointerdown = e => e.preventDefault(); li.onclick = () => pick(h); return li }))
    list.hidden = !hits.length; q.setAttribute('aria-expanded', String(!!hits.length)); mark()
  }
  q.onfocus = () => { load().catch(() => {}); q.select(); if (q.value) search() }; q.oninput = search; q.onblur = close
  q.onkeydown = e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!hits.length) return; e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length; mark() } else if (e.key === 'Escape') { close(); q.blur() } }
  $('find').onsubmit = async e => { e.preventDefault(); if (!q.value.trim()) return; if (list.hidden || !hits.length) await search(); if (hits[sel]) pick(hits[sel]); else if (msg.hidden) say(`No mapped address matches \u201c${q.value.trim()}\u201d. Try a number and street, like 2460 Bancroft Way.`) }

  here.onclick = () => {
    if (here.getAttribute('aria-busy') === 'true') return
    if (!window.isSecureContext || !navigator.geolocation) return say('Your browser only shares location with secure pages. Open the https:// address of this page, or type an address instead.')
    here.setAttribute('aria-busy', 'true'); say('Finding you')
    navigator.geolocation.getCurrentPosition(async ({ coords: c }) => {
      try {
        const b = await load(), p = host.toScene(c.longitude, c.latitude)
        if (!b.inCity(p.x, p.y)) { const d = Math.hypot((c.latitude - host.centre.lat) * 111.2, (c.longitude - host.centre.lon) * 111.2 * Math.cos(host.centre.lat * Math.PI / 180)); say(`You\u2019re outside Berkeley, about ${d < 10 ? d.toFixed(1) : Math.round(d).toLocaleString()} km from downtown. Type an address to jump there instead.`) }
        else if (!host.modelled(p.x, p.y)) say('You\u2019re in Berkeley, but just past the edge of this model.')
        else { q.value = ''; say(''); host.go({ label: 'You are here', note: `Accurate to about ${Math.max(1, Math.round(c.accuracy))} m`, x: p.x, z: p.y }) }
      } catch { say('The city boundary did not load. Check your connection and try again.') } finally { here.removeAttribute('aria-busy') }
    }, e => { here.removeAttribute('aria-busy'); say(e.code === 1 ? 'Location is turned off for this page. Allow it in your browser settings, or type an address.' : 'Your device could not find its location. Try again, or type an address.') }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 })
  }
  return { clear: () => say('') }
}
