import * as THREE from 'three'
/** uniforms shared by every patched material */
export const U = {
  uTime: { value: 0 }, uNight: { value: 0 }, uGlow: { value: 1 },   // uGlow compensates emissives for exposure
  uFocus: { value: new THREE.Vector3() }, uNear: { value: 0 },
}
type Shader = THREE.WebGLProgramParametersWithUniforms
/** small helper around onBeforeCompile so patches read as insertions into named chunks */
export function patch(m: THREE.Material, key: string, uniforms: Record<string, THREE.IUniform>, v: { head?: string; at?: Record<string, string> }, f: { head?: string; at?: Record<string, string> } = {}) {
  m.onBeforeCompile = (s: Shader) => {
    Object.assign(s.uniforms, uniforms)
    const go = (src: string, p: { head?: string; at?: Record<string, string> }) => {
      for (const [chunk, code] of Object.entries(p.at ?? {})) { const t = `#include <${chunk}>`; if (!src.includes(t)) throw new Error(`${key}: missing chunk ${chunk}`); src = src.replace(t, code.includes('@@') ? code.replace('@@', t) : `${t}\n${code}`) }
      return (p.head ?? '') + '\n' + src
    }
    s.vertexShader = go(s.vertexShader, v); s.fragmentShader = go(s.fragmentShader, f)
  }
  m.customProgramCacheKey = () => key
  return m
}
export const HASH = `
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
`
