/** Лъчи от сцената: всички са една инстанцирана заявка, движението е във върховете. iB: място, номер. */
export const BEAM_VERT = /* glsl */ `
attribute vec4 iB;attribute vec3 iBC;uniform float uT,uBeam;uniform mat3 uTurn;
varying vec3 n,w,vC;varying float h;
void main(){
  h=-position.y/44.;vC=iBC;
  float rx=sin(uT*.5+iB.w*.9)*.55,rz=.95+.38*sin(uT*.37+iB.w*1.3);
  float sx=sin(rx),cx=cos(rx),sz=sin(rz),cz=cos(rz);
  mat3 m=uTurn*mat3(1.,0.,0., 0.,cx,sx, 0.,-sx,cx)*mat3(cz,sz,0., -sz,cz,0., 0.,0.,1.);
  w=iB.xyz+m*position*uBeam;n=m*normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;
export const BEAM_FRAG = /* glsl */ `
uniform float uHouse;varying vec3 n,w,vC;varying float h;
void main(){
  float f=abs(dot(normalize(n),normalize(cameraPosition-w)));
  float a=f*f*pow(max(1.-h,0.),1.6)*smoothstep(.5,4.,distance(cameraPosition,w));
  gl_FragColor=vec4(vC*a*.62*(1.-uHouse),1.);
}`;

/** Мъглата над сцената: петно, обърнато към камерата. */
export const HAZE_VERT = /* glsl */ `
uniform vec3 uHazeAt;uniform vec2 uHazeSize;varying vec2 v;
void main(){v=position.xy;vec4 m=viewMatrix*vec4(uHazeAt,1.);m.xy+=position.xy*uHazeSize;gl_Position=projectionMatrix*m;}`;
export const HAZE_FRAG = /* glsl */ `
uniform float uT,uHouse;uniform vec3 uHazeC;varying vec2 v;
void main(){
  float r=length(v)*2.,a=r<.4?mix(.55,.16,r/.4):.16*max(1.-(r-.4)/.6,0.);
  gl_FragColor=vec4(mix(uHazeC,vec3(1.),.1)*a*(1.-uHouse)*(.75+.25*sin(uT*1.9)),1.);
}`;
