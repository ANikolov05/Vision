/**
 * Осветлението на залата. Три вида светлина: шоу (uSport = 0), игра (uSport = 1) и работна
 * светлина (uHouse), която се вдига, докато се избира място. Бавните синуси се смятат на CPU.
 */
export const LIT = /* glsl */ `
uniform float uHouse,uSport;
uniform vec3 uWash,uLight,uKey,uSpotA,uSpotB;
uniform vec2 uSpot[4];
uniform vec4 uCourt;
vec3 lit(vec3 b,vec3 p,vec3 n){
  vec3 L=uLight-p;float d2=dot(L,L),nl=max(dot(n,L)*inversesqrt(d2),0.),fall=900./(620.+d2);
  vec3 show;
  if(uSport<.5){
    vec3 sp=vec3(0.);
    for(int i=0;i<4;i++){vec2 q=p.xz-uSpot[i];sp+=(i==1||i==3?uSpotB:uSpotA)*exp(-dot(q,q)/70.)*1.25;}
    show=vec3(.13,.115,.16)+uWash*(nl*.9+.14)*fall*1.15+sp*(.4+.6*max(n.y,0.));
  }else{
    vec2 q=max(abs(p.xz-uCourt.xy)-uCourt.zw,0.);
    float r2=dot(q,q),key=(exp(-r2/22.)+.16*exp(-r2/260.))*exp(-max(p.y-3.,0.)*.12);
    show=vec3(.195,.197,.22)+vec3(1.,.96,.9)*(nl*.4+.06)*fall+vec3(1.,.985,.95)*key*(.2+.52*max(n.y,0.));
  }
  vec3 house=vec3(.36,.37,.42)+vec3(.5,.49,.46)*max(n.y,0.)+.22*max(dot(n,uKey),0.);
  return b*mix(show,house,uHouse);
}`;

/**
 * Окаченото над сцената се разтваря на точки, докато се избира място: камерата стои пред сектора и
 * иначе гледа през фермите и екраните. Иска `uHouse`.
 */
export const DISSOLVE = /* glsl */ `
void dissolve(){if(fract(52.983*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))<uHouse)discard;}`;

/** Плоскости с цвят по върховете: корпус, стъпала, сцена. С GEAR: фермите и тонколоните. */
export const SOLID_VERT = /* glsl */ `
varying vec3 p,n,c;attribute vec3 color;
void main(){p=position;n=normal;c=color;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const SOLID_FRAG =
  LIT +
  DISSOLVE +
  /* glsl */ `
varying vec3 p,n,c;void main(){
#ifdef GEAR
  dissolve();
#endif
  gl_FragColor=vec4(lit(c,p,normalize(n)),1.);}`;

/**
 * Самосветещи неща: LED ленти, фасада, линии. Отвесните гаснат към камерата: отблизо
 * лентата по стената иначе е голямо плоско петно до сцената.
 */
export const GLOW_VERT = /* glsl */ `
varying vec3 p,c;varying float up;attribute vec3 color;
void main(){p=position;c=color;up=abs(normal.y);gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`;
export const GLOW_FRAG = /* glsl */ `
uniform float uT;varying vec3 p,c;varying float up;
void main(){gl_FragColor=vec4(c*(.9+.1*sin(uT*2.))*mix(.1,1.,max(up,smoothstep(1.,9.,distance(p,cameraPosition)))),1.);}`;

export const ROT = /* glsl */ `
vec3 rot(vec3 v,float a){float s=sin(a),c=cos(a);return vec3(v.x*c+v.z*s,v.y,-v.x*s+v.z*c);}`;

/** Градът и земята извън залата. */
export const GROUND_VERT = /* glsl */ `
varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const GROUND_FRAG = /* glsl */ `
uniform vec4 uGround;varying vec3 p;
void main(){
  float r=length(p.xz-uGround.xy),e=(r-uGround.z)/24.;
  vec3 c=vec3(.05,.042,.052)+vec3(.13,.075,.05)*exp(-e*e);
  if(abs(p.x-uGround.w)<11.)c=vec3(.085,.075,.08);
  c*=1.-smoothstep(90.,520.,r);
  gl_FragColor=vec4(c+vec3(.027,.023,.035),1.);
}`;
