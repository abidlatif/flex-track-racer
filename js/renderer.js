/**
 * Full 3D Three.js WebGL renderer for Flex Track Racer.
 * Renders a coherent sunlit playroom scene:
 *  - Warm light-wood tabletop/floor + tactile lime-green EVA playmat
 *  - 3D beveled matte green foam support blocks casting soft shadows
 *  - 3D curved royal-blue flexible PVC track with raised walls, lane dividers,
 *    translucent white silicone suction cups, animated boost pads, and checkered finish arch
 *  - 3D glossy multi-part die-cast toy sports cars with spinning wheels & turbo flames
 *  - Large photorealistic immersed avatar (idle / real-hand placing / cheering poses)
 */

import * as THREE from '../vendor/three.module.min.js';

const LANE_WIDTH = 0.34;
const TRACK_EDGE_PAD = 0.1;
const TRACK_THICKNESS = 0.085;
const TRACK_WALL_H = 0.095;
const TRACK_WALL_T = 0.055;
const LOOP_HELIX_HALF = 0.56;

// Exact measured coordinates from assets/girl-idle.png & assets/girl-placing.png
const IDLE_HEAD_U = 0.5078;
const PLACING_HEAD_U = 0.5966;
const PLACING_HAND_UV = { x: 0.0996, y: 0.7931 };

const CONFETTI_HEX = [0xef5350, 0x42a5f5, 0xffca28, 0xffffff, 0x66bb6a, 0xff7043];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Computes smooth per-sample Z offsets (Three.js +Z toward camera, -Z back)
 * so 360° vertical loops spiral cleanly from back (-Z) at entry to front (+Z) at exit.
 */
function computeTrackDepthProfile(track) {
  const samples = track?.samples || [];
  const n = samples.length;
  const zOffsets = new Float32Array(n);
  if (n === 0) return zOffsets;

  const loops = [];
  let inLoop = false;
  let startIdx = 0;
  for (let i = 0; i < n; i++) {
    if (samples[i].isLoop && !inLoop) {
      inLoop = true;
      startIdx = i;
    } else if (!samples[i].isLoop && inLoop) {
      loops.push({ start: startIdx, end: i - 1 });
      inLoop = false;
    }
  }
  if (inLoop) loops.push({ start: startIdx, end: n - 1 });
  if (loops.length === 0) return zOffsets;

  const rampDist = 0.95;
  for (const loop of loops) {
    const sStart = samples[loop.start].s;
    const sEnd = samples[loop.end].s;

    for (let i = 0; i < n; i++) {
      const sample = samples[i];
      if (i >= loop.start && i <= loop.end) {
        const phase =
          typeof sample.loopPhase === 'number'
            ? clamp(sample.loopPhase, 0, 1)
            : (i - loop.start) / Math.max(1, loop.end - loop.start);
        // Entry at -LOOP_HELIX_HALF (further back), spiraling to +LOOP_HELIX_HALF (closer to viewer)
        zOffsets[i] += lerp(-LOOP_HELIX_HALF, LOOP_HELIX_HALF, phase);
      } else if (sample.s < sStart && sample.s > sStart - rampDist) {
        const t = smoothstep((sample.s - (sStart - rampDist)) / rampDist);
        zOffsets[i] += -LOOP_HELIX_HALF * t;
      } else if (sample.s > sEnd && sample.s < sEnd + rampDist) {
        const t = 1 - smoothstep((sample.s - sEnd) / rampDist);
        zOffsets[i] += LOOP_HELIX_HALF * t;
      }
    }
  }

  return zOffsets;
}

function sampleDepthAtS(samples, zOffsets, s) {
  const n = samples.length;
  if (n === 0) return 0;
  if (s <= samples[0].s) return zOffsets[0];
  if (s >= samples[n - 1].s) return zOffsets[n - 1];

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const s0 = samples[lo].s;
  const s1 = samples[hi].s;
  const t = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
  return lerp(zOffsets[lo], zOffsets[hi], t);
}

// Lane 0 is closest to camera (+Z), higher lanes further back (-Z)
function getLaneZ(lane, laneCount) {
  const count = Math.max(1, laneCount || 2);
  return ((count - 1) * 0.5 - lane) * LANE_WIDTH;
}

/* ============================================================================
 * Procedural Canvas Textures (zero external texture files)
 * ========================================================================== */

function createPlayroomWallTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 512;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#f4fae9');
  grad.addColorStop(0.38, '#e3f3cc');
  grad.addColorStop(0.75, '#cde6ab');
  grad.addColorStop(1, '#b6d88a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWoodTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#d9b991';
  g.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 90; i++) {
    const y = (i / 90) * 512;
    g.strokeStyle = i % 3 === 0 ? 'rgba(166, 124, 78, 0.16)' : 'rgba(245, 226, 198, 0.14)';
    g.lineWidth = 2 + (i % 4);
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(170, y + Math.sin(i) * 5, 340, y - Math.cos(i) * 5, 512, y);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  return tex;
}

function createFoamGrainTexture(baseHex, speckDark, speckLight) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = baseHex;
  g.fillRect(0, 0, 256, 256);

  // Subtle tactile EVA foam micro-pebble grain
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1600; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const r = 0.8 + rand() * 1.6;
    g.fillStyle = rand() > 0.5 ? speckLight : speckDark;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  return tex;
}

function createTrackDeckTexture(laneCount) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');

  // Rich royal-blue flexible PVC base
  const grad = g.createLinearGradient(0, 0, 512, 0);
  grad.addColorStop(0, '#364fc7');
  grad.addColorStop(0.12, '#4263eb');
  grad.addColorStop(0.5, '#4c6ef5');
  grad.addColorStop(0.88, '#4263eb');
  grad.addColorStop(1, '#364fc7');
  g.fillStyle = grad;
  g.fillRect(0, 0, 512, 128);

  // Subtle longitudinal vinyl sheen lines
  g.fillStyle = 'rgba(255, 255, 255, 0.06)';
  for (let i = 0; i < laneCount; i++) {
    const x0 = ((i + 0.25) / laneCount) * 512;
    const w = (0.5 / laneCount) * 512;
    g.fillRect(x0, 0, w, 128);
  }

  // Crisp raised lane divider stripes
  if (laneCount > 1) {
    for (let d = 1; d < laneCount; d++) {
      const x = (d / laneCount) * 512;
      g.fillStyle = 'rgba(20, 32, 95, 0.35)';
      g.fillRect(x - 7, 0, 14, 128);
      g.fillStyle = 'rgba(218, 232, 255, 0.85)';
      g.fillRect(x - 3, 0, 6, 128);
    }
  }

  // Edge guard highlight stripes
  g.fillStyle = 'rgba(186, 208, 255, 0.72)';
  g.fillRect(4, 0, 8, 128);
  g.fillRect(500, 0, 8, 128);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

function createBoostChevronTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');

  g.fillStyle = 'rgba(0, 229, 255, 0.28)';
  g.fillRect(0, 0, 256, 256);

  // Two bold glowing gold-cyan chevrons per tile
  for (const yOff of [42, 170]) {
    g.strokeStyle = '#fff59d';
    g.lineWidth = 22;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(36, yOff + 56);
    g.lineTo(128, yOff);
    g.lineTo(220, yOff + 56);
    g.stroke();

    g.strokeStyle = '#00e5ff';
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(46, yOff + 60);
    g.lineTo(128, yOff + 10);
    g.lineTo(210, yOff + 60);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createCheckerTexture(cols = 8, rows = 2) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const g = c.getContext('2d');
  const cw = c.width / cols;
  const ch = c.height / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      g.fillStyle = (r + col) % 2 === 0 ? '#ffffff' : '#18204a';
      g.fillRect(col * cw, r * ch, cw + 0.5, ch + 0.5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createSoftShadowTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const rad = g.createRadialGradient(128, 128, 12, 128, 128, 124);
  rad.addColorStop(0, 'rgba(30, 52, 12, 0.36)');
  rad.addColorStop(0.55, 'rgba(30, 52, 12, 0.16)');
  rad.addColorStop(1, 'rgba(30, 52, 12, 0)');
  g.fillStyle = rad;
  g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/* ============================================================================
 * 3D Geometry Builders (Track Ribbon, Suction Cups, Foam Blocks, Toy Cars)
 * ========================================================================== */

/**
 * Sweeps a 2D cross-section profile [(localZ, localN), ...] along track.samples
 * to build a closed, shaded 3D ribbon BufferGeometry.
 */
function buildSweptRibbonGeometry(samples, zOffsets, profile, uCoords) {
  const nSamples = samples.length;
  const nProf = profile.length;
  const positions = new Float32Array(nSamples * nProf * 3);
  const uvs = new Float32Array(nSamples * nProf * 2);
  const indices = [];

  for (let i = 0; i < nSamples; i++) {
    const s = samples[i];
    const zBase = zOffsets[i];
    for (let j = 0; j < nProf; j++) {
      const idx = i * nProf + j;
      const [pz, pn] = profile[j];
      positions[idx * 3] = s.x + s.nx * pn;
      positions[idx * 3 + 1] = s.y + s.ny * pn;
      positions[idx * 3 + 2] = zBase + pz;

      uvs[idx * 2] = uCoords ? uCoords[j] : j / Math.max(1, nProf - 1);
      uvs[idx * 2 + 1] = s.s * 0.45;
    }
  }

  for (let i = 0; i < nSamples - 1; i++) {
    for (let j = 0; j < nProf - 1; j++) {
      const a = i * nProf + j;
      const b = (i + 1) * nProf + j;
      const c = (i + 1) * nProf + (j + 1);
      const d = i * nProf + (j + 1);
      indices.push(a, b, c, a, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildOverlayStripGeometry(samples, zOffsets, startIdx, endIdx, halfW, normalOffset, vScale = 1.6) {
  const count = endIdx - startIdx + 1;
  if (count < 2) return null;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices = [];

  for (let k = 0; k < count; k++) {
    const i = startIdx + k;
    const s = samples[i];
    const zBase = zOffsets[i];
    const px = s.x + s.nx * normalOffset;
    const py = s.y + s.ny * normalOffset;

    const v0 = k * 2;
    const v1 = k * 2 + 1;
    positions[v0 * 3] = px;
    positions[v0 * 3 + 1] = py;
    positions[v0 * 3 + 2] = zBase - halfW;
    uvs[v0 * 2] = 0;
    uvs[v0 * 2 + 1] = (s.s - samples[startIdx].s) * vScale;

    positions[v1 * 3] = px;
    positions[v1 * 3 + 1] = py;
    positions[v1 * 3 + 2] = zBase + halfW;
    uvs[v1 * 2] = 1;
    uvs[v1 * 2 + 1] = (s.s - samples[startIdx].s) * vScale;
  }

  for (let k = 0; k < count - 1; k++) {
    const a = k * 2;
    const b = k * 2 + 1;
    const c = (k + 1) * 2 + 1;
    const d = (k + 1) * 2;
    indices.push(a, d, c, a, c, b);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

function buildBeveledBlockGeometry(w, h, depth) {
  const bevel = Math.min(0.035, w * 0.08, h * 0.08);
  const iw = Math.max(0.05, w - bevel * 2);
  const ih = Math.max(0.05, h - bevel * 2);
  const shape = new THREE.Shape();
  shape.moveTo(-iw * 0.5, -ih * 0.5);
  shape.lineTo(iw * 0.5, -ih * 0.5);
  shape.lineTo(iw * 0.5, ih * 0.5);
  shape.lineTo(-iw * 0.5, ih * 0.5);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.1, depth - bevel * 2),
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
  });
  geom.center();
  return geom;
}

function buildSuctionCupGeometry() {
  // Authentic translucent silicone suction cup profile (y = 0 at base rim, y = +0.16 at track stem)
  const pts = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.115, 0.0),
    new THREE.Vector2(0.12, 0.015),
    new THREE.Vector2(0.085, 0.065),
    new THREE.Vector2(0.042, 0.105),
    new THREE.Vector2(0.036, 0.155),
    new THREE.Vector2(0.001, 0.155),
  ];
  return new THREE.LatheGeometry(pts, 18);
}

/**
 * Builds a detailed, glossy multi-part 3D toy sports car group.
 * Local space: +X forward, +Y up (bottom of wheels at y = 0), Z width.
 */
function buildToyCarMesh(car) {
  const root = new THREE.Group();
  const len = 0.68;
  const halfL = len * 0.5;
  const bodyW = 0.25;
  const wheelR = 0.085;
  const wheelT = 0.058;

  const paintMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(car.color || '#e53935'),
    metalness: 0.24,
    roughness: 0.16,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(car.accent || '#ffffff'),
    metalness: 0.15,
    roughness: 0.2,
    clearcoat: 0.85,
  });

  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1e2530,
    roughness: 0.55,
    metalness: 0.2,
  });

  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x101924,
    roughness: 0.06,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });

  // 1. Sleek sculpted sports-car chassis (side silhouette extruded across bodyW)
  const chassisShape = new THREE.Shape();
  chassisShape.moveTo(-halfL, wheelR * 0.58);
  chassisShape.lineTo(-halfL * 1.02, 0.17);
  chassisShape.quadraticCurveTo(-halfL * 0.72, 0.21, -halfL * 0.42, 0.23);
  chassisShape.quadraticCurveTo(0.02, 0.25, halfL * 0.48, 0.19);
  chassisShape.quadraticCurveTo(halfL * 0.88, 0.15, halfL * 1.02, 0.09);
  chassisShape.lineTo(halfL * 0.96, wheelR * 0.52);
  chassisShape.closePath();

  const chassisGeom = new THREE.ExtrudeGeometry(chassisShape, {
    depth: bodyW - 0.03,
    bevelEnabled: true,
    bevelSegments: 3,
    steps: 1,
    bevelSize: 0.018,
    bevelThickness: 0.018,
  });
  chassisGeom.translate(0, 0, -(bodyW - 0.03) * 0.5);
  const chassis = new THREE.Mesh(chassisGeom, paintMat);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  root.add(chassis);

  // 2. Dark tinted wrap-around aerodynamic cockpit canopy
  const canopyShape = new THREE.Shape();
  canopyShape.moveTo(-halfL * 0.5, 0.19);
  canopyShape.quadraticCurveTo(-halfL * 0.16, 0.33, halfL * 0.18, 0.31);
  canopyShape.quadraticCurveTo(halfL * 0.42, 0.27, halfL * 0.52, 0.18);
  canopyShape.closePath();

  const canopyGeom = new THREE.ExtrudeGeometry(canopyShape, {
    depth: bodyW * 0.72,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.014,
    bevelThickness: 0.014,
  });
  canopyGeom.translate(0, 0, -(bodyW * 0.72) * 0.5);
  const canopy = new THREE.Mesh(canopyGeom, glassMat);
  canopy.castShadow = true;
  root.add(canopy);

  // 3. Glossy center racing stripe along hood
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(len * 0.46, 0.012, bodyW * 0.28), accentMat);
  stripe.position.set(halfL * 0.38, 0.195, 0);
  stripe.rotation.z = -0.16;
  root.add(stripe);

  // 4. Rear aerodynamic spoiler wing + dual struts
  const strutGeom = new THREE.BoxGeometry(0.032, 0.095, 0.018);
  for (const sz of [-bodyW * 0.3, bodyW * 0.3]) {
    const strut = new THREE.Mesh(strutGeom, darkTrimMat);
    strut.position.set(-halfL * 0.86, 0.22, sz);
    strut.rotation.z = 0.24;
    root.add(strut);
  }
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.02, bodyW * 1.08), paintMat);
  wing.position.set(-halfL * 0.92, 0.275, 0);
  wing.rotation.z = 0.14;
  wing.castShadow = true;
  root.add(wing);

  // 5. Glowing LED headlights & taillights
  const headMat = new THREE.MeshStandardMaterial({
    color: 0xfffde7,
    emissive: 0xfff59d,
    emissiveIntensity: 1.3,
    roughness: 0.1,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xff5252,
    emissive: 0xff1744,
    emissiveIntensity: 1.2,
    roughness: 0.2,
  });

  const headGeom = new THREE.SphereGeometry(0.026, 10, 8);
  const tailGeom = new THREE.BoxGeometry(0.02, 0.03, 0.055);
  for (const sz of [-bodyW * 0.34, bodyW * 0.34]) {
    const hl = new THREE.Mesh(headGeom, headMat);
    hl.scale.set(1.2, 0.7, 1.0);
    hl.position.set(halfL * 0.96, 0.115, sz);
    root.add(hl);

    const tl = new THREE.Mesh(tailGeom, tailMat);
    tl.position.set(-halfL * 1.01, 0.145, sz);
    root.add(tl);
  }

  // 6. Four detailed spinning wheels (rubber tire + metallic alloy rim + spokes)
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.85, metalness: 0.05 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xdce4ea, roughness: 0.22, metalness: 0.85 });
  const tireGeom = new THREE.CylinderGeometry(wheelR, wheelR, wheelT, 18);
  tireGeom.rotateX(Math.PI * 0.5);
  const rimGeom = new THREE.CylinderGeometry(wheelR * 0.56, wheelR * 0.56, wheelT + 0.008, 12);
  rimGeom.rotateX(Math.PI * 0.5);
  const spokeGeom = new THREE.BoxGeometry(wheelR * 1.02, 0.016, wheelT + 0.014);

  const wheels = [];
  const wheelCoords = [
    [-halfL * 0.62, wheelR, bodyW * 0.52],
    [-halfL * 0.62, wheelR, -bodyW * 0.52],
    [halfL * 0.62, wheelR, bodyW * 0.52],
    [halfL * 0.62, wheelR, -bodyW * 0.52],
  ];
  for (const [wx, wy, wz] of wheelCoords) {
    const wGroup = new THREE.Group();
    wGroup.position.set(wx, wy, wz);
    const tire = new THREE.Mesh(tireGeom, tireMat);
    tire.castShadow = true;
    wGroup.add(tire);
    wGroup.add(new THREE.Mesh(rimGeom, rimMat));
    const sp1 = new THREE.Mesh(spokeGeom, darkTrimMat);
    const sp2 = new THREE.Mesh(spokeGeom, darkTrimMat);
    sp2.rotation.z = Math.PI * 0.5;
    wGroup.add(sp1, sp2);
    root.add(wGroup);
    wheels.push(wGroup);
  }

  // 7. 3D Turbo exhaust flame cone (hidden unless boosting)
  const flameGroup = new THREE.Group();
  flameGroup.position.set(-halfL * 1.04, 0.11, 0);
  const outerFlameGeom = new THREE.ConeGeometry(0.068, 0.42, 12);
  outerFlameGeom.rotateZ(Math.PI * 0.5);
  outerFlameGeom.translate(-0.21, 0, 0);
  const outerFlame = new THREE.Mesh(
    outerFlameGeom,
    new THREE.MeshBasicMaterial({
      color: 0xff7043,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const innerFlameGeom = new THREE.ConeGeometry(0.038, 0.26, 10);
  innerFlameGeom.rotateZ(Math.PI * 0.5);
  innerFlameGeom.translate(-0.13, 0, 0);
  const innerFlame = new THREE.Mesh(
    innerFlameGeom,
    new THREE.MeshBasicMaterial({
      color: 0xfff59d,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  flameGroup.add(outerFlame, innerFlame);
  flameGroup.visible = false;
  root.add(flameGroup);

  return { root, wheels, flameGroup };
}

function buildGhostCarMesh(car) {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(car.accent || '#ffffff'),
    transparent: true,
    opacity: 0.38,
    wireframe: false,
    depthWrite: false,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.22, 0.28), mat);
  box.position.set(0, 0.13, 0);
  group.add(box);

  const wire = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.68, 0.24, 0.3)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85 })
  );
  wire.position.set(0, 0.13, 0);
  group.add(wire);

  // Cute floating downward indicator cone above unplaced slot
  const arrow = new THREE.Mesh(
    new THREE.ConeGeometry(0.09, 0.2, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
  );
  arrow.rotation.z = Math.PI;
  arrow.position.set(0, 0.48, 0);
  group.add(arrow);

  return { group, mat, arrow };
}

/* ============================================================================
 * Main Renderer Export
 * ========================================================================== */

export function createRenderer(canvas) {
  let width = 800;
  let height = 500;
  let dpr = 1;

  // WebGLRenderer
  const webgl = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  });
  webgl.shadowMap.enabled = true;
  webgl.shadowMap.type = THREE.PCFSoftShadowMap;
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.06;
  webgl.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#dceec2');
  scene.fog = new THREE.Fog('#dceec2', 34, 74);

  const camera = new THREE.PerspectiveCamera(36, width / height, 0.2, 120);
  camera.position.set(6, 4.5, 16);

  // --- Sunlit Playroom Lighting Rig ---
  const hemiLight = new THREE.HemisphereLight(0xfffdf6, 0x7cb342, 1.0);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xfff7e6, 1.65);
  sunLight.position.set(10, 18, 13);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 48;
  sunLight.shadow.camera.left = -16;
  sunLight.shadow.camera.right = 16;
  sunLight.shadow.camera.top = 14;
  sunLight.shadow.camera.bottom = -10;
  sunLight.shadow.bias = -0.0004;
  sunLight.shadow.normalBias = 0.025;
  scene.add(sunLight);
  scene.add(sunLight.target);

  const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
  fillLight.position.set(-10, 9, 8);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight(0xfff9c4, 0.42);
  rimLight.position.set(4, 11, -12);
  scene.add(rimLight);

  // --- Coherent Playroom Environment (Wood Tabletop + Lime-Green EVA Playmat + Backdrop) ---
  const envGroup = new THREE.Group();
  scene.add(envGroup);

  const woodTex = createWoodTexture();
  const tabletop = new THREE.Mesh(
    new THREE.BoxGeometry(72, 0.3, 44),
    new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.62, metalness: 0.04 })
  );
  tabletop.position.set(6, -0.22, 0);
  tabletop.receiveShadow = true;
  envGroup.add(tabletop);

  const matFoamTex = createFoamGrainTexture('#8bc34a', 'rgba(82,126,34,0.16)', 'rgba(205,235,148,0.18)');
  const playmat = new THREE.Mesh(
    new THREE.BoxGeometry(36, 0.08, 15.5),
    new THREE.MeshStandardMaterial({
      color: 0x8bc34a,
      map: matFoamTex,
      roughness: 0.82,
      metalness: 0.01,
    })
  );
  playmat.position.set(6, -0.04, -0.6);
  playmat.receiveShadow = true;
  envGroup.add(playmat);

  // Soft sunlit playroom wall backdrop behind the playmat
  const wallTex = createPlayroomWallTexture();
  const backWall = new THREE.Mesh(
    new THREE.PlaneGeometry(86, 36),
    new THREE.MeshBasicMaterial({ map: wallTex, depthWrite: false })
  );
  backWall.position.set(6, 12, -14);
  envGroup.add(backWall);

  // Reusable shared textures & materials for track elements
  const blockFoamTex = createFoamGrainTexture('#78b83a', 'rgba(56,96,22,0.18)', 'rgba(196,232,140,0.2)');
  const blockMat = new THREE.MeshStandardMaterial({
    color: 0x76b838,
    map: blockFoamTex,
    roughness: 0.84,
    metalness: 0.02,
  });

  const suctionCupGeom = buildSuctionCupGeometry();
  const suctionCupMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f8ff,
    transparent: true,
    opacity: 0.82,
    roughness: 0.16,
    metalness: 0.02,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
  });

  const boostChevronTex = createBoostChevronTexture();
  const boostPadMat = new THREE.MeshBasicMaterial({
    map: boostChevronTex,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const checkerTex = createCheckerTexture(8, 2);
  const finishStripMat = new THREE.MeshStandardMaterial({
    map: checkerTex,
    roughness: 0.35,
    side: THREE.DoubleSide,
  });
  const finishFlagTex = createCheckerTexture(6, 3);
  const finishFlagMat = new THREE.MeshStandardMaterial({
    map: finishFlagTex,
    roughness: 0.45,
    side: THREE.DoubleSide,
  });

  // Dynamic scene groups
  const trackGroup = new THREE.Group();
  scene.add(trackGroup);

  const carsGroup = new THREE.Group();
  scene.add(carsGroup);

  const particlesGroup = new THREE.Group();
  scene.add(particlesGroup);

  // --- Large Immersed Photorealistic Avatar (3 Poses + Fallback) ---
  const avatarGroup = new THREE.Group();
  scene.add(avatarGroup);

  const texLoader = new THREE.TextureLoader();
  const poseTextures = {
    idle: null,
    placing: null,
    cheering: null,
    fallback: null,
  };

  function makeAvatarPoseMesh() {
    const geom = new THREE.PlaneGeometry(1, 1);
    geom.translate(0, 0.5, 0); // pivot at bottom-center so she sits cleanly on the playmat!
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      alphaTest: 0.02,
      side: THREE.DoubleSide,
      color: 0xfffef8,
      depthWrite: true,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.visible = false;
    return mesh;
  }

  const avatarMeshes = {
    idle: makeAvatarPoseMesh(),
    placing: makeAvatarPoseMesh(),
    cheering: makeAvatarPoseMesh(),
  };
  avatarGroup.add(avatarMeshes.idle, avatarMeshes.placing, avatarMeshes.cheering);

  // Soft ground contact shadow under her seated torso on the playmat
  const avatarShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 2.2),
    new THREE.MeshBasicMaterial({
      map: createSoftShadowTexture(),
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  avatarShadow.rotation.x = -Math.PI * 0.5;
  avatarShadow.position.set(0, 0.015, 0.25);
  avatarGroup.add(avatarShadow);

  function loadPoseTexture(key, url) {
    texLoader.load(
      url,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        poseTextures[key] = tex;
        syncAvatarTextures();
      },
      undefined,
      () => {
        // Missing asset handled gracefully by fallback
      }
    );
  }

  function syncAvatarTextures() {
    const fallback = poseTextures.idle || poseTextures.fallback;
    for (const key of ['idle', 'placing', 'cheering']) {
      const tex = poseTextures[key] || fallback;
      const mesh = avatarMeshes[key];
      if (tex && mesh.material.map !== tex) {
        mesh.material.map = tex;
        mesh.material.needsUpdate = true;
      }
    }
  }

  loadPoseTexture('idle', './assets/girl-idle.png');
  loadPoseTexture('placing', './assets/girl-placing.png');
  loadPoseTexture('cheering', './assets/girl-cheering.png');
  loadPoseTexture('fallback', './assets/avatar-cutout.png');

  // --- Camera, Orbit Drag, & Raycaster State ---
  const camState = {
    targetX: 6,
    targetY: 2.6,
    targetZ: 0,
    posX: 6,
    posY: 4.5,
    posZ: 16,
    initialized: false,
    shakeDecay: 0,
    orbitYaw: 0,
    orbitPitch: 0,
    dragging: false,
    lastPtrX: 0,
    lastPtrY: 0,
  };

  const raycaster = new THREE.Raycaster();
  const trackPlaneZ0 = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
  const pointerNDC = new THREE.Vector2();
  const hitPoint = new THREE.Vector3();

  // Gentle 3D tilt/orbit on drag without blocking clicks on the start ramp
  if (canvas && typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      camState.dragging = true;
      camState.lastPtrX = e.clientX;
      camState.lastPtrY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => {
      if (!camState.dragging) return;
      const dx = e.clientX - camState.lastPtrX;
      const dy = e.clientY - camState.lastPtrY;
      camState.lastPtrX = e.clientX;
      camState.lastPtrY = e.clientY;
      camState.orbitYaw = clamp(camState.orbitYaw - dx * 0.0022, -0.26, 0.26);
      camState.orbitPitch = clamp(camState.orbitPitch + dy * 0.0018, -0.1, 0.18);
    });
    window.addEventListener('pointerup', () => {
      camState.dragging = false;
    });
  }

  // --- Track, Car, Avatar & Particle State ---
  let time = 0;
  let cachedTrack = null;
  let cachedZOffsets = new Float32Array(0);
  let cachedTrackTex = null;
  const finishFlags = [];

  const carRegistry = new Map(); // id -> { mesh, ghost }
  const finishedCarIds = new Set();
  const loopSparkledCarIds = new Set();
  const placedCarIds = new Set();
  let lastPhase = null;

  const avatarAnim = {
    placeTimer: 0,
    placeDuration: 0.78,
    placeCarId: null,
    placeTarget: null,
    placeSnapSparkled: false,
    cheerTimer: 0,
    cheerDuration: 1.0,
    cheerIntensity: 0.24,
    yaw: 0,
    idleWeight: 1,
    placingWeight: 0,
    cheeringWeight: 0,
  };

  // Lightweight 3D particle pool (confetti, boost flames, snap & loop sparkles)
  const particles = [];
  const particleGeomBox = new THREE.BoxGeometry(0.11, 0.06, 0.015);
  const particleGeomSpark = new THREE.OctahedronGeometry(0.065, 0);

  function spawnParticle(opts) {
    if (particles.length > 180) {
      const oldest = particles.shift();
      particlesGroup.remove(oldest.mesh);
      oldest.mesh.material.dispose();
    }
    const isConfetti = opts.type === 'confetti';
    const mat = new THREE.MeshBasicMaterial({
      color: opts.color,
      transparent: true,
      opacity: 1,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(isConfetti ? particleGeomBox : particleGeomSpark, mat);
    mesh.position.set(opts.x, opts.y, opts.z);
    mesh.scale.setScalar(opts.scale || 1);
    particlesGroup.add(mesh);

    particles.push({
      mesh,
      type: opts.type,
      vx: opts.vx,
      vy: opts.vy,
      vz: opts.vz,
      rx: (Math.random() - 0.5) * 12,
      ry: (Math.random() - 0.5) * 12,
      life: opts.life,
      maxLife: opts.life,
    });
  }

  function spawnSnapSparkles(wx, wy, wz) {
    for (let i = 0; i < 16; i++) {
      const a = (Math.PI * 2 * i) / 16 + Math.random() * 0.25;
      const spd = 1.1 + Math.random() * 1.6;
      spawnParticle({
        type: 'spark',
        x: wx,
        y: wy + 0.14,
        z: wz,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd + 0.5,
        vz: (Math.random() - 0.5) * 1.2,
        color: i % 3 === 0 ? 0xffffff : i % 3 === 1 ? 0xfff176 : 0x80d8ff,
        scale: 0.9 + Math.random() * 0.6,
        life: 0.45 + Math.random() * 0.22,
      });
    }
  }

  function spawnLoopSparkles(wx, wy, wz) {
    for (let i = 0; i < 14; i++) {
      const a = (Math.PI * 2 * i) / 14;
      const spd = 1.2 + Math.random() * 1.8;
      spawnParticle({
        type: 'spark',
        x: wx,
        y: wy + 0.1,
        z: wz,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        vz: (Math.random() - 0.5) * 1.4,
        color: i % 2 === 0 ? 0xfff59d : 0x40c4ff,
        scale: 1.0 + Math.random() * 0.5,
        life: 0.5 + Math.random() * 0.25,
      });
    }
  }

  function spawnBoostEmber(car, wz) {
    const bx = car.x - Math.cos(car.angle) * 0.36;
    const by = car.y - Math.sin(car.angle) * 0.36 + 0.1;
    const spd = 1.8 + Math.random() * 1.6;
    spawnParticle({
      type: 'flame',
      x: bx,
      y: by,
      z: wz + (Math.random() - 0.5) * 0.08,
      vx: -Math.cos(car.angle) * spd + (Math.random() - 0.5) * 0.6,
      vy: -Math.sin(car.angle) * spd + (Math.random() - 0.5) * 0.6,
      vz: (Math.random() - 0.5) * 0.4,
      color: Math.random() < 0.45 ? 0xfff59d : Math.random() < 0.75 ? 0xff7043 : 0x00e5ff,
      scale: 0.7 + Math.random() * 0.55,
      life: 0.18 + Math.random() * 0.12,
    });
  }

  function spawnConfettiBurst(wx, wy, wz) {
    for (let i = 0; i < 42; i++) {
      const ang = Math.PI * 0.2 + Math.random() * Math.PI * 0.6;
      const spd = 2.0 + Math.random() * 3.8;
      spawnParticle({
        type: 'confetti',
        x: wx + (Math.random() - 0.5) * 0.3,
        y: wy + 0.3,
        z: wz + (Math.random() - 0.5) * 0.5,
        vx: Math.cos(ang) * spd * (Math.random() < 0.5 ? 1 : -1) * 0.85,
        vy: Math.sin(ang) * spd + 1.0,
        vz: (Math.random() - 0.5) * 2.4,
        color: CONFETTI_HEX[i % CONFETTI_HEX.length],
        scale: 1.0 + Math.random() * 0.8,
        life: 1.6 + Math.random() * 1.1,
      });
    }
  }

  /* ==========================================================================
   * Track Mesh Builder (rebuilt only when track reference changes)
   * ======================================================================== */

  function clearTrackMeshes() {
    while (trackGroup.children.length > 0) {
      const obj = trackGroup.children[0];
      trackGroup.remove(obj);
      obj.traverse((child) => {
        if (child.geometry && child.geometry !== suctionCupGeom) {
          child.geometry.dispose();
        }
        if (child.material && child.material !== blockMat && child.material !== suctionCupMat &&
            child.material !== boostPadMat && child.material !== finishStripMat &&
            child.material !== finishFlagMat) {
          if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
          else child.material.dispose();
        }
      });
    }
    if (cachedTrackTex) {
      cachedTrackTex.dispose();
      cachedTrackTex = null;
    }
    finishFlags.length = 0;
  }

  function rebuildTrackMeshes(track) {
    clearTrackMeshes();
    cachedTrack = track;
    cachedZOffsets = computeTrackDepthProfile(track);
    if (!track || !track.samples || track.samples.length < 2) return;

    const samples = track.samples;
    const laneCount = Math.max(1, track.laneCount || 2);
    const halfW = (laneCount * LANE_WIDTH) * 0.5 + TRACK_EDGE_PAD;

    // Update playmat & tabletop center to align with track bounds
    const bounds = track.bounds || { minX: 0, maxX: 14, minY: 0, maxY: 5 };
    const cx = (bounds.minX + bounds.maxX) * 0.5;
    playmat.position.x = cx;
    tabletop.position.x = cx;
    backWall.position.x = cx;
    sunLight.position.set(cx + 5, 19, 13);
    sunLight.target.position.set(cx, 2, 0);

    // 1. 3D Beveled Green Foam Support Blocks
    const blockDepth = halfW * 2 + 0.68;
    for (const b of track.blocks || []) {
      const geom = buildBeveledBlockGeometry(b.w, b.h, blockDepth);
      const mesh = new THREE.Mesh(geom, blockMat);
      mesh.position.set(b.x + b.w * 0.5, b.y + b.h * 0.5, 0);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      trackGroup.add(mesh);
    }

    // 2. 3D Royal-Blue Flexible PVC Track Ribbon (swept U-channel profile)
    cachedTrackTex = createTrackDeckTexture(laneCount);
    const deckMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: cachedTrackTex,
      roughness: 0.26,
      metalness: 0.04,
      clearcoat: 0.65,
      clearcoatRoughness: 0.2,
      side: THREE.DoubleSide,
    });

    const sideWallMat = new THREE.MeshPhysicalMaterial({
      color: 0x2b40a8,
      roughness: 0.34,
      metalness: 0.05,
      clearcoat: 0.45,
      side: THREE.DoubleSide,
    });

    // Top racing surface + raised outer guard walls
    const innerW = halfW - TRACK_WALL_T;
    const deckProfile = [
      [-halfW, TRACK_WALL_H],
      [-innerW, TRACK_WALL_H],
      [-innerW, 0.002],
      [innerW, 0.002],
      [innerW, TRACK_WALL_H],
      [halfW, TRACK_WALL_H],
    ];
    const deckU = [0, 0.04, 0.06, 0.94, 0.96, 1];
    const deckGeom = buildSweptRibbonGeometry(samples, cachedZOffsets, deckProfile, deckU);
    const deckMesh = new THREE.Mesh(deckGeom, deckMat);
    deckMesh.castShadow = true;
    deckMesh.receiveShadow = true;
    trackGroup.add(deckMesh);

    // Outer underside & thick side walls (gives genuine chunky flexible-track depth)
    const hullProfile = [
      [-halfW, TRACK_WALL_H],
      [-halfW, -TRACK_THICKNESS],
      [halfW, -TRACK_THICKNESS],
      [halfW, TRACK_WALL_H],
    ];
    const hullGeom = buildSweptRibbonGeometry(samples, cachedZOffsets, hullProfile);
    const hullMesh = new THREE.Mesh(hullGeom, sideWallMat);
    hullMesh.castShadow = true;
    hullMesh.receiveShadow = true;
    trackGroup.add(hullMesh);

    // 3. Start Line Strip
    const startIdx = samples.findIndex((s) => s.s >= track.startS);
    if (startIdx >= 1 && startIdx < samples.length - 1) {
      const startGeom = buildOverlayStripGeometry(
        samples,
        cachedZOffsets,
        Math.max(0, startIdx - 1),
        Math.min(samples.length - 1, startIdx + 1),
        innerW * 0.96,
        0.012,
        1
      );
      if (startGeom) {
        const startMesh = new THREE.Mesh(
          startGeom,
          new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })
        );
        trackGroup.add(startMesh);
      }
    }

    // 4. Boost Pad Animated Chevron Strips
    let bStart = -1;
    for (let i = 0; i <= samples.length; i++) {
      const isBoost = i < samples.length && samples[i].boost;
      if (isBoost && bStart === -1) {
        bStart = i;
      } else if (!isBoost && bStart !== -1) {
        const bGeom = buildOverlayStripGeometry(
          samples,
          cachedZOffsets,
          bStart,
          i - 1,
          innerW * 0.92,
          0.014,
          1.4
        );
        if (bGeom) {
          trackGroup.add(new THREE.Mesh(bGeom, boostPadMat));
        }
        bStart = -1;
      }
    }

    // 5. Checkered Finish Strip & 3D Finish Gantry Arch + Waving Flags
    let finStart = -1;
    let finEnd = -1;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i].finish || Math.abs(samples[i].s - track.finishS) <= 0.16) {
        if (finStart === -1) finStart = i;
        finEnd = i;
      }
    }
    if (finStart >= 0 && finEnd > finStart) {
      const finGeom = buildOverlayStripGeometry(
        samples,
        cachedZOffsets,
        finStart,
        finEnd,
        innerW * 0.98,
        0.014,
        1.8
      );
      if (finGeom) {
        trackGroup.add(new THREE.Mesh(finGeom, finishStripMat));
      }
    }

    if (track.sampleAt) {
      const fin = track.sampleAt(track.finishS);
      if (fin) {
        const zFin = sampleDepthAtS(samples, cachedZOffsets, track.finishS);
        const poleMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.3, metalness: 0.4 });
        const poleGeom = new THREE.CylinderGeometry(0.032, 0.036, 1.05, 10);
        const flagGeom = new THREE.PlaneGeometry(0.46, 0.26, 6, 1);
        flagGeom.translate(0.23, 0, 0);

        for (const side of [-1, 1]) {
          const z = zFin + side * (halfW + 0.08);
          const pole = new THREE.Mesh(poleGeom, poleMat);
          pole.position.set(fin.x, fin.y + 0.5, z);
          pole.castShadow = true;
          trackGroup.add(pole);

          const flag = new THREE.Mesh(flagGeom, finishFlagMat);
          flag.position.set(fin.x, fin.y + 0.88, z);
          trackGroup.add(flag);
          finishFlags.push({ mesh: flag, side });
        }

        // Sleek checkered top crossbar connecting the two finish poles
        const crossbar = new THREE.Mesh(
          new THREE.BoxGeometry(0.08, 0.14, (halfW + 0.12) * 2),
          finishFlagMat
        );
        crossbar.position.set(fin.x, fin.y + 1.04, zFin);
        crossbar.castShadow = true;
        trackGroup.add(crossbar);
      }
    }

    // 6. 3D Translucent White Silicone Suction Cups
    const cupZPositions = laneCount > 1 ? [-halfW * 0.65, halfW * 0.65] : [0];
    for (const cup of track.suctionCups || []) {
      let zBase = 0;
      let bestD = Infinity;
      for (let i = 0; i < samples.length; i += 3) {
        const dx = samples[i].x - cup.x;
        const dy = samples[i].y - cup.y;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          zBase = cachedZOffsets[i];
        }
      }
      for (const zOff of cupZPositions) {
        const mesh = new THREE.Mesh(suctionCupGeom, suctionCupMat);
        mesh.position.set(cup.x, cup.y - TRACK_THICKNESS - 0.12, zBase + zOff);
        mesh.rotation.z = cup.angle || 0;
        mesh.castShadow = true;
        trackGroup.add(mesh);
      }
    }
  }

  /* ==========================================================================
   * Avatar State, Real-Hand Car Placement & Pose Cross-Fade
   * ======================================================================== */

  function triggerAvatarPlace(car, track) {
    if (!car || !track) return;
    const samples = track.samples || [];
    const startSample = track.sampleAt ? track.sampleAt(track.startS) : null;
    const tx = startSample ? startSample.x : car.x;
    const ty = startSample ? startSample.y : car.y;
    const wz =
      sampleDepthAtS(samples, cachedZOffsets, track.startS || 0) +
      getLaneZ(car.lane, track.laneCount);

    avatarAnim.placeDuration = 0.85;
    avatarAnim.placeTimer = avatarAnim.placeDuration;
    avatarAnim.placeCarId = car.id;
    avatarAnim.placeTarget = { x: tx, y: ty, wz };
    avatarAnim.placeSnapSparkled = false;
  }

  function triggerAvatarCheer(duration, intensity) {
    if (duration >= avatarAnim.cheerTimer) {
      avatarAnim.cheerDuration = duration;
      avatarAnim.cheerTimer = duration;
      avatarAnim.cheerIntensity = intensity;
    }
  }

  function getPlacementCarOffset(car, state) {
    if (
      !car ||
      avatarAnim.placeTimer <= 0 ||
      avatarAnim.placeCarId !== car.id ||
      (state?.phase !== 'placing' && state?.phase !== 'ready')
    ) {
      return null;
    }
    const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
    if (p >= 0.36) {
      const settle = clamp((p - 0.36) / 0.14, 0, 1);
      return { dx: 0, dy: Math.sin(settle * Math.PI) * 0.05 };
    }
    const u = smoothstep(p / 0.36);
    return {
      dx: (1 - u) * 0.42,
      dy: (1 - u) * 0.78 + Math.sin(u * Math.PI) * 0.2,
    };
  }

  function updateAvatar(state, track, dt) {
    const cars = state?.cars || [];
    const events = state?.events || [];

    for (const id of [...placedCarIds]) {
      const car = cars.find((c) => c.id === id);
      if (!car || !car.placed) placedCarIds.delete(id);
    }

    let placedThisFrame = null;
    for (const ev of events) {
      if (ev.type === 'snap') {
        const car = cars.find((c) => c.id === ev.carId);
        if (car) {
          placedThisFrame = car;
          placedCarIds.add(car.id);
        }
      } else if (ev.type === 'loop') {
        triggerAvatarCheer(1.05, 0.25);
      } else if (ev.type === 'finish') {
        triggerAvatarCheer(1.65, 0.32);
      }
    }

    for (const car of cars) {
      if (car.placed && !placedCarIds.has(car.id)) {
        placedCarIds.add(car.id);
        placedThisFrame = car;
      }
      if (car.loopCompleted && !loopSparkledCarIds.has(car.id)) {
        triggerAvatarCheer(1.05, 0.25);
      }
      if (car.finished && !finishedCarIds.has(car.id)) {
        triggerAvatarCheer(1.65, 0.32);
      }
    }

    if (placedThisFrame) {
      triggerAvatarPlace(placedThisFrame, track);
    }

    // Advance placement animation & trigger sparkle right at touch-down
    if (avatarAnim.placeTimer > 0) {
      avatarAnim.placeTimer = Math.max(0, avatarAnim.placeTimer - dt);
      const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
      if (p >= 0.36 && !avatarAnim.placeSnapSparkled && avatarAnim.placeTarget) {
        avatarAnim.placeSnapSparkled = true;
        const t = avatarAnim.placeTarget;
        spawnSnapSparkles(t.x, t.y, t.wz);
      }
      if (avatarAnim.placeTimer <= 0) {
        avatarAnim.placeCarId = null;
      }
    }

    if (avatarAnim.cheerTimer > 0) {
      avatarAnim.cheerTimer = Math.max(0, avatarAnim.cheerTimer - dt);
    }

    // Determine large immersed scale (~9.8–11.2m tall so toy track feels genuinely tabletop-sized!)
    const bounds = track?.bounds || { minX: 0, maxX: 14, minY: 0, maxY: 5 };
    const startSample = track?.sampleAt ? track.sampleAt(track.startS) : { x: 1.3, y: 4.5 };
    const trackH = Math.max(4.4, bounds.maxY - Math.min(0, bounds.minY));
    const avatarH = clamp(trackH * 2.05, 9.6, 11.4);

    // Exact aspect ratios & head-locked X offset so head NEVER jumps during idle <-> placing cross-fade
    const idleTex = poseTextures.idle || poseTextures.fallback;
    const placingTex = poseTextures.placing || idleTex;
    const idleAspect =
      idleTex && idleTex.image ? idleTex.image.width / Math.max(1, idleTex.image.height) : 0.7487;
    const placingAspect =
      placingTex && placingTex.image
        ? placingTex.image.width / Math.max(1, placingTex.image.height)
        : 1.1862;

    const idleW = avatarH * idleAspect;
    const placingW = avatarH * placingAspect;
    const placingMeshOffsetX = (IDLE_HEAD_U - 0.5) * idleW - (PLACING_HEAD_U - 0.5) * placingW;

    // Unrotated fingertip position in avatarGroup local space
    const handLocalX = placingMeshOffsetX + (PLACING_HAND_UV.x - 0.5) * placingW;
    const handLocalY = (1 - PLACING_HAND_UV.y) * avatarH;

    // Idle seat grounded on the playmat behind the track (between start tower and 360° loop)
    const idleX = startSample.x + Math.min(5.2, Math.abs(handLocalX) * 0.86);
    const idleY = -0.02;
    const idleZ = -2.35;

    let targetX = idleX;
    let targetY = idleY;
    let targetZ = idleZ;
    let reachTiltZ = 0;

    // Crisp single-pose selection (never draw two semi-transparent cutouts overlapping!)
    let activePose = 'idle';

    if (avatarAnim.placeTimer > 0 && avatarAnim.placeTarget) {
      activePose = 'placing';
      const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
      let reach = 0;
      if (p < 0.28) reach = smoothstep(p / 0.28);
      else if (p < 0.72) reach = 1;
      else reach = 1 - smoothstep((p - 0.72) / 0.28);

      const t = avatarAnim.placeTarget;
      // Solve gentle grounded tilt so her real fingertips reach right up to the 3D start ramp
      const desiredHandY = t.y + 0.14 - idleY;
      const neededTilt = clamp(-(desiredHandY - handLocalY) / Math.max(2, Math.abs(handLocalX)), -0.34, 0.08);
      reachTiltZ = neededTilt * reach;

      const cosT = Math.cos(neededTilt);
      const sinT = Math.sin(neededTilt);
      const rotHandX = handLocalX * cosT - handLocalY * sinT;
      const placeOriginX = t.x - rotHandX;
      const placeOriginZ = -0.92;

      targetX = lerp(idleX, placeOriginX, reach);
      targetY = idleY; // stays 100% grounded on the playmat with zero floating gap!
      targetZ = lerp(idleZ, placeOriginZ, reach);
    } else if (avatarAnim.cheerTimer > 0 || state?.phase === 'finished') {
      activePose = 'cheering';
    }

    // Excited bounce during cheer or gentle inviting bob while waiting to place
    let bounceY = 0;
    if (avatarAnim.cheerTimer > 0) {
      const p = 1 - avatarAnim.cheerTimer / avatarAnim.cheerDuration;
      bounceY = Math.abs(Math.sin(p * Math.PI * 3)) * avatarAnim.cheerIntensity * (1 - p);
    } else if (state?.phase === 'placing' && avatarAnim.placeTimer <= 0) {
      bounceY = Math.max(0, Math.sin(time * 2.4)) * 0.04;
    }

    // Gentle gaze/yaw following the lead car during racing
    let wantYaw = 0;
    if (state?.phase === 'racing') {
      const active = cars.filter((c) => c.placed && !c.fellOff);
      if (active.length > 0) {
        let lead = active[0];
        for (const c of active) {
          if (c.s > lead.s) lead = c;
        }
        wantYaw = clamp((lead.x - idleX) * 0.025, -0.14, 0.18);
      }
    } else if (state?.phase === 'placing') {
      wantYaw = -0.05;
    }
    avatarAnim.yaw = lerp(avatarAnim.yaw, wantYaw, 1 - Math.exp(-5.5 * dt));

    // Apply position, breathing, sway, reach tilt, and head-locked per-pose scaling
    const breath = 1 + Math.sin(time * 2.1) * 0.01;
    const swayZ = Math.sin(time * 1.35) * 0.012;

    avatarGroup.position.set(targetX, targetY + bounceY, targetZ);
    avatarGroup.rotation.set(0, avatarAnim.yaw, reachTiltZ + swayZ);

    for (const key of ['idle', 'placing', 'cheering']) {
      const mesh = avatarMeshes[key];
      const tex = mesh.material.map;
      if (!tex || key !== activePose) {
        mesh.visible = false;
        mesh.material.opacity = 0;
      } else {
        const aspect = tex.image ? tex.image.width / Math.max(1, tex.image.height) : 0.7487;
        mesh.scale.set((avatarH * aspect) / Math.sqrt(breath), avatarH * breath, 1);
        mesh.material.opacity = 1;
        mesh.position.x = key === 'placing' ? placingMeshOffsetX : 0;
        mesh.position.z = 0;
        mesh.visible = true;
      }
    }
  }

  /* ==========================================================================
   * Cars, Particles, & Smooth 3D Camera Framing
   * ======================================================================== */

  function syncCars(state, track) {
    const cars = state?.cars || [];
    const activeIds = new Set(cars.map((c) => c.id));
    const samples = track?.samples || [];
    const laneCount = track?.laneCount || 2;
    const startSample = track?.sampleAt ? track.sampleAt(track.startS) : null;

    // Remove stale car meshes if carCount shrank
    for (const [id, entry] of carRegistry.entries()) {
      if (!activeIds.has(id)) {
        carsGroup.remove(entry.mesh.root);
        carsGroup.remove(entry.ghost.group);
        carRegistry.delete(id);
      }
    }

    for (const car of cars) {
      let entry = carRegistry.get(car.id);
      if (!entry) {
        const mesh = buildToyCarMesh(car);
        const ghost = buildGhostCarMesh(car);
        carsGroup.add(mesh.root);
        carsGroup.add(ghost.group);
        entry = { mesh, ghost };
        carRegistry.set(car.id, entry);
      }

      const laneZ = getLaneZ(car.lane, laneCount);

      if (!car.placed) {
        entry.mesh.root.visible = false;
        entry.ghost.group.visible = !!startSample;
        if (startSample) {
          const zStart = sampleDepthAtS(samples, cachedZOffsets, track.startS || 0) + laneZ;
          entry.ghost.group.position.set(startSample.x, startSample.y, zStart);
          entry.ghost.group.rotation.z = Math.atan2(startSample.ty, startSample.tx);
          entry.ghost.mat.opacity = 0.24 + 0.2 * Math.sin(time * 4.5 + car.lane * 1.4);
          entry.ghost.arrow.position.y = 0.48 + Math.sin(time * 6 + car.lane) * 0.08;
        }
      } else {
        entry.ghost.group.visible = false;
        entry.mesh.root.visible = true;

        const trackZ = car.airborne ? 0.55 : sampleDepthAtS(samples, cachedZOffsets, car.s);
        const wz = trackZ + laneZ;
        const offset = getPlacementCarOffset(car, state);

        entry.mesh.root.position.set(
          car.x + (offset ? offset.dx : 0),
          car.y + (offset ? offset.dy : 0),
          wz
        );
        entry.mesh.root.rotation.set(0, 0, car.angle || 0);

        // Spin all 4 wheels
        const spin = -(car.wheelAngle || 0);
        for (const w of entry.mesh.wheels) {
          w.rotation.z = spin;
        }

        // Turbo exhaust flame cone
        if (car.boosting && state?.phase === 'racing') {
          entry.mesh.flameGroup.visible = true;
          const flick = 0.8 + Math.random() * 0.45;
          entry.mesh.flameGroup.scale.set(flick, 0.85 + Math.random() * 0.3, 0.85 + Math.random() * 0.3);
        } else {
          entry.mesh.flameGroup.visible = false;
        }
      }
    }
  }

  function updateParticles(state, track, dt) {
    if (state) {
      if (state.phase === 'placing' || (state.phase === 'ready' && lastPhase === 'finished')) {
        finishedCarIds.clear();
        loopSparkledCarIds.clear();
      }
      lastPhase = state.phase;

      const samples = track?.samples || [];
      for (const car of state.cars || []) {
        if (!car.placed) continue;
        const wz =
          sampleDepthAtS(samples, cachedZOffsets, car.s) + getLaneZ(car.lane, track?.laneCount);

        if (car.boosting && state.phase === 'racing') {
          spawnBoostEmber(car, wz);
        }
        if (car.loopCompleted && !loopSparkledCarIds.has(car.id)) {
          loopSparkledCarIds.add(car.id);
          spawnLoopSparkles(car.x, car.y, wz);
        }
        if (car.finished && !finishedCarIds.has(car.id)) {
          finishedCarIds.add(car.id);
          spawnConfettiBurst(car.x, car.y, wz);
        }
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particlesGroup.remove(p.mesh);
        p.mesh.material.dispose();
        particles.splice(i, 1);
        continue;
      }
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y += p.vy * dt;
      p.mesh.position.z += p.vz * dt;
      if (p.type === 'confetti') {
        p.vy -= 4.8 * dt;
        p.vx *= 1 - 1.1 * dt;
        p.mesh.rotation.x += p.rx * dt;
        p.mesh.rotation.y += p.ry * dt;
      } else if (p.type === 'spark') {
        p.vy -= 2.4 * dt;
        p.mesh.rotation.z += p.rx * dt;
      }
      p.mesh.material.opacity = clamp(p.life / p.maxLife, 0, 1);
    }
  }

  function updateCamera(state, track, uiState, dt) {
    const bounds = track?.bounds || { minX: 0, maxX: 14, minY: 0, maxY: 5 };
    const worldW = Math.max(8, bounds.maxX - bounds.minX + 2.4);
    const trackTop = Math.max(bounds.maxY, 4.8);
    // Frame both the 3D track AND the large immersed avatar (~9.6–11.4m tall) with comfortable headroom
    const avatarTop = clamp(trackTop * 2.05, 9.6, 11.4);
    const frameH = Math.max(trackTop + 2.6, avatarTop * 1.06);

    const aspect = width / Math.max(1, height);
    const vFovRad = THREE.MathUtils.degToRad(camera.fov);
    const distH = (frameH * 0.58) / Math.tan(vFovRad * 0.5);
    const distW = (worldW * 0.56) / (Math.tan(vFovRad * 0.5) * aspect);
    const overviewDist = Math.max(distH, distW, 15.0);

    const overviewTargetX = (bounds.minX + bounds.maxX) * 0.5 + 0.15;
    const overviewTargetY = clamp(frameH * 0.44, 3.4, 5.2);

    let wantTX = overviewTargetX;
    let wantTY = overviewTargetY;
    let wantDist = overviewDist;

    const mode = uiState?.cameraMode || 'auto';
    if (mode === 'auto' && state?.phase === 'racing') {
      const activeCars = (state.cars || []).filter((c) => c.placed && !c.fellOff);
      if (activeCars.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const c of activeCars) {
          minX = Math.min(minX, c.x);
          maxX = Math.max(maxX, c.x);
          minY = Math.min(minY, c.y);
          maxY = Math.max(maxY, c.y);
          if (track?.sampleAt && !c.finished) {
            const ahead = track.sampleAt(Math.min(track.length, c.s + 2.6));
            if (ahead) {
              minX = Math.min(minX, ahead.x);
              maxX = Math.max(maxX, ahead.x);
              minY = Math.min(minY, ahead.y);
              maxY = Math.max(maxY, ahead.y);
            }
          }
        }

        const spanW = Math.max(8.4, maxX - minX + 5.6);
        const spanH = Math.max(6.8, maxY - minY + 4.8);
        const dH = (spanH * 0.62) / Math.tan(vFovRad * 0.5);
        const dW = (spanW * 0.58) / (Math.tan(vFovRad * 0.5) * aspect);
        // Keep auto-camera zoomed subtly enough that her whole head stays cleanly framed under the HUD
        wantDist = clamp(Math.max(dH, dW), overviewDist * 0.86, overviewDist * 1.02);
        wantTX = clamp((minX + maxX) * 0.5, bounds.minX + 2.6, bounds.maxX - 2.6);
        wantTY = clamp((minY + maxY) * 0.5 + 2.25, overviewTargetY - 0.1, overviewTargetY + 0.65);
      }
    }

    // Gentle spring-back on manual drag orbit when not dragging
    if (!camState.dragging) {
      const spring = 1 - Math.exp(-3.0 * dt);
      camState.orbitYaw = lerp(camState.orbitYaw, 0, spring * 0.35);
      camState.orbitPitch = lerp(camState.orbitPitch, 0, spring * 0.35);
    }

    // Slightly elevated natural 3/4 tabletop perspective
    const baseElev = 0.14 + camState.orbitPitch;
    const baseYaw = -0.05 + camState.orbitYaw;
    const wantPX = wantTX + Math.sin(baseYaw) * wantDist;
    const wantPY = wantTY + Math.sin(baseElev) * wantDist;
    const wantPZ = Math.cos(baseYaw) * Math.cos(baseElev) * wantDist;

    if (!camState.initialized) {
      camState.targetX = wantTX;
      camState.targetY = wantTY;
      camState.posX = wantPX;
      camState.posY = wantPY;
      camState.posZ = wantPZ;
      camState.initialized = true;
    } else {
      const smooth = 1 - Math.exp(-4.5 * dt);
      camState.targetX = lerp(camState.targetX, wantTX, smooth);
      camState.targetY = lerp(camState.targetY, wantTY, smooth);
      camState.posX = lerp(camState.posX, wantPX, smooth);
      camState.posY = lerp(camState.posY, wantPY, smooth);
      camState.posZ = lerp(camState.posZ, wantPZ, smooth);
    }

    // Screen shake
    const inputShake = uiState?.shake || 0;
    if (inputShake > camState.shakeDecay) camState.shakeDecay = inputShake;
    let sx = 0;
    let sy = 0;
    if (camState.shakeDecay > 0.001) {
      const mag = Math.min(0.32, camState.shakeDecay * 0.24);
      sx = (Math.random() * 2 - 1) * mag;
      sy = (Math.random() * 2 - 1) * mag;
      camState.shakeDecay = Math.max(0, camState.shakeDecay - dt * 3.2);
    }

    camera.position.set(camState.posX + sx, camState.posY + sy, camState.posZ);
    camera.lookAt(camState.targetX + sx * 0.5, camState.targetY + sy * 0.5, 0);
  }

  /* ==========================================================================
   * Public API: resize, screenToWorld, render
   * ======================================================================== */

  function resize() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.innerWidth || 800));
    const cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.innerHeight || 500));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

    if (cssW !== width || cssH !== height || nextDpr !== dpr) {
      width = cssW;
      height = cssH;
      dpr = nextDpr;
      webgl.setPixelRatio(dpr);
      webgl.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
  }

  function screenToWorld(px, py) {
    pointerNDC.x = (px / Math.max(1, width)) * 2 - 1;
    pointerNDC.y = -(py / Math.max(1, height)) * 2 + 1;
    raycaster.setFromCamera(pointerNDC, camera);
    const hit = raycaster.ray.intersectPlane(trackPlaneZ0, hitPoint);
    if (!hit) return { x: 0, y: 0 };
    return { x: hitPoint.x, y: hitPoint.y };
  }

  function render(state, track, uiState = {}, dt = 1 / 60) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.1);
    time += safeDt;

    resize();

    if (track !== cachedTrack) {
      rebuildTrackMeshes(track);
    }

    // Animate boost pad scrolling chevrons & waving finish flags
    boostChevronTex.offset.y = -(time * 2.2) % 1;
    for (const f of finishFlags) {
      f.mesh.rotation.y = Math.sin(time * 6.5 + f.side) * 0.18;
    }

    updateAvatar(state, track, safeDt);
    syncCars(state, track);
    updateParticles(state, track, safeDt);
    updateCamera(state, track, uiState, safeDt);

    webgl.render(scene, camera);
  }

  return {
    render,
    resize,
    screenToWorld,
  };
}
