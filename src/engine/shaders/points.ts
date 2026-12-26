import { FINISH } from './tone';

/** Светещи точки. `d`: цвят и собствен параметър (фаза или скорост). */
const vert = (body: string) => /* glsl */ `
attribute vec4 d;uniform float uT,uHouse,uPx,uIn;varying vec3 c;
void main(){
  vec3 p=position;float a=1.,s=1.;${body}
  vec4 m=viewMatrix*vec4(p,1.);c=d.rgb*a;
  gl_PointSize=clamp(uPx*s/max(-m.z,.01),1.5,uPx*.02);gl_Position=projectionMatrix*m;
}`;
export const PHONE_VERT = vert(
  'a=(1.-uHouse)*(.35+.65*step(.2,sin(uT*.7+d.w*7.)))*smoothstep(1.4,2.2,distance(p,cameraPosition));s=.5;',
);
export const CITY_VERT = vert('a=.75*(1.-uIn);s=2.6;');
export const CAR_VERT = vert('p.z=mod(p.z+uT*d.w+350.,700.)-350.;a=1.-uIn;s=2.4;');
export const POINT_FRAG =
  FINISH +
  /* glsl */ `
varying vec3 c;
void main(){float r=length(gl_PointCoord-.5);gl_FragColor=vec4(spill(c*(1.-smoothstep(0.,.5,r))),1.);}`;
