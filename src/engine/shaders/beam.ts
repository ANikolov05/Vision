import { DISSOLVE, LIT } from './lit';
import { FINISH } from './tone';

/** Подвижни лъчи: първите `HUNG` висят по фермите, останалите са на пода зад музикантите. */
export const HUNG = 12;
export const BEAMS = 20;

/** iF: място, номер на лъча (-1 за неподвижна глава). iA: посока на неподвижната, 1 на пода или -1 окачена. */
const HEAD = /* glsl */ `
attribute vec4 iF,iA;attribute vec3 iFC;uniform vec3 uAim[${BEAMS}];
vec3 aim(){return iF.w<-.5?iA.xyz:uAim[int(iF.w+.5)];}`;

/**
 * Лъч в дима: една плоскост по оста му, обърната към камерата. Яркостта напречно е камбана, а не
 * стена на конус, затова краят е мек, и расте, когато се гледа по дължината. Едни и същи посоки
 * осветяват и публиката (core/Lights.ts).
 */
export const BEAM_VERT =
  HEAD +
  /* glsl */ `
uniform vec4 uBeam;uniform float uT;
varying vec3 w,vC;varying vec2 q;varying float k;
void main(){
  vec3 D=aim();float t=(position.y+.5)*uBeam.x;q=vec2(position.x*2.,t);
  vec3 P=iF.xyz+D*(t+.22),V=cameraPosition-P;float l=length(V);
  vec3 S=cross(D,V/l);float s=length(S);S=s>1e-3?S/s:vec3(1.,0.,0.);
  float r=.09+t*.024;
  w=P+S*q.x*r*2.6;
  // Подовите глави се палят и гаснат плавно, висящите светят постоянно, защото публиката е осветена от тях.
  float on=iF.w<${HUNG}.-.5?1.:.35+.65*smoothstep(-.5,.7,sin(uT*.45+iF.w*2.1+1.2));
  k=on*uBeam.z*min(1./max(s,.05),3.5)*smoothstep(.5,7.,l)/(1.+t*.07);
  vC=iFC;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);
}`;
export const BEAM_FRAG =
  FINISH +
  /* glsl */ `
uniform float uHouse,uT;uniform vec4 uBeam;varying vec3 w,vC;varying vec2 q;varying float k;
#if TIER>1
uniform sampler2D uDetail;
#endif
void main(){
  float f=q.y/uBeam.x,x=q.x*q.x;
  float a=(exp(-x*5.)-.0067)*(1.-f)*(1.-f*.4)*k;
  // Мекият край при пода и покрива: иначе плоскостта ги реже с права линия.
  a*=smoothstep(-.1,2.2,w.y)*(1.-smoothstep(uBeam.y-5.,uBeam.y-1.,w.y));
#if TIER>1
  a*=.62+.76*texture2D(uDetail,vec2(w.x+w.z*.6-uT*.25,w.y*1.3+uT*.12)*.021).g;
#endif
  vec3 c=mix(vC,vec3(1.),.35*exp(-x*22.)*exp(-q.y*.16));
#ifdef HDR
  // В линейния буфер слабото се губи повече, отколкото при събиране направо на екрана.
  a*=1.45;
#endif
  gl_FragColor=vec4(spill(c*a*.42*(1.-uHouse)),1.);
}`;

/** Тялото на главата: основата виси или стои, вилката се върти, главата сочи по лъча. */
export const FIXTURE_VERT =
  HEAD +
  /* glsl */ `
attribute float piece;varying vec3 p,n,c,d;varying float lens;
void main(){
  vec3 D=aim();float up=iA.w;
  // Главата е направена да гледа надолу; за подовата всичко се завърта на 180 градуса.
  vec2 h=D.xz;float hl=length(h);h=hl>1e-3?h/hl:vec2(0.,1.);
  vec3 Z=vec3(h.x,0.,h.y),Y=vec3(0.,-up,0.),X=cross(Y,Z);
  mat3 m=mat3(X,Y,Z);
  if(piece<.5)m=mat3(vec3(-up,0.,0.),Y,vec3(0.,0.,1.));
  if(piece>1.5){vec3 y=-D;m=mat3(X,y,cross(X,y));}
  p=iF.xyz+m*position*1.2;n=m*normal;c=iFC;d=D;lens=step(2.5,piece);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const FIXTURE_FRAG =
  LIT +
  DISSOLVE +
  /* glsl */ `
varying vec3 p,n,c,d;varying float lens;
void main(){
  dissolve();
  vec3 v=normalize(cameraPosition-p),N=normalize(n);
  vec3 o=shade(Surf(vec3(.05),.42,0.,1.,0.),p,N,v);
  if(lens>.5){float k=max(dot(v,d),0.);k*=k;o+=mix(srgb(c),vec3(1.),.3+.5*k*k)*(.5+9.*k*k);}
  gl_FragColor=vec4(finish(air(o,p)),1.);
}`;

/** Блясъкът на лещата: расте рязко, когато главата погледне към камерата. */
export const FLARE_VERT =
  HEAD +
  /* glsl */ `
uniform float uPx;varying vec2 v;varying vec3 vC;varying float k;
void main(){
  vec3 D=aim(),P=iF.xyz+D*.24,V=normalize(cameraPosition-P);
  float a=max(dot(D,V),0.),b=a*a;b*=b;float e=pow(a,70.);
  v=position.xy*2.;vC=iFC;k=(iF.w<-.5?.35:1.)*(.08+.4*b+1.1*e);
  vec4 m=viewMatrix*vec4(P+V*.4,1.);
  // Отдалеч остава поне няколко пиксела.
  float s=max(.5+1.4*b+4.5*e,-m.z*6./uPx);
  m.xy+=position.xy*s;gl_Position=projectionMatrix*m;
}`;
export const FLARE_FRAG =
  FINISH +
  /* glsl */ `
uniform float uHouse;varying vec2 v;varying vec3 vC;varying float k;
void main(){
  float r=dot(v,v);if(r>1.)discard;
  float g=1.-sqrt(r),core=exp(-r*42.),ray=exp(-abs(v.y)*26.)*g*g;
  gl_FragColor=vec4(spill((mix(vC,vec3(1.),core)*(core*1.3+ray*.4)+vC*g*g*g*.45)*k*(1.-uHouse)),1.);
}`;

/** Димът над сцената: петно, обърнато към камерата. */
export const HAZE_VERT = /* glsl */ `
uniform vec3 uHazeAt;uniform vec2 uHazeSize;varying vec2 v;
void main(){v=position.xy;vec4 m=viewMatrix*vec4(uHazeAt,1.);m.xy+=position.xy*uHazeSize;gl_Position=projectionMatrix*m;}`;
export const HAZE_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT,uHouse;uniform vec3 uHazeC;varying vec2 v;
#if TIER>1
uniform sampler2D uDetail;
#endif
void main(){
  float r=length(v)*2.,a=max(1.-r,0.);a*=a*(.55+.45*a);
#if TIER>1
  a*=.55+.9*texture2D(uDetail,v*vec2(.32,.22)+vec2(uT*.004,-uT*.002)).g;
#endif
  gl_FragColor=vec4(spill(mix(uHazeC,vec3(1.),.1)*a*.34*(1.-uHouse)),1.);
}`;
