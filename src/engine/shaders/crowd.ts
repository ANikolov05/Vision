import { FAR, NEAR, REGION } from '../people/format';
import { PEOPLE_HAIR, PEOPLE_LOCK, PEOPLE_SURFACE } from '../people/shader';
import { LIT, ROT } from './lit';
import { SEAT_ROW } from './seat';

/** Редове в таблицата `uWho`: 0 е за колоните на далечния атлас, следващите за точките на въртене на всяка мрежа. */
export const WHO = { far: 0, neck: 1, hip: 2, left: 3, right: 4, rows: 5 } as const;

/**
 * Зрителите. Кой седи на място и с какви цветове е в таблицата uSeatB (вж. build/cast.ts), по 5-6-5 бита на цвят:
 *   x: кожа, коса;  y: горна дреха, панталон;  z: втори цвят, тениска;  w: обувки, жребий, огледало, колона.
 * Мрежите и атласите са описани в people/format.ts, а смятането в tools/people/README.md.
 */
const PERSON =
  ROT +
  SEAT_ROW +
  /* glsl */ `
uniform highp usampler2D uSeatB;uniform highp sampler2D uWho;
uniform float uT,uHouse,uSport,uBounce,uShow;
vec3 lin(uint v){vec3 c=vec3(float((v>>11)&31u)/31.,float((v>>5)&63u)/63.,float(v&31u)/31.);return c*(c*(c*.305306+.682171)+.012523);}
/** Появяват се един по един, като че ли сядат. */
float shown(float u){return smoothstep(0.,.35,uShow*1.35-u);}`;

/**
 * Близък човек. Движи се без кости: вдишване, люлеене, глава, ръце около точките от uWho.
 * iN: преместване и ръст. С PLAIN е без текстура: предметите в ръцете. С LOCKS са кичурите.
 */
export const PEOPLE_VERT =
  PERSON +
  PEOPLE_LOCK +
  /* glsl */ `
attribute vec4 pos,nor,tag,move,iN;
#ifdef LOCKS
attribute vec4 flow;varying vec3 T;
#endif
uniform float uStep;uniform vec4 uFocus;
varying vec3 p,n;varying vec4 t;varying vec2 o;flat varying vec3 A,B;flat varying float r,grey;
vec3 spinX(vec3 q,vec3 c,float a){float s=sin(a),k=cos(a);q-=c;return c+vec3(q.x,q.y*k-q.z*s,q.y*s+q.z*k);}
vec3 spinZ(vec3 q,vec3 c,float a){float s=sin(a),k=cos(a);q-=c;return c+vec3(q.x*k-q.y*s,q.x*s+q.y*k,q.z);}
vec3 spinY(vec3 q,vec3 c,float a){return c+rot(q-c,a);}
void main(){
  ivec2 at=seatAt();vec4 seat=texelFetch(uSeatA,at,0);uvec4 S=texelFetch(uSeatS,at,0),C=texelFetch(uSeatB,at,0);
  int m=int(iId>>24u);
  vec4 neck=texelFetch(uWho,ivec2(m,${WHO.neck}),0),hip=texelFetch(uWho,ivec2(m,${WHO.hip}),0);
  vec4 left=texelFetch(uWho,ivec2(m,${WHO.left}),0);
  vec3 L=left.xyz,R=texelFetch(uWho,ivec2(m,${WHO.right}),0).xyz;
  float u=float(S.a)/255.,ph=u*71.,pose=neck.w,stand=hip.w,calm=mix(1.,.35,uSport);
  bool act=S.r==5u;
  vec3 q=pos.xyz*uStep,N=nor.xyz;
  // Вдишване: гърдите леко напред и нагоре.
  q+=vec3(0.,.003,.004)*move.y*sin(uT*1.4+ph);
  float beat=sin(uT*3.9+u*4.);
  if(pose==1.){
    // Пляскат на пориви; в спорта по-рядко.
    float a=(.5+.5*sin(uT*(9.+3.*u)+ph))*smoothstep(mix(-.3,.5,uSport),mix(0.,.8,uSport),sin(uT*.5+ph*3.));
    q=spinY(q,L,.16*a*move.z);q=spinY(q,R,-.16*a*move.w);
  }else if(pose==2.){
    float a=.13*sin(uT*2.1+ph);q=spinZ(q,L,a*move.z);q=spinZ(q,R,a*move.w);
  }else if(pose==3.)q=spinX(q,R,.03*sin(uT*.9+ph)*max(move.w,move.z));
  else if(pose==5.)q=spinX(q,R,.06*sin(uT*7.8)*move.w);
  else if(pose==6.){q=spinX(q,L,.035*sin(uT*7.8)*move.z);q=spinX(q,R,.035*sin(uT*3.9)*move.w);}
  else if(pose==7.){q=spinX(q,L,.13*sin(uT*7.8)*move.z);q=spinX(q,R,.13*sin(uT*3.9+1.)*move.w);}
  // Главата търси центъра, а от време на време и съседа.
  float want=0.;
  if(!act){
    vec2 to=uFocus.xy+uFocus.zw*sin(uT*.45)-seat.xz;
    want=atan(to.x,to.y)-seat.w;want=mod(want+3.14159,6.28319)-3.14159;
    want+=.5*smoothstep(.86,.97,sin(uT*.23+ph*5.))*sin(ph*9.);
  }else want=.3*sin(uT*.5+ph);
  float yaw=clamp(want,-.42,.42)*move.x;
  q=spinX(q,neck.xyz,(.05*sin(uT*.31+ph*2.)+(act?.06:.04*calm)*beat)*move.x);
  q=spinY(q,neck.xyz,yaw);N=rot(N,yaw);
  q=spinZ(q,hip.xyz,(act?.05:mix(.022,.04,stand))*calm*sin(uT*1.95+ph)*move.y);
  q=spinX(q,hip.xyz,.02*calm*sin(uT*.7+ph*4.)*move.y);
  q.y+=max(beat,0.)*uBounce*(act?.5:stand*.6+.12)*step(.3,u);
  float k=iN.w*(act?uShow:shown(u)*gone(uHouse,u));
  p=seat.xyz+iN.xyz+rot(q*k,seat.w);n=rot(N,seat.w);t=vec4(uv,tag.yz/255.);r=tag.x;
  // Прошарени са само някои от по-възрастните.
  grey=left.w*step(.4,fract(u*23.));
#ifdef LOCKS
  T=rot(rot(flow.xyz,yaw),seat.w);
  vec3 up;p+=pplLock(n,T,nor.w,cameraPosition-p,1.+.25*fract(u*31.),up)*k;n=up;
#endif
  // Долу хората се засенчват един друг.
  o=vec2(mix(.35,1.,pos.w/255.)*(act?1.:mix(.4,1.,smoothstep(.25,mix(.95,1.2,stand),q.y))),0.);
  vec3 hair=lin(C.x);
  A=lin(C.x>>16);B=hair;
  if(r>.5){A=hair;B=hair*1.7;o.y=.2;}else o.y=.18;
  if(r>1.5){A=lin(C.y>>16);B=lin(C.z>>16);o.y=.06;}
  if(r>2.5){A=lin(C.y);B=A*1.5;}
  if(r>3.5){A=lin(C.w>>16);B=vec3(.55);}
  if(r>4.5){A=lin(C.z);B=A*.7;}
  if(r>5.5){A=vec3(.012);B=A;}
  if(r>6.5){A=act?vec3(.8):mix(vec3(.2,.35,.75),vec3(.75,.55,.45),fract(u*13.));B=A;}
  if(r>7.5){A=lin(C.z>>16);B=A;}
  if(r>8.5){A=vec3(.6,.5,.3);B=A;}
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;

/** Отблясъкът на главната светлина по косата. T: посоката на косъма, j: -1..1 на косъм. */
const SHEEN = /* glsl */ `
vec3 sheen(vec3 p,vec3 T,vec3 n,vec3 v,vec3 hair,float j){
  vec3 L,C;
  if(uSport<.5){L=uLight-p;float d2=dot(L,L);L*=inversesqrt(d2);C=mix(uWash,uWashB,smoothstep(-1.,1.,dot(p-uLight,uAcross)))*(620./(420.+d2));}
  else{
    L=vec3(uRig.x-p.x,uRig.z-p.y,uRig.y-p.z);float d2=dot(L,L),a=4.*uArea.z*uArea.w*uRig.w*uRig.w;L*=inversesqrt(d2);
    C=uRigC*(uRigCell.z*uRigCell.w*4./(uRigCell.x*uRigCell.y)*max(L.y,0.)*a/(3.1416*d2+a));
  }
  C=mix(C,vec3(.82,.8,.76),uHouse);L=normalize(mix(L,uKey,uHouse));
  vec2 k=pplShine(T,n,v,L,j);return C*(k.x+k.y*hair);
}`;

export const PEOPLE_FRAG =
  LIT +
  PEOPLE_SURFACE +
  PEOPLE_HAIR +
  SHEEN +
  /* glsl */ `
uniform sampler2D uShade,uMask;
varying vec3 p,n;varying vec4 t;varying vec2 o;flat varying vec3 A,B;flat varying float r,grey;
#ifdef LOCKS
varying vec3 T;
#endif
void main(){
  vec3 N=normalize(n),v=normalize(cameraPosition-p),c=A;float ao=o.x,rough=.86,wet=0.,j=0.;
#ifdef LOCKS
  float a=pplLockAlpha(texture2D(uMask,t.xy).r,t.xy,float(textureSize(uMask,0).x));
#if TIER>1
  if(a<.15)discard;
#else
  if(a<.5)discard;
#endif
  float lit=texture2D(uShade,t.xy).g;
#if TIER>1
  c=pplLockColour(A,lit,t.zw,grey,t.xy,j);
#else
  c=pplLockColour(A,lit,t.zw,grey);
#endif
#else
  const float a=1.;
#ifndef PLAIN
  // Под ниво ${NEAR.maxLevel} съседните парчета от развивката се смесват, затова производните се ограничават.
  vec2 ux=dFdx(t.xy),uy=dFdy(t.xy);float far=sqrt(max(dot(ux,ux),dot(uy,uy)))*float(textureSize(uShade,0).x)/${2 ** NEAR.maxLevel}.;
  vec2 gx=ux/max(far,1.),gy=uy/max(far,1.);
  vec3 s=textureGrad(uShade,t.xy,gx,gy).rgb,m=textureGrad(uMask,t.xy,gx,gy).rgb;
#if TIER>1
  N=pplNormal(N,p,t.xy,s.rb);
#endif
#if TIER>2
  if(r<.5)m.r=pplStubble(m.r,t.xy);
#endif
  c=pplColour(int(r+.5),A,B,B,s.g,m);wet=m.b;
#if TIER>1
  if(r>.5&&r<1.5){j=pplStrands(t.zw);c=pplGrey(c*j,t.zw,grey);j=j*2.-2.;}
#endif
#endif
#endif
  bool screen=r>${REGION.screen - 0.5}&&r<${REGION.screen + 0.5};
  if(r<.5)rough=mix(.52,.2,wet);else if(r<1.5)rough=.8;else if(r>8.5)rough=.3;else if(r>5.5)rough=.35;else if(r>3.5&&r<4.5)rough=.6;
  vec3 light=shade(Surf(c,rough,r>8.5?1.:r>.5&&r<1.5?.4:0.,ao,o.y),p,N,v);
#if TIER>1&&!defined(PLAIN)
  if(r>.5&&r<1.5){
#ifdef LOCKS
    vec3 along=normalize(T);
#else
    vec3 along=pplFlow(t.zw,p,N);
#endif
    light+=sheen(p,along,N,v,A,j)*ao;
    // Светлината минава през много косми и взима от цвета им: иначе черната коса става лилава.
    light*=mix(vec3(1.),A/(max(A.r,max(A.g,A.b))+.004),.45);
  }
#endif
  if(screen)light=light*.2+A*1.3*(1.-uHouse);
  gl_FragColor=vec4(finish(air(light,p)),a);
}`;

const TILT = (FAR.elevations[1] * Math.PI) / 180;

/**
 * Далечен човек: един правоъгълник към камерата със снимка от най-близката от 8-те посоки и двете височини.
 * Клетките и осите са описани при FAR в people/format.ts.
 */
export const FAR_VERT =
  PERSON +
  /* glsl */ `
varying vec3 p,sk,ha,to,bo,R,U,V;varying vec2 q;flat varying vec4 cell;varying float o;
void main(){
  ivec2 at=seatAt();vec4 seat=texelFetch(uSeatA,at,0);uvec4 S=texelFetch(uSeatS,at,0),C=texelFetch(uSeatB,at,0);
  float u=float(S.a)/255.,j=float((C.w>>9)&127u)/127.;
  int col=int(C.w&255u);vec4 w=texelFetch(uWho,ivec2(col,${WHO.far}),0);
  float k=(1.+(fract(u*17.3)-.5)*mix(.06,.09,w.w))*shown(u)*(S.r==5u?1.:gone(uHouse,u));
  vec3 mid=seat.xyz+vec3(0.,w.y*k,0.)+rot(vec3(0.,0.,w.z*k),seat.w);
  vec3 d=cameraPosition-mid;float flatD=max(length(d.xz),1e-3);
  V=vec3(d.x/flatD,0.,d.z/flatD);R=vec3(V.z,0.,-V.x);U=vec3(0.,1.,0.);
  // Огледален ли е човекът, решава жребият: така всяка снимка дава двама различни.
  bool back=(C.w&256u)!=0u;
  float turn=atan(d.x,d.z)-seat.w;if(back)turn=-turn;
  float view=mod(floor(turn/.785398+.5),8.),high=step(tan(${(TILT / 2).toFixed(4)}),d.y/flatD);
  if(high>.5){U=${Math.cos(TILT).toFixed(5)}*vec3(0.,1.,0.)-${Math.sin(TILT).toFixed(5)}*V;V=normalize(cross(R,U));}
  vec2 c=position.xy;
  q=vec2(back?.5-c.x:.5+c.x,.5-c.y);
  cell=vec4(vec2(float(col),view+8.*high),back?-1.:1.,0.);
  float h=w.x*k,y=w.y*k+c.y*h;
  p=mid+R*(c.x*h*${FAR.aspect})+U*(c.y*h);
  float calm=mix(1.,.25,uSport),lean=max(y-.55,0.);
  p+=R*(.035*calm*sin(uT*1.95+u*71.)*lean);
  p.y+=max(sin(uT*3.9+u*4.),0.)*uBounce*calm*(w.w*.6+.12)*step(.3,u);
  // Долу редовете се засенчват един друг.
  o=mix(.3,1.,smoothstep(mix(.4,.55,w.w),mix(1.,1.45,w.w),y))*(.86+.28*j);
  sk=lin(C.x>>16);ha=lin(C.x);to=lin(C.y>>16);bo=lin(C.y);
  // Плоскостта минава през средата на човека, а коленете са пред ръба на седалката.
  float bias=.3*max(dot(normalize(d.xz),vec2(sin(seat.w),cos(seat.w))),0.)*(1.-w.w);
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
  vec4 z=projectionMatrix*viewMatrix*vec4(p+normalize(d)*bias,1.);
  gl_Position.z=z.z/z.w*gl_Position.w;
  if(k<=.001||(S.r>2u&&S.r!=5u))gl_Position=vec4(2.,2.,2.,1.);
}`;

export const FAR_FRAG =
  LIT +
  /* glsl */ `
uniform sampler2D uFar,uFarShade;
varying vec3 p,sk,ha,to,bo,R,U,V;varying vec2 q;flat varying vec4 cell;varying float o;
void main(){
  vec2 size=vec2(textureSize(uFar,0)),px=size/${FAR.size}.*vec2(${FAR.cellW}.,${FAR.cellH}.);
  vec2 dx=dFdx(q)*px,dy=dFdy(q)*px;
  // Нивото се смята тук, за да се прибере краят на клетката с половин негов пиксел и съседната да не се размаже в нея.
  float l=clamp(.5*log2(max(max(dot(dx,dx),dot(dy,dy)),1e-6))-.35,0.,4.);
  vec2 e=exp2(ceil(l))*.5/px;
  vec2 at=(cell.xy+clamp(q,e,1.-e))*px/size;
  vec4 w=textureLod(uFar,at,l);
  // Средното покритие на дребните нива е по-ниско; с по-нисък праг хората не изтъняват с разстоянието.
  float cut=mix(.5,.3,clamp(l/3.,0.,1.)),a=(w.a-cut)/max(fwidth(w.a),.02)+.5;
  if(a<.25)discard;
  vec3 s=textureLod(uFarShade,at,max(l-log2(size.x/float(textureSize(uFarShade,0).x)),0.)).rgb;
  vec3 c=(w.r*sk+w.g*ha+w.b*to+max(0.,1.-w.r-w.g-w.b)*bo)*s.g*2.;
  vec2 m=s.rb*2.-1.;m.x*=cell.z;
  vec3 N=normalize(R*m.x+U*m.y+V*sqrt(max(1.-dot(m,m),.05)));
  Surf f=Surf(c,.85,0.,min(o,1.),.06+.13*(w.r+w.g));
  gl_FragColor=vec4(finish(air(shade(f,p,N,normalize(cameraPosition-p))*max(o,1.),p)),min(a,1.));
}`;
