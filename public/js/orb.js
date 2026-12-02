/**
 * orb.js — Aaliya's orb. A circular window onto slow, liquid plasma: domain-warped simplex fbm in a
 * WebGL1 fragment shader (no library), with a thin luminous rim and a soft bloom halo drawn outside
 * the mask. Canvas is 1.7x the orb diameter (sized by CSS), so the orb radius R = width / 3.4.
 * Falls back to a Canvas2D gradient orb when WebGL is unavailable.
 *
 * API: new ParticleOrb(canvas); orb.setState('idle'|'listening'|'speaking'|'thinking');
 *      orb.setLevel(0..1) mic level while listening / playback level while speaking;
 *      orb.setMuted(bool) visible mute state; orb.onPress = fn (press on the orb); orb.destroy().
 *
 * Every parameter (state colours, speeds, level) is a critically damped spring, so any state change
 * can interrupt another mid-flight. Flow phases are integrated on the CPU so speed changes never jump.
 */

class Spring {
  constructor(value = 0, response = 0.5) {
    this.value = this.target = value; this.vel = 0;
    this.k = Math.pow((2 * Math.PI) / response, 2);
    this.c = 2 * Math.sqrt(this.k);
  }
  step(dt) {
    const n = Math.ceil(dt / 0.008); dt /= n;   // substep: Euler blows up on long frames
    for (let i = 0; i < n; i++) {
      const a = this.k * (this.target - this.value) - this.c * this.vel;
      this.vel += a * dt; this.value += this.vel * dt;
    }
    return this.value;
  }
  get settled() { return Math.abs(this.target - this.value) < 5e-4 && Math.abs(this.vel) < 5e-4; }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Per-state spring targets.
// speed = base flow rate; radial = -1 drawn inward / +1 surging outward; swirl = vortex weight;
// warm = speaking tint + level-driven surge; cool = listening tint + rim ripple; bright = luminance;
// warp = domain-warp amplitude; halo = bloom strength; pulse = 0.8 Hz luminance pulse; opac = overall.
const ORB_STATES = {
  idle:      { speed: 0.085, radial: 0, swirl: 0, warm: 0, cool: 0, bright: 0.62, warp: 1.0, halo: 0.25, pulse: 0, opac: 0.92 },
  listening: { speed: 0.10, radial: -1, swirl: 0, warm: 0, cool: 1, bright: 0.84, warp: 1.0,  halo: 0.42, pulse: 0, opac: 0.97 },
  speaking:  { speed: 0.12, radial: 1,  swirl: 0, warm: 1, cool: 0, bright: 0.86, warp: 1.1,  halo: 0.44, pulse: 0, opac: 1 },
  thinking:  { speed: 0.10, radial: 0,  swirl: 1, warm: 0, cool: 0, bright: 0.80, warp: 0.95, halo: 0.40, pulse: 1, opac: 0.97 },
};
const STATE_KEYS = Object.keys(ORB_STATES.idle);

const MIC_OFF = typeof Path2D === 'function'
  ? new Path2D('M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v1a7 7 0 0 1-14 0v-1M12 18v4M2 2l20 20') : null;

const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes;
uniform float uT, uRadPh, uSwPh, uRip, uLvl, uScale, uMute;
uniform float uSwirl, uWarm, uCool, uBright, uWarp, uHalo, uOpac;
uniform sampler2D uGlyph;

vec3 mod289(vec3 x){return x-floor(x*(1./289.))*289.;}
vec4 mod289(vec4 x){return x-floor(x*(1./289.))*289.;}
vec4 permute(vec4 x){return mod289(((x*34.)+1.)*x);}
vec4 tis(vec4 r){return 1.79284291400159-0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C=vec2(1./6.,1./3.); const vec4 D=vec4(0.,.5,1.,2.);
  vec3 i=floor(v+dot(v,C.yyy)); vec3 x0=v-i+dot(i,C.xxx);
  vec3 g=step(x0.yzx,x0.xyz); vec3 l=1.-g; vec3 i1=min(g.xyz,l.zxy); vec3 i2=max(g.xyz,l.zxy);
  vec3 x1=x0-i1+C.xxx; vec3 x2=x0-i2+C.yyy; vec3 x3=x0-D.yyy;
  i=mod289(i);
  vec4 p=permute(permute(permute(i.z+vec4(0.,i1.z,i2.z,1.))+i.y+vec4(0.,i1.y,i2.y,1.))+i.x+vec4(0.,i1.x,i2.x,1.));
  vec3 ns=.142857142857*D.wyz-D.xzx;
  vec4 j=p-49.*floor(p*ns.z*ns.z);
  vec4 x_=floor(j*ns.z); vec4 y_=floor(j-7.*x_);
  vec4 x=x_*ns.x+ns.yyyy; vec4 y=y_*ns.x+ns.yyyy; vec4 h=1.-abs(x)-abs(y);
  vec4 b0=vec4(x.xy,y.xy); vec4 b1=vec4(x.zw,y.zw);
  vec4 s0=floor(b0)*2.+1.; vec4 s1=floor(b1)*2.+1.; vec4 sh=-step(h,vec4(0.));
  vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy; vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
  vec3 p0=vec3(a0.xy,h.x); vec3 p1=vec3(a0.zw,h.y); vec3 p2=vec3(a1.xy,h.z); vec3 p3=vec3(a1.zw,h.w);
  vec4 nm=tis(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
  p0*=nm.x; p1*=nm.y; p2*=nm.z; p3*=nm.w;
  vec4 m=max(.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.); m*=m;
  return 42.*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
float fbm2(vec3 p){return .6*snoise(p)+.4*snoise(p*2.03+vec3(1.7,9.2,0.));}
float fbm3(vec3 p){return .5*snoise(p)+.3*snoise(p*2.03+vec3(1.7,9.2,0.))+.2*snoise(p*4.1+vec3(8.3,2.8,0.));}

// One flow layer: returns (fluid value 0..1, luminous filament 0..1)
vec2 layer(vec2 p, float t, float wamp){
  vec3 q3=vec3(p*1.15,t);
  vec2 q=vec2(fbm2(q3),fbm2(q3+vec3(5.2,1.3,2.1)));
  float f=fbm3(vec3(p*1.15+q*wamp*1.7+1.7,t*1.15+3.))*.5+.5;
  float vein=exp(-abs(q.y+.15*q.x)*9.)*smoothstep(.2,.7,f);
  return vec2(f,vein);
}

vec3 ramp(float e){
  vec3 c=mix(vec3(.055,.040,.085),vec3(.20,.075,.22),smoothstep(0.,.35,e));
  c=mix(c,vec3(.76,.29,.17),smoothstep(.30,.62,e));
  c=mix(c,vec3(.93,.62,.30),smoothstep(.55,.82,e));
  return mix(c,vec3(.98,.93,.85),smoothstep(.80,1.05,e));
}

void main(){
  const float R0=1./1.7;
  vec2 p=(gl_FragCoord.xy-.5*uRes)/(.5*uRes.x)/(R0*uScale);   // orb edge at |p|=1
  float r=length(p), aa=3.4/uRes.x/uScale*1.2;
  vec2 dir=p/max(r,1e-4);
  float ang=atan(p.y,p.x);

  // Soft bloom halo outside the mask
  float hf=pow(clamp(1.-(r-1.)/.68,0.,1.),3.);
  vec3 hc=mix(vec3(.76,.29,.17),vec3(.93,.62,.30),.3+.3*uBright);
  hc=mix(hc,vec3(.45,.35,.75),uCool*.28); hc=mix(hc,vec3(.96,.5,.22),uWarm*.3);
  float hA=hf*uHalo*(.5+uBright)*(1.+.15*uLvl*uWarm)*.55;

  vec3 col=vec3(0.); float mask=0.;
  if(r<1.+aa){
    // Flow: vortex twist (thinking), then level ripple near the rim (listening)
    vec2 s=p;
    float rr=min(r,1.);
    float a=uSwPh*(1.+1.2*(1.-rr))+uSwirl*1.6*(1.-rr)*(1.-rr);
    float ca=cos(a), sa=sin(a);
    s=mat2(ca,-sa,sa,ca)*s;
    float rim=smoothstep(.45,1.,r);
    s+=dir*uLvl*uCool*rim*.07*sin(r*11.-uRip);
    float wamp=uWarp*(1.+.8*uLvl*(.6*uCool+.5*uWarm));

    // Radial drift via two cross-faded scale layers (flow-map trick): no seams, no runaway frequency
    float p0=fract(uRadPh), p1=fract(uRadPh+.5);
    float w0=1.-abs(1.-2.*p0), w1=1.-w0;
    vec2 L=w0*layer(s*exp(-p0*.6),uT,wamp)+w1*layer(s*exp(-p1*.6),uT+4.7,wamp);

    float core=mix(.5,1.,smoothstep(0.,.85,r));                   // deep charcoal-violet core
    float e=clamp(L.x*1.3-.2,0.,1.)*core;
    e=clamp(e*uBright*1.35+.05*uWarm*uBright,0.,1.05);
    vec3 c=ramp(e);
    c+=vec3(.9,.55,.32)*L.y*.35*uBright*core;                     // luminous filaments
    c=mix(c,c*vec3(.86,.95,1.12)+vec3(0.,.01,.035),uCool*.6);
    c*=mix(vec3(1.),vec3(1.06,1.,.9),uWarm);

    // Thin luminous rim with faint cool shimmer
    float rf=smoothstep(.62,1.,r);
    float shim=.5+.5*snoise(vec3(dir*1.3,uT*.8));
    vec3 rc=mix(vec3(.93,.62,.30),vec3(.98,.93,.85),rf);
    c+=rc*rf*rf*(.3+.4*uBright);
    c+=vec3(.35,.85,.95)*pow(rf,3.)*shim*(.12+.2*uCool);
    c+=vec3(.98,.93,.85)*smoothstep(1.-.03,1.-.004,r)*.45*uBright;

    col=c;
    mask=1.-smoothstep(1.-aa,1.+aa*.2,r);
  }

  vec3 outc=col*mask+hc*hA*(1.-mask);
  float outa=mask+hA*(1.-mask);

  // Muted: desaturate, dim, and show the mic-off glyph
  float lum=dot(outc,vec3(.3,.59,.11));
  outc=mix(outc,vec3(lum),.8*uMute);
  float k=uOpac*(1.-.45*uMute);
  outc*=k; outa*=k;
  vec2 gu=vec2(p.x,-p.y)*2.+.5;                                   // glyph box spans 0.5 of the orb radius
  vec2 gi=step(vec2(0.),gu)*step(gu,vec2(1.));
  vec4 g=texture2D(uGlyph,gu)*gi.x*gi.y*uMute*.9;
  outc=outc*(1.-g.a)+g.rgb; outa=outa*(1.-g.a)+g.a;

  outc+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.*outa;   // static dither
  gl_FragColor=vec4(outc,outa);
}`;

const UNIFORMS = ['uRes', 'uT', 'uRadPh', 'uSwPh', 'uRip', 'uLvl', 'uScale', 'uMute',
  'uSwirl', 'uWarm', 'uCool', 'uBright', 'uWarp', 'uHalo', 'uOpac', 'uGlyph'];

class ParticleOrb {
  constructor(canvas) {
    this.canvas = canvas;
    this.state = 'idle';
    this.level = 0; this.lp = 0;       // raw input, low-passed input
    this.lastLevelAt = -1e9;
    this.t = 0;                        // wall clock for the thinking pulse
    this.ph = { flow: 3.1, rad: 0, sw: 0, rip: 0 };   // integrated flow phases
    this.pressing = false;
    this.onPress = null;
    const I = ORB_STATES.idle;
    this.s = { amp: new Spring(0, 0.16),
      press: new Spring(0, 0.15), mute: new Spring(0, 0.4) };
    for (const k of STATE_KEYS) this.s[k] = new Spring(I[k], 0.6);

    this.gl = this._initGL();
    this.ctx = this.gl ? null : canvas.getContext('2d');

    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.raf = null; this.last = 0;
    this._onVis = () => { if (document.hidden) this._stop(); else this._start(); };
    this._onReduced = () => this._start();
    this._onDown = e => {
      if (!this._hit(e.clientX, e.clientY)) return;
      this.pressing = true; this.s.press.target = 1;
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      this._start();
    };
    this._onUp = e => {
      if (!this.pressing) return;
      this.pressing = false; this.s.press.target = 0; this._start();
      if (e.type === 'pointerup' && this._hit(e.clientX, e.clientY) && this.onPress) this.onPress();
    };
    this._onLost = e => { e.preventDefault(); this._stop(); this.lost = true; };
    this._onRestored = () => { this.lost = false; this.gl = this._initGL(); this._start(); };
    document.addEventListener('visibilitychange', this._onVis);
    this.reduced.addEventListener?.('change', this._onReduced);
    canvas.addEventListener('pointerdown', this._onDown);
    canvas.addEventListener('pointerup', this._onUp);
    canvas.addEventListener('pointercancel', this._onUp);
    canvas.addEventListener('webglcontextlost', this._onLost);
    canvas.addEventListener('webglcontextrestored', this._onRestored);
    this._ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => this._start()) : null;
    this._ro?.observe(canvas);
    this._start();
  }

  _initGL() {
    try {
      const gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
        || this.canvas.getContext('experimental-webgl');
      if (!gl) return null;
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr);
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(pr, 'a'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      this.u = {}; for (const n of UNIFORMS) this.u[n] = gl.getUniformLocation(pr, n);
      // Mic-off glyph texture (24-unit path box -> 128 px), premultiplied
      const g = document.createElement('canvas'); g.width = g.height = 128;
      const gc = g.getContext('2d');
      if (MIC_OFF) {
        gc.scale(128 / 24, 128 / 24); gc.lineWidth = 2; gc.lineCap = 'round'; gc.lineJoin = 'round';
        gc.strokeStyle = 'rgb(245,236,222)'; gc.stroke(MIC_OFF);
      }
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, g);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.uniform1i(this.u.uGlyph, 0);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      return gl;
    } catch (err) {
      console.warn('[orb] WebGL unavailable, using 2D fallback:', err.message || err);
      return null;
    }
  }

  setState(state) {
    if (!ORB_STATES[state]) state = 'idle';
    if (this.state === state) return;
    this.state = state;
    const st = ORB_STATES[state];
    for (const k of STATE_KEYS) this.s[k].target = st[k];
    this._start();
  }

  setLevel(v) {
    this.level = clamp(+v || 0, 0, 1);
    this.lastLevelAt = performance.now();
  }

  setMuted(on) { this.s.mute.target = on ? 1 : 0; this._start(); }

  _start() { if (!this.raf && !document.hidden && !this.lost) { this.last = performance.now(); this.raf = requestAnimationFrame(this._frame); } }
  _stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = null; }
  destroy() {
    this._stop(); this._ro?.disconnect();
    document.removeEventListener('visibilitychange', this._onVis);
    this.reduced.removeEventListener?.('change', this._onReduced);
    this.canvas.removeEventListener('pointerdown', this._onDown);
    this.canvas.removeEventListener('pointerup', this._onUp);
    this.canvas.removeEventListener('pointercancel', this._onUp);
    this.canvas.removeEventListener('webglcontextlost', this._onLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onRestored);
  }

  // Orb geometry in client coordinates: canvas is 1.7x the diameter, so R = width / 3.4.
  _geom() { const r = this.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, R: r.width / 3.4 }; }
  _hit(x, y) { const g = this._geom(); return Math.hypot(x - g.x, y - g.y) <= g.R; }

  _frame = (now) => {
    this.raf = null;
    const dt = Math.min(0.05, (now - this.last) / 1000 || 0.016);
    this.last = now; this.t += dt;
    const reduce = this.reduced.matches, st = this.state, s = this.s;

    // Input level: real if fed recently, else a slow synthetic envelope. Low-passed at ~4 Hz, then a
    // 0.16 s spring on top, so nothing above ~8 Hz reaches the pixels.
    const fresh = now - this.lastLevelAt < 400;
    let input = 0;
    if (st === 'listening' || st === 'speaking') {
      if (fresh) input = this.level;
      else if (st === 'speaking') { const t = this.t; input = 0.35 + 0.22 * Math.sin(t * 2.1) * Math.sin(t * 0.7 + 1) + 0.12 * Math.sin(t * 3.3); }
    }
    const hz = st === 'speaking' ? 1.5 : 4, resp = st === 'speaking' ? 0.4 : 0.16;   // speaking swells slowly
    this.lp += (input - this.lp) * (1 - Math.exp(-dt * 2 * Math.PI * hz));
    s.amp.k = Math.pow((2 * Math.PI) / resp, 2); s.amp.c = 2 * Math.sqrt(s.amp.k);
    s.amp.target = reduce ? 0 : Math.min(1, Math.pow(this.lp, 0.6) * 1.15);

    for (const k in s) s[k].step(dt);

    // Integrate flow phases (frozen under reduced motion; muted flow is nearly frozen)
    if (!reduce) {
      const v = k => s[k].value, live = 1 - 0.93 * clamp(v('mute'), 0, 1), amp = v('amp');
      this.ph.flow += dt * v('speed') * live * (1 + 0.6 * amp * clamp(v('warm'), 0, 1));
      this.ph.rad += dt * v('radial') * (0.06 + 0.2 * amp) * live;
      this.ph.sw += dt * v('swirl') * 0.4 * live;
      this.ph.rip += dt * 1.6 * live;
    }

    if (this.gl) this._drawGL(reduce); else this._draw2D(reduce);

    const moving = Object.values(s).some(sp => !sp.settled);
    if (!reduce || moving) this.raf = requestAnimationFrame(this._frame);   // reduced motion sleeps once settled
  };

  _fit() {
    const c = this.canvas, r = c.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return { w: r.width || 1, h: r.height || 1, dpr };
  }

  // Parameters shared by both renderers
  _params(reduce) {
    const v = k => this.s[k].value;
    const pulse = reduce ? 0 : v('pulse') * 0.08 * Math.sin(this.t * 2 * Math.PI * 0.8);
    const amp = v('amp'), spk = clamp(v('warm'), 0, 1), lis = clamp(v('cool'), 0, 1);
    return {
      amp, spk, lis, pulse,
      bright: clamp(v('bright') * (1 + pulse + (reduce ? 0 : 0.12 * amp * spk)), 0, 1.0),
      scale: (1 + lis * 0.03 * (2 * amp - 1) * 0.7 + spk * 0.02 * amp) * (1 - 0.03 * v('press')),
      mute: clamp(v('mute'), 0, 1), opac: clamp(v('opac'), 0, 1), v,
    };
  }

  _drawGL(reduce) {
    const { w, h } = this._fit(), gl = this.gl, u = this.u, P = this._params(reduce), v = P.v;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform1f(u.uT, this.ph.flow); gl.uniform1f(u.uRadPh, this.ph.rad);
    gl.uniform1f(u.uSwPh, this.ph.sw); gl.uniform1f(u.uRip, this.ph.rip);
    gl.uniform1f(u.uLvl, P.amp); gl.uniform1f(u.uScale, P.scale);
    gl.uniform1f(u.uMute, P.mute);
    gl.uniform1f(u.uSwirl, clamp(v('swirl'), 0, 1)); gl.uniform1f(u.uWarm, P.spk); gl.uniform1f(u.uCool, P.lis);
    gl.uniform1f(u.uBright, P.bright); gl.uniform1f(u.uWarp, v('warp')); gl.uniform1f(u.uHalo, v('halo'));
    gl.uniform1f(u.uOpac, P.opac);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  // Fallback: soft gradient orb with the same states (warm/cool tint, brightness, halo, mute, drifting glow)
  _draw2D(reduce) {
    const { w, h, dpr } = this._fit(), ctx = this.ctx, P = this._params(reduce), v = P.v;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2, R = (w / 3.4) * P.scale;
    const L = (a, b, t) => a + (b - a) * t;
    const tone = (r, g, b) => {   // cool/warm tint then mute desaturation
      r = L(r, r * 0.86, P.lis); b = L(b, Math.min(255, b * 1.15 + 8), P.lis);
      r = L(r, Math.min(255, r * 1.06), P.spk); b = L(b, b * 0.9, P.spk);
      const m = 0.3 * r + 0.59 * g + 0.11 * b, k = 0.8 * P.mute;
      return `${L(r, m, k) | 0},${L(g, m, k) | 0},${L(b, m, k) | 0}`;
    };
    ctx.globalAlpha = clamp(P.opac * (1 - 0.45 * P.mute), 0, 1);
    const hA = clamp(v('halo') * (0.5 + P.bright) * 0.5, 0, 0.7);
    const hg = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.7);
    hg.addColorStop(0, `rgba(${tone(226, 130, 60)},${hA})`); hg.addColorStop(1, `rgba(${tone(226, 130, 60)},0)`);
    ctx.fillStyle = hg; ctx.fillRect(0, 0, w, h);
    ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip();
    ctx.fillStyle = `rgb(${tone(20, 12, 28)})`; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    const a = this.ph.flow * 2, b = P.bright;
    [[196, 77, 43, 0.9, 0.0, 0.55], [232, 156, 76, 0.7, 2.1, 0.45], [245, 236, 222, 0.35, 4.2, 0.35]].forEach(([r, g, bl, al, ph, sz]) => {
      const x = cx + Math.cos(a + ph) * R * 0.4, y = cy + Math.sin(a * 0.8 + ph) * R * 0.4;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, R * (sz + 0.5));
      gr.addColorStop(0, `rgba(${tone(r, g, bl)},${al * b})`); gr.addColorStop(1, `rgba(${tone(r, g, bl)},0)`);
      ctx.fillStyle = gr; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    });
    ctx.restore();
    ctx.lineWidth = 1; ctx.strokeStyle = `rgba(${tone(245, 220, 190)},${0.5 * b})`;
    ctx.beginPath(); ctx.arc(cx, cy, R - 0.5, 0, 7); ctx.stroke();
    if (P.mute > 0.01 && MIC_OFF) {
      const g = (R * 0.5) / 24;
      ctx.save(); ctx.globalAlpha = P.mute * 0.9; ctx.translate(cx - 12 * g, cy - 12 * g); ctx.scale(g, g);
      ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgb(245,236,222)';
      ctx.stroke(MIC_OFF); ctx.restore();
    }
    ctx.globalAlpha = 1;
  }
}

// Kept for compatibility; the orb sizes its own backing store.
function resizeOrbCanvas(canvas) {
  const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = r.width * dpr; canvas.height = r.height * dpr;
}

window.ParticleOrb = ParticleOrb;
window.resizeOrbCanvas = resizeOrbCanvas;
