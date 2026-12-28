// WebGL2 renderer: exhaust gas simulation + photo composite.
(function () {
  'use strict';
  const PHOTO_W = 2000, PHOTO_H = 1125;          // coordinate space used throughout
  const FOCUS = [0.47, 0.47];                    // kept in frame when the screen is not 16:9
  const BOX = [630, 500, 240, 160];              // simulated region around the exhaust
  const VEL = [192, 128], DYE = [480, 320];
  const STEP = 1 / 60, PRESSURE_PASSES = 14;
  const MAX_PIXELS = 3840 * 2160;

  const rand = (a, b) => a + Math.random() * (b - a);
  const wrap = v => v - Math.floor(v);

  function loadImage(src) {
    return new Promise((ok, fail) => {
      const i = new Image();
      i.onload = () => ok(i); i.onerror = () => fail(new Error('image failed to load'));
      i.src = src;
    });
  }

  // Tileable fractal noise, four independent channels, each stretched to 0..1.
  function noisePixels(size) {
    const out = new Uint8Array(size * size * 4);
    for (let ch = 0; ch < 4; ch++) {
      const sum = new Float32Array(size * size);
      let amp = 1;
      for (let cells = 5; cells <= 80; cells *= 2, amp *= 0.5) {
        const g = new Float32Array(cells * cells * 2);
        for (let i = 0; i < g.length; i += 2) { const a = Math.random() * 6.2832; g[i] = Math.cos(a); g[i + 1] = Math.sin(a); }
        const dot = (cx, cy, dx, dy) => { const k = ((cy % cells) * cells + (cx % cells)) * 2; return g[k] * dx + g[k + 1] * dy; };
        const fade = t => t * t * t * (t * (t * 6 - 15) + 10);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const fx = x / size * cells, fy = y / size * cells, ix = fx | 0, iy = fy | 0, dx = fx - ix, dy = fy - iy;
          const u = fade(dx), v = fade(dy);
          const a = dot(ix, iy, dx, dy), b = dot(ix + 1, iy, dx - 1, dy);
          const c = dot(ix, iy + 1, dx, dy - 1), d = dot(ix + 1, iy + 1, dx - 1, dy - 1);
          sum[y * size + x] += amp * (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v);
        }
      }
      let sq = 0; for (const s of sum) sq += s * s;
      const k = 0.19 / Math.sqrt(sq / sum.length);
      for (let i = 0; i < sum.length; i++) out[i * 4 + ch] = Math.max(0, Math.min(255, (0.5 + sum[i] * k) * 255));
    }
    return out;
  }

  // Smooth 1-D random signal (0..1) that never repeats.
  function wander(rate) {
    let a = Math.random(), b = Math.random(), t = 0;
    return dt => { t += dt * rate; while (t >= 1) { t -= 1; a = b; b = Math.random(); } const s = t * t * (3 - 2 * t); return a + (b - a) * s; };
  }

  async function create(canvas, settings) {
    const A = window.WP_ASSETS;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('WebGL2 not available');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float'))
      throw new Error('Float render targets not available');
    const [photo, patch, car, scene, bloom] = await Promise.all([A.photo, A.patch, A.car, A.scene, A.bloom].map(loadImage));

    // ---- programs
    const terms = A.streamTerms;
    const pow = (v, n) => n ? '*' + Array(n).fill(v).join('*') : '';
    const sum = terms.map(([i, j], k) => `+uC[${k}]${pow('x', i)}${pow('y', j)}`).join('');
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    function program(fs) {
      const p = gl.createProgram();
      for (const [type, src] of [[gl.VERTEX_SHADER, SHADERS.quad], [gl.FRAGMENT_SHADER, fs]]) {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader error');
        gl.attachShader(p, s);
      }
      gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link error');
      const loc = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace('[0]', ''); loc[name] = gl.getUniformLocation(p, name); }
      return { p, loc };
    }
    const P = {};
    for (const k of ['curl', 'velocity', 'divergence', 'pressure', 'project', 'dye']) P[k] = program(SHADERS[k]);
    P.composite = program(SHADERS.composite.replace('STREAM_N', terms.length).replace('STREAM_SUM', sum));

    // ---- textures
    function texture(min, mag, wrapMode) {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
      return t;
    }
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    function fromImage(img, mips) {
      const t = texture(mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      return t;
    }
    const tPhoto = fromImage(photo, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, A.patchXY[0], A.patchXY[1], gl.RGBA, gl.UNSIGNED_BYTE, patch);
    gl.generateMipmap(gl.TEXTURE_2D);
    const tCar = fromImage(car), tScene = fromImage(scene), tBloom = fromImage(bloom);
    const tNoise = texture(gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, gl.REPEAT);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noisePixels(256));
    gl.generateMipmap(gl.TEXTURE_2D);

    function target([w, h], mips) {
      const t = texture(mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR, gl.LINEAR, gl.CLAMP_TO_EDGE);
      gl.texStorage2D(gl.TEXTURE_2D, mips ? 7 : 1, gl.RGBA16F, w, h);
      const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Float render targets not supported');
      gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      return { t, f, w, h };
    }
    const pair = (s, m) => { const a = [target(s, m), target(s, m)]; a.swap = () => a.reverse(); return a; };
    const vel = pair(VEL), prs = pair(VEL), dye = pair(DYE, true), curl = target(VEL), div = target(VEL);

    // ---- drawing helper
    function draw(prog, dst, uniforms, textures) {
      gl.useProgram(prog.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null);
      gl.viewport(0, 0, dst ? dst.w : canvas.width, dst ? dst.h : canvas.height);
      let unit = 0;
      for (const k in textures) if (prog.loc[k]) {
        gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, textures[k]); gl.uniform1i(prog.loc[k], unit++);
      }
      for (const k in uniforms) {
        const l = prog.loc[k], v = uniforms[k]; if (!l) continue;
        if (typeof v === 'number') gl.uniform1f(l, v);
        else if (k === 'uC') gl.uniform1fv(l, v);
        else gl['uniform' + v.length + 'fv'](l, v);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // ---- exhaust: throttle, wobble and the occasional longer burst
    const wThrottle = wander(5.5), wSlow = wander(0.45), wAngle = wander(3.2), wAngle2 = wander(0.7), wWidth = wander(4);
    const offJet = [Math.random(), Math.random(), Math.random(), Math.random()];
    let burst = 0, burstPeak = 0, nextBurst = rand(2, 5), burstAge = 9;
    const cell = [BOX[2] / VEL[0], BOX[3] / VEL[1]];

    function stepFlame() {
      const dt = STEP;
      if ((nextBurst -= dt) < 0) { nextBurst = rand(3.5, 10); burstPeak = rand(0.55, 1); burstAge = 0; }
      burstAge += dt;
      burst = burstPeak * Math.min(burstAge / 0.12, 1) * Math.exp(-Math.max(burstAge - 0.22, 0) / 0.28);
      const throttle = 0.66 + 0.26 * wThrottle(dt) + 0.2 * wSlow(dt) + 0.25 * burst;
      const jet = [180 + 95 * throttle + 95 * burst,
        Math.PI - 0.2 - (wAngle(dt) - 0.5) * 0.55 - (wAngle2(dt) - 0.5) * 0.3, throttle, 9 + 3 * wWidth(dt) + 1.5 * burst];
      const cool = 2.3 - 0.7 * throttle - 0.55 * burst;
      // noise travels with the gas, at unrelated rates so the pattern never lines up again
      const r = [1.13, -0.31, 1.71, 0.23];
      for (let i = 0; i < 4; i++) offJet[i] = wrap(offJet[i] + r[i] * dt);
      const base = { B: BOX, cell, dt, uJet: jet, uOffA: offJet, uCool: cool };

      draw(P.curl, curl, base, { uVel: vel[0].t });
      draw(P.velocity, vel[1], base, { uVel: vel[0].t, uDye: dye[0].t, uAux: curl.t, uNoise: tNoise }); vel.swap();
      draw(P.divergence, div, base, { uVel: vel[0].t, uDye: dye[0].t });
      for (let i = 0; i < PRESSURE_PASSES; i++) { draw(P.pressure, prs[1], base, { uAux: prs[0].t, uDye: div.t }); prs.swap(); }
      draw(P.project, vel[1], base, { uVel: vel[0].t, uAux: prs[0].t }); vel.swap();
      draw(P.dye, dye[1], base, { uVel: vel[0].t, uDye: dye[0].t, uNoise: tNoise }); dye.swap();
    }

    // ---- light pools: one passes every so often, front of the car to the back
    const sweeps = [{ wait: 1.5 }, { wait: 7 }];
    function stepLight(dt) {
      return sweeps.flatMap(s => {
        if (s.wait > 0) { s.wait -= dt; if (s.wait > 0) return [-9999, 0]; s.t = 0; s.dur = rand(4.5, 7.5); s.amp = rand(0.55, 1); }
        s.t += dt / s.dur;
        if (s.t >= 1) { s.wait = rand(3, 9); return [-9999, 0]; }
        return [1900 - 1800 * s.t, s.amp * Math.sin(Math.PI * s.t) ** 0.5];
      });
    }

    // ---- slow scrolling layers (offsets are wrapped so precision holds for weeks of uptime)
    const RATE = [
      [0.035, 0.13, 0.19, 0.085],      // sway, asphalt broad, asphalt fine, rail glints
      [0.021, 0.013, 0.016, 0.009],    // ambient level, bloom, haze detail
      [0.42, 0.55, 0.019, -0.006]];    // heat shimmer, haze
    const scroll = RATE.map(r => r.map(Math.random));
    const uC = new Float32Array(terms.map(t => t[2]));

    let bank = 0, frame = 0;
    function resize() {
      const dpr = window.devicePixelRatio || 1;
      let w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      const k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
      w = Math.round(w * k); h = Math.round(h * k);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      const s = Math.max(w / PHOTO_W, h / PHOTO_H), vw = w / s, vh = h / s;     // "cover", aspect preserved
      return { sharp: s * PHOTO_W > photo.width * 1.02 ? 1 : 0, view: [(PHOTO_W - vw) * FOCUS[0], (PHOTO_H - vh) * FOCUS[1], vw, vh] };
    }

    function render(dt) {
      bank = Math.min(bank + dt, 0.1);
      let stepped = false;
      while (bank >= STEP) { stepFlame(); bank -= STEP; stepped = true; }
      if (stepped) { gl.bindTexture(gl.TEXTURE_2D, dye[0].t); gl.generateMipmap(gl.TEXTURE_2D); }
      scroll.forEach((s, i) => s.forEach((v, j) => { s[j] = wrap(v + RATE[i][j] * dt); }));
      const { view, sharp } = resize();
      draw(P.composite, null, {
        uView: view, B: BOX, uSharp: sharp, uC, uFrame: frame = (frame + 1) % 64,
        uScrollA: scroll[0], uScrollB: scroll[1], uScrollC: scroll[2], uSweep: stepLight(dt),
        uAmount: [settings.flame, settings.lighting, settings.motion, settings.atmosphere]
      }, { uPhoto: tPhoto, uCar: tCar, uScene: tScene, uBloom: tBloom, uNoise: tNoise, uDye: dye[0].t });
    }

    for (let i = 0; i < 90; i++) stepFlame();          // flame is already burning on the first frame
    return { render };
  }

  window.Scene = { create };
})();
