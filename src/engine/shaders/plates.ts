/** Плоскостите за избор на сектор и надписите върху тях. */
export const PLATE_VERT = /* glsl */ `
attribute vec4 tint;varying vec4 c;
void main(){c=tint;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`;
export const PLATE_FRAG = /* glsl */ `
uniform float uPlates;varying vec4 c;void main(){gl_FragColor=vec4(c.rgb,c.a*uPlates);}`;

/** Клетката на един надпис при мащаб 1, м. */
export const LABEL_SIZE = [7.4, 3.1] as const;

/** iL: център и мащаб; iU: клетка в атласа; iO: плътност. */
export const LABEL_VERT = /* glsl */ `
attribute vec4 iL;attribute vec4 iU;attribute float iO;varying vec2 v;varying float o;
void main(){
  v=iU.xy+(position.xy+.5)*iU.zw;o=iO;
  vec4 m=viewMatrix*vec4(iL.xyz,1.);m.xy+=position.xy*vec2(${LABEL_SIZE})*iL.w;gl_Position=projectionMatrix*m;
}`;
export const LABEL_FRAG = /* glsl */ `
uniform sampler2D uAtlas;uniform float uPlates;varying vec2 v;varying float o;
void main(){vec4 t=texture2D(uAtlas,v);gl_FragColor=vec4(t.rgb,t.a*o*uPlates);}`;
