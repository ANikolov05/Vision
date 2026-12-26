import { FINISH } from './tone';

/** Най-много толкова екрана осветяват залата; толкова лъча осветяват публиката. */
export const SCREENS = 3;
export const SPOTS = 4;

/**
 * Осветлението на залата, в линейно пространство. Три вида: концерт (uSport = 0), спорт
 * (uSport = 1) и работна светлина (uHouse), която се вдига, докато се избира място.
 * Стойностите идват от core/Lights.ts; тук светлините са прости форми с аналитично затихване.
 *
 * TIER: 0 без видеокарта, 1 low, 2 medium, 3 high.
 * - 0: само дифузна светлина; 1: и отражение по лъскавите подове;
 * - 2: отражения навсякъде; 3: и отблясъци от движещите се лъчи.
 *
 * Употреба: `gl_FragColor=vec4(finish(air(shade(s,p,n,v)+излъчване,p)),1.);`
 * p и n са в света, n е единичен, v е единичен към камерата.
 */
export const LIT =
  FINISH +
  /* glsl */ `
#ifndef TIER
#define TIER 1
#endif
#if TIER>0
#define LIT_SCREENS ${SCREENS}
#else
#define LIT_SCREENS 1
#endif
struct Surf{vec3 albedo;float rough;float metal;float ao;float trans;};
uniform float uHouse,uSport;
uniform vec3 uSky,uFill,uWash,uWashB,uAcross,uFront,uLight,uFrontAt,uKey,uLedC,uSpotA,uSpotB,uRigC,uFogAt;
uniform vec3 uBandC;
uniform vec4 uArea,uRig,uRigCell,uFog,uBand;
uniform vec4 uFloor;
uniform vec4 uScr[${SCREENS}],uScrN[${SCREENS}];
uniform vec3 uSpotO[${SPOTS}],uSpotD[${SPOTS}];

/** Косинус към светлината; през тънки неща (trans) светлината минава и зад ръба. */
float facing(vec3 n,vec3 l,float t){return max((dot(n,l)+t)/((1.+t)*(1.+t)),0.);}
/** Част от правоъгълник с размери h около нулата, която се вижда размазана с w. */
float pane(vec2 q,vec2 h,float w){
  vec2 a=clamp((h-abs(q))/w+.5,0.,1.);vec2 k=min(2.*h/w,1.);
  return a.x*a.y*k.x*k.y;
}
#if TIER>1
float ggx(vec3 n,vec3 v,vec3 l,float r){
  vec3 h=normalize(v+l);float a=r*r,a2=a*a,nh=max(dot(n,h),0.),lh=max(dot(l,h),.1);
  float d=nh*nh*(a2-1.)+1.;
  return min(a2/(12.57*d*d*lh*lh*(r+.5)),12.);
}
#endif
#if TIER>0
/** Каквото се вижда в посока r от точка p: екраните или таванните светлини, размазани според грапавостта. */
vec3 mirror(vec3 p,vec3 r,float rough){
  vec3 c=mix(uFill,uSky,smoothstep(-.35,.35,r.y));float b=rough*rough;
  if(uSport<.5){
    for(int i=0;i<${SCREENS};i++){
      vec3 N=vec3(uScrN[i].x,0.,uScrN[i].y),d=uScr[i].xyz-p;float k=dot(N,r);
      if(k>-.02)continue;
      float t=dot(N,d)/k;if(t<0.)continue;
      vec3 q=r*t-d;
      c+=uLedC*uScrN[i].w*pane(vec2(q.x*N.z-q.z*N.x,q.y),vec2(uScrN[i].z,uScr[i].w),.15+t*b*1.6);
    }
  }else if(r.y>.03){
    float t=(uRig.z-p.y)/r.y;vec2 q=p.xz+r.xz*t-uRig.xy;float w=.12+t*b*1.5;
    vec2 cell=uRigCell.xy,g=(fract(q/cell+.5)-.5)*cell;
    float even=4.*uRigCell.z*uRigCell.w/(cell.x*cell.y);
    float m=mix(pane(g,uRigCell.zw,w),even,clamp(w/min(cell.x,cell.y)-.3,0.,1.));
    vec2 e=clamp((uArea.zw*uRig.w+uRigCell.zw-abs(q))/(w+.4)+.5,0.,1.);
    // Лампите светят надолу: полегато, и отвън през липсващия покрив, не заслепяват.
    c+=uRigC*m*e.x*e.y*step(0.,t)*smoothstep(.05,.7,r.y)*(1.-.75*smoothstep(.2,.5,rough))*min(uFog.w*1e3,1.);
  }
  // LED лентата около терена: лъчът излиза през стената на правоъгълник.
  vec2 e=(uBand.xy*sign(r.xz)-p.xz+uFloor.xy)/(abs(r.xz)*sign(r.xz)+1e-4);float t=max(min(e.x,e.y),0.);
  c+=uBandC*pane(vec2(0.,p.y+r.y*t-uBand.z),vec2(9.,.12),.1+t*b);
  return c;
}
#endif

/** Всичката светлина върху повърхност: дифузна и отразена. */
vec3 shade(Surf s,vec3 p,vec3 n,vec3 v){
  float nv=clamp(dot(n,v),.02,1.),up=n.y*.5+.5,tr=s.trans*.6;
  vec3 kd=s.albedo*(1.-s.metal),f0=mix(vec3(.04),s.albedo,s.metal),D=vec3(0.),S=vec3(0.);
#if TIER<2
  // Без отражения металът се рисува като боя, иначе е черен.
  kd=s.albedo*(1.-.45*s.metal);
#endif
  if(uHouse<1.){
    D=mix(uFill,uSky,up)*s.ao;
    if(uSport<.5){
      vec3 L=uLight-p;float d2=dot(L,L);L*=inversesqrt(d2);
      vec3 wash=mix(uWash,uWashB,smoothstep(-1.,1.,dot(p-uLight,uAcross)))*(620./(420.+d2))*clamp(1.-(p.y-uLight.y+3.)*.09,.12,1.);
      D+=wash*facing(n,L,tr);
      // Насрещната светлина се промъква по ръба на косата, раменете и облегалките.
      float edge=1.-nv;edge*=edge*edge;
      S+=wash*edge*max(-dot(v,L),0.)*(.1+.9*s.trans)*s.ao;
      vec2 a=abs(p.xz-uArea.xy)-uArea.zw;
      float on=clamp(1.-max(a.x,a.y)*.45,0.,1.);
      if(on>0.){
        vec3 F=normalize(uFrontAt-p);D+=uFront*on*facing(n,F,tr);
#if TIER>1
        S+=f0*uFront*on*ggx(n,v,F,s.rough)*max(dot(n,F),0.);
#endif
      }
      for(int i=0;i<LIT_SCREENS;i++){
        vec3 M=uScr[i].xyz-p;float m2=dot(M,M);M*=inversesqrt(m2);
        float area=4.*uScr[i].w*uScrN[i].z,c=max(-dot(vec3(uScrN[i].x,0.,uScrN[i].y),M),0.);
        D+=uLedC*(uScrN[i].w*c*area/(3.1416*m2+area)*facing(n,M,tr));
      }
#if TIER>0
      for(int i=0;i<${SPOTS};i++){
        vec3 M=uSpotO[i]-p;float m2=dot(M,M);M*=inversesqrt(m2);
        float c=smoothstep(.988,.9975,-dot(M,uSpotD[i]))*900./(500.+m2);
        if(c<=0.)continue;
        vec3 q=(i==0||i==2?uSpotA:uSpotB)*c;D+=q*facing(n,M,tr);
#if TIER>2
        S+=f0*q*ggx(n,v,M,s.rough)*max(dot(n,M),0.);
#endif
      }
#endif
#if TIER>1
      S+=f0*wash*ggx(n,v,L,s.rough)*max(dot(n,L),0.)*s.ao;
#endif
    }else{
      // Решетката е голяма: на терена свети най-близката ѝ част, по трибуните цялата.
      vec2 h=uArea.zw*uRig.w;vec3 L=vec3(uRig.x-p.x,uRig.z-p.y,uRig.y-p.z);
      vec2 near=clamp(p.xz-uRig.xy,-h,h);L.xz+=near*.7;
      float d2=dot(L,L),area=4.*h.x*h.y;L*=inversesqrt(d2);
      D+=uRigC*(uRigCell.z*uRigCell.w*4./(uRigCell.x*uRigCell.y)*max(L.y,0.)*area/(3.1416*d2+area)*facing(n,L,tr));
      vec2 q=max(abs(p.xz-uArea.xy)-uArea.zw,0.);
      D+=uFill*(6.*(1.-up)/(1.+dot(q,q)*.012))*s.ao;
    }
#if TIER>0
#if TIER<2
    // Само лъскавите подове; плавно, защото грапавостта се мени по петната.
    float gloss=1.-smoothstep(.3,.4,s.rough);if(gloss>0.)
#else
    const float gloss=1.;
#endif
    {
      // Отражение с приближение на Лазаров за подинтегралната част.
      vec4 a=s.rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
      float b=min(a.x*a.x,exp2(-9.28*nv))*a.x+a.y;
      S+=mirror(p,reflect(-v,n),s.rough)*(f0*(b*-1.04+a.z)+(b*1.04+a.w))*mix(s.ao,1.,.3)*gloss;
    }
#endif
  }
  vec3 show=kd*D+S;
  if(uHouse<=0.)return show;
  float k=max(dot(n,uKey),0.);
  vec3 house=kd*(mix(vec3(.34,.33,.32),vec3(.7,.72,.76),up)*s.ao+vec3(.82,.8,.76)*k);
#if TIER>1
  house+=f0*(.5*up*s.ao+.9*k*ggx(n,v,uKey,max(s.rough,.3)));
#endif
  return mix(show,house,uHouse);
}

/** Димът в залата: далечното избледнява към цвета на светлината, най-силно към сцената. */
vec3 air(vec3 c,vec3 p){
  vec3 d=p-cameraPosition,e=uFogAt-cameraPosition;float l=length(d);
  float g=max(dot(d,e)/(l*length(e)+1e-3),0.);g*=g;g*=g;
  return mix(c,uFog.rgb*(.2+1.3*g*g),1.-exp(-l*uFog.w));
}`;

/**
 * Окаченото над сцената се разтваря на точки, докато се избира място: камерата стои пред сектора и
 * иначе гледа през фермите и екраните. Иска `uHouse`.
 */
export const DISSOLVE = /* glsl */ `
void dissolve(){if(fract(52.983*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))<uHouse)discard;}`;

export const ROT = /* glsl */ `
vec3 rot(vec3 v,float a){float s=sin(a),c=cos(a);return vec3(v.x*c+v.z*s,v.y,-v.x*s+v.z*c);}`;
