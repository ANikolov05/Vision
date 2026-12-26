import { LIT, ROT } from './lit';
import { Mat, SURFACE } from './surface';

/** Състояние за рисуване (iS): 0 свободно, 1 заето, 2 задържано, 3 избрано, 4 затворен сектор, -1 на сцената. */
export const Look = { Free: 0, Taken: 1, Held: 2, Selected: 3, Closed: 4, Performer: -1 } as const;

/** Общите атрибути на седалка и зрител: iP място, iD (завъртане, сектор, случайно число, мащаб), iC цвят и вид. */
export const INSTANCE = /* glsl */ `
attribute vec3 iP;attribute vec4 iD,iC;attribute float iS;`;

/** С MARK се рисуват кръгчетата за правостоящи: видими са само докато се избира. */
export const SEAT_VERT =
  ROT +
  INSTANCE +
  /* glsl */ `
uniform float uAct,uHouse,uT;varying vec3 p,n,c;varying float e,o;
void main(){
  bool sel=iS>2.5&&iS<3.5;float a=abs(iD.y-uAct)<.5?1.:0.;
  n=rot(normal,iD.x);vec3 q=position;e=0.;
  // Долу и отзад столът е в сянката на редицата.
  o=mix(.3,1.,smoothstep(.36,.9,position.y+max(position.z,0.)*.9));
  if(sel){q*=1.12;e=.75+.25*sin(uT*5.);}
  #ifdef MARK
  q.xz*=sel?1.:uHouse*a;
  #endif
  p=iP+rot(q,iD.x);
  c=iS>3.5?vec3(.13,.12,.15):iS>.5?vec3(.27,.25,.3):iC.rgb*mix(.5,.85,a);
  // По време на събитието столовете са обикновени; цветът на категорията идва с работната светлина.
  c=mix(mix(c,vec3(.2,.2,.23),.8),c,uHouse);
  if(sel)c=vec3(1.);
  if(iS<.5)e=uHouse*mix(.1,.32,a);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const SEAT_FRAG =
  LIT +
  SURFACE +
  /* glsl */ `
varying vec3 p,n,c;varying float e,o;
void main(){
  vec3 N=normalize(n);Surf s=surface(${Mat.Plastic}.,c,o,p,N);
  gl_FragColor=vec4(finish(air(shade(s,p,N,normalize(cameraPosition-p))+srgb(c)*e,p)),1.);
}`;
