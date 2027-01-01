// The reactor core: every ring, tooth and spark is drawn by three small shaders in one WebGL2
// canvas. No library, so it is on screen before anything else has loaded, and it is the same
// object throughout: it assembles during boot, listens and speaks in the HUD, comes apart as you
// scroll, and becomes the doorway to the galaxy.
import { clamp, damp, reducedMotion } from './lib.js';

const TAU = Math.PI * 2;
const SEG = 144; // steps around each ring
const BARS = 32;
const LEAN = reducedMotion ? 0 : 1; // the core leans towards the pointer

// Ring styles understood by the fragment shader.
const LINE = 0, TEETH = 1, SCALE = 2, SPECTRUM = 3, GLOW = 4;
// Ring tints: the state colour, white-hot, amber.
const MAIN = 0, HOT = 1, AMBER = 2;

// [rIn, rOut, depth, turns/s, count, duty, arcStart, arcLen, alpha, tint, style, react, delay, skew, gyroX, gyroY]
const RINGS = [
  [1.085, 1.089, -1.0, 0.030, 0, 0, 0.00, 0.62, 0.42, MAIN, LINE, 0.2, 0.62, 0, 0.0, 0.0],
  [1.070, 1.094, -1.0, 0.030, 0, 0, 0.66, 0.05, 0.85, MAIN, LINE, 0.2, 0.68, 0, 0.0, 0.0],
  [0.985, 1.015, -0.9, 0.006, 180, 0.22, 0, 1, 0.50, MAIN, SCALE, 0.0, 0.50, 0, 0, 0],
  [0.962, 0.966, -0.8, 0, 0, 0, 0, 1, 0.34, MAIN, LINE, 0.1, 0.46, 0, 0, 0],
  [0.898, 0.944, -0.7, -0.018, 3, 0.86, 0, 1, 0.36, MAIN, TEETH, 0.2, 0.42, 0.012, 0, 0],
  [1.030, 1.052, -0.9, -0.018, 0, 0, 0.27, 0.075, 1.00, AMBER, LINE, 0.2, 0.60, 0, 0, 0],
  [0.800, 0.886, -0.5, 0, 96, 0.46, 0, 1, 0.80, MAIN, SPECTRUM, 0.0, 0.40, 0, 0, 0],
  [0.786, 0.790, -0.4, 0, 0, 0, 0, 1, 0.50, MAIN, LINE, 0.0, 0.34, 0, 0, 0],
  [0.560, 0.800, -0.3, 0, 0, 0, 0, 1, 0.16, MAIN, GLOW, 1.0, 0.30, 0, 0, 0],
  [0.622, 0.744, -0.2, 0.022, 48, 0.60, 0, 1, 0.74, MAIN, TEETH, 0.6, 0.28, 0.85, 0, 0],
  [0.603, 0.607, 0.0, 0, 0, 0, 0, 1, 0.60, MAIN, LINE, 0.2, 0.26, 0, 0, 0],
  [0.528, 0.566, 0.15, -0.055, 24, 0.48, 0, 1, 0.42, MAIN, TEETH, 0.4, 0.22, 0, 0, 0],
  [0.462, 0.500, 0.35, 0.120, 2, 0.66, 0, 1, 0.90, MAIN, TEETH, 0.8, 0.18, 0, 0, 0],
  [0.408, 0.444, 0.5, -0.030, 72, 0.26, 0, 1, 0.55, MAIN, SCALE, 0.3, 0.14, 0, 0, 0],
  [0.292, 0.384, 0.7, 0.016, 10, 0.76, 0, 1, 0.66, HOT, TEETH, 1.0, 0.08, 0, 0, 0],
  [0.268, 0.274, 0.85, 0, 0, 0, 0, 1, 0.90, HOT, LINE, 1.0, 0.04, 0, 0, 0],
  [1.160, 1.1645, 0.0, 0.080, 0, 0, 0, 0.84, 0.40, MAIN, LINE, 0.4, 0.74, 0, 1.18, 0.35],
  [1.210, 1.2140, 0.0, -0.060, 0, 0, 0, 0.72, 0.30, MAIN, LINE, 0.4, 0.80, 0, -1.02, 0.75],
];

const COMMON = `#version 300 es
precision highp float;
uniform vec2 uRes; uniform vec3 uPlace; uniform vec2 uTilt; uniform vec2 uMouse;
uniform float uSpin, uTime, uLevel, uBuild, uExplode, uAlpha, uPx;
const float TAU = 6.2831853;
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec4 project(vec3 p) {
  p.yz = rot(uTilt.x) * p.yz; p.xz = rot(uTilt.y) * p.xz;
  float w = (4.2 - p.z) / 4.2;
  return vec4((uPlace.xy + p.xy / w * uPlace.z) / (uRes * .5) * w, 0., w);
}`;

const RING_VS = `${COMMON}
layout(location=0) in vec2 aP;
layout(location=1) in vec4 a; layout(location=2) in vec4 b; layout(location=3) in vec4 c; layout(location=4) in vec4 d;
out float vR; out float vT; flat out vec4 fA; flat out vec4 fB; flat out vec4 fC; flat out float fIn; flat out float fSkew;
void main() {
  float k = clamp((uBuild * 1.45 - d.x) / .45, 0., 1.); k = 1. - pow(1. - k, 3.);
  float grow = mix(1.4, 1., k) * (1. + c.w * uLevel * .045);
  float r = mix(a.x - 1.5 * uPx, a.y + 1.5 * uPx, aP.y);
  float ang = aP.x * TAU + (uSpin * a.w + b.z) * TAU + (1. - k) * 2.4;
  vec3 p = vec3(cos(ang), sin(ang), 0.) * r * grow;
  p.yz = rot(d.z) * p.yz; p.xz = rot(d.w) * p.xz;
  p.z += a.z * (.10 + uExplode * 1.25);
  gl_Position = project(p);
  vR = r; vT = aP.x; fA = a; fB = b; fC = c; fIn = k; fSkew = d.y;
}`;

const RING_FS = `#version 300 es
precision highp float;
in float vR; in float vT; flat in vec4 fA; flat in vec4 fB; flat in vec4 fC; flat in float fIn; flat in float fSkew;
uniform vec3 uCol, uHot, uAmb; uniform float uAlpha, uTime, uLevel; uniform float uBars[${BARS}];
out vec4 o;
float teeth(float x, float duty) { float f = abs(fract(x) - .5), w = fwidth(x); return 1. - smoothstep(duty * .5 - w, duty * .5 + w, f); }
void main() {
  float aa = fwidth(vR) + 1e-5, style = fC.z, n = fB.x;
  float u = clamp((vR - fA.x) / (fA.y - fA.x), 0., 1.);
  float m = smoothstep(fA.x - aa, fA.x + aa, vR) * (1. - smoothstep(fA.y - aa, fA.y + aa, vR));
  float arc = fB.w * fIn;
  if (arc < .999) { float w = fwidth(vT) * 1.5; m *= smoothstep(0., w, vT) * (1. - smoothstep(arc - w, arc, vT)); }
  if (style > .5 && style < 1.5) m *= teeth(vT * n + fSkew * (u - .5), fB.y) * (.55 + .45 * u + .5 * smoothstep(.86, 1., u)); // lit along the outer edge
  else if (style > 1.5 && style < 2.5) {
    float major = step(.5, 1. - mod(floor(vT * n), 5.));
    m *= teeth(vT * n, fB.y) * mix(step(.55, u) * .6, 1., major);
  } else if (style > 2.5 && style < 3.5) {
    float cell = floor(vT * n); float half_ = n * .5; float i = abs(cell - half_) / half_ * ${BARS - 1}.;
    int j = int(i); float h = mix(uBars[j], uBars[min(j + 1, ${BARS - 1})], fract(i));
    m *= teeth(vT * n, fB.y) * (1. - smoothstep(h - .06, h + .02, u)) * (.45 + .55 * h);
  } else if (style > 3.5) m = exp(-pow((u - .5) * 4.2, 2.)) * (.55 + 1.5 * uLevel);
  vec3 col = fC.y < .5 ? uCol : fC.y < 1.5 ? uHot : uAmb;
  o = vec4(col * m * fC.x * fIn * uAlpha, 1.);
}`;

const DUST_VS = `${COMMON}
layout(location=0) in vec4 aQ; // unit direction, seed
out float vA; out float vHot;
void main() {
  float inner = step(aQ.w, .5), s = fract(aQ.w * 2.);
  float t = uTime * (.2 + s * .35);
  vec3 dir = aQ.xyz;
  // Half the sparks are the living nucleus, half drift around the machine in a loose disc.
  float wob = sin(dir.x * 5. + uTime * 1.7) * sin(dir.y * 6. - uTime * 1.3) * sin(dir.z * 4. + uTime);
  vec3 p = mix(vec3(rot(t * .25) * dir.xy * (.45 + s * 1.15), dir.z * .35), dir * (.205 + .03 * s + wob * (.02 + .09 * uLevel)), inner);
  p.xz = rot(inner * uTime * .3) * p.xz;
  p *= mix(2.6 - s, 1., smoothstep(0., .9, uBuild));
  gl_Position = project(p);
  // The pointer pushes drifting sparks aside.
  vec2 px = gl_Position.xy / gl_Position.w * uRes * .5; vec2 away = px - uMouse; float dist = length(away) + 1.;
  px += away / dist * exp(-dist * dist / (uPlace.z * uPlace.z * .05)) * uPlace.z * .14 * (1. - inner);
  gl_Position.xy = px / (uRes * .5) * gl_Position.w;
  gl_PointSize = clamp(uPlace.z * (inner > .5 ? .010 : .0085) * (.6 + s), 1.4, 7.) / gl_Position.w;
  vA = (inner > .5 ? .55 + .45 * uLevel : .28 + .3 * sin(uTime * (1. + s * 2.) + s * 40.) * .6) * smoothstep(.0, .5, uBuild);
  vHot = inner;
}`;
const DUST_FS = `#version 300 es
precision highp float;
in float vA; in float vHot; uniform vec3 uCol, uHot; uniform float uAlpha; out vec4 o;
void main() { float d = length(gl_PointCoord - .5) * 2.; o = vec4(mix(uCol, uHot, vHot * .7) * max(0., 1. - d * d) * vA * uAlpha, 1.); }`;

// The room behind the core: faint dot grid that lights up under the pointer, the core's own
// light, and shockwaves.
const ROOM_VS = `#version 300 es
void main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;
const ROOM_FS = `#version 300 es
precision highp float;
uniform vec2 uRes, uMouse; uniform vec3 uPlace, uCol, uHot; uniform vec4 uWave; uniform float uLevel, uTime, uAlpha, uBuild, uDpr;
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 p = gl_FragCoord.xy - uRes * .5, c = p - uPlace.xy;
  float d = length(c) / uPlace.z, v = length(p / uRes);
  vec3 col = mix(vec3(.010, .030, .050), vec3(.002, .006, .014), smoothstep(.1, .85, v));
  col += uCol * .085 * exp(-d * d * .55) * (.7 + 1.2 * uLevel) * uAlpha * uBuild;
  float n = exp(-d * d * 46.) * (1.05 + .6 * uLevel) + exp(-d * 5.) * .22 * (.6 + uLevel);
  col += mix(uCol, uHot, exp(-d * 9.)) * n * uAlpha * uBuild;
  float cell = 30. * uDpr; vec2 g = abs(fract(p / cell) - .5) * cell;
  float dotMask = 1. - smoothstep(.7 * uDpr, 1.5 * uDpr, length(g));
  float lit = exp(-dot(p - uMouse, p - uMouse) / (36000. * uDpr * uDpr));
  col += uCol * dotMask * (.055 + .5 * lit) * uBuild;
  if (uWave.w > 0.) {
    float w = length(p - uWave.xy), r = uWave.z * uRes.x * .75, k = (w - r) / (34. * uDpr);
    col += mix(uCol, uHot, .35) * (exp(-k * k) * .30 + exp(-abs(k) * .22) * .05) * uWave.w * (1. + 2. * dotMask);
  }
  o = vec4(col + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'shader failed');
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
    const name = gl.getActiveUniform(p, i).name;
    u[name.replace('[0]', '')] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

const COLORS = { // state -> [core colour, hot colour]
  idle: [[0.33, 0.80, 1.0], [0.72, 0.94, 1.0]],
  listening: [[0.36, 1.0, 0.72], [0.88, 1.0, 0.95]],
  thinking: [[1.0, 0.70, 0.26], [1.0, 0.93, 0.78]],
  speaking: [[0.38, 0.86, 1.0], [0.84, 0.98, 1.0]],
};
const AMBER_RGB = [1.0, 0.66, 0.24];

export function createCore(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance', desynchronized: true });
  if (!gl) return null; // no WebGL2: the HUD still works, without the core
  const ring = program(gl, RING_VS, RING_FS), dust = program(gl, DUST_VS, DUST_FS), room = program(gl, ROOM_VS, ROOM_FS);

  const ringVao = gl.createVertexArray();
  gl.bindVertexArray(ringVao);
  const strip = new Float32Array((SEG + 1) * 4);
  for (let i = 0; i <= SEG; i++) strip.set([i / SEG, 0, i / SEG, 1], i * 4);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, strip, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(RINGS.flat()), gl.STATIC_DRAW);
  for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(i + 1); gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 64, i * 16); gl.vertexAttribDivisor(i + 1, 1); }

  const SPARKS = innerWidth < 700 ? 900 : 2000;
  const dustVao = gl.createVertexArray();
  gl.bindVertexArray(dustVao);
  const seeds = new Float32Array(SPARKS * 4);
  for (let i = 0; i < SPARKS; i++) { // evenly spread directions (Fibonacci sphere)
    const y = 1 - (2 * (i + 0.5)) / SPARKS, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    seeds.set([Math.cos(a) * r, y, Math.sin(a) * r, Math.random()], i * 4);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  const roomVao = gl.createVertexArray();
  gl.blendFunc(gl.ONE, gl.ONE);

  // Where the core is heading. x, y and size are CSS pixels from the middle of the window.
  const goal = { x: 0, y: 0, size: 260, explode: 0, tiltX: 0, tiltY: 0, alpha: 1, build: 0 };
  const now = { ...goal };
  const col = [...COLORS.idle[0]], hot = [...COLORS.idle[1]];
  const mouse = { x: 1e5, y: 1e5, tx: 0, ty: 0 };
  const bars = new Float32Array(BARS);
  let spin = 0, time = 0, state = 'idle', level = 0.15, wave = null, dpr = 1, quality = 1, slow = 0;
  let speed = 1;

  function resize() {
    dpr = Math.min(devicePixelRatio || 1, 1.5) * quality;
    canvas.width = Math.max(1, Math.round(innerWidth * dpr));
    canvas.height = Math.max(1, Math.round(innerHeight * dpr));
  }
  resize();
  addEventListener('resize', resize);

  function uniforms({ u }) {
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform3f(u.uPlace, now.x * dpr, -now.y * dpr, now.size * dpr);
    if (u.uTilt) gl.uniform2f(u.uTilt, now.tiltX - mouse.ty * LEAN * 0.16, now.tiltY + mouse.tx * LEAN * 0.2);
    if (u.uMouse) gl.uniform2f(u.uMouse, mouse.x * dpr, -mouse.y * dpr);
    for (const [name, v] of [['uSpin', spin], ['uTime', time], ['uLevel', level], ['uBuild', now.build], ['uExplode', now.explode], ['uAlpha', now.alpha], ['uPx', 1 / (now.size * dpr)], ['uDpr', dpr]]) if (u[name]) gl.uniform1f(u[name], v);
    gl.uniform3fv(u.uCol, col); gl.uniform3fv(u.uHot, hot);
    if (u.uAmb) gl.uniform3fv(u.uAmb, AMBER_RGB);
    if (u.uBars) gl.uniform1fv(u.uBars, bars);
  }

  return {
    goal, now,
    jump(values) { Object.assign(goal, values); Object.assign(now, values); },
    setState(s) { state = COLORS[s] ? s : 'idle'; },
    setPointer(x, y) { mouse.x = x - innerWidth / 2; mouse.y = y - innerHeight / 2; mouse.gx = mouse.x / (innerWidth / 2); mouse.gy = mouse.y / (innerHeight / 2); },
    pulse(x = now.x, y = now.y, strength = 1) { if (!reducedMotion) wave = { x, y, t: 0, strength }; },
    // dt in seconds; lvl 0..1 is how loud JARVIS is; spectrum fills `bars` when there is real audio.
    render(dt, lvl, spectrum, rate = 5) {
      for (const k in goal) now[k] = damp(now[k], goal[k], k === 'build' ? 2.2 : rate, dt);
      level = damp(level, lvl, 14, dt);
      const [c, h] = COLORS[state];
      for (let i = 0; i < 3; i++) { col[i] = damp(col[i], c[i], 6, dt); hot[i] = damp(hot[i], h[i], 6, dt); }
      speed = damp(speed, state === 'thinking' ? 5 : state === 'listening' ? 1.8 : state === 'speaking' ? 1.5 : 1, 3, dt);
      if (!reducedMotion) { spin += dt * speed; time += dt; }
      mouse.tx = damp(mouse.tx, clamp(mouse.gx || 0, -1, 1), 4, dt); mouse.ty = damp(mouse.ty, clamp(mouse.gy || 0, -1, 1), 4, dt);
      spectrum(bars, time);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.useProgram(room.p); uniforms(room);
      if (wave) { wave.t += dt / 1.15; if (wave.t >= 1) wave = null; }
      if (wave) gl.uniform4f(room.u.uWave, wave.x * dpr, -wave.y * dpr, 1 - Math.pow(1 - wave.t, 2.2), Math.pow(1 - wave.t, 1.6) * wave.strength);
      else gl.uniform4f(room.u.uWave, 0, 0, 0, 0);
      gl.bindVertexArray(roomVao); gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (now.alpha < 0.01) return;
      gl.enable(gl.BLEND);
      gl.useProgram(ring.p); uniforms(ring);
      gl.bindVertexArray(ringVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, RINGS.length);
      gl.useProgram(dust.p); uniforms(dust);
      gl.bindVertexArray(dustVao); gl.drawArrays(gl.POINTS, 0, SPARKS);
    },
    // Called once a second with the measured frame rate: trade sharpness for smoothness if needed.
    adapt(fps) {
      slow = fps && fps < 54 ? slow + 1 : 0;
      if (slow >= 2 && quality > 0.6) { quality = Math.max(0.6, quality - 0.15); slow = 0; resize(); }
    },
    get quality() { return quality; },
  };
}
