import { DISSOLVE, LIT } from './lit';
import { LAMP, SURFACE } from './surface';
import { FINISH } from './tone';

/** Плоскости от build/geo.ts: корпус, стъпала, сцена. С GEAR: фермите и тонколоните. */
export const SOLID_VERT = /* glsl */ `
attribute vec4 color;attribute float mat;
varying vec3 p,n;varying vec4 c;varying float m;
void main(){p=position;n=normal;c=color;m=mat;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const SOLID_FRAG =
  LIT +
  SURFACE +
  DISSOLVE +
  /* glsl */ `
varying vec3 p,n;varying vec4 c;varying float m;
void main(){
#ifdef GEAR
  dissolve();
#endif
  vec3 N=normalize(n);Surf s=surface(m,c.rgb,c.a,p,N);
  vec3 light=shade(s,p,N,normalize(cameraPosition-p));
  // Тела, които светят сами: лампи, стъпални светлини.
  if(m>${LAMP - 1}.)light+=srgb(c.rgb)*(m-${LAMP}.)*.125;
  gl_FragColor=vec4(finish(air(light,p)),1.);
}`;

/**
 * Самосветещи неща: LED ленти, фасада, линии. `mat` е силата: 1 показва цвета какъвто е, над 1 свети.
 * Отвесните гаснат към камерата: отблизо лентата по стената иначе е голямо плоско петно до сцената.
 * С отрицателна сила: LED платно от точки, по което бавно тече отвлечен мотив.
 */
export const GLOW_VERT = /* glsl */ `
attribute vec4 color;attribute float mat;
varying vec3 p,c;varying float up,led;
void main(){
  float k=abs(mat);
  p=position;c=color.rgb;up=abs(normal.y);led=step(mat,-.01);c=c*c*(c*.305306+.682171)*k+c*.012523*k;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;
export const GLOW_FRAG =
  FINISH +
  /* glsl */ `
uniform float uT;varying vec3 p,c;varying float up,led;
void main(){
  float far=distance(p,cameraPosition),k=.9+.1*sin(uT*2.);
  if(led>.5){
    // Широки ленти, които се плъзгат, и наклонени ивици вътре в тях.
    float x=p.x+p.z*1.37;
    vec2 w=abs(fract(vec2(x*.055-uT*.03,x*.5+p.y*.62+uT*.12))-.5)*2.;
    k=.13+smoothstep(.28,.62,w.x)*(.3+.6*smoothstep(.36,.56,w.y));
    // Точките на платното се виждат само отблизо.
    vec2 q=fract(vec2(x,p.y)*20.)-.5;float px=fwidth(p.y)*20.;
    k*=mix(1.5*smoothstep(.5,.2,length(q)),1.,smoothstep(.2,.7,px));
  }
  gl_FragColor=vec4(finish(c*k*mix(.03+.5*led,1.,max(up,smoothstep(1.,9.,far)))),1.);
}`;

/** Градът и земята извън залата. */
export const GROUND_VERT = /* glsl */ `
varying vec3 p;void main(){p=position;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
export const GROUND_FRAG =
  FINISH +
  /* glsl */ `
uniform vec4 uGround;varying vec3 p;
void main(){
  float r=length(p.xz-uGround.xy),e=(r-uGround.z)/24.;
  vec3 c=vec3(.05,.042,.052)+vec3(.13,.075,.05)*exp(-e*e);
  if(abs(p.x-uGround.w)<11.)c=vec3(.085,.075,.08);
  c*=1.-smoothstep(90.,520.,r);
  gl_FragColor=vec4(finish(srgb(c+vec3(.027,.023,.035))),1.);
}`;
