import { FINISH } from './tone';

/** Точки по всеки път в таблицата за колите. */
export const PATH_POINTS = 128;

/**
 * Истинската околност привечер: снимката е дневна и дава само цвета на нещата, светлината е тукашна.
 * Всичко е в местните метри на залата. `uSunset` сочи към запад по земята.
 */
const CITY =
  FINISH +
  /* glsl */ `
uniform sampler2D uNearMap,uFarMap,uLightMap;
uniform vec4 uNearAt,uFarAt;uniform vec3 uTurn;uniform vec2 uCityAt,uSunset;uniform vec4 uHall;uniform float uShown,uPhoto;
uniform sampler2D uDetail;
const vec3 LAMP=vec3(1.,.6,.3)*1.25;
/** Снимката, линейно. Близката се прелива в далечната, без да се вижда ръб. */
vec3 photo(vec2 q){
  q-=uCityAt;vec2 e=vec2(q.x*uTurn.x+q.y*uTurn.y,q.x*uTurn.y-q.y*uTurn.x);
  vec2 a=vec2(e.x-uNearAt.x,uNearAt.y-e.y)/uNearAt.z,b=vec2(e.x-uFarAt.x,uFarAt.y-e.y)/uFarAt.z;
  vec2 m=min(a,1.-a);float k=smoothstep(.0,.09,min(m.x,m.y));
  vec3 c=mix(texture2D(uFarMap,b).rgb,texture2D(uNearMap,a).rgb,k);
  // Докато снимката дойде, земята е еднообразна.
  c=srgb(mix(vec3(.42,.41,.37),c,uPhoto));
  // Дневното слънце топли снимката; привечер цветовете са по-студени и приглушени.
  return max(mix(vec3(dot(c,vec3(.25,.65,.1))),c,1.12),0.)*vec3(.95,1.02,1.08);
}
/** x: лампи по земята, y: колко е открито, z: улично платно. */
vec3 lamps(vec2 q){
  vec2 t=(q-uCityAt)/(2.*uTurn.z)+.5,m=min(t,1.-t);
  vec3 l=texture2D(uLightMap,t).rgb;float k=smoothstep(0.,.06,min(m.x,m.y));
  return mix(vec3(0.,1.,0.),vec3(l.r*l.r*1.6*k,mix(1.,l.g,k),l.b*k),uShown);
}
/** Небето: топла ивица на запад, синьо нагоре. */
vec3 sky(vec3 d){
  float w=dot(d.xz,uSunset)/(length(d.xz)+1e-4),h=clamp(d.y,0.,1.);
  vec3 low=mix(vec3(.050,.066,.112),vec3(.27,.135,.105),smoothstep(-.2,1.,w)*.75);
  return mix(low,vec3(.016,.026,.062),1.-exp(-h*5.));
}
/** Светлина върху повърхност с нормала n. */
vec3 evening(vec3 n){
  float w=max(dot(n.xz,uSunset),0.);
  return mix(vec3(.085,.098,.135),vec3(.235,.27,.37),n.y*.5+.5)+vec3(.34,.16,.10)*w*.5;
}
vec3 far(vec3 c,vec3 p){
  vec3 d=p-cameraPosition;float l=length(d);
  return mix(c,sky(vec3(d.x,0.,d.z)),1.-exp(-pow(l/3300.,1.8)));
}
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
`;

/** Земята до хоризонта, а над него небето: една геометрия. */
export const LAND_VERT = /* glsl */ `
varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const LAND_FRAG =
  CITY +
  /* glsl */ `
varying vec3 p;uniform vec2 uReach;
void main(){
  if(p.y>0.){gl_FragColor=vec4(finish(sky(normalize(p-cameraPosition))),1.);return;}
  vec3 a=photo(p.xz),l=lamps(p.xz);
  // Асфалтът на снимката е изсветлен от слънцето. Привечер платното е най-тъмното по земята.
  a*=mix(vec3(1.),vec3(.40,.43,.49),smoothstep(.25,.75,l.z));
#if TIER>1
  // Снимката е от въздуха: отблизо ѝ добавя зърно, иначе е размазана.
  float grain=(texture2D(uDetail,p.xz*.11).r-.5)*.7+(texture2D(uDetail,p.xz*.023).g-.5)*.35;
  a*=1.+grain*.9*(1.-smoothstep(120.,420.,distance(p,cameraPosition)));
#endif
  vec3 c=a*(evening(vec3(0.,1.,0.))*l.y+LAMP*l.x);
  // Залата свети върху площада, а до стената ѝ е тъмно.
  vec2 q=max(abs(p.xz-uHall.xy)-uHall.zw+34.,0.);float d=max(length(q)-34.,0.);
  c+=a*vec3(1.,.7,.48)*.16*exp(-d*.05);
  c*=1.-.6*exp(-d*.3);
  float r=length(p.xz-uCityAt);
  c=mix(far(c,p),sky(vec3(p.x-cameraPosition.x,0.,p.z-cameraPosition.z)),smoothstep(uReach.x,uReach.y,r));
  gl_FragColor=vec4(finish(c),1.);
}`;

/**
 * Сгради. `at`: x, y, z в дециметри и височината на сградата; `wall`: метри по стената (в дм), вид, жребий.
 * Видове: 0 жилищна, 1 офис, 2 без прозорци, 3 къща. Покривът е с вид 9 и взима снимката.
 */
export const HOUSE_VERT = /* glsl */ `
attribute vec4 at,wall;attribute vec3 tint,face;
varying vec3 p,n,c;varying vec4 w;varying float h;
void main(){
  p=at.xyz*.1;n=face;c=tint;w=wall;w.x*=.1;h=at.w*.1;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const HOUSE_FRAG =
  CITY +
  /* glsl */ `
varying vec3 p,n,c;varying vec4 w;varying float h;
void main(){
  vec3 N=normalize(n),a=srgb(c),e=vec3(0.);
  vec2 l=lamps(p.xz+N.xz*2.5).xy;float open=1.;
  if(w.z>8.){
    a=mix(a,photo(p.xz),.8);
    l*=.25;
  }else{
    float kind=floor(w.z+.5),seed=floor(w.w+.5);
    float fh=kind==1.?3.6:3.1,bay=kind==1.?2.4+seed*.006:kind==3.?4.2:2.9+seed*.004;
    float floors=max(floor(h/fh),1.);fh=h/floors;
    vec2 q=vec2(w.x/bay,p.y/fh),cell=floor(q),f=q-cell,s=vec2(fwidth(w.x)/bay,fwidth(p.y)/fh);
    // Прозорец в клетката с размит ръб; от далечина остава само средната стойност.
    vec2 half_=kind==1.?vec2(.42,.33):kind==3.?vec2(.2,.24):vec2(.27,.26);
    vec2 g=clamp((half_-abs(f-vec2(.5,.52)))/max(s,.02)+.5,0.,1.);
    float blur=smoothstep(.45,1.1,max(s.x,s.y));
    float area=4.*half_.x*half_.y,win=mix(g.x*g.y,area,blur);
    if(kind==2.)win=0.;
    float r=h21(cell+seed*vec2(1.7,3.1)),night=h21(vec2(cell.y,seed));
    float share=kind==1.?.1+.42*step(.6,night):kind==3.?.16:.22;
    float on=mix(step(r,share),share,blur);
    vec3 warm=mix(vec3(1.,.55,.22),vec3(1.,.78,.5),fract(r*37.));
    if(kind==1.)warm=mix(vec3(.9,.88,.8),warm,.4);
    e=warm*on*win*(.12+.5*fract(r*91.))*(kind==1.?.55:1.);
    // Парапети и междуетажни ивици.
    a*=1.-.18*step(.86,f.y)*(1.-blur);
    a=mix(a,vec3(.075,.085,.105),win*(1.-on)*.85);
    open=mix(.5,1.,smoothstep(0.,5.,p.y))*mix(.82,1.,smoothstep(0.,1.2,h-p.y));
    l.x*=exp(-p.y*.14);
  }
  vec3 light=evening(N)*open+LAMP*l.x*.8;
  gl_FragColor=vec4(finish(far(a*light+e,p)),uShown);
}`;

/** Корони на дървета: общ купол, поставен според `tree` (x, z, радиус, височина в дм). */
export const TREE_VERT = /* glsl */ `
attribute vec4 tree;attribute vec3 tint;
varying vec3 p,n,c;varying float up;
void main(){
  float s=fract(tree.x*.0137+tree.y*.0071)*6.283,k=.76+.42*fract(sin(dot(position.xz+tree.xy,vec2(12.9,78.2)))*437.5);
  vec2 d=mat2(cos(s),sin(s),-sin(s),cos(s))*position.xz;
  p=vec3(tree.x+d.x*tree.z*k,position.y*tree.w*mix(1.,k,.6),tree.y+d.y*tree.z*k)*.1;
  n=vec3(d.x,position.y*.9-.15,d.y);c=tint;up=position.y;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
export const TREE_FRAG =
  CITY +
  /* glsl */ `
varying vec3 p,n,c;varying float up;
void main(){
  // Краят на короната е назъбен от листата, а не ръб на многоъгълник.
  vec3 V=normalize(cameraPosition-p);float t=smoothstep(.25,.75,normalize(n).y);
  vec2 k=mix(texture2D(uDetail,vec2(p.x-p.z,p.y*1.3)*.21).rg,texture2D(uDetail,p.xz*.21).rg,t)-.5;
  // Кичури листа около 1,5 м: издутини със сянка помежду им.
  vec3 q=p*2.1+k.xyx*3.,s=sin(q),o=cos(q);float f=s.x*o.y+s.y*o.z+s.z*o.x;
  if(dot(normalize(n),V)<.33-f*.17+k.x*1.5)discard;
  float l=lamps(p.xz).x;
  vec3 N=normalize(normalize(n)-.55*vec3(o.x*o.y-s.z*s.x,o.y*o.z-s.x*s.y,o.z*o.x-s.y*s.z)+vec3(k.x,k.x+k.y,k.y)*1.4);
  vec3 a=srgb(c);
#if TIER>1
  // Върхът на короната носи самата снимка: така горите приличат на истинските, а не на топчета.
  a=mix(a,photo(p.xz),.5*smoothstep(.1,.6,up));
#endif
  a*=vec3(1.05,1.22,.86)*(1.25+.42*f+2.*k.x+k.y);
  vec3 light=evening(N)*mix(.3,1.45,smoothstep(.05,.95,up))+LAMP*l*.75*exp(-p.y*.12);
  gl_FragColor=vec4(finish(far(a*light,p)),uShown);
}`;

/**
 * Улични лампи и коли, едни и същи точки. `run`: ред в таблицата с пътищата (-1 за лампа), начало,
 * скорост (дял от пътя в секунда), отместване вляво или вдясно. Колите са бели отпред и червени отзад.
 */
export const LIGHTS_VERT = /* glsl */ `
attribute vec4 run;uniform highp sampler2D uPaths;uniform float uT,uPx,uShown;varying vec3 c;
void main(){
  vec3 p=position;float s=8.;
  if(run.x<0.)c=mix(vec3(1.,.6,.28),vec3(1.,.8,.58),run.y)*run.z*1.9;
  else{
    float t=fract(run.y+uT*run.z)*${(PATH_POINTS - 1).toFixed(1)},i=min(floor(t),${(PATH_POINTS - 2).toFixed(1)});
    vec4 a=texelFetch(uPaths,ivec2(int(i),int(run.x)),0),b=texelFetch(uPaths,ivec2(int(i)+1,int(run.x)),0);
    vec2 d=normalize(b.xz-a.xz+1e-4);
    p=vec3(mix(a.x,b.x,t-i)-d.y*run.w,.8,mix(a.z,b.z,t-i)+d.x*run.w);
    vec2 e=normalize(cameraPosition.xz-p.xz);
    c=mix(vec3(1.,.07,.04)*.8,vec3(1.,.93,.8),smoothstep(-.12,.12,dot(d,e)));
    c*=smoothstep(0.,3.,t)*smoothstep(${(PATH_POINTS - 1).toFixed(1)},${(PATH_POINTS - 4).toFixed(1)},t);s=4.4;
  }
  vec4 m=viewMatrix*vec4(p,1.);float l=length(m.xyz);
  float size=uPx*s/max(-m.z,.01);
  // Под два пиксела точката не се смалява повече, а избледнява.
  c*=uShown*exp(-pow(l/1500.,1.6))*min(size/2.,1.);
  gl_PointSize=clamp(size,2.,uPx*.04);gl_Position=projectionMatrix*m;
}`;
export const LIGHTS_FRAG =
  FINISH +
  /* glsl */ `
varying vec3 c;
void main(){float r=length(gl_PointCoord-.5)*2.;float k=max(1.-r,0.);gl_FragColor=vec4(spill(c*(k*k*k*.6+smoothstep(.34,.1,r)*.8)),1.);}`;
