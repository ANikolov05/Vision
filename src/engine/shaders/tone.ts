/**
 * Цвят и експонация. Всички шейдъри смятат в линейно пространство и завършват с `finish`.
 * С HDR кадърът отива в буфер с плаваща запетая и същата крива се прилага накрая в core/Post.ts,
 * затова двата пътя дават еднакви цветове.
 */
export const TONE = /* glsl */ `
vec3 srgb(vec3 c){return c*(c*(c*.305306+.682171)+.012523);}
/** Филмова крива по най-силния канал: цветовете до средните тонове остават каквито са, светлите избеляват. */
vec3 film(vec3 c){
  float a=max(c.r,max(c.g,c.b))+1e-5;
  float b=a*(a+.012)/(a+.026);
  if(b>.62)b=1.-.1444/(b-.24);
  float w=1.-1./(1.+.045*max(a-b,0.));
  return mix(c*(b/a),vec3(b),w);
}
/** Три корена вместо степен: по-евтино е, а се различава с до 2 стъпки от 255, само в почти черното. */
vec3 encode(vec3 c){vec3 a=sqrt(max(c,0.)),b=sqrt(a);return max(.662003*a+.684122*b-.323584*sqrt(b)-.022541*c,0.);}
/** Половин стъпка шум, за да няма ивици в тъмното. */
float dither(){return (fract(52.983*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))-.5)/255.;}`;

/** `finish` за непрозрачни неща и `spill` за светлина, която се събира с картината (ADD). */
export const FINISH =
  TONE +
  /* glsl */ `
vec3 finish(vec3 c){
#ifdef HDR
  return min(max(c,0.),vec3(60.));
#else
  return encode(film(max(c,0.)))+dither();
#endif
}
/** Цветът е такъв, какъвто трябва да се добави на екрана (sRGB). */
vec3 spill(vec3 c){
#ifdef HDR
  return srgb(min(c,vec3(1.)))*1.5;
#else
  return c*.9;
#endif
}`;
