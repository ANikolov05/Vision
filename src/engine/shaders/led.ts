import { DISSOLVE } from './lit';

/** LED екран: стъпаловиден мотив като шевица, който се разширява от центъра. */
export const LED_VERT = /* glsl */ `
varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`;
export const LED_FRAG = /* glsl */ `
uniform float uT,uHouse;uniform vec3 uLed,uLedB;uniform vec2 uG;varying vec2 v;
${DISSOLVE}
void main(){
  dissolve();
  if(!gl_FrontFacing){gl_FragColor=vec4(.035,.033,.04,1.);return;}
  vec2 q=abs(floor(v*uG)-floor(uG*.5));float t=floor(uT*5.),sc=mod(floor(uT/9.),3.);
  float D=q.x+q.y;
  if(sc>.5)D=max(q.x,q.y)+floor(min(q.x,q.y)*.5);
  if(sc>1.5)D=abs(q.x-mod(q.y*2.,14.))+floor(q.y*.5);
  float b=mod(D-t,12.);vec3 c=uLed*.1;
  if(b<4.)c=uLed;else if(b<5.)c=vec3(1.,.93,.85);else if(b<7.)c=uLed*.5;else if(b<8.)c=uLedB;
  if(mod(q.x,6.)<1.&&mod(q.y,6.)<1.)c=vec3(1.,.95,.9);
  float r=1.-.35*length(v-.5);vec2 px=fract(v*uG);
  float cell=smoothstep(0.,.12,min(min(px.x,1.-px.x),min(px.y,1.-px.y)));
  gl_FragColor=vec4(c*r*(.75+.25*cell)*1.1,1.);
}`;
