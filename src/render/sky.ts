/** Physically based sky, sun, moon and stars placed for Berkeley's real latitude, longitude and date. */
import * as THREE from 'three'
import { AerialPerspectiveEffect, getECIToECEFRotationMatrix, getMoonDirectionECEF, getSunDirectionECEF, PrecomputedTexturesGenerator, SkyMaterial, StarsGeometry, StarsMaterial, SunDirectionalLight } from '@takram/three-atmosphere'
import { Ellipsoid, Geodetic, radians } from '@takram/three-geospatial'
import { dataUrl, type Meta } from '../world/data'
import { U } from './shared'

export class Sky {
  readonly sun = new SunDirectionalLight({ distance: 6000 })
  readonly aerial: AerialPerspectiveEffect
  readonly toLocal = new THREE.Matrix4(); private ecef = new THREE.Matrix4()
  private mat = new SkyMaterial(); private mesh: THREE.Mesh; private stars?: THREE.Points
  private envScene = new THREE.Scene(); private envMat = new SkyMaterial(); private pm: THREE.PMREMGenerator; private env?: THREE.WebGLRenderTarget
  private sd = new THREE.Vector3(); private md = new THREE.Vector3(); private lastEnv = new THREE.Vector3()
  readonly dir = new THREE.Vector3(0, 1, 0); private hemi = new THREE.HemisphereLight(0x6f86b8, 0x1a1d22, 0); private moonL = new THREE.DirectionalLight(0x9db4e0, 0)
  exposure = 10; private lastEl = 1; private bounce = new THREE.HemisphereLight(0xfff0dc, 0xffd9b0, 0)
  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, cam: THREE.Camera, m: Meta) {
    const o = new Geodetic(radians(m.lon), radians(m.lat), 0).toECEF(), enu = Ellipsoid.WGS84.getEastNorthUpFrame(o)
    this.ecef.copy(enu).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)); this.toLocal.copy(this.ecef).invert()   // three (x east, y up, -z north) -> ENU -> ECEF
    this.aerial = new AerialPerspectiveEffect(cam, { correctGeometricError: false })
    for (const t of [this.mat, this.envMat, this.aerial, this.sun]) t.worldToECEFMatrix.copy(this.ecef)
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = -10; scene.add(this.mesh)
    const e = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.envMat); e.frustumCulled = false; this.envMat.sun = false; this.envMat.moon = false; this.envMat.groundAlbedo.setRGB(.16, .16, .13); this.envScene.add(e); this.pm = new THREE.PMREMGenerator(r)
    const s = this.sun; s.castShadow = true; s.shadow.mapSize.set(4096, 4096); s.shadow.bias = -.00035; s.shadow.normalBias = .35; s.shadow.radius = 1.6
    scene.add(s, s.target, this.bounce, this.hemi, this.moonL, this.moonL.target)
  }
  async init() {
    const tx = await new PrecomputedTexturesGenerator(this.r).update()
    Object.assign(this.mat, tx); Object.assign(this.envMat, tx); Object.assign(this.aerial, tx); this.sun.transmittanceTexture = tx.transmittanceTexture
    const sm = new StarsMaterial({ intensity: 3, pointSize: 1.4 }); Object.assign(sm, tx); sm.worldToECEFMatrix.copy(this.ecef); this.stars = new THREE.Points(new StarsGeometry(await (await fetch(dataUrl('stars.bin'))).arrayBuffer()), sm); this.stars.frustumCulled = false; this.stars.renderOrder = -11; this.scene.add(this.stars)
  }
  altitude(date: Date) { return Math.asin(THREE.MathUtils.clamp(getSunDirectionECEF(date, new THREE.Vector3()).transformDirection(this.toLocal).y, -1, 1)) * 57.2958 }

  update(date: Date, focus: THREE.Vector3, span: number) {
    getSunDirectionECEF(date, this.sd); getMoonDirectionECEF(date, this.md)
    for (const t of [this.mat, this.envMat, this.aerial]) { t.sunDirection.copy(this.sd); t.moonDirection.copy(this.md) } this.sun.sunDirection.copy(this.sd)
    if (this.stars) { const sm = this.stars.material as StarsMaterial; this.stars.visible = this.lastEl < -.04; sm.sunDirection.copy(this.sd); this.stars.setRotationFromMatrix(new THREE.Matrix4().multiplyMatrices(this.toLocal, getECIToECEFRotationMatrix(date))) }
    this.dir.copy(this.sd).transformDirection(this.toLocal); const el = this.dir.y; this.lastEl = el; this.bounce.intensity = .035 * THREE.MathUtils.smoothstep(el, -.02, .35)
    const night = THREE.MathUtils.smoothstep(-el, -.1, .1); U.uNight.value = night; this.exposure = THREE.MathUtils.lerp(10, 46, THREE.MathUtils.smoothstep(-el, -.06, .16)); U.uGlow.value = 10 / this.exposure * 1.15
    // shadow frustum follows the focus, snapped to texels so edges don't crawl
    const c = this.sun.shadow.camera, s = Math.max(120, span); if (Math.abs(c.right - s) / s > .06) { c.left = c.bottom = -s; c.right = c.top = s; c.near = 100; c.far = 12000; c.updateProjectionMatrix(); this.sun.shadow.normalBias = Math.max(.12, s / 1500) }
    const texel = (c.right * 2) / 4096 * 8; this.sun.target.position.set(Math.round(focus.x / texel) * texel, Math.round(focus.y / 20) * 20, Math.round(focus.z / texel) * texel); this.sun.target.updateMatrixWorld(); this.sun.update(); this.sun.castShadow = el > -.01
    this.hemi.intensity = night * .06; const md = this.md.clone().transformDirection(this.toLocal); this.moonL.position.copy(md).multiplyScalar(1000); this.moonL.intensity = night * Math.max(0, md.y) * .06
    if (this.lastEnv.distanceTo(this.dir) > .025) { this.lastEnv.copy(this.dir); const e = this.pm.fromScene(this.envScene, 0, .1, 100); this.scene.environment = e.texture; this.scene.environmentIntensity = .66; this.env?.dispose(); this.env = e }
  }
}
