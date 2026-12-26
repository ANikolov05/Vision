import { FINISH } from './tone';

/** Светещи точки. `d`: цвят и собствен параметър (фаза или скорост). */
const vert = (body: string) => /* glsl */ `
attribute vec4 d;uniform float uT,uHouse,uPx,uIn;varying vec3 c;
void main(){
  vec3 p=position;float a=1.,s=1.;${body}
  vec4 m=viewMatrix*vec4(p,1.);c=d.rgb*a;
  gl_PointSize=clamp(uPx*s/max(-m.z,.01),1.5,uPx*.02);gl_Position=projectionMatrix*m;
}`;
export const CITY_VERT = vert('a=.75*(1.-uIn);s=2.6;');
export const CAR_VERT = vert('p.z=mod(p.z+uT*d.w+350.,700.)-350.;a=1.-uIn;s=2.4;');
export const POINT_FRAG =
  FINISH +
  /* glsl */ `
varying vec3 c;
void main(){float r=length(gl_PointCoord-.5);gl_FragColor=vec4(spill(c*(1.-smoothstep(0.,.5,r))),1.);}`;

/**
 * Телефони в публиката. `d`: накъде гледа човекът (x, z), вид и жребий. Отзад се вижда светещият екран,
 * изправен и леко наклонен; откъм сцената само фенерчето на тези, които са го пуснали.
 */
export const PHONE_VERT = /* glsl */ `
attribute vec4 d;uniform float uT,uHouse,uPx;varying vec4 c;varying vec3 k;
void main(){
  vec3 p=position;float l=distance(p,cameraPosition),r=fract(d.w*7.31);
  float back=dot(normalize(p.xz-cameraPosition.xz),d.xy);bool torch=d.z>.62;
  // Ръката не е съвсем неподвижна.
  p.x+=.03*sin(uT*1.3+d.w);p.y+=.03*sin(uT*1.7+d.w*3.)+.12*r;
  float on=(1.-uHouse)*smoothstep(6.,10.,l)*(.25+.75*step(-.35,sin(uT*.35+d.w*7.)));
  float a=torch?smoothstep(.25,-.35,back):smoothstep(.1,.55,back);
  vec4 m=viewMatrix*vec4(p,1.);float px=uPx/max(-m.z,.01)*(torch?.36:.24);
  c=torch?vec4(.86,.93,1.,1.)*on*a:vec4(mix(vec3(.35,.5,.8),mix(vec3(.85,.35,.3),vec3(.8,.75,.7),fract(r*5.)),step(.35,r))*1.7*on*a*max(back,0.),0.);
  k=vec3(sin((r-.5)*.7),cos((r-.5)*.7),1.5/max(px,1.));
  // Под два пиксела точката избледнява, вместо да е все така голяма.
  c.rgb*=min(px/2.2,1.);
  gl_PointSize=on*a>.02?clamp(px,2.2,uPx*.05):0.;gl_Position=projectionMatrix*m;
}`;
export const PHONE_FRAG =
  FINISH +
  /* glsl */ `
varying vec4 c;varying vec3 k;
void main(){
  vec2 q=gl_PointCoord-.5;float a;
  if(c.a>.5){float r=length(q)*2.;a=exp(-r*r*26.)*1.5+.22*max(1.-r,0.)*max(1.-r,0.);}
  else{
    q=vec2(q.x*k.y+q.y*k.x,q.y*k.y-q.x*k.x);
    vec2 e=vec2(.2,.4)-abs(q);a=clamp(min(e.x,e.y)/k.z+.5,0.,1.)*(.75+.5*q.y);
  }
  gl_FragColor=vec4(spill(c.rgb*a),1.);
}`;
