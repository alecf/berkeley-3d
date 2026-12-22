import * as THREE from 'three'
import { BlendFunction, Effect, EffectAttribute } from 'postprocessing'
/** Karl the Fog: an analytic height-fog layer banked over the Bay, spilling east, broken up by drifting noise. */
const frag = `
uniform mat4 iP,iV; uniform vec3 cam,sunCol,sunDir,skyCol; uniform float amount,time,top;
float h3(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float n3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
float den(vec3 p){ float bank=1.-smoothstep(-5200.+amount*5200.,-1800.+amount*6500.,p.x); vec3 q=p*vec3(.00042,.0024,.00042)+vec3(-time*.012,0.,time*.004);
  float n=n3(q)*.55+n3(q*2.7)*.3+n3(q*6.1)*.15; float lid=top*(.45+1.1*n); return bank*smoothstep(lid,lid*.45,p.y)*smoothstep(.28,.62,n+.12)*step(-20.,p.y); }
void mainImage(const in vec4 inputColor,const in vec2 uv,const in float depth,out vec4 outputColor){
  outputColor=inputColor; if(amount<.01) return;
  vec4 v=iP*vec4(uv*2.-1.,depth*2.-1.,1.); v/=v.w; vec3 w=(iV*v).xyz; vec3 d=w-cam; float L=length(d); d/=L; L=min(depth>=1.?45000.:L,45000.);
  float hi=top*1.6,t0=0.,t1=L; if(abs(d.y)>1e-4){ float a=(hi-cam.y)/d.y,b=(-20.-cam.y)/d.y; t0=max(0.,min(a,b)); t1=min(L,max(a,b)); } else if(cam.y>hi) return; if(t1<=t0) return;
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))); const int N=18; float T=1.,lit=0.; float span=t1-t0;
  for(int i=0;i<N;i++){ float a=(float(i)+j)/float(N),a2=a*a; float t=t0+span*a2,dt=span*2.*a/float(N); vec3 p=cam+d*t; float de=den(p); if(de>.001){ float s=exp(-de*dt*.0011*(.35+amount)); lit+=T*(1.-s)*(.55+.45*clamp(p.y/top,0.,1.)); T*=s; } if(T<.02) break; }
  float ph=.6+.9*pow(max(0.,dot(d,sunDir)),6.); outputColor.rgb=inputColor.rgb*T+(skyCol+sunCol*ph)*lit; }`
export class MarineLayer extends Effect {
  constructor(private cam: THREE.PerspectiveCamera) {
    super('MarineLayer', frag, { blendFunction: BlendFunction.NORMAL, attributes: EffectAttribute.DEPTH, uniforms: new Map<string, THREE.Uniform>([['iP', new THREE.Uniform(new THREE.Matrix4())], ['iV', new THREE.Uniform(new THREE.Matrix4())], ['cam', new THREE.Uniform(new THREE.Vector3())], ['sunCol', new THREE.Uniform(new THREE.Color())], ['skyCol', new THREE.Uniform(new THREE.Color())], ['sunDir', new THREE.Uniform(new THREE.Vector3())], ['amount', new THREE.Uniform(0)], ['time', new THREE.Uniform(0)], ['top', new THREE.Uniform(150)]]) })
  }
  set(k: string, f: (v: any) => any) { const u = this.uniforms.get(k)!; const r = f(u.value); if (r !== undefined) u.value = r }
  override update() { this.set('iP', v => void v.copy(this.cam.projectionMatrixInverse)); this.set('iV', v => void v.copy(this.cam.matrixWorld)); this.set('cam', v => void v.setFromMatrixPosition(this.cam.matrixWorld)) }
}
/** Final display grade. Clamped, unlike chaining stock contrast + saturation effects, which can go negative and NaN at night. */
export class Grade extends Effect {
  constructor() { super('Grade', `void mainImage(const in vec4 c,const in vec2 uv,out vec4 o){ vec3 x=clamp(c.rgb,0.,1.); x=mix(x,x*x*(3.-2.*x),.32); float l=dot(x,vec3(.2126,.7152,.0722)); x=max(vec3(0.),l+(x-l)*1.2); x*=mix(vec3(.96,.99,1.05),vec3(1.03,1.,.95),smoothstep(0.,.6,l)); o=vec4(min(x,1.),c.a); }`, { blendFunction: BlendFunction.NORMAL }) }
}
