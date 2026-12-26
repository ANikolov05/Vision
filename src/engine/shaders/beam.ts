import { FINISH } from './tone';

/** Лъчи от сцената. */
export const BEAMS = 12;

/**
 * Всички са една инстанцирана заявка. Посоките идват от core/Lights.ts, за да осветяват същите лъчи и
 * публиката. iB: място, номер.
 */
export const BEAM_VERT = /* glsl */ `
attribute vec4 iB;attribute vec3 iBC;uniform float uBeam;uniform vec3 uAim[${BEAMS}];
varying vec3 n,w,vC;varying float h;
void main(){
  h=-position.y/44.;vC=iBC;
  vec3 y=-uAim[int(iB.w+.5)],x=normalize(cross(y,vec3(.31,0.,.95))),z=cross(x,y);
  mat3 m=mat3(x,y,z);
  w=iB.xyz+m*position*uBeam;n=m*normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;
export const BEAM_FRAG =
  FINISH +
  /* glsl */ `
uniform float uHouse;varying vec3 n,w,vC;varying float h;
void main(){
  float f=abs(dot(normalize(n),normalize(cameraPosition-w)));
  float a=f*f*pow(max(1.-h,0.),1.6)*smoothstep(.5,4.,distance(cameraPosition,w));
  gl_FragColor=vec4(spill(vC*a*.46*(1.-uHouse)),1.);
}`;

/** Мъглата над сцената: петно, обърнато към камерата. */
export const HAZE_VERT = /* glsl */ `
uniform vec3 uHazeAt;uniform vec2 uHazeSize;varying vec2 v;
void main(){v=position.xy;vec4 m=viewMatrix*vec4(uHazeAt,1.);m.xy+=position.xy*uHazeSize;gl_Position=projectionMatrix*m;}`;
export const HAZE_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT,uHouse;uniform vec3 uHazeC;varying vec2 v;
void main(){
  float r=length(v)*2.,a=max(1.-r,0.);a*=a*(.55+.45*a);
  gl_FragColor=vec4(spill(mix(uHazeC,vec3(1.),.1)*a*.4*(1.-uHouse)*(.85+.15*sin(uT*1.9))),1.);
}`;
