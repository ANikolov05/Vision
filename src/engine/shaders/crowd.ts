import { LIT, ROT } from './lit';
import { INSTANCE } from './seat';

/**
 * Зрителите. `part`: 0 тяло, 1 глава, 2 вдигната ръка.
 * NEAR: групата около избраното място; останалите сектори крият същите хора през uNear.
 * FAR: плоска фигура, обърната към камерата, с нормали като на цилиндър и сфера.
 * iC.a: на трибуна 0 седнал и 1/3 прав, на терена 2/3 прав и 1 седнал.
 */
export const CROWD_VERT =
  ROT +
  INSTANCE +
  /* glsl */ `
attribute float part;
uniform float uT,uAct,uHouse,uArms,uBounce;uniform vec4 uNear;
varying vec3 p,n,c;varying vec2 o;
void main(){
  float u=iD.z,k=iD.w;bool act=iS<-.5,stand=iC.a>.2&&iC.a<.8;
  if(!act&&(iC.a<.5||abs(iD.y-uAct)<.5))k*=1.-uHouse;
  if(iS>2.5)k=0.;
  #ifndef NEAR
  if(!act&&distance(iP,uNear.xyz)<uNear.w)k=0.;
  #endif
  if(!act)k*=.97+.06*fract(u*71.);
  vec3 q=position;
  if(part>1.5&&(act?u<.5||position.x<0.:fract(u*37.)>uArms||distance(iP,cameraPosition)<5.))q=vec3(0.,.8,0.);
  if((stand||act)&&position.y<.5)q.y=.02;
  q.x+=sin(uT*2.1+u*50.)*.05*max(q.y-.6,0.);
  q.y+=abs(sin(uT*3.9+u*9.))*uBounce*(1.-uHouse);
  float face=position.z;
  #ifdef FAR
  vec3 V=normalize(cameraPosition-iP-vec3(0.,.9,0.)+vec3(1e-4,0.,0.));
  vec3 R=normalize(vec3(V.z,0.,-V.x)),Up=normalize(mix(vec3(0.,1.,0.),cross(V,R),.5));
  p=iP+(R*q.x+Up*q.y)*k;n=R*normal.x+Up*normal.y+V*normal.z;
  face=dot(V.xz,vec2(sin(iD.x),cos(iD.x)))*.3;
  #else
  p=iP+rot(q*k,iD.x);n=rot(normal,iD.x);
  #endif
  if(part<.5){c=mix(vec3(.2,.19,.25),vec3(.62,.5,.5),fract(u*91.));if(fract(u*17.)>.88)c=vec3(.95);}
  else c=part<1.5&&face<.05?mix(vec3(.12,.08,.07),vec3(.5,.34,.2),fract(u*53.)):vec3(.78,.58,.48);
  if(act&&part<.5)c=vec3(.9);
  // Долу хората се засенчват един друг; косата и ушите пропускат светлина.
  o=vec2(act?1.:mix(.22,1.,smoothstep(.45,1.15,q.y)),part<.5?.08:.35);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const CROWD_FRAG =
  LIT +
  /* glsl */ `
varying vec3 p,n,c;varying vec2 o;
void main(){
  Surf s=Surf(srgb(c),.8,0.,o.x,o.y);
  gl_FragColor=vec4(finish(air(shade(s,p,normalize(n),normalize(cameraPosition-p)),p)),1.);
}`;
