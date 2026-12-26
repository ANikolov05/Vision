import { DISSOLVE } from './lit';
import { FINISH } from './tone';

/** Средната яркост на картината в core/Lights.ts (LED_MEAN) е за този мотив; при нов мотив се сменя и тя. */
export const LED_POWER = 1.9;

/** LED екран: стъпаловиден мотив като шевица, който се разширява от центъра. */
export const LED_VERT = /* glsl */ `
varying vec2 v;varying vec3 p;void main(){v=uv;p=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const LED_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT,uHouse;uniform vec3 uLed,uLedB;uniform vec2 uG;varying vec2 v;varying vec3 p;
${DISSOLVE}
void main(){
  dissolve();
  if(!gl_FrontFacing){gl_FragColor=vec4(finish(vec3(.003)),1.);return;}
  vec2 q=abs(floor(v*uG)-floor(uG*.5));float t=floor(uT*5.),sc=mod(floor(uT/9.),3.);
  float D=q.x+q.y;
  if(sc>.5)D=max(q.x,q.y)+floor(min(q.x,q.y)*.5);
  if(sc>1.5)D=abs(q.x-mod(q.y*2.,14.))+floor(q.y*.5);
  float b=mod(D-t,12.);vec3 c=uLed*.02;
  if(b<4.)c=uLed;else if(b<5.)c=vec3(1.,.85,.7);else if(b<7.)c=uLed*.25;else if(b<8.)c=uLedB;
  if(mod(q.x,6.)<1.&&mod(q.y,6.)<1.)c=vec3(1.,.9,.8);
  float r=1.-.5*length(v-.5);vec2 px=fract(v*uG);
  float cell=smoothstep(0.,.12,min(min(px.x,1.-px.x),min(px.y,1.-px.y)));
  gl_FragColor=vec4(finish(c*r*(.6+.4*cell)*${LED_POWER.toFixed(2)}),1.);
}`;
