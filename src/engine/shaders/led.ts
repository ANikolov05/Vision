import { DISSOLVE } from './lit';
import { FINISH } from './tone';

/** Средната яркост и цветът на картината в core/Lights.ts (LED_MEAN) са измерени за тези сцени; при нови се сменят и те. */
export const LED_POWER = 2.3;

/**
 * LED екран: отвлечена концертна картина с дълбочина. На големия се редуват три сцени: светлинни воали,
 * полет през светлинен тунел и слънце над вода, с едва личаща шевица отгоре. На страничните (uSide = ±1)
 * е певицата от сцената в близък план. Без текст, лога и истински хора.
 * uG: размерът на екрана в метри.
 */
export const LED_VERT = /* glsl */ `
varying vec2 v;varying vec3 p;void main(){v=uv;p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const LED_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT,uHouse,uSide;uniform vec3 uLed,uLedB,uLedD;uniform vec2 uG;uniform sampler2D uSinger;varying vec2 v;varying vec3 p;
${DISSOLVE}
#if TIER>1
#define VEILS 6
#define BOKEH 3
#else
#define VEILS 4
#define BOKEH 1
#endif
float h1(vec2 q){vec3 a=fract(vec3(q.xyx)*.1031);a+=dot(a,a.yzx+33.33);return fract((a.x+a.y)*a.z);}
/** Тъмно, цветът на екрана, вторият цвят, бяло. */
vec3 heat(float t){
  vec3 c=uLed*smoothstep(0.,.5,t);
  c=mix(c,uLedB*1.1,smoothstep(.42,.8,t));
  return mix(c,vec3(1.,.96,.9)*1.15,smoothstep(.78,1.15,t));
}
/** Светещи прашинки на няколко дълбочини. */
vec3 dust(vec2 q,float T){
  vec3 c=vec3(0.);
  for(int i=0;i<BOKEH;i++){
    float f=float(i),s=3.2+f*2.4;vec2 a=q*s+vec2(T*.05*(f-1.),-T*(.10+.05*f)),k=floor(a);
    float r=h1(k+f*17.),m=h1(k+f*31.+7.);if(r<.72)continue;
    vec2 o=a-k-.5-.32*vec2(sin(r*40.+T*.4),cos(m*40.+T*.3));
    float R=mix(.10,.035,f*.5)*(.5+m),d=length(o);
    c+=mix(uLedB,vec3(1.),r)*smoothstep(R,R*.55,d)*(.20+.4*f)*(.6+.4*sin(T*1.3+r*50.));
  }
  return c;
}
vec3 veils(vec2 q,float T){
  vec3 c=heat(.02+.30*exp(-dot(q-vec2(0.,-.45),q-vec2(0.,-.45))*3.2))+uLedD*.05*smoothstep(-.2,.6,q.y);
  for(int i=0;i<VEILS;i++){
    float f=float(i)/float(VEILS-1),w=q.x*(1.0+.7*f)+f*3.;
    float y=q.y-.22*sin(w+T*.32+f*2.6)-.10*sin(w*2.3-T*.41+f*5.)-.03*sin(w*5.1+T*.6+f*9.)-(f-.5)*.72;
    // Гънките на воала: по-гъсти там, където се извива.
    float g=sin(w*9.+sin(w*2.7+T*.5)*3.+f*8.-T*.3),fold=.05+.95*pow(.5+.5*g,3.);
    float edge=.006/(abs(y)+.006),veil=y<0.?exp(y*(3.4+2.*g)):exp(-y*60.);
    vec3 k=f<.55?mix(uLed,uLedB,f*.75):mix(uLed*.8,uLedD,smoothstep(.55,1.,f));
    c=c*(1.-.5*veil)+k*veil*fold*.68+mix(k,vec3(1.,.95,.88),.6)*edge*(.25+.75*fold)*.75;
  }
  // Между гънките да остане тъмно.
  return c*min(1.15,.18+4.5*max(c.r,max(c.g,c.b)));
}
vec3 tunnel(vec2 q,float T){
  q+=vec2(.18*sin(T*.21),.07*cos(T*.17));
  float r=length(q)+1e-3,a=atan(q.y,q.x)/6.2832+.04*sin(T*.13+r*2.);
  vec3 c=heat(.62*exp(-r*5.5))+uLedD*.12*exp(-abs(r-.5)*4.);
  for(int i=0;i<2;i++){
    float n=i==0?46.:19.,s=a*n+float(i)*.5,k=floor(s),id=h1(vec2(k,float(i)*9.));
    float z=.30/r+T*(.22+.35*id),dash=fract(z*.55+id*7.);
    float line=smoothstep(.5,.0,abs(s-k-.5)*(i==0?1.35:3.2));
    float lit=smoothstep(.35,.95,dash)*smoothstep(1.,.97,dash)*step(.3,id);
    c+=mix(uLed,i==0?uLedB:mix(uLedB,vec3(1.),.7),id)*line*lit*smoothstep(.05,.5,r)*(i==0?.8:1.25);
  }
  return c;
}
vec3 sunrise(vec2 q,float T){
  float hz=-.17,y=q.y-hz,m=abs(y);
  float ripple=y<0.?.05*sin(m*90./(1.+m*7.)-T*1.4+q.x*3.)*(1.+m*3.):0.;
  vec2 s=vec2(q.x+ripple,m-.13-.02*sin(T*.2));float r=length(s);
  float disc=smoothstep(.302,.296,r),slit=smoothstep(.1,.35,abs(fract((s.y-T*.012)*13.)-.5)-smoothstep(.12,-.22,s.y)*.2);
  vec3 c=heat(.52*exp(-r*2.3))+uLedD*.14*smoothstep(.1,.9,q.y+.4);
  c=mix(c,heat(.72+1.1*s.y),disc*mix(1.,slit,smoothstep(.1,-.05,s.y)));
  c+=uLedB*.5*exp(-abs(r-.33)*60.)+uLed*.28*exp(-abs(r-.47)*70.)+uLed*.16*exp(-abs(r-.64)*80.);
  if(y<0.)c*=.55*exp(-m*1.2)+.12*smoothstep(.6,1.,sin(m*150./(1.+m*9.)-T*1.7+sin(q.x*9.)*1.2));
  return c+vec3(1.,.85,.7)*exp(-m*140.)*.5*exp(-q.x*q.x*2.5);
}
/** Близък план от камера: певицата (tools/people/portrait.py) пред размазаните светлини на сцената. */
vec3 closeup(vec2 q,float T){
  q.x*=uSide;
  vec3 c=heat(.03+.34*exp(-length(q-vec2(.34,.42))*2.6))+uLedD*.10*smoothstep(.5,-.6,q.x+q.y);
  for(int i=0;i<3;i++){
    // Лъчи зад нея, извън фокус.
    float f=float(i),a=-.55+f*.5+.14*sin(T*.21+f*2.1);vec2 d=vec2(sin(a),-cos(a)),e=q-vec2(-.1+f*.22,.62);
    float s=abs(e.x*d.y-e.y*d.x),l=max(dot(e,d),0.);
    c+=mix(uLedB,uLedD,f*.5)*.30*exp(-s*s/(.0016+l*l*.018))*exp(-l*1.1);
  }
  for(int i=0;i<6;i++){
    float f=float(i),r=h1(vec2(f,3.)),R=.035+.05*h1(vec2(f,7.));vec2 e=q-vec2(-.42+.17*f,.40-.34*r)-.012*vec2(sin(T*.3+f),cos(T*.23+f));
    c+=mix(uLedB,vec3(1.),r*.6)*(.10+.22*r)*smoothstep(R,R*.82,length(e))*(.7+.3*sin(T*.9+r*40.));
  }
  // Операторът я следи: кадърът леко плава.
  vec2 s=vec2(q.x+.03+.010*sin(T*.7),q.y+.5+.006*sin(T*1.31))/vec2(1.25,1.)/1.04+vec2(.40,0.);
  vec4 w=texture2D(uSinger,vec2(s.x,1.-s.y));
  return mix(c,w.rgb*w.rgb*mix(vec3(1.),uLedB,.4)*.85,w.a*step(0.,s.x)*step(s.x,1.)*step(s.y,1.));
}
/** Стъпаловидни ромби като в шевица, 0 или 1. */
float stitch(vec2 q){
  vec2 k=abs(floor(q*34.)),m=abs(mod(k,14.)-7.);float d=m.x+m.y;
  return step(abs(mod(d,7.)-3.),.6)+step(d,1.);
}
void main(){
  dissolve();
  if(!gl_FrontFacing){gl_FragColor=vec4(finish(vec3(.003)),1.);return;}
  vec2 q=(v-.5)*uG/uG.y;float T=uT+7.;vec3 c;
  if(uSide!=0.)c=closeup(q,T)*.7;
  else{
    float t=uT/18.,i=mod(floor(t),3.),k=smoothstep(.9,1.,fract(t)),j=mod(i+1.,3.);
    c=i<.5?veils(q,T):i<1.5?tunnel(q,T):sunrise(q,T);
    if(k>0.)c=mix(c,j<.5?veils(q,T):j<1.5?tunnel(q,T):sunrise(q,T),k);
    c+=dust(q,T)*.8;
    c*=1.+.16*stitch(q)*smoothstep(.15,.5,abs(q.y)+.12*sin(q.x*2.+T*.3));
  }
  // Диодите личат само отблизо, фугите между модулите по 50 см малко по-отдалеч.
  vec2 m=v*uG,px=m/.03,s=abs(fract(m/.5)-.5)*.5,w=fwidth(m);
  float near=1.-smoothstep(.2,.5,max(fwidth(px.x),fwidth(px.y)));
  if(near>0.)c*=mix(1.,.3+1.9*smoothstep(.5,.15,length(fract(px)-.5)),near);
  s=clamp((s-.25+.004+w)/max(w,1e-4),0.,1.)*min(.004/max(w,vec2(1e-4)),1.);
  c*=1.-.35*max(s.x,s.y);
  gl_FragColor=vec4(finish(c*(1.-.35*dot(v-.5,v-.5))*${LED_POWER.toFixed(2)}),1.);
}`;
