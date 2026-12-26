import { DISSOLVE, LIT } from './lit';
import { SURFACE } from './surface';
import { FINISH } from './tone';

/** Плоскости от build/geo.ts: корпус, стъпала, сцена. С GEAR: фермите и тонколоните. */
export const SOLID_VERT = /* glsl */ `
attribute vec4 color;attribute float mat;
varying vec3 p,n;varying vec4 c;varying float m;
void main(){p=position;n=normal;c=color;m=mat;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const SOLID_FRAG =
  LIT +
  SURFACE +
  DISSOLVE +
  /* glsl */ `
varying vec3 p,n;varying vec4 c;varying float m;
void main(){
#ifdef GEAR
  dissolve();
#endif
  vec3 N=normalize(n);Surf s=surface(m,c.rgb,c.a,p,N);
  gl_FragColor=vec4(finish(air(shade(s,p,N,normalize(cameraPosition-p)),p)),1.);
}`;

/**
 * Самосветещи неща: LED ленти, фасада, линии. `mat` е силата: 1 показва цвета какъвто е, над 1 свети.
 * Отвесните гаснат към камерата: отблизо лентата по стената иначе е голямо плоско петно до сцената.
 */
export const GLOW_VERT = /* glsl */ `
attribute vec4 color;attribute float mat;
varying vec3 p,c;varying float up;
void main(){p=position;c=color.rgb;up=abs(normal.y);c=c*c*(c*.305306+.682171)*mat+c*.012523*mat;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`;
export const GLOW_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT;varying vec3 p,c;varying float up;
void main(){gl_FragColor=vec4(finish(c*(.9+.1*sin(uT*2.))*mix(.03,1.,max(up,smoothstep(1.,9.,distance(p,cameraPosition))))),1.);}`;

/** Градът и земята извън залата. */
export const GROUND_VERT = /* glsl */ `
varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const GROUND_FRAG =
  FINISH +
  /* glsl */ `
uniform vec4 uGround;varying vec3 p;
void main(){
  float r=length(p.xz-uGround.xy),e=(r-uGround.z)/24.;
  vec3 c=vec3(.05,.042,.052)+vec3(.13,.075,.05)*exp(-e*e);
  if(abs(p.x-uGround.w)<11.)c=vec3(.085,.075,.08);
  c*=1.-smoothstep(90.,520.,r);
  gl_FragColor=vec4(finish(srgb(c+vec3(.027,.023,.035))),1.);
}`;
