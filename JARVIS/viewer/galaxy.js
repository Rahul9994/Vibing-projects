// The galaxy: every note is a star, every link between notes a thread. Loaded and started only
// when it is first opened, and fully paused whenever the HUD is showing.
import * as THREE from 'three';
import ForceGraph3D from '3d-force-graph';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { $, clamp, data, endId, everyFrame, groupColor, neighbours, nodeById, on, reducedMotion } from './lib.js';

const SHOW_ALL_LABELS = data.nodes.length <= 90;

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  [[0, 1], [0.18, 0.55], [0.45, 0.12], [1, 0]].forEach(([at, a]) => grad.addColorStop(at, `rgba(255,255,255,${a})`));
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

function makeLabel(text, big) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = `${big ? 700 : 600} 44px Saira, "Segoe UI", sans-serif`;
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 24;
  c.width = w; c.height = 60;
  g.font = font;
  g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.9)'; g.shadowBlur = 8;
  g.fillStyle = big ? '#ffffff' : '#dcefff';
  g.fillText(text, 12, 31);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.8 }));
  const h = big ? 8 : 5.2;
  sprite.scale.set(h * (w / 60), h, 1);
  return sprite;
}

export function createGalaxy(el, { onPick, onClear }) {
  const glowTex = glowTexture();
  const sphereGeo = new THREE.SphereGeometry(1, 20, 16);
  const radius = (n) => (n.meta?.kind === 'profile' ? 11 : 2.4 + Math.sqrt(n.degree || 0) * 1.25);
  let orbits = null; // rings around the star that is you

  function makeNode(n) {
    const me = n.meta?.kind === 'profile';
    const color = new THREE.Color(me ? '#8fe6ff' : groupColor(n.group));
    const r = radius(n);
    const group = new THREE.Group();
    const core = new THREE.Mesh(sphereGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }));
    core.scale.setScalar(me ? r * 0.55 : r);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    const base = r * (me ? 5 : 7);
    glow.scale.setScalar(base);
    const label = makeLabel(n.label, me);
    label.position.set(0, r + (me ? 8 : 4.5), 0);
    label.visible = SHOW_ALL_LABELS;
    group.add(glow, core, label);
    if (me) {
      orbits = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(r * (1 + i * 0.28), 0.16, 6, 90, Math.PI * (1.9 - i * 0.35)), new THREE.MeshBasicMaterial({ color: i === 1 ? '#ffb347' : '#8fe6ff', transparent: true, opacity: 0.75 }));
        ring.rotation.set(i * 1.1, i * 0.8, 0);
        orbits.add(ring);
      }
      group.add(orbits);
    }
    n.__parts = { core, glow, label, base, me };
    return group;
  }

  // ---------------------------------------------------------------- the graph
  const hl = { nodes: new Set(), links: new Set(), focus: null };
  let hovered = null;
  const linkColor = (l) => (hl.links.has(l) ? 'rgba(150,230,255,0.95)' : hl.nodes.size ? 'rgba(110,140,190,0.06)' : 'rgba(130,175,215,0.26)');
  const linkWidth = (l) => (hl.links.has(l) ? 0.55 : 0);
  const linkParticles = (l) => (hl.links.has(l) ? 3 : 0);

  const graph = new ForceGraph3D(el, { controlType: 'orbit', rendererConfig: { antialias: false, powerPreference: 'high-performance' } })
    .backgroundColor('#000001').showNavInfo(false)
    .nodeThreeObject(makeNode)
    .nodeLabel((n) => (SHOW_ALL_LABELS ? '' : n.label))
    .linkColor(linkColor).linkWidth(linkWidth).linkOpacity(1)
    .linkDirectionalParticles(linkParticles).linkDirectionalParticleWidth(1.3).linkDirectionalParticleSpeed(0.007).linkDirectionalParticleColor(() => '#bfefff')
    .d3VelocityDecay(0.3).warmupTicks(240).cooldownTicks(40)
    .onNodeClick((n) => onPick(n.id))
    .onNodeHover((n) => { hovered = n || null; el.style.cursor = n ? 'pointer' : ''; restyle(); })
    .onBackgroundClick(() => onClear())
    .graphData({ nodes: data.nodes, links: data.links });
  graph.d3Force('charge').strength(-300);
  graph.d3Force('link').distance(64);
  // A gentle pull to the middle, so notes with no links yet don't drift out of sight.
  graph.d3Force('gravity', (alpha) => { for (const n of data.nodes) for (const [v, k] of [['vx', 'x'], ['vy', 'y'], ['vz', 'z']]) n[v] -= n[k] * 0.07 * alpha; });

  // Bloom costs the most, and a soft halo doesn't need full resolution: render it at a third.
  let sharpness = Math.min(devicePixelRatio || 1, 1.25);
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.5, 0.5, 0.2);
  const bloomSize = bloom.setSize.bind(bloom);
  bloom.setSize = (w, h) => bloomSize(Math.max(2, w / 3), Math.max(2, h / 3));
  function resize() {
    if (!innerWidth || !innerHeight) return; // hidden tab or minimised window
    graph.renderer().setPixelRatio(sharpness);
    graph.postProcessingComposer().setPixelRatio(sharpness);
    graph.width(innerWidth).height(innerHeight);
  }
  graph.postProcessingComposer().addPass(bloom);
  resize();
  addEventListener('resize', resize);

  // ---------------------------------------------------------------- deep space
  const sky = new THREE.Group();
  const tints = ['#ffffff', '#bcd7ff', '#ffe7c4', '#9fd8ff'].map((c) => new THREE.Color(c));
  for (const [count, size, opacity] of [[4200, 1.3, 0.75], [420, 2.6, 0.95]]) {
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2, r = 1800 + Math.random() * 2400, s = Math.sqrt(1 - u * u);
      pos.set([r * s * Math.cos(th), r * u, r * s * Math.sin(th)], i * 3);
      const c = tints[(Math.random() * tints.length) | 0];
      col.set([c.r, c.g, c.b], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    sky.add(new THREE.Points(geo, new THREE.PointsMaterial({ size, sizeAttenuation: false, vertexColors: true, transparent: true, opacity, depthWrite: false })));
  }
  // Faint gas clouds, painted once onto the inside of a sphere: one cheap layer instead of
  // several huge transparent ones. Colours are linear light, which is why they look so small.
  {
    const geo = new THREE.IcosahedronGeometry(4300, 14), p = geo.attributes.position, col = new Float32Array(p.count * 3);
    const clouds = [[-0.66, 0.23, -0.71, 0.10, 0.45, 1.3, 5], [0.77, -0.22, -0.6, 0.55, 0.22, 0.9, 7], [0.1, 0.5, 0.86, 0.06, 0.75, 0.8, 5], [-0.56, -0.47, 0.68, 0.25, 0.35, 1.2, 6]];
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / 4300, y = p.getY(i) / 4300, z = p.getZ(i) / 4300;
      const c = [0.0004, 0.0016, 0.0042];
      for (const [cx, cy, cz, r, g, b, tight] of clouds) {
        const k = Math.exp((x * cx + y * cy + z * cz - 1) * tight) * (0.75 + 0.25 * Math.sin(x * 9 + y * 7) * Math.sin(z * 8 - y * 5)) * 0.013;
        c[0] += r * k; c[1] += g * k; c[2] += b * k;
      }
      col.set(c, i * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const gas = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false }));
    gas.renderOrder = -1;
    sky.add(gas);
  }
  // Two meteors, reused: each crosses, rests, and crosses again somewhere else.
  const meteors = reducedMotion ? [] : [0, 1].map((i) => {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: '#cfeeff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending }));
    line.frustumCulled = false;
    sky.add(line);
    return { line, t: -3 - i * 5, from: new THREE.Vector3(), dir: new THREE.Vector3() };
  });
  graph.scene().add(sky);

  // ---------------------------------------------------------------- highlight & camera
  function restyle() {
    const active = hl.nodes.size > 0;
    for (const n of data.nodes) {
      const p = n.__parts;
      if (!p) continue;
      const lit = !active || hl.nodes.has(n.id), focus = n.id === hl.focus, hover = hovered?.id === n.id;
      p.glowBy = lit ? (focus ? 0.6 : p.me ? 0.4 : 0.5) : 0.035;
      p.coreBy = lit ? 0.95 : 0.1;
      p.size = p.base * (focus && !p.me ? 1.3 : 1);
      p.label.visible = SHOW_ALL_LABELS || hover || (active && lit);
      p.label.material.opacity = hover || focus ? 1 : lit ? (active ? 0.92 : p.me ? 1 : 0.72) : 0.07;
    }
    graph.linkColor(linkColor).linkWidth(linkWidth).linkDirectionalParticles(linkParticles);
  }
  function highlight(ids, focusId = null) {
    hl.nodes = new Set(ids); hl.focus = focusId;
    hl.links = new Set(graph.graphData().links.filter((l) => hl.nodes.has(endId(l.source)) && hl.nodes.has(endId(l.target))));
    restyle();
  }

  const controls = graph.controls();
  Object.assign(controls, { autoRotateSpeed: 0.45, enableDamping: true, dampingFactor: 0.08, minDistance: 40, maxDistance: 1500 });
  let drift = true, driftTimer = 0;
  function pauseDrift() {
    controls.autoRotate = false;
    clearTimeout(driftTimer);
    if (drift) driftTimer = setTimeout(() => { controls.autoRotate = true; }, 20000);
  }
  controls.addEventListener('start', pauseDrift);

  // ---------------------------------------------------------------- per frame
  let running = false;
  const eye = graph.camera().position;
  everyFrame((dt, t) => {
    if (!running) return;
    for (const n of data.nodes) {
      const p = n.__parts;
      if (!p) continue;
      let s = p.size ?? p.base;
      if (n.__born) {
        const k = (performance.now() - n.__born) / 2600;
        if (k >= 1) delete n.__born; else s *= 1 + 4.5 * (1 - k) * Math.abs(Math.sin(k * Math.PI * 3));
      }
      if (n.id === hl.focus) s *= 1 + 0.35 * api.level;
      // Stars right in front of the camera fade out, so they never fill the screen with light.
      const near = clamp((Math.hypot(n.x - eye.x, n.y - eye.y, n.z - eye.z) - 45) / 90);
      p.glow.material.opacity = (p.glowBy ?? 0.5) * near;
      p.core.material.opacity = (p.coreBy ?? 0.95) * Math.min(1, near * 2);
      p.glow.scale.setScalar(s * (reducedMotion ? 1 : 1 + 0.05 * Math.sin(t * 1.4 + n.id * 1.7)));
    }
    if (orbits && !reducedMotion) orbits.children.forEach((r, i) => { r.rotation.z += dt * (0.5 + i * 0.22) * (i % 2 ? -1 : 1); r.rotation.y += dt * 0.12; });
    if (!reducedMotion) sky.rotation.y += dt * 0.0024;
    for (const m of meteors) {
      m.t += dt;
      if (m.t > 1.1) {
        m.t = -4 - Math.random() * 9;
        m.from.set(Math.random() - 0.5, Math.random() * 0.5 + 0.1, Math.random() - 0.5).normalize().multiplyScalar(1700);
        m.dir.set(Math.random() - 0.5, -0.25 - Math.random() * 0.3, Math.random() - 0.5).normalize().multiplyScalar(1500);
      }
      const on = m.t > 0;
      m.line.material.opacity = on ? Math.sin(clamp(m.t / 1.1) * Math.PI) * 0.7 : 0;
      if (on) {
        const pos = m.line.geometry.attributes.position, a = m.t / 1.1, b = Math.max(0, a - 0.13);
        pos.setXYZ(0, m.from.x + m.dir.x * a, m.from.y + m.dir.y * a, m.from.z + m.dir.z * a);
        pos.setXYZ(1, m.from.x + m.dir.x * b, m.from.y + m.dir.y * b, m.from.z + m.dir.z * b);
        pos.needsUpdate = true;
      }
    }
  });

  // If the frame rate sags, trade sharpness for smoothness, a step at a time.
  let slow = 0;
  on('second', (fps) => {
    slow = running && fps && fps < 54 ? slow + 1 : 0;
    if (slow >= 3 && sharpness > 0.7) { sharpness = Math.max(0.7, sharpness - 0.15); slow = 0; resize(); }
  });

  // Point the camera at some stars so they fill the free part of the window: above the question
  // box, and left of a side panel when there is one. Without a `distance` it tries a few dozen
  // angles and keeps the one that shows them largest, so a long cluster is never seen end-on.
  const V = THREE.Vector3, UP = new V(0, 1, 0);
  const angles = Array.from({ length: 48 }, (_, i) => { const y = 0.75 - (1.5 * (i + 0.5)) / 48, r = Math.sqrt(1 - y * y); return new V(Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r); });
  function look(nodes, { distance, ms = 1800, side = 0 } = {}) {
    const pts = nodes.filter((n) => n && Number.isFinite(n.x)).map((n) => new V(n.x, n.y, n.z));
    if (!pts.length) return;
    const centre = new THREE.Box3().setFromPoints(pts).getCenter(new V());
    const half = Math.tan((graph.camera().fov * Math.PI) / 360), aspect = innerWidth / innerHeight;
    const axes = (dir) => { const right = new V().crossVectors(UP, dir).normalize(); return [right, new V().crossVectors(dir, right)]; };
    let dir = (centre.length() > 25 ? centre.clone() : graph.camera().position.clone()).normalize(), d = distance;
    if (!d) {
      const wide = half * aspect * (0.78 - side * 1.4), tall = half * 0.74;
      d = Infinity;
      for (const a of angles) {
        const [right, up] = axes(a);
        let need = 150;
        for (const q of pts) { const v = q.clone().sub(centre); need = Math.max(need, v.dot(a) + Math.max((Math.abs(v.dot(right)) + 12) / wide, (Math.abs(v.dot(up)) + 12) / tall)); }
        if (need < d) { d = need; dir = a; }
      }
    }
    const [right, up] = axes(dir);
    const pan = up.multiplyScalar(-d * half * 0.13).add(right.multiplyScalar(d * half * aspect * side));
    graph.cameraPosition(centre.clone().addScaledVector(dir, d).add(pan), centre.add(pan), reducedMotion ? 0 : ms);
  }
  const sideRoom = () => (innerWidth > 980 ? 0.2 : 0);

  const api = {
    level: 0,
    get sharpness() { return sharpness; },
    start() { if (!running) { running = true; graph.resumeAnimation(); } },
    stop() { running = false; graph.pauseAnimation(); },
    enter() { // arrive from far away, as if through the reactor
      graph.cameraPosition({ x: 0, y: 240, z: 1400 }, { x: 0, y: 0, z: 0 }, 0);
      setTimeout(() => api.fit(), 60);
      if (drift) setTimeout(() => { controls.autoRotate = !hl.nodes.size; }, 2400);
    },
    fit() { look(data.nodes, { ms: 2200, side: innerWidth > 980 ? 0.06 : 0 }); },
    focus(id, extra = []) {
      const n = nodeById(id);
      if (!n) return;
      highlight([id, ...neighbours(id).map((x) => x.id), ...extra], id);
      look([n], { distance: n.meta?.kind === 'profile' ? 260 : 190, side: sideRoom() });
      pauseDrift();
    },
    cluster(ids) {
      const set = new Set(ids);
      highlight(set, null);
      look(ids.map(nodeById), { side: innerWidth > 980 ? 0.06 : 0 });
      pauseDrift();
    },
    clear() { highlight([]); },
    setDrift(isOn) { drift = isOn; clearTimeout(driftTimer); controls.autoRotate = isOn; },
    // A new note: born next to the note it relates to, with a few pulses of light.
    add(node, anchorId) {
      const a = anchorId != null ? nodeById(anchorId) : null;
      for (const axis of ['x', 'y', 'z']) node[axis] = (a?.[axis] ?? 0) + (Math.random() - 0.5) * 14;
      node.__born = performance.now();
      api.reload();
    },
    reload() { hl.nodes = new Set(); hl.links = new Set(); hl.focus = null; graph.graphData({ nodes: data.nodes, links: data.links }); },
  };
  graph.pauseAnimation();
  on('data', () => api.reload());
  $('canvas', el)?.setAttribute('aria-label', 'Galaxy of notes. Use the groups list to explore it by keyboard.');
  return api;
}
