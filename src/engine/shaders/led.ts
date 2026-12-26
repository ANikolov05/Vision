import { DISSOLVE } from './lit';
import { FINISH } from './tone';

/** Средната яркост и цветът на картината в core/Lights.ts (LED_MEAN) са измерени за тези сцени; при нови се сменят и те. */
export const LED_POWER = 2.3;

/**
 * LED екран: отвлечена концертна картина с дълбочина. На големия се редуват три сцени: светлинни воали,
 * полет през светлинен тунел и слънце над вода, с едва личаща шевица отгоре. На страничните (uSide = ±1)
 * е стилизиран близък план: силует на измислен певец с насрещна светлина. Без текст, лога и истински хора.
 * uG: размерът на екрана в метри.
 */
export const LED_VERT = /* glsl */ `
varying vec2 v;varying vec3 p;void main(){v=uv;p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const LED_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT,uHouse,uSide;uniform vec3 uLed,uLedB,uLedD;uniform vec2 uG;varying vec2 v;varying vec3 p;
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
float oval(vec2 q,vec2 c,vec2 r){return (length((q-c)/r)-1.)*min(r.x,r.y);}
float rod(vec2 q,vec2 a,vec2 b,float r){vec2 d=b-a;q-=a;return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.))-r;}
float melt(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
/** Силует в профил с микрофон: само обли форми, без черти на човек. */
vec3 closeup(vec2 q,float T){
  q.x*=uSide;
  vec2 g=q-vec2(.16,.10);float r=length(g),a=atan(g.y,g.x);
  // Насрещен прожектор зад човека: ореол и лъчи, които бавно се въртят.
  float rays=.55+.45*sin(a*13.+T*.22+1.3*sin(a*5.-T*.17));
  vec3 c=heat(.95*exp(-r*3.4)+.24*rays*exp(-r*1.9))*smoothstep(1.35,.1,r)+uLedD*.08*smoothstep(.2,-.6,q.x);
  c+=mix(uLedB,vec3(1.),.3)*.5*exp(-abs(r-.52)*70.);
  for(int i=0;i<3;i++){
    float f=float(i),y=q.y+.42-f*.4+.12*sin(q.x*2.6+T*.4+f*2.)+q.x*.35;
    c+=mix(uLed,uLedB,f*.5)*exp(-abs(y)*9.)*.10;
  }
  c+=dust(q*.8,T);
  vec2 s=q*1.22-vec2(.02,-.07)+vec2(.012*sin(T*.9),.010*sin(T*1.8));
  float head=melt(oval(s,vec2(-.03,.155),vec2(.150,.152)),oval(s,vec2(.048,.062),vec2(.104,.150)),.05);
  head=melt(head,length(s-vec2(.166,.056))-.013,.055);
  head=melt(head,length(s-vec2(.143,.002))-.013,.035);
  head=melt(head,length(s-vec2(.098,-.066))-.036,.06);
  float hair=melt(oval(s,vec2(-.085,.175),vec2(.165,.165)),rod(s,vec2(-.17,.10),vec2(-.20+.02*sin(T*.9),-.26),.095),.12);
  float body=melt(rod(s,vec2(-.045,-.02),vec2(-.10,-.30),.070),oval(s,vec2(-.12,-.56),vec2(.40,.25)),.12);
  float hand=melt(oval(s,vec2(.276,-.150),vec2(.060,.066)),rod(s,vec2(.275,-.20),vec2(.10,-.62),.060),.06);
  float mic=min(length(s-vec2(.214,-.002))-.034,rod(s,vec2(.225,-.03),vec2(.292,-.20),.018));
  float d=melt(min(melt(head,body,.05),hair),hand,.02),all_=min(d,mic),w=max(fwidth(q.y),.002);
  // Косата е рошава по края. Тялото е почти черно: виждат се силуетът и светлината по ръба му.
  all_+=.007*sin(s.x*90.+4.*sin(s.y*37.))*sin(s.y*70.+s.x*25.+T*.6)*smoothstep(.02,-.03,hair-.02)*smoothstep(.12,-.05,s.x);
  float side=dot(normalize(s-vec2(-.05,.02)),vec2(.86,.5));
  float rim=exp(all_*120.)*smoothstep(-.05,.7,side),rear=exp(all_*70.)*smoothstep(.0,-.8,side);
  vec3 k=uLed*(.012+.05*exp(all_*9.)*smoothstep(-.4,1.,side))+uLedD*.5*rear+mix(uLedB,vec3(1.),.6)*rim*1.25;
  return mix(c,k,smoothstep(w,-w,all_));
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
