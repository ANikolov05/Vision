import { CARD_HALF, FAR, LOCK_GLOW, LOCKS, NEAR, STRAND, TURN } from './format';

/**
 * Готови функции на GLSL ES 3.00 за хората (без осветление и без uniform-и): всеки шейдър си взима, каквото му трябва.
 * Цветовете са линейни. Примерен шейдър и ред на движенията: tools/people/README.md; проверени са с tools/people/webgl.mjs.
 */

/** Връх на мрежа: движение без скелет. */
export const PEOPLE_MOVE = /* glsl */ `
/** Въртене на p около ос през o; axis е единичен. */
vec3 pplTurn(vec3 p,vec3 o,vec3 axis,float a){
  p-=o;float s=sin(a),c=cos(a);
  return o+p*c+cross(axis,p)*s+axis*dot(axis,p)*(1.-c);
}
`;

/** Фрагмент на мрежа, и за трите подробности. */
export const PEOPLE_SURFACE = /* glsl */ `
/** Нормала с релефа от текстурата. p и n са в едно пространство; xy = people-shade.rb. */
vec3 pplNormal(vec3 n,vec3 p,vec2 uv,vec2 xy){
  vec3 px=dFdx(p),py=dFdy(p);vec2 ux=dFdx(uv),uy=dFdy(uv);
  vec3 t=(px*uy.y-py*ux.y)*sign(ux.x*uy.y-uy.x*ux.y);
  t-=n*dot(t,n);t*=inversesqrt(max(dot(t,t),1e-20));
  xy=xy*2.-1.;
  return normalize(t*xy.x+cross(n,t)*xy.y+n*sqrt(max(1.-dot(xy,xy),.05)));
}
/** a, b: първи и втори цвят на областта; hair: косата на човека; shade.g и mask от двете текстури. */
vec3 pplColour(int region,vec3 a,vec3 b,vec3 hair,float shade,vec3 mask){
  if(region==0){a*=mix(vec3(1.),vec3(.62,.30,.27),mask.g);b=hair;}
  a=mix(a,vec3(.72,.70,.67),mask.b);
  return mix(a,b,mask.r)*shade*2.;
}
/** Засенчване от position.w (0..1). */
float pplSky(float w){return mix(.35,1.,w);}

float pplHash(float x,float y){return fract(sin(x*12.9898+y*78.233)*43758.5453);}
/** Шум с период n по x. */
float pplLine(vec2 p,float n){
  vec2 i=floor(p),f=p-i;f=f*f*(3.-2.*f);float a=mod(i.x,n),b=mod(i.x+1.,n);
  return mix(mix(pplHash(a,i.y),pplHash(b,i.y),f.x),mix(pplHash(a,i.y+1.),pplHash(b,i.y+1.),f.x),f.y)-.5;
}
/** Множител за цвета на косата; h = tag.yz / 255. Сам изчезва, щом космите станат по-тънки от пиксел. */
float pplStrands(vec2 h){
  float x=h.x*${TURN.toFixed(2)},w=fwidth(x),y=h.y*${STRAND.toFixed(2)};
  // Кичурите се събират и разделят по пътя си, затова редът леко криволичи.
  x+=.0016*sin(y*55.+x*40.);
  float s=.3*pplLine(vec2(x*150.,y*5.),150.)*clamp(1.6-w*225.,0.,1.)
         +.65*pplLine(vec2(x*310.,y*6.+9.),310.)*clamp(1.6-w*465.,0.,1.)
         +.8*pplLine(vec2(x*610.,y*7.+17.),610.)*clamp(1.6-w*915.,0.,1.)
         +.8*pplLine(vec2(x*1150.,y*9.+31.),1150.)*clamp(1.6-w*1725.,0.,1.);
  return 1.+s*.8*step(.001,h.y);
}
/** Прошарена коса: отделни бели косми между другите, а отдалеч - по-светъл тон. h = tag.yz / 255, grey = дял, 0..1. */
vec3 pplGrey(vec3 c,vec2 h,float grey){
  if(grey<=0.)return c;
  float x=h.x*${TURN.toFixed(2)},w=fwidth(x),k=clamp(1.6-w*1200.,0.,1.);
  return mix(c,vec3(.36,.35,.33),mix(grey*.4,.5*smoothstep(.36-grey*.5,.46-grey*.5,pplLine(vec2(x*800.,h.y*3.+5.),800.)),k));
}
/** Рехави косми по кожата: r е people-mask.r, uv са от атласа. Вика се преди pplColour, само за region == 0. */
float pplStubble(float r,vec2 uv){
  vec2 q=mat2(.8,-.6,.6,.8)*uv*10400.;float w=max(fwidth(q.x),fwidth(q.y)),k=clamp(1.5-w*.8,0.,1.);
  if(k*r<=0.)return r;
  vec2 i=floor(q),f=q-i;f=f*f*(3.-2.*f);
  float s=mix(mix(pplHash(i.x,i.y),pplHash(i.x+1.,i.y),f.x),mix(pplHash(i.x,i.y+1.),pplHash(i.x+1.,i.y+1.),f.x),f.y)-.5;
  return clamp(r+s*k*1.5*r*(1.-r),0.,1.);
}
`;

/** Връх на кичур (Cards): лентата се разтваря към камерата. */
export const PEOPLE_LOCK = /* glsl */ `
/**
 * Връща какво да се добави към p. n = normal.xyz, t = flow.xyz, side = normal.w, v = от p към камерата; всички в едно пространство.
 * wide: множител за ширината (1 близо, около 1.5 за средната подробност); различен за всеки човек, дава по-гладка или по-буйна коса. N: нормала за осветлението, закръглена през кичура.
 */
vec3 pplLock(vec3 n,vec3 t,float side,vec3 v,float wide,out vec3 N){
  v=normalize(v);
  vec3 s=cross(t,v);float l=length(s);
  s=normalize(s+cross(t,n)*max(.35-l,0.));
  N=normalize(n+s*(.3*sign(side)));
  // По силуета лентата гледа камерата с цялата си ширина и би направила ореол.
  // На по-грубата подробност косата отдолу е друга: кичурът се вдига, за да не потъне в нея.
  return n*(.007*max(wide-1.,0.))+s*(side*${CARD_HALF.toFixed(3)}*wide*mix(.5,1.,abs(dot(n,v))));
}
`;

/** Косата във фрагмента: покритие и цвят на кичур, посока на косъма, отблясък. */
export const PEOPLE_HAIR = /* glsl */ `
/**
 * Покритие за alphaToCoverage: под .15 се отхвърля. a = people-mask.r, uv и size са на атласа. Отблизо космите са остри, а щом станат
 * по-тънки от пиксел, лентата става полупрозрачна през MSAA, вместо да се вижда като листо.
 */
float pplLockAlpha(float a,vec2 uv,float size){
  vec2 x=dFdx(uv)*size,y=dFdy(uv)*size;float l=clamp(.5*log2(max(max(dot(x,x),dot(y,y)),1.))-.3,0.,1.);
  return clamp(mix((a-.45)/max(fwidth(a),.08)+.5,a*1.15,l),0.,1.);
}
/**
 * Цвят на кичур: hair линеен, shade = people-shade.g, h = tag.yz / 255 (светлина на косата отдолу, корен -> връх), grey = дял,
 * както в pplGrey. Коренът е в сянката на косата над него.
 */
vec3 pplLockColour(vec3 hair,float shade,vec2 h,float grey){
  return mix(hair,vec3(.36,.35,.33),grey*.4)*(h.x*${LOCK_GLOW.toFixed(1)}*shade*2.2*mix(.88,1.03,smoothstep(0.,.35,h.y)));
}
/** Същото с отделни косми през кичура (uv от атласа): тях WebP ги размива. j: -1..1 на косъм, за pplShine. */
vec3 pplLockColour(vec3 hair,float shade,vec2 h,float grey,vec2 uv,out float j){
  vec2 q=(uv*${NEAR.size.toFixed(1)}-vec2(${LOCKS.x.toFixed(1)},${LOCKS.y.toFixed(1)}))/${(LOCKS.size / LOCKS.cols).toFixed(1)};float x=fract(q.x)-.5,c=floor(q.x)*37.,w=fwidth(x);
  // Космите се събират към върха.
  x/=1.-.4*h.y*h.y;
  float a=pplLine(vec2(x*9.+c+20.,h.y*2.),1e4)*clamp(1.6-w*13.,0.,1.),b=pplLine(vec2(x*24.+c+50.,h.y*3.+7.),1e4),k=clamp(1.6-w*36.,0.,1.);
  j=2.*(.6*a+.8*b*k);
  vec3 g=mix(hair,vec3(.36,.35,.33),grey<=0.?0.:mix(grey*.4,.6*smoothstep(.36-grey*.5,.46-grey*.5,b),k));
  return pplLockColour(g,shade,h,0.)*(1.+.42*j);
}
/** Посоката на косъма по самата коса: h = tag.yz / 255, p и n в едно пространство. Без координати (далечната подробност) - надолу. */
vec3 pplFlow(vec2 h,vec3 p,vec3 n){
  vec3 d=vec3(0.,-1.,0.),px=dFdx(p),py=dFdy(p);vec2 hx=dFdx(h),hy=dFdy(h);
  vec3 t=(py*hx.x-px*hy.x)*sign(hx.x*hy.y-hy.x*hx.y);float l=dot(t,t);
  t=h.y>.002&&l>0.?t*inversesqrt(l)+d*.35:d;
  return normalize(t-n*dot(t,n)+vec3(0.,0.,1e-4));
}
/**
 * Отблясък по косата от една посока l: x е тесният, почти бял, изместен към корена; y широкият, с цвета на косата, към върха.
 * Косата е тъмна и лъскавото по нея е малко: силите са включени, резултатът се умножава само по светлината:
 *   vec2 k = pplShine(t, n, v, l); цвят += светлина * ao * (k.x + k.y * hair);
 * jitter: -1..1 на косъм (от pplStrands или жребия), накъсва лентата.
 */
vec2 pplShine(vec3 t,vec3 n,vec3 v,vec3 l,float jitter){
  vec3 h=normalize(l+v);float s=.07*jitter,a=dot(normalize(t+n*(.12+s)),h),b=dot(normalize(t-n*(.20-s)),h);
  float lit=smoothstep(-.15,.45,dot(n,l));
  return vec2(.014*exp2(-a*a*130.),.55*exp2(-b*b*22.))*lit;
}
`;

/** Връх на далечна фигура. */
export const PEOPLE_FAR = /* glsl */ `
/**
 * Всичко е в координатите на човека. col: колона; c: от центъра на фигурата към камерата; q: ъгъл на плоскостта, -1..1;
 * centre, height: People.far[col]. Връща мястото, uv и осите right, up, back за нормалата от people-far-shade.
 */
vec3 pplCard(float col,vec3 c,vec2 q,vec3 centre,float height,out vec2 uv,out mat3 basis){
  float d=mod(floor(atan(c.x,c.z)*${(FAR.views / (2 * Math.PI)).toFixed(6)}+.5),${FAR.views}.),flat_=length(c.xz);
  float e=step(.306*flat_,c.y),a=e*${((FAR.elevations[1] * Math.PI) / 180).toFixed(4)};
  vec3 h=vec3(c.x,0.,c.z)/max(flat_,1e-4),r=vec3(h.z,0.,-h.x),u=vec3(0.,cos(a),0.)-h*sin(a);
  basis=mat3(r,u,h*cos(a)+vec3(0.,sin(a),0.));
  uv=(vec2(col,d+${FAR.views}.*e)+vec2(q.x*.5+.5,.5-q.y*.5))*vec2(${(FAR.cellW / FAR.size).toFixed(6)},${(FAR.cellH / FAR.size).toFixed(6)});
  return centre+r*(q.x*height*${(FAR.aspect / 2).toFixed(4)})+u*(q.y*height*.5);
}
`;

/** Фрагмент на далечна фигура: w = people-far, s = people-far-shade. Отхвърлянето по w.a е на викащия. */
export const PEOPLE_FAR_COLOUR = /* glsl */ `
vec3 pplFarColour(vec4 w,float shade,vec3 skin,vec3 hair,vec3 top,vec3 bottom){
  return (w.r*skin+w.g*hair+w.b*top+max(1.-w.r-w.g-w.b,0.)*bottom)*shade*2.;
}
vec3 pplFarNormal(mat3 basis,vec2 xy){xy=xy*2.-1.;return normalize(basis*vec3(xy,sqrt(max(1.-dot(xy,xy),.05))));}
`;
