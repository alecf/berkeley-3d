import './ui/style.css'
import * as THREE from 'three'
import { MapControls } from 'three/examples/jsm/controls/MapControls.js'
import { BloomEffect, EffectComposer, EffectPass, RenderPass, SMAAEffect, TiltShiftEffect, ToneMappingEffect, ToneMappingMode, VignetteEffect } from 'postprocessing'
import { N8AOPostPass } from 'n8ao'
import { loadJSON, type GraphData, type Meta } from './world/data'
import { City } from './world/city'
import { Trees } from './world/trees'
import { Landmarks, outer, project, water } from './world/scenery'
import { Life } from './sim/life'
import { Sky } from './render/sky'
import { Grade, MarineLayer } from './render/fog'
import { U } from './render/shared'
import { Dial } from './ui/dial'
import { setupFind } from './ui/find'
import { PlaceNames } from './ui/labels'
import { StreetNames } from './world/streetnames'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
type Place = { name: string; at: [number, number]; dist: number; from: number; pitch: number; up?: number }
/** from: compass bearing the camera looks toward */
const PLACES: Place[] = [
  { name: 'The whole city', at: [-122.2690, 37.8705], dist: 2700, from: 268, pitch: 16 },
  { name: 'Campanile', at: [-122.25783, 37.87206], dist: 330, from: 262, pitch: 15, up: 42 },
  { name: 'Memorial Stadium', at: [-122.2508, 37.8710], dist: 620, from: 285, pitch: 26 },
  { name: 'Downtown', at: [-122.2682, 37.8702], dist: 520, from: 40, pitch: 27, up: 15 },
  { name: 'Telegraph Avenue', at: [-122.2588, 37.8672], dist: 260, from: 350, pitch: 17 },
  { name: 'Fourth Street', at: [-122.3005, 37.8700], dist: 420, from: 70, pitch: 24 },
  { name: 'Berkeley Marina', at: [-122.3150, 37.8660], dist: 900, from: 75, pitch: 20 },
  { name: 'Solano Avenue', at: [-122.2790, 37.8913], dist: 420, from: 95, pitch: 22 },
  { name: 'Lawrence Hall of Science', at: [-122.2466, 37.8792], dist: 420, from: 256, pitch: 12, up: 20 },
  { name: 'Claremont Hotel', at: [-122.2420, 37.8594], dist: 430, from: 70, pitch: 17, up: 15 },
]
const MODES = [['explore', 'Explore'], ['walk', 'Walk'], ['ride', 'Ride along'], ['tour', 'Tour'], ['mini', 'Miniature lens']] as const
const HELP: Record<string, string> = { explore: 'Drag to move, right-drag to turn, scroll to zoom', walk: 'W A S D to walk, drag to look, Shift to run', ride: 'Click for another car or bike, drag to look', tour: 'Drag anywhere to stop' }

async function main() {
  const renderer = new THREE.WebGLRenderer({ canvas: $('scene') as unknown as HTMLCanvasElement, antialias: false, powerPreference: 'high-performance', stencil: false })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.info.autoReset = false
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy()), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 5, 120000)
  const bar = $<HTMLProgressElement>('bar'), msg = (s: string, v: number) => { $('loadmsg').textContent = s; bar.value = v }
  const [meta, graph] = await Promise.all([loadJSON<Meta>('meta.json'), loadJSON<GraphData>('graph.json')])
  const sky = new Sky(renderer, scene, camera, meta), city = new City(meta, aniso), skyReady = sky.init()
  await city.load(f => msg(f < .7 ? 'Laying out the streets' : 'Raising the buildings', f * .8)); scene.add(city.group)
  msg('Planting trees', .84); const trees = new Trees(renderer, city); await trees.build(); scene.add(trees.group)
  msg('Filling the Bay', .9); const sea = water(aniso); scene.add(sea, await outer(meta))
  const marks = new Landmarks(meta, city); scene.add(marks.group)
  msg('Starting traffic', .95); const life = new Life(graph, city); life.build(1700, 700); scene.add(life.group)
  const streets = await StreetNames.create(life, city); scene.add(streets.mesh); const names = new PlaceNames($('names'), city); names.load().catch(e => console.warn('Place names did not load', e)); await skyReady

  // ---- post
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 }); composer.addPass(new RenderPass(scene, camera))
  const ao = new N8AOPostPass(scene, camera, innerWidth, innerHeight); ao.configuration.aoRadius = 42; ao.configuration.screenSpaceRadius = true; ao.configuration.distanceFalloff = .6; ao.configuration.intensity = 2.6; ao.configuration.halfRes = true; ao.configuration.gammaCorrection = false; ao.setQualityMode('Medium'); composer.addPass(ao)
  const fog = new MarineLayer(camera); composer.addPass(new EffectPass(camera, sky.aerial, fog))
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX }), bloom = new BloomEffect({ luminanceThreshold: .3, luminanceSmoothing: .2, intensity: .5, mipmapBlur: true, radius: .72 })
  const tilt = new EffectPass(camera, new TiltShiftEffect({ focusArea: .3, feather: .32, kernelSize: 3 })); tilt.enabled = false
  composer.addPass(tilt); composer.addPass(new EffectPass(camera, bloom, tone, new Grade(), new SMAAEffect(), new VignetteEffect({ darkness: .34, offset: .3 })))

  // ---- time
  const now = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date()).map(x => [x.type, x.value])); return { day: `${p.month}-${p.day}`, year: +p.year, minutes: +p.hour * 60 + +p.minute + +p.second / 60 } }
  /** live: follow the real clock in Berkeley until someone moves the sun */
  let { day, minutes } = now(), speed = 0, live = true; const { year } = now()
  /** Berkeley wall-clock minutes -> instant, honouring daylight saving on that day */
  const dateAt = (min: number) => { const [m, d] = day.split('-').map(Number), hourAt20Z = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', hourCycle: 'h23' }).format(new Date(Date.UTC(year, m - 1, d, 20))); return new Date(Date.UTC(year, m - 1, d, 20 - hourAt20Z, 0) + min * 6e4) }
  const dial = new Dial($<HTMLCanvasElement>('profile'), city), newDay = () => dial.setDay(Array.from({ length: 146 }, (_, i) => sky.altitude(dateAt(i * 10)))); newDay()

  // ---- cameras
  const ctl = new MapControls(camera, renderer.domElement); Object.assign(ctl, { enableDamping: true, dampingFactor: .07, maxPolarAngle: 1.53, minDistance: 12, maxDistance: 14000, zoomToCursor: true, zoomSpeed: 1.1, screenSpacePanning: false })
  const target = (p: Place) => { const v = project(meta, ...p.at); return new THREE.Vector3(v.x, city.ground.at(v.x, v.y) + (p.up ?? 0), v.y) }
  const pose = (p: Place, turn = 0) => { const t = target(p), a = THREE.MathUtils.degToRad(p.from + turn), e = THREE.MathUtils.degToRad(p.pitch); return { t, c: new THREE.Vector3(t.x - Math.sin(a) * Math.cos(e) * p.dist, t.y + Math.sin(e) * p.dist, t.z + Math.cos(a) * Math.cos(e) * p.dist) } }
  let fly: { c0: THREE.Vector3; t0: THREE.Vector3; c1: THREE.Vector3; t1: THREE.Vector3; k: number; T: number } | null = null, mode = 'explore', cur = 0, tourT = 0, ride = 0
  const flyTo = (i: number, instant = false) => { cur = i; const { t, c } = pose(PLACES[i]); if (instant || matchMedia('(prefers-reduced-motion: reduce)').matches) { camera.position.copy(c); ctl.target.copy(t); fly = null } else fly = { c0: camera.position.clone(), t0: ctl.target.clone(), c1: c, t1: t, k: 0, T: THREE.MathUtils.clamp(camera.position.distanceTo(c) / 900, 1.8, 4.5) }; marksNav() }
  const pinAt = new THREE.Vector3(); let pinned = false
  /** fly to a point, looking at the building from its street side, and drop a pin on it */
  const goTo = (label: string, note: string, x: number, z: number) => {
    if (mode !== 'explore') { mode = 'explore'; setMode('explore') }
    const s = life.nearestPoint(x, z), g = city.ground.at(x, z), b = city.buildingAt(x, g + 1, z), away = s ? Math.hypot(x - s.x, z - s.z) : 0, from = away > 3 && away < 90 ? THREE.MathUtils.radToDeg(Math.atan2(x - s!.x, -(z - s!.z))) : 255
    const p = pose({ name: label, at: PLACES[0].at, dist: 175, from, pitch: 36 }), d = new THREE.Vector3(x, g + 3, z).sub(p.t); p.t.add(d); p.c.add(d)
    fly = matchMedia('(prefers-reduced-motion: reduce)').matches ? null : { c0: camera.position.clone(), t0: ctl.target.clone(), c1: p.c, t1: p.t, k: 0, T: THREE.MathUtils.clamp(camera.position.distanceTo(p.c) / 900, 1.8, 4.5) }; if (!fly) { camera.position.copy(p.c); ctl.target.copy(p.t) }
    cur = -1; marksNav(); $('card').hidden = true; pinAt.set(x, (b ? b.y : g) + 2, z); pinned = true; $('pinlabel').replaceChildren(label, Object.assign(document.createElement('small'), { textContent: note })); $('pin').hidden = false
  }
  const look = { yaw: 0, pitch: 0 }, keys = new Set<string>()
  const setMode = (m: string) => {
    if (m === 'mini') { tilt.enabled = !tilt.enabled; modesUI(); return }
    if (m === 'walk' && mode !== 'walk') { const d = camera.getWorldDirection(new THREE.Vector3()); look.yaw = Math.atan2(-d.x, -d.z); look.pitch = 0; let p = ctl.target.clone(); if (camera.position.y - city.ground.at(camera.position.x, camera.position.z) < 60) p = camera.position.clone(); if (!city.ground.inside(p.x, p.z)) p.set(0, 0, 0); let b = 1e9, q = p; for (const e of life.edges) if (e.cls > 1 && e.cls < 6) for (let i = 0; i < e.p.length - 3; i += 3) { const dd = (e.p[i] - p.x) ** 2 + (e.p[i + 2] - p.z) ** 2; if (dd < b) { b = dd; const h = Math.atan2(e.p[i + 3] - e.p[i], e.p[i + 5] - e.p[i + 2]); q = new THREE.Vector3(e.p[i] - Math.cos(h) * (e.w / 2 + 1.3), 0, e.p[i + 2] + Math.sin(h) * (e.w / 2 + 1.3)) } } camera.position.set(q.x, city.ground.at(q.x, q.z) + 2, q.z) }
    if (m === 'ride') { ride = nearestCar(); look.yaw = 0; look.pitch = .16 }
    if (m === 'tour') { tourT = 0; flyTo(Math.max(0, cur)) }
    if (m === 'explore' && (mode === 'walk' || mode === 'ride')) { const d = camera.getWorldDirection(new THREE.Vector3()); d.y = 0; d.normalize(); const p = camera.position.clone(); ctl.target.copy(p).addScaledVector(d, 60); ctl.target.y = city.ground.at(ctl.target.x, ctl.target.z); fly = { c0: p, t0: ctl.target.clone(), c1: p.clone().addScaledVector(d, -160).add(new THREE.Vector3(0, 130, 0)), t1: ctl.target.clone(), k: 0, T: 1.6 } }
    mode = m; ctl.enabled = m === 'explore'; camera.fov = m === 'walk' ? 62 : m === 'ride' ? 55 : 42; camera.updateProjectionMatrix(); $('card').hidden = true; modesUI()
  }
  const nearestCar = () => { let b = 1e12, k = 0; const p = mode === 'ride' ? life.cars[(Math.random() * life.cars.length) | 0] : ctl.target; life.cars.forEach((c, i) => { const d = (c.x - p.x) ** 2 + (c.z - p.z) ** 2; if (d < b && c.on && c.v > 3) { b = d; k = i } }); return k }

  // ---- ui
  const nav = $('places'), marksNav = () => nav.querySelectorAll('button').forEach((b, i) => { b.setAttribute('aria-current', String(i === cur)) })
  PLACES.forEach((p, i) => { const b = document.createElement('button'); b.textContent = p.name; b.onclick = () => { if (mode !== 'explore') { mode = 'explore'; setMode('explore') } pinned = false; $('pin').hidden = true; flyTo(i) }; nav.append(b) })
  const modesUI = () => { [...$('modes').children].forEach((b, i) => { b.setAttribute('aria-pressed', String(MODES[i][0] === 'mini' ? tilt.enabled : MODES[i][0] === mode)) }); $('help').hidden = false; $('help').textContent = HELP[mode] }
  MODES.forEach(([k, n]) => { const b = document.createElement('button'); b.textContent = n; b.onclick = () => setMode(k); $('modes').append(b) }); modesUI()
  const tEl = $<HTMLInputElement>('time'), play = $('play'), playUI = () => (play.textContent = speed ? 'Pause' : 'Play the day'); tEl.value = String(minutes); tEl.oninput = () => { live = false; minutes = +tEl.value; speed = 0; playUI() }; play.onclick = () => { live = false; speed = speed ? 0 : 24; playUI() }; playUI()
  $<HTMLSelectElement>('season').prepend(new Option('Today', day, true, true))
  $<HTMLSelectElement>('season').onchange = e => { day = (e.target as HTMLSelectElement).value; newDay() }; let fogAmt = 0; $<HTMLInputElement>('fog').oninput = e => { fogAmt = +(e.target as HTMLInputElement).value }
  const layer = (name: string, set: (on: boolean) => void) => { const b = document.createElement('button'); b.textContent = name; b.setAttribute('aria-pressed', 'true'); b.onclick = () => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on)); set(on) }; $('layers').append(b) }
  layer('Street names', on => { streets.mesh.visible = on }); layer('Place names', on => names.toggle(on))
  addEventListener('keydown', e => { if ((e.target as HTMLElement).tagName !== 'INPUT') keys.add(e.code) }); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear())
  addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight) })
  const cv = renderer.domElement; let down: { x: number; y: number; moved: boolean } | null = null
  cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY, moved: false }; fly = null; $('card').hidden = true; if (mode === 'tour') setMode('explore') })
  addEventListener('pointermove', e => { if (!down) return; const dx = e.clientX - down.x, dy = e.clientY - down.y; if (Math.hypot(dx, dy) > 4) down.moved = true; if (down.moved && (mode === 'walk' || mode === 'ride')) { look.yaw -= dx * .0035 * (mode === 'walk' ? -1 : 1); look.pitch = THREE.MathUtils.clamp(look.pitch + dy * .003 * (mode === 'walk' ? 1 : 1), mode === 'walk' ? -1.2 : .03, 1.2); down.x = e.clientX; down.y = e.clientY } })
  const pickAt = new THREE.Vector3(); addEventListener('pointerup', e => { const d = down; down = null; if (!d || d.moved || e.target !== cv) return; if (mode === 'ride') { ride = nearestCar(); return } inspect(e.clientX, e.clientY) })
  /** march the pick ray through the height field + footprints: exact, and needs no acceleration structure */
  function inspect(x: number, y: number) {
    const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), camera); const o = r.ray.origin, d = r.ray.direction, p = new THREE.Vector3(); let t = 0, hit = false
    for (let i = 0; i < 4000 && t < 20000; i++) { p.copy(o).addScaledVector(d, t); if (city.ground.inside(p.x, p.z)) { const g = city.ground.at(p.x, p.z); if (p.y <= g) { hit = true; break } if (p.y < g + 100) { const b = city.buildingAt(p.x, p.y - 6, p.z); if (b) { show(b.name || (life.nearestStreet(p.x, p.z) ? `Building near ${life.nearestStreet(p.x, p.z)}` : 'Building'), `${Math.round(b.height)} m tall (${Math.round(b.height * 3.281)} ft)`, pickAt.set(p.x, b.y, p.z)); return } t += Math.max(1.2, t * .0012); continue } t += Math.max(2, (p.y - g - 90) * .5) } else t += 40 }
    if (hit) { const s = life.nearestStreet(p.x, p.z); if (s) show(s, `${Math.max(0, Math.round(p.y))} m above sea level`, pickAt.copy(p)) }
  }
  const show = (a: string, b: string, _p: THREE.Vector3) => { const c = $('card'); c.replaceChildren(Object.assign(document.createElement('b'), { textContent: a }), b); c.hidden = false }

  setupFind({ go: h => goTo(h.label, h.note, h.x, h.z), toScene: (lon, lat) => project(meta, lon, lat), modelled: (x, z) => city.ground.inside(x, z), centre: meta })

  // ---- loop
  flyTo(0, true); const clock = new THREE.Timer(), F = new THREE.Vector3(), dir = new THREE.Vector3(); let frame = 0, streetT = 0, last = '', paused = false
  const ease = (k: number) => k < .5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2
  function moveCamera(dt: number) {
    if (fly) { fly.k = Math.min(1, fly.k + dt / fly.T); const e = ease(fly.k), D = fly.c0.distanceTo(fly.c1); camera.position.lerpVectors(fly.c0, fly.c1, e); camera.position.y += Math.sin(Math.PI * e) * Math.min(900, D * .16); ctl.target.lerpVectors(fly.t0, fly.t1, e); camera.lookAt(ctl.target); if (fly.k >= 1) fly = null; return }
    if (mode === 'explore') { const s = camera.position.distanceTo(ctl.target) * dt * .7, f = dir.subVectors(ctl.target, camera.position).setY(0).normalize(), mv = new THREE.Vector3(); if (keys.has('KeyW') || keys.has('ArrowUp')) mv.add(f); if (keys.has('KeyS') || keys.has('ArrowDown')) mv.sub(f); const rt = new THREE.Vector3(-f.z, 0, f.x); if (keys.has('KeyD') || keys.has('ArrowRight')) mv.add(rt); if (keys.has('KeyA') || keys.has('ArrowLeft')) mv.sub(rt); if (mv.lengthSq()) { mv.setLength(s); camera.position.add(mv); ctl.target.add(mv) } const g = city.ground.at(ctl.target.x, ctl.target.z); ctl.update(); const cg = Math.max(0, city.ground.at(camera.position.x, camera.position.z)) + 2.5; if (camera.position.y < cg) camera.position.y = cg; if (ctl.target.y < g) ctl.target.y += (g - ctl.target.y) * .1 }
    else if (mode === 'tour') { tourT += dt; const p = pose(PLACES[cur], (tourT) * 3.2); camera.position.copy(p.c); camera.lookAt(p.t); ctl.target.copy(p.t); if (tourT > 11) { tourT = 0; flyTo((cur + 1) % PLACES.length) } }
    else if (mode === 'walk') { const sp = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 18 : 7) * dt, fx = -Math.sin(look.yaw), fz = -Math.cos(look.yaw); let x = 0, z = 0; const K = (...c: string[]) => c.some(k => keys.has(k)); if (K('KeyW', 'ArrowUp')) { x += fx; z += fz } if (K('KeyS', 'ArrowDown')) { x -= fx; z -= fz } if (K('KeyD', 'ArrowRight')) { x -= fz; z += fx } if (K('KeyA', 'ArrowLeft')) { x += fz; z -= fx } const p = camera.position, l = Math.hypot(x, z); if (l) { const nx = p.x + x / l * sp, nz = p.z + z / l * sp; if (city.ground.inside(nx, nz) && !city.buildingAt(nx, p.y - 1, nz)) { p.x = nx; p.z = nz } } p.y += (Math.max(.6, city.ground.at(p.x, p.z)) + 2 - p.y) * Math.min(1, dt * 12); camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ'); ctl.target.copy(p) }
    else if (mode === 'ride') { const c = life.cars[ride], a = c.h + Math.PI + look.yaw, D = c.kind === 3 ? 19 : c.kind === 4 ? 6 : 10.5, want = F.set(c.x + Math.sin(a) * D * Math.cos(look.pitch), c.y + 2 + Math.sin(look.pitch) * D * 1.4, c.z + Math.cos(a) * D * Math.cos(look.pitch)); if (camera.position.distanceTo(want) > 80) camera.position.copy(want); else camera.position.lerp(want, 1 - Math.exp(-dt * 3.4)); camera.position.y = Math.max(camera.position.y, city.ground.at(camera.position.x, camera.position.z) + 1.2); camera.lookAt(c.x + Math.sin(c.h) * 6, c.y + 1.8, c.z + Math.cos(c.h) * 6); ctl.target.set(c.x, c.y, c.z) }
  }
  const seen = new THREE.Frustum(), eye = new THREE.Matrix4()
  function tick(dt: number) {
    U.uTime.value += dt; if (live) { if (frame % 30 === 0) { minutes = now().minutes; tEl.value = String(minutes) } } else minutes = (minutes + speed * dt) % 1440; moveCamera(dt)
    const p = camera.position, agl = p.y - Math.max(0, city.ground.at(p.x, p.z)); camera.near = THREE.MathUtils.clamp(agl * .06, .35, 60); camera.updateProjectionMatrix(); camera.updateMatrixWorld()
    camera.getWorldDirection(dir); const reach = Math.min(mode === 'walk' || mode === 'ride' ? 130 : p.distanceTo(ctl.target), 5200); F.copy(p).addScaledVector(dir, reach * .8); F.y = city.ground.at(F.x, F.z)
    sky.update(dateAt(minutes), F, Math.min(3600, reach * .95 + 70)); renderer.toneMappingExposure = sky.exposure
    life.ridden = mode === 'ride' ? ride : -1; life.update(dt, p, agl, minutes / 60, seen.setFromProjectionMatrix(eye.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))); streets.update(camera); names.update(dt, camera, agl, mode === 'walk' || mode === 'ride'); trees.update(p, agl); marks.update(minutes / 60); if (frame % 20 === 0) city.stream(agl > 900 ? F.x : p.x + dir.x * 250, agl > 900 ? F.z : p.z + dir.z * 250, agl)
    const env = Math.max(.02, sky.dir.y); fog.set('amount', () => fogAmt); fog.set('time', () => U.uTime.value); fog.set('top', () => 90 + fogAmt * 170); fog.set('sunDir', v => void v.copy(sky.dir)); const sc = sky.sun.color; fog.set('sunCol', v => void v.copy(sc).multiplyScalar(sky.sun.intensity * .045 * Math.min(1, env * 5))); fog.set('skyCol', v => void v.setRGB(.03, .036, .046).multiplyScalar(THREE.MathUtils.lerp(.12, 1.25, THREE.MathUtils.smoothstep(sky.dir.y, -.1, .45))))
    if (agl < 600 || frame % 3 === 0) renderer.shadowMap.needsUpdate = true
    renderer.info.reset(); composer.render(dt); frame++
    streetT -= dt
    if (streetT < 0) { streetT = .4; const s = agl < 700 ? life.nearestStreet(ctl.target.x, ctl.target.z) : ''; if (s !== last) { last = s; $('where').textContent = s } }
    if (pinned) { const v = pinAt.clone().project(camera), e = $('pin'); e.style.transform = `translate(${(v.x + 1) / 2 * innerWidth}px, ${(1 - v.y) / 2 * innerHeight}px)`; e.style.visibility = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.3 ? 'visible' : 'hidden' }
    if (!$('card').hidden) { const v = pickAt.clone().project(camera), c = $('card'); c.style.left = `${(v.x + 1) / 2 * innerWidth}px`; c.style.top = `${(1 - v.y) / 2 * innerHeight}px`; c.style.visibility = v.z < 1 ? 'visible' : 'hidden' }
    if (speed) tEl.value = String(minutes); const h = Math.floor(minutes / 60), m = Math.floor(minutes % 60); $('clock').textContent = `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; dial.draw(minutes)
  }
  renderer.setAnimationLoop(t => { clock.update(t); if (!paused) tick(Math.min(clock.getDelta(), .1)) })
  $('ui').hidden = false; msg('Ready', 1); setTimeout(() => $('loading').classList.add('done'), 300)
  Object.assign(window, { __city: { THREE, renderer, scene, camera, ctl, city, life, trees, sky, fog, streets, names, ao, bloom, composer, PLACES, U, setMode, inspect,
    /** deterministic framing for screenshots */
    shot(o: { place?: number; view?: { at: [number, number]; dist: number; from: number; pitch: number; up?: number }; time?: number; day?: string; fog?: number; mini?: boolean; mode?: string }) { if (o.day) { day = o.day; newDay() } if (o.time !== undefined) { live = false; minutes = o.time * 60; tEl.value = String(minutes); speed = 0 } fogAmt = o.fog ?? 0; $<HTMLInputElement>('fog').value = String(fogAmt); tilt.enabled = !!o.mini; mode = 'explore'; setMode('explore'); fly = null; if (o.place !== undefined) flyTo(o.place, true); if (o.view) { const { t, c } = pose({ name: '', ...o.view }); camera.position.copy(c); ctl.target.copy(t) } ctl.update(); if (o.mode) setMode(o.mode) },
    stats: () => ({ tris: renderer.info.render.triangles, calls: renderer.info.render.calls, trees: trees.count, ...life.population, labels: names.visible.length }), step(n: number, dt = .05) { paused = true; for (let i = 0; i < n; i++) tick(dt); paused = false } } })
}
main().catch(e => { console.error(e); $('loadmsg').textContent = `${e.message}. Reload the page to try again.` })
