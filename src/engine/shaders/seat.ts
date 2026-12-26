import { LIT, ROT } from './lit';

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
uniform float uAct,uHouse,uT;varying vec3 p,n,c;varying float e;
void main(){
  bool sel=iS>2.5&&iS<3.5;float a=abs(iD.y-uAct)<.5?1.:0.;
  n=rot(normal,iD.x);vec3 q=position;e=0.;
  if(sel){q*=1.12;e=.75+.25*sin(uT*5.);}
  #ifdef MARK
  q.xz*=sel?1.:uHouse*a;
  #endif
  p=iP+rot(q,iD.x);
  c=iS>3.5?vec3(.13,.12,.15):iS>.5?vec3(.27,.25,.3):iC.rgb*mix(.5,.85,a);
  if(sel)c=vec3(1.);
  if(iS<.5)e=uHouse*mix(.1,.32,a);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const SEAT_FRAG =
  LIT +
  /* glsl */ `
varying vec3 p,n,c;varying float e;
void main(){gl_FragColor=vec4(lit(c,p,normalize(n))+c*e,1.);}`;
