import { HINGE } from '../build/chair';
import { LIT, ROT } from './lit';
import { Mat, SURFACE } from './surface';

/** Състояние за рисуване (iS): 0 свободно, 1 заето, 2 задържано, 3 избрано, 4 затворен сектор, -1 на сцената. */
export const Look = { Free: 0, Taken: 1, Held: 2, Selected: 3, Closed: 4, Performer: -1 } as const;

/** Общите атрибути на седалка и зрител: iP място, iD (завъртане, сектор, случайно число, мащаб), iC цвят и вид. */
export const INSTANCE = /* glsl */ `
attribute vec3 iP;attribute vec4 iD,iC;attribute float iS;`;

/**
 * Формите са в build/chair.ts; там е описан и атрибутът `part`.
 * С MARK се рисуват кръгчетата за правостоящи: видими са само докато се избира.
 */
export const SEAT_VERT =
  ROT +
  INSTANCE +
  /* glsl */ `
attribute vec4 part;
uniform float uAct,uHouse,uT;varying vec3 p,n,c;varying float e,o,k;
void main(){
  bool sel=iS>2.5&&iS<3.5,free=iS<.5;float a=abs(iD.y-uAct)<.5?1.:0.;
  vec3 q=position,N=normal;e=0.;k=part.x;
  #ifdef MARK
  o=1.;
  #else
  o=part.y;
  // Вдигната седалка: в затворен сектор винаги, а при избор на място и на заетите. Така се различават и без цвят.
  float up=part.z*(iS>3.5?1.:sel||free?0.:uHouse)*1.42;
  if(up>0.){
    float s=sin(up),t=cos(up);vec2 r=q.yz-vec2(${HINGE[0]},${HINGE[1]});
    q.yz=vec2(${HINGE[0]},${HINGE[1]})+vec2(r.x*t+r.y*s,r.y*t-r.x*s);N.yz=vec2(N.y*t+N.z*s,N.z*t-N.y*s);
    o=mix(o,.35+.65*smoothstep(.4,.8,q.y),up/1.42);
  }
  #endif
  if(sel){q*=1.12;e=.75+.25*sin(uT*5.);}
  #ifdef MARK
  q.xz*=sel?1.:uHouse*a;
  #endif
  n=rot(N,iD.x);p=iP+rot(q,iD.x);
  #ifndef MARK
  // Лист без гръб: огледално на оста на стола е същият лист, обърнат към другата страна.
  if(part.w>.5&&dot(n,cameraPosition-p)<0.){
    q.x=-q.x;p=iP+rot(q,iD.x);n=-n;if(k<.5)o*=.75;
  }
  #endif
  c=iS>3.5?vec3(.13,.12,.15):iS>.5?vec3(.27,.25,.3):iC.rgb*mix(.5,.85,a);
  // По време на събитието столовете са обикновени; цветът на категорията идва с работната светлина.
  c=mix(mix(c,vec3(.2,.2,.23),.8),c,uHouse)*(.94+.12*fract(iD.z*31.7));
  if(sel)c=vec3(1.);
  if(free)e=uHouse*mix(.1,.32,a);
  // Стойката и табелката не са в цвета на категорията.
  if(k>.5){c=k<1.5?vec3(.17,.175,.19):vec3(.72,.71,.68);if(!sel)e=0.;}
  e*=.45+.55*o;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const SEAT_FRAG =
  LIT +
  SURFACE +
  /* glsl */ `
varying vec3 p,n,c;varying float e,o,k;
void main(){
  vec3 N=normalize(n);Surf s=surface(k>.5&&k<1.5?${Mat.Metal}.:${Mat.Plastic}.,c,o,p,N);
  gl_FragColor=vec4(finish(air(shade(s,p,N,normalize(cameraPosition-p))+srgb(c)*e,p)),1.);
}`;
