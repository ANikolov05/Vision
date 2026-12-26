import { HINGE } from '../build/chair';
import { LIT, ROT } from './lit';
import { Mat, SURFACE } from './surface';

/** Състояние за рисуване: 0 свободно, 1 заето, 2 задържано, 3 избрано, 4 затворен сектор, 5 на сцената. */
export const Look = { Free: 0, Taken: 1, Held: 2, Selected: 3, Closed: 4, Performer: 5 } as const;

/** Ширина на таблиците с места: по един тексел на място, ред по ред. */
export const TABLE_W = 128;

/**
 * Всяко място е ред в общи таблици, а рисуваните екземпляри носят само номера му (`iId`, горният байт е за
 * мрежата). Така един списък с номера стига за всички сектори и се сменя евтино, вж. build/seats.ts.
 *
 *   uSeatA: x, y, z, накъде гледа човекът;  uSeatS: състояние, сектор (2 байта), жребий;
 *   uSector, ред 0: цвят и вид (0 седнали на трибуна, 1 прави на трибуна, 2 прави на терена, 3 седнали на терена);
 *   ред 1: накъде гледа столът.
 */
export const SEAT_ROW = /* glsl */ `
attribute uint iId;
uniform highp sampler2D uSeatA,uSector;uniform highp usampler2D uSeatS;
ivec2 seatAt(){int i=int(iId&0xffffffu);return ivec2(i%${TABLE_W},i/${TABLE_W});}
/** Скрит ли е човекът на работна светлина: докато се избира, публиката не закрива нито един сектор. */
float gone(float house,float u){
  float k=clamp((1.-house)*1.5-u*.5,0.,1.);return k*k*(3.-2.*k);
}`;

/**
 * Формите са в build/chair.ts; там е описан и атрибутът `part`.
 * С MARK се рисуват кръгчетата за правостоящи: видими са само докато се избира.
 */
export const SEAT_VERT =
  ROT +
  SEAT_ROW +
  /* glsl */ `
attribute vec4 part;
uniform float uAct,uHouse,uT;varying vec3 p,n,c;varying float e,o,k;
void main(){
  ivec2 at=seatAt();uvec4 S=texelFetch(uSeatS,at,0);vec3 iP=texelFetch(uSeatA,at,0).xyz;
  int sector=int(S.g)+256*int(S.b);vec4 iC=texelFetch(uSector,ivec2(sector,0),0);
  float iS=float(S.r),yaw=texelFetch(uSector,ivec2(sector,1),0).x;
  bool sel=iS>2.5&&iS<3.5,free=iS<.5;float a=abs(float(sector)-uAct)<.5?1.:0.;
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
  n=rot(N,yaw);p=iP+rot(q,yaw);
  #ifndef MARK
  // Лист без гръб: огледално на оста на стола е същият лист, обърнат към другата страна.
  if(part.w>.5&&dot(n,cameraPosition-p)<0.){
    q.x=-q.x;p=iP+rot(q,yaw);n=-n;if(k<.5)o*=.75;
  }
  #endif
  c=iS>3.5?vec3(.13,.12,.15):iS>.5?vec3(.27,.25,.3):iC.rgb*mix(.5,.85,a);
  // По време на събитието столовете са обикновени; цветът на категорията идва с работната светлина.
  c=mix(mix(c,vec3(.2,.2,.23),.8),c,uHouse)*(.94+.12*float(S.a)/255.);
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
