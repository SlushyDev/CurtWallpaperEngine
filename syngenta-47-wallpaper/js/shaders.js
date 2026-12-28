// GLSL for the exhaust simulation and the final composite.
window.SHADERS = (function () {
  'use strict';
  const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
`;

  const quad = `#version 300 es
in vec2 a; out vec2 uv;
void main(){ uv = a*.5+.5; gl_Position = vec4(a,0.,1.); }`;

  // The simulated gas lives in a small box around the exhaust, in photo pixels:
  // B.xy = top-left, B.zw = size. Velocities are photo pixels per second, y down.
  const SIM = HEAD + `
in vec2 uv; out vec4 o;
uniform sampler2D uVel, uDye, uAux, uNoise;
uniform vec4 B; uniform vec2 cell; uniform float dt;
const vec2 NOZZLE = vec2(803.,577.);
`;

  const curl = SIM + `
void main(){
  vec2 e = cell/B.zw;
  float c = texture(uVel,uv+vec2(e.x,0.)).y - texture(uVel,uv-vec2(e.x,0.)).y
          - texture(uVel,uv+vec2(0.,e.y)).x + texture(uVel,uv-vec2(0.,e.y)).x;
  o = vec4(.5*c/cell.x,0.,0.,1.);
}`;

  const velocity = SIM + `
uniform vec4 uJet;      // speed, angle, throttle, width
uniform vec4 uOffA;     // wrapped noise scroll offsets
void main(){
  vec2 p = B.xy + uv*B.zw, e = cell/B.zw;
  vec2 v = texture(uVel, uv - dt*texture(uVel,uv).xy/B.zw).xy;
  float T = texture(uDye,uv).r;

  // vorticity confinement keeps the small rolling curls alive
  float cL=abs(texture(uAux,uv-vec2(e.x,0.)).r), cR=abs(texture(uAux,uv+vec2(e.x,0.)).r);
  float cT=abs(texture(uAux,uv-vec2(0.,e.y)).r), cB=abs(texture(uAux,uv+vec2(0.,e.y)).r);
  vec2 g = vec2(cR-cL,cB-cT); g /= length(g)+1.;
  v += dt*7.*cell.x*vec2(g.y,-g.x)*texture(uAux,uv).r;

  // turbulence carried by the burning gas
  vec4 n = texture(uNoise,p/150.+uOffA.xy), m = texture(uNoise,p/70.+uOffA.zw);
  v += dt*T*((n.xy-.5)*2600. + (m.zw-.5)*2600.);

  // slipstream: the car is moving right, so still air sweeps the flame back along the sill
  v += (vec2(-105.,19.)-v)*dt*2.2;

  // jet leaving the pipe
  vec2 d = (p-NOZZLE)/vec2(9.,uJet.w);
  float k = exp(-dot(d,d));
  float wob = .75+.9*(texture(uNoise,vec2(p.y/110.,0.)+uOffA.yz).r-.15);
  v = mix(v, vec2(cos(uJet.y),sin(uJet.y))*uJet.x*wob, k*.55);

  vec2 edge = smoothstep(vec2(0.),vec2(.05),uv)*smoothstep(vec2(0.),vec2(.05),1.-uv);
  o = vec4(v*edge.x*edge.y,0.,1.);
}`;

  const divergence = SIM + `
void main(){
  vec2 e = cell/B.zw, p = B.xy+uv*B.zw;
  float d = .5*(texture(uVel,uv+vec2(e.x,0.)).x-texture(uVel,uv-vec2(e.x,0.)).x
               +texture(uVel,uv+vec2(0.,e.y)).y-texture(uVel,uv-vec2(0.,e.y)).y)/cell.x;
  // unburnt fuel meets air just behind the pipe and expands into a rolling ball
  float burn = texture(uDye,uv).r*exp(-pow((p.x-764.)/17.,2.));
  o = vec4(d - burn*5.5,0.,0.,1.);
}`;

  const pressure = SIM + `
void main(){
  vec2 e = cell/B.zw;
  float s = texture(uAux,uv+vec2(e.x,0.)).r+texture(uAux,uv-vec2(e.x,0.)).r
          + texture(uAux,uv+vec2(0.,e.y)).r+texture(uAux,uv-vec2(0.,e.y)).r;
  o = vec4((s - texture(uDye,uv).r*cell.x*cell.x)*.25,0.,0.,1.);
}`;

  const project = SIM + `
void main(){
  vec2 e = cell/B.zw;
  vec2 g = vec2(texture(uAux,uv+vec2(e.x,0.)).r-texture(uAux,uv-vec2(e.x,0.)).r,
                texture(uAux,uv+vec2(0.,e.y)).r-texture(uAux,uv-vec2(0.,e.y)).r)*.5/cell.x;
  o = vec4(texture(uVel,uv).xy-g,0.,1.);
}`;

  // dye: r = temperature, g = temperature * age (age picks blue-violet -> orange -> yellow)
  const dye = SIM + `
uniform vec4 uJet, uOffA; uniform float uCool;
void main(){
  vec2 p = B.xy+uv*B.zw;
  vec2 q = uv - dt*texture(uVel,uv).xy/B.zw;
  vec2 s = texture(uDye,q).rg;
  float age = s.g/max(s.r,1e-3);

  // containment: gas straying up over the door or forward of the pipe burns out quickly
  float ax = 577.+(NOZZLE.x-p.x)*.19;                       // axis of the flame
  float back = clamp((NOZZLE.x-p.x)/70.,0.,1.);
  float up = ax-p.y-mix(17.,25.,back), dn = p.y-ax-mix(17.,24.,back);
  float out_ = max(max(up,dn)/9., (p.x-829.)/6.);
  float tail = max((722.-p.x)/16.,0.);
  float cool = uCool*(1.+3.*smoothstep(-.3,1.4,out_)*1.6 + 1.3*tail*tail);

  float n = texture(uNoise,p/85.+uOffA.zy).g*.62+texture(uNoise,p/34.+uOffA.xw).b*.38;
  float T = s.r - dt*cool*(.55+.9*n);
  T = max(T,0.);
  vec2 d = (p-NOZZLE-vec2(4.,1.))/vec2(16.,uJet.w*1.4);
  float src = exp(-dot(d,d)*1.1)*smoothstep(.30,.58,n+.16*uJet.z)*uJet.z;
  float a = clamp(src*dt*26.,0.,1.);
  T += (1.15-T)*a; age = (age+dt)*(1.-a);
  o = vec4(T, T*age, 0., 1.);
}`;

  const flameColour = `
// Colour of burning gas. T = temperature, c = 1 fresh/rich gas at the pipe, 0 = burnt with air.
vec4 flame(float T, float c){
  vec3 hot = mix(vec3(.62,.13,.01), vec3(1.,.50,.02), smoothstep(.10,.30,T));
  hot = mix(hot, vec3(1.,.83,.05), smoothstep(.26,.52,T));
  hot = mix(hot, vec3(1.,.95,.55), smoothstep(.58,.80,T));
  hot = mix(hot, vec3(1.,.99,.93), smoothstep(.78,.98,T));
  vec3 cold = mix(vec3(.20,.12,.60), vec3(.55,.34,.95), smoothstep(.09,.28,T));
  cold = mix(cold, vec3(.90,.70,.99), smoothstep(.26,.52,T));
  cold = mix(cold, vec3(1.,.95,1.), smoothstep(.52,.86,T));
  float a = smoothstep(.07,.27,T);
  return vec4(mix(hot,cold,c)*a, a*.97);
}`;

  const composite = HEAD + `
in vec2 uv; out vec4 o;
uniform sampler2D uPhoto,uCar,uScene,uBloom,uNoise,uDye;
uniform vec4 uView;        // photo-space origin and size of the visible area
uniform vec4 B;            // simulation box
uniform float uSharp;      // 1 when the photo is being enlarged
uniform vec4 uScrollA,uScrollB,uScrollC;
uniform vec4 uSweep;       // two passing light pools: x, strength, x, strength
uniform vec4 uAmount;      // flame, lighting, motion, atmosphere
uniform float uC[STREAM_N]; uniform float uFrame;
const vec2 SIZE = vec2(2000.,1125.);
${flameColour}

// Catmull-Rom filter: keeps the photo crisp on 1440p and 4K displays.
vec3 photo(vec2 p){
  vec2 ts = vec2(textureSize(uPhoto,0)); vec2 s = p/SIZE*ts;
  if(uSharp<.5) return texture(uPhoto,s/ts).rgb;
  vec2 c = floor(s-.5)+.5, f = s-c;
  vec2 w0=f*(-.5+f*(1.-.5*f)), w1=1.+f*f*(-2.5+1.5*f), w2=f*(.5+f*(2.-1.5*f)), w3=f*f*(-.5+.5*f);
  vec2 w12=w1+w2, a=(c-1.)/ts, b=(c+w2/w12)/ts, d=(c+2.)/ts;
  vec3 r = textureLod(uPhoto,vec2(b.x,a.y),0.).rgb*w12.x*w0.y + textureLod(uPhoto,vec2(a.x,b.y),0.).rgb*w0.x*w12.y
         + textureLod(uPhoto,b,0.).rgb*w12.x*w12.y + textureLod(uPhoto,vec2(d.x,b.y),0.).rgb*w3.x*w12.y
         + textureLod(uPhoto,vec2(b.x,d.y),0.).rgb*w12.x*w3.y;
  float w = w12.x*w0.y+w0.x*w12.y+w12.x*w12.y+w3.x*w12.y+w12.x*w3.y;
  return clamp(r/w,0.,1.);
}

float stream(vec2 q){ float x=q.x,y=q.y; return y STREAM_SUM; }

void main(){
  vec2 p = uView.xy + vec2(uv.x,1.-uv.y)*uView.zw;
  vec2 q = p/1000.-vec2(1.,.5625);
  vec3 mc = texture(uCar,p/SIZE).rgb, ms = texture(uScene,p/SIZE).rgb;
  float car=mc.r, sheen=mc.g, free=mc.b, lit=ms.r, metal=ms.g, track=ms.b;

  // --- scenery: drift along the photo's own motion-blur direction only
  float psi = stream(q);
  float near = clamp(.55+psi*.9,.35,1.3);                  // closer asphalt = broader, faster streaks

  float sway = texture(uNoise,vec2(q.x*.35+uScrollA.x,psi*1.3)).r-.5;
  vec2 off = vec2(1.,.2)*sway*16.*free*uAmount.z;

  // --- heat shimmer around and behind the pipe
  vec2 fuv = (p-B.xy)/B.zw;
  vec2 fin = smoothstep(vec2(0.),vec2(.12),fuv)*smoothstep(vec2(0.),vec2(.12),1.-fuv);
  float inBox = fin.x*fin.y; vec3 soft = vec3(0.); float heat = 0.;
  if(inBox>0.){
    soft = vec3(textureLod(uDye,fuv,4.).rg,0.);
    heat = clamp(textureLod(uDye,fuv+vec2(-.03,.06),4.5).r*2.2,0.,1.)*inBox;
    vec2 w = vec2(texture(uNoise,p/vec2(95.,60.)+uScrollC.xy).r, texture(uNoise,p/vec2(95.,60.)+uScrollC.yx+.37).g)-.5;
    off += w*heat*mix(7.,1.5,car)*min(uAmount.x,1.);        // barely touches the panel itself
  }
  vec3 c = photo(p+off);

  // --- asphalt texture rushing past, and glints running down the guard rail
  float u = q.x/near;
  float s1 = texture(uNoise,vec2(u*.34+uScrollA.y, psi*5.)).g;
  float s2 = texture(uNoise,vec2(u*.5+uScrollA.z, psi*13.+.4)).b;
  float streak = (s1-.5)*.65+(s2-.5)*.55;
  c *= 1.+streak*.21*track*free*uAmount.z;
  float gl = texture(uNoise,vec2(q.x*.5+uScrollA.w, psi*1.5+.2)).a;
  c *= 1.+(gl-.5)*.62*lit*(1.-track)*free*uAmount.z;

  // --- stadium light pools the car passes under (multiplies the photo, so hues never change)
  vec2 lx = vec2(uSweep.x,uSweep.z);
  vec2 bw = (vec2(p.x+(p.y-560.)*.55)-lx)/vec2(150.,210.);
  vec2 bd = exp(-bw*bw)*uSweep.yw;
  float body = bd.x+bd.y;
  vec2 ww = (vec2(p.x+(p.y-560.)*.9)-lx)/70.;               // tighter glint on polished metal
  float glint = dot(exp(-ww*ww),uSweep.yw);
  float amb = texture(uNoise,uScrollB.xy).r-.5;              // slow drift of the overall level
  c *= 1.+uAmount.y*(sheen*body*.30 + metal*(glint*.55+body*.12) + track*(1.-car)*body*.075 + amb*.05);

  // --- floodlight bloom and drifting haze, always behind the car
  vec3 bl = texture(uBloom,p/SIZE).rgb; bl*=bl;
  float br = texture(uNoise,q*vec2(.22,.3)+uScrollB.zw).g;
  vec3 add = bl*(.16+.42*br);
  float hz = texture(uNoise,q*vec2(.28,.62)+uScrollC.zw).r*.6+texture(uNoise,q*vec2(.55,1.1)+uScrollB.wz).g*.4;
  hz = smoothstep(.36,.72,hz)*(.35+.65*smoothstep(.75,-.4,q.y+.35));
  add += vec3(.62,.70,.82)*hz*.085;
  add *= (1.-car)*uAmount.w;
  c = 1.-(1.-c)*(1.-add);

  // --- exhaust flame
  if(inBox>0.){
    float fresh = 1.-smoothstep(.055,.17,soft.g/max(soft.r,.02));
    // light it throws on the asphalt and sill: scaled by what is there, so paint keeps its colour
    float glow = clamp(textureLod(uDye,fuv,5.5).r,0.,1.)*inBox;
    vec3 gc = mix(vec3(1.,.55,.16),vec3(.72,.5,1.),fresh*.7);
    c += (c*1.5+.035)*gc*glow*.62*uAmount.x;

    vec2 d = texture(uDye,fuv).rg;
    float age = d.g/max(d.r,1e-3);
    float n = texture(uNoise,p/46.+uScrollC.xw).a-.5;
    float T = d.r + n*.34*smoothstep(.0,.3,d.r);
    // the cool violet stays seated around the pipe, as it is in the photo
    vec2 dz = (p-vec2(810.,578.))/vec2(31.,32.);
    float seat = 1.-smoothstep(.45,1.15,length(dz)+n*.7);
    float rich = max(1.-smoothstep(.05,.17,age+n*.05), seat);
    vec4 fl = flame(T-.05*seat, rich);
    fl *= min(uAmount.x,1.)*smoothstep(0.,.3,inBox);
    c = c*(1.-fl.a)+fl.rgb;
  }

  // fine dither hides banding in the dark areas
  float dn = fract(52.9829189*fract(dot(gl_FragCoord.xy+uFrame*5.588238,vec2(.06711056,.00583715))));
  o = vec4(c+(dn-.5)/255.,1.);
}`;

  return { quad, curl, velocity, divergence, pressure, project, dye, composite };
})();
