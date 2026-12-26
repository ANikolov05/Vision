/**
 * От какво е направена една плоскост. Числата влизат във върховете (атрибут `mat`, build/geo.ts).
 * Във светещите геометрии (материал `glow`) същият атрибут е сила на светене и 1 е обикновената.
 */
export const Mat = {
  /** Без детайл. */
  Plain: 0,
  /** Боядисана стена. Подразбира се. */
  Paint: 1,
  Concrete: 2,
  /** Матова пластмаса: седалки, кутии. */
  Plastic: 3,
  /** Боядисана или гола стомана: ферми, перила. */
  Metal: 4,
  /** Лакиран паркет с дъски по дългата ос на игрището. */
  Wood: 5,
  Fabric: 6,
  /** Гума или винил: спортна настилка, проходи. */
  Rubber: 7,
  /** Черен под на сцена от плоскости 2,44 × 1,22 м. */
  Stage: 8,
  /** Черен гланц: корпуси на екрани, техника. */
  Gloss: 9,
  /** Тъмно непрозрачно стъкло: ложи, витрини. */
  Glass: 10,
  /** Боя и линии върху паркет: гланцът му без дъските. */
  Lacquer: 11,
  /** Излят и полиран бетон с деформационни фуги: теренът под настилките. */
  Floor: 12,
  /** Стенна облицовка от пана с фуги. */
  Panel: 13,
  /** Профилирана ламарина под покрива. */
  Deck: 14,
  /** Спортен винил на платна: слаб гланц, без зърно. */
  Vinyl: 15,
} as const;
export type MatId = (typeof Mat)[keyof typeof Mat];

/** От тази стойност на `mat` нагоре плоскостта свети сама, с (mat - LAMP) / 8. */
export const LAMP = 32;

/** грапавост, метал, сила на зърното, сила на петната */
const LOOK: Record<keyof typeof Mat, [number, number, number, number]> = {
  Plain: [0.8, 0, 0, 0],
  Paint: [0.72, 0, 0.16, 0.22],
  Concrete: [0.86, 0, 0.36, 0.3],
  Plastic: [0.44, 0, 0.08, 0.1],
  Metal: [0.42, 0.75, 0.3, 0.25],
  Wood: [0.17, 0, 0.42, 0.12],
  Fabric: [0.95, 0, 0.5, 0.12],
  Rubber: [0.5, 0, 0.3, 0.2],
  Stage: [0.27, 0, 0.35, 0.5],
  Gloss: [0.12, 0, 0, 0.1],
  Glass: [0.06, 0, 0, 0],
  Lacquer: [0.19, 0, 0.05, 0.1],
  Floor: [0.29, 0, 0.26, 0.34],
  Panel: [0.62, 0, 0.1, 0.2],
  Deck: [0.55, 0.3, 0.1, 0.25],
  Vinyl: [0.31, 0, 0.05, 0.16],
};

/** Прави фуги: стъпка по двете оси, ширина (м) и колко са тъмни. */
const JOINT: Partial<Record<keyof typeof Mat, [number, number, number, number]>> = {
  Stage: [2.44, 1.22, 0.004, 0.5],
  Floor: [6, 6, 0.008, 0.45],
  Panel: [1.2, 2.4, 0.014, 0.5],
  Deck: [0.3, 1e4, 0.1, 0.45],
  Vinyl: [1.5, 1e4, 0.004, 0.18],
};

const names = Object.keys(Mat) as (keyof typeof Mat)[];
const list = (of: (k: keyof typeof Mat) => readonly number[]) => names.map((k) => `vec4(${of(k).map((x) => x.toFixed(3)).join()})`).join();

/**
 * Детайлът на повърхността по световни координати, след LIT. TIER 0 не чете текстура, 1 чете веднъж,
 * 2 и 3 два пъти, 3 дава и релеф. Шумът сам избледнява с mip нивата, а фугите според производните.
 * `color` е sRGB. Може да наклони n.
 */
export const SURFACE = /* glsl */ `
#if TIER>0
const vec4 LOOKS[${names.length}]=vec4[${names.length}](${list((k) => LOOK[k])});
const vec4 JOINTS[${names.length}]=vec4[${names.length}](${list((k) => JOINT[k] ?? [1, 1, 0, 0])});
uniform sampler2D uDetail;
float hash1(float x){return fract(sin(x*12.9898)*43758.547);}
/** Тъмна фуга на всеки период: 1 в средата ѝ, с ширина поне пиксел. */
float seam(float x,float every,float w,float px){
  float d=(.5-abs(fract(x/every)-.5))*every;
  return clamp((max(w,px)-d)/max(px,.001)+.5,0.,1.)*min(w/max(px,1e-4),1.);
}
#endif
Surf surface(float mat,vec3 color,float ao,vec3 p,inout vec3 n){
#if TIER<1
  return Surf(srgb(color)*(.5+.5*ao),.7,0.,ao,0.);
#else
  int m=mat>${LAMP - 1}.?0:int(mat+.5);vec4 a=LOOKS[m],joint=JOINTS[m];
  // Половината засенчване е в самия цвят: допирът личи и под пряка светлина, където няма истински сенки.
  Surf s=Surf(srgb(color)*(.5+.5*ao),a.x,a.y,ao,0.);
  vec3 k=abs(n);vec2 q=k.y>.6?p.xz:k.x>k.z?p.zy:p.xy;
  bool wood=m==${Mat.Wood},cut=joint.z>0.;
  // По стена под ъгъл фугите се мерят по самата нея.
  if(cut&&k.y<.6)q.x=dot(p.xz,normalize(vec2(-n.z,n.x)));
  if(wood){vec2 o=p.xz-uFloor.xy;q=vec2(dot(o,uFloor.zw),dot(o,vec2(-uFloor.w,uFloor.z)));}
  vec2 st=wood?q*vec2(.6,1.7):m==${Mat.Metal}?q*.8:m==${Mat.Fabric}?q*4.:q*.55;
#if TIER>1
  vec3 t=texture2D(uDetail,st).rgb-.5;float spots=texture2D(uDetail,q*.083+.31).g-.5;
#else
  vec3 t=texture2D(uDetail,st*.5).rgb-.5;float spots=t.g*.6;
#endif
  float grain=wood||m==${Mat.Metal}?t.b:t.r;
  float tone=1.+2.*(grain*a.z+spots*a.w);
  vec2 px=fwidth(q);
  if(wood){
    float w=.13,row=floor(q.y/w),x=q.x+hash1(row)*2.1,id=hash1(row*7.+floor(x/2.1)*31.);
    float fine=1.-smoothstep(.05,.16,px.y);
    tone*=1.+fine*(.26*(id-.5)-.4*max(seam(q.y,w,.003,px.y),seam(x,2.1,.003,px.x)));
    // Щитовете, от които се сглобява подът: личат и от горните редове.
    vec2 b=floor(q/vec2(2.4,1.2));tone*=1.+.09*(hash1(b.x*3.7+b.y*17.)-.5)*(1.-smoothstep(.3,.9,px.y));
  }else if(cut){
    float gap=max(seam(q.x,joint.x,joint.z,px.x),seam(q.y,joint.y,joint.z,px.y));
    tone*=1.-joint.w*gap;
    if(m==${Mat.Stage})s.albedo+=.012*smoothstep(.18,.34,t.b+spots*.5);
    else if(m<${Mat.Deck}){
      // Всяко пано или поле е с малко различен тон.
      vec2 b=floor(q/joint.xy);tone*=1.+.1*(hash1(b.x*3.7+b.y*17.)-.5);
    }
  }
  s.albedo*=max(tone,.1);
  s.rough=clamp(s.rough+(spots*.25-grain*.1)*(wood?.35:1.)*step(.001,a.w),.05,1.);
#if TIER>2
  if(a.z>.2&&!wood){
    // Релеф от самото зърно, без отделна карта на нормалите. Изчезва, когато зърното стане под пиксел.
    vec3 dx=dFdx(p),dy=dFdy(p),r1=cross(dy,n),r2=cross(n,dx);float d=dot(dx,r1);
    float h=grain*a.z*.012*(1.-smoothstep(.004,.02,length(dx)+length(dy)));
    n=normalize(abs(d)*n-sign(d)*(dFdx(h)*r1+dFdy(h)*r2));
  }
#endif
  return s;
#endif
}`;
