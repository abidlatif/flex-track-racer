/**
 * 2.5D Canvas renderer for Flex Track Racer.
 * Inspired by a vibrant roll-up royal-blue flexible racing track toy
 * on green foam blocks against a warm lime-green studio backdrop.
 */

const DEPTH_X = 0.36;
const DEPTH_Y = 0.24;
const LANE_WIDTH = 0.28;
const TRACK_EDGE_PAD = 0.08;
const TRACK_THICKNESS = 0.07;
const LOOP_HELIX_HALF = 0.42;

const CONFETTI_COLORS = ['#ef5350', '#42a5f5', '#ffca28', '#ffffff', '#66bb6a', '#ff7043'];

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
 * Computes a smooth per-sample depth offset (zOffset) so 360° loops
 * spiral cleanly from back (+z) at entry to front (-z) at exit,
 * preventing visual overlap at the bottom crossing.
 */
function computeTrackDepthProfile(track) {
  const samples = track?.samples || [];
  const n = samples.length;
  const zOffsets = new Float32Array(n);
  if (n === 0) return zOffsets;

  // Identify contiguous loop runs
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

  const rampDist = 0.85; // meters before/after loop to smoothly ease z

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
        // Entry at +LOOP_HELIX_HALF (back), smoothly spirals to -LOOP_HELIX_HALF (front) at exit
        zOffsets[i] += lerp(LOOP_HELIX_HALF, -LOOP_HELIX_HALF, phase);
      } else if (sample.s < sStart && sample.s > sStart - rampDist) {
        const t = smoothstep((sample.s - (sStart - rampDist)) / rampDist);
        zOffsets[i] += LOOP_HELIX_HALF * t;
      } else if (sample.s > sEnd && sample.s < sEnd + rampDist) {
        const t = 1 - smoothstep((sample.s - sEnd) / rampDist);
        zOffsets[i] += -LOOP_HELIX_HALF * t;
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

  // Binary search for fast lookup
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

function getLaneZ(lane, laneCount) {
  const count = Math.max(1, laneCount || 2);
  return (lane - (count - 1) * 0.5) * LANE_WIDTH;
}

function shadeHex(hex, factor) {
  if (!hex || typeof hex !== 'string' || !hex.startsWith('#')) return hex || '#3f51b5';
  const clean = hex.slice(1);
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean;
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return hex;
  const r = clamp(Math.round(((num >> 16) & 255) * factor), 0, 255);
  const g = clamp(Math.round(((num >> 8) & 255) * factor), 0, 255);
  const b = clamp(Math.round((num & 255) * factor), 0, 255);
  return `rgb(${r}, ${g}, ${b})`;
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  let width = 800;
  let height = 500;
  let dpr = 1;

  // Camera state (world center x, y, and pixels-per-meter scale)
  const cam = {
    x: 4,
    y: 1.5,
    scale: 80,
    initialized: false,
    shakeX: 0,
    shakeY: 0,
    shakeDecay: 0,
  };

  let time = 0;
  let cachedTrack = null;
  let cachedZOffsets = new Float32Array(0);

  // Particle system (boost flames, sparkles, confetti)
  const particles = [];
  const finishedCarIds = new Set();
  const loopSparkledCarIds = new Set();
  const placedCarIds = new Set();
  let lastPhase = null;

  // User avatar cutout (loaded gracefully; renders normally if loading/missing)
  const avatarImg = typeof Image !== 'undefined' ? new Image() : null;
  let avatarLoaded = false;
  if (avatarImg) {
    avatarImg.onload = () => {
      avatarLoaded = avatarImg.naturalWidth > 0 && avatarImg.naturalHeight > 0;
    };
    avatarImg.onerror = () => {
      avatarLoaded = false;
    };
    avatarImg.src = './assets/avatar-cutout.png';
  }

  // Avatar animation state (idle breathing, lean, car placement arm, loop/finish cheer)
  const avatarAnim = {
    lean: 0,
    bounceY: 0,
    cheerTimer: 0,
    cheerDuration: 0.9,
    cheerIntensity: 0.2,
    placeTimer: 0,
    placeDuration: 0.68,
    placeCarId: null,
    placeTarget: null,
    placeSnapSparkled: false,
    lastLayout: null,
  };

  function resize() {
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || canvas.clientWidth || window.innerWidth || 800));
    const cssH = Math.max(1, Math.round(rect.height || canvas.clientHeight || window.innerHeight || 500));
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2.5);

    if (cssW !== width || cssH !== height || nextDpr !== dpr) {
      width = cssW;
      height = cssH;
      dpr = nextDpr;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
  }

  function proj(wx, wy, wz = 0) {
    return {
      x: (wx + wz * DEPTH_X - cam.x) * cam.scale + width * 0.5 + cam.shakeX,
      y: height * 0.5 - (wy + wz * DEPTH_Y - cam.y) * cam.scale + cam.shakeY,
    };
  }

  function screenToWorld(px, py) {
    const wx = (px - width * 0.5 - cam.shakeX) / cam.scale + cam.x;
    const wy = cam.y - (py - height * 0.5 - cam.shakeY) / cam.scale;
    return { x: wx, y: wy };
  }

  function ensureTrackCache(track) {
    if (track !== cachedTrack) {
      cachedTrack = track;
      cachedZOffsets = computeTrackDepthProfile(track);
    }
  }

  function computeOverviewTarget(track) {
    const bounds = track?.bounds || { minX: 0, maxX: 10, minY: 0, maxY: 4 };
    const padX = 0.85;
    const padTop = 0.75;
    const padBottom = 0.45;
    const worldW = Math.max(2, bounds.maxX - bounds.minX + padX * 2);
    const worldH = Math.max(1.5, bounds.maxY - Math.min(0, bounds.minY) + padTop + padBottom);

    // Reserve clean screen margins for top HUD & bottom controls
    const usableW = width * 0.88;
    const usableH = height * 0.68;
    const scale = Math.min(usableW / worldW, usableH / worldH);

    const cx = (bounds.minX + bounds.maxX) * 0.5 + 0.1;
    const cy = (Math.min(0, bounds.minY) + bounds.maxY) * 0.5 + 0.08;
    return { x: cx, y: cy, scale };
  }

  function updateCamera(state, track, uiState, dt) {
    const overview = computeOverviewTarget(track);
    const mode = uiState?.cameraMode || 'auto';

    let target = overview;

    if (mode === 'auto' && state && state.phase === 'racing') {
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

          // Look ahead along track so upcoming loop or finish stays nicely framed
          if (track?.sampleAt && !c.finished) {
            const ahead = track.sampleAt(Math.min(track.length, c.s + 2.2));
            if (ahead) {
              minX = Math.min(minX, ahead.x);
              maxX = Math.max(maxX, ahead.x);
              minY = Math.min(minY, ahead.y);
              maxY = Math.max(maxY, ahead.y);
            }
          }
        }

        const spanW = Math.max(3.6, maxX - minX + 2.8);
        const spanH = Math.max(2.4, maxY - minY + 2.2);
        const desiredScale = Math.min((width * 0.84) / spanW, (height * 0.66) / spanH);
        const clampedScale = clamp(desiredScale, overview.scale * 0.96, overview.scale * 1.55);

        const targetX = clamp(
          (minX + maxX) * 0.5,
          overview.x - (track.bounds.maxX - track.bounds.minX) * 0.35,
          overview.x + (track.bounds.maxX - track.bounds.minX) * 0.35
        );
        const targetY = clamp(
          (minY + maxY) * 0.5 + 0.15,
          overview.y - 0.8,
          overview.y + 1.4
        );

        target = { x: targetX, y: targetY, scale: clampedScale };
      }
    }

    if (!cam.initialized) {
      cam.x = target.x;
      cam.y = target.y;
      cam.scale = target.scale;
      cam.initialized = true;
    } else {
      const smooth = 1 - Math.exp(-4.2 * dt);
      cam.x = lerp(cam.x, target.x, smooth);
      cam.y = lerp(cam.y, target.y, smooth);
      cam.scale = lerp(cam.scale, target.scale, smooth);
    }

    // Screen shake handling
    const inputShake = uiState?.shake || 0;
    if (inputShake > cam.shakeDecay) {
      cam.shakeDecay = inputShake;
    }
    if (cam.shakeDecay > 0.001) {
      const mag = Math.min(14, cam.shakeDecay * 10);
      cam.shakeX = (Math.random() * 2 - 1) * mag;
      cam.shakeY = (Math.random() * 2 - 1) * mag;
      cam.shakeDecay = Math.max(0, cam.shakeDecay - dt * 3.2);
    } else {
      cam.shakeX = 0;
      cam.shakeY = 0;
      cam.shakeDecay = 0;
    }
  }

  function spawnConfetti(wx, wy, wz) {
    for (let i = 0; i < 48; i++) {
      const ang = Math.PI * 0.15 + Math.random() * Math.PI * 0.7;
      const spd = 1.6 + Math.random() * 3.4;
      particles.push({
        type: 'confetti',
        x: wx + (Math.random() - 0.5) * 0.25,
        y: wy + 0.15 + Math.random() * 0.2,
        z: wz + (Math.random() - 0.5) * 0.3,
        vx: Math.cos(ang) * spd * (Math.random() < 0.5 ? 1 : -1) * 0.7,
        vy: Math.sin(ang) * spd + 0.6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
        size: 4 + Math.random() * 5,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        life: 1.4 + Math.random() * 1.1,
        maxLife: 2.4,
      });
    }
  }

  function spawnBoostParticle(car, wz) {
    const backX = car.x - Math.cos(car.angle) * 0.24;
    const backY = car.y - Math.sin(car.angle) * 0.24 + 0.04;
    const spread = (Math.random() - 0.5) * 0.45;
    const spd = 1.6 + Math.random() * 1.8;
    particles.push({
      type: 'flame',
      x: backX,
      y: backY,
      z: wz,
      vx: -Math.cos(car.angle + spread) * spd,
      vy: -Math.sin(car.angle + spread) * spd,
      size: 4 + Math.random() * 5,
      color: Math.random() < 0.45 ? '#fff59d' : Math.random() < 0.7 ? '#ff9800' : '#00e5ff',
      life: 0.18 + Math.random() * 0.14,
      maxLife: 0.32,
    });
  }

  function spawnLoopSparkle(car, wz) {
    for (let i = 0; i < 14; i++) {
      const ang = (Math.PI * 2 * i) / 14 + Math.random() * 0.3;
      const spd = 0.9 + Math.random() * 1.6;
      particles.push({
        type: 'spark',
        x: car.x,
        y: car.y + 0.08,
        z: wz,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 3 + Math.random() * 3,
        color: i % 2 === 0 ? '#fff59d' : '#80d8ff',
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
      });
    }
  }

  function spawnSnapSparkles(wx, wy, wz) {
    for (let i = 0; i < 16; i++) {
      const ang = (Math.PI * 2 * i) / 16 + Math.random() * 0.25;
      const spd = 0.7 + Math.random() * 1.45;
      particles.push({
        type: 'spark',
        x: wx,
        y: wy + 0.08,
        z: wz,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd + 0.35,
        size: 3.2 + Math.random() * 3.2,
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#fff176' : '#80d8ff',
        life: 0.36 + Math.random() * 0.22,
        maxLife: 0.58,
      });
    }
  }

  function triggerAvatarPlace(car, track) {
    if (!car || !track) return;
    const samples = track.samples || [];
    const startSample = track.sampleAt ? track.sampleAt(track.startS) : null;
    const tx = startSample ? startSample.x : car.x;
    const ty = startSample ? startSample.y : car.y;
    const angle = startSample ? Math.atan2(startSample.ty, startSample.tx) : car.angle || 0;
    const wz =
      sampleDepthAtS(samples, cachedZOffsets, track.startS || 0) +
      getLaneZ(car.lane, track.laneCount);

    avatarAnim.placeDuration = 0.68;
    avatarAnim.placeTimer = avatarAnim.placeDuration;
    avatarAnim.placeCarId = car.id;
    avatarAnim.placeTarget = { x: tx, y: ty, wz, angle };
    avatarAnim.placeSnapSparkled = false;
  }

  function triggerAvatarCheer(duration, intensity) {
    if (duration >= avatarAnim.cheerTimer) {
      avatarAnim.cheerDuration = duration;
      avatarAnim.cheerTimer = duration;
      avatarAnim.cheerIntensity = intensity;
    }
  }

  function updateAvatarState(state, track, dt) {
    const cars = state?.cars || [];
    const events = state?.events || [];

    // Sync placedCarIds when cars are reset/unplaced (e.g. Race Again or track/carCount change)
    for (const id of [...placedCarIds]) {
      const car = cars.find((c) => c.id === id);
      if (!car || !car.placed) {
        placedCarIds.delete(id);
      }
    }

    // Detect placement via events or placed boolean transition
    let placedThisFrame = null;
    for (const ev of events) {
      if (ev.type === 'snap') {
        const car = cars.find((c) => c.id === ev.carId);
        if (car) {
          placedThisFrame = car;
          placedCarIds.add(car.id);
        }
      } else if (ev.type === 'loop') {
        triggerAvatarCheer(0.95, 0.2);
      } else if (ev.type === 'finish') {
        triggerAvatarCheer(1.45, 0.26);
      }
    }

    for (const car of cars) {
      if (car.placed && !placedCarIds.has(car.id)) {
        placedCarIds.add(car.id);
        placedThisFrame = car;
      }
      if (car.loopCompleted && !loopSparkledCarIds.has(car.id)) {
        triggerAvatarCheer(0.95, 0.2);
      }
      if (car.finished && !finishedCarIds.has(car.id)) {
        triggerAvatarCheer(1.45, 0.26);
      }
    }

    if (placedThisFrame) {
      triggerAvatarPlace(placedThisFrame, track);
    }

    // Advance placement timer and emit snap sparkles right at touch-down
    if (avatarAnim.placeTimer > 0) {
      avatarAnim.placeTimer = Math.max(0, avatarAnim.placeTimer - dt);
      const progress = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
      if (progress >= 0.54 && !avatarAnim.placeSnapSparkled && avatarAnim.placeTarget) {
        avatarAnim.placeSnapSparkled = true;
        const t = avatarAnim.placeTarget;
        spawnSnapSparkles(t.x, t.y, t.wz);
      }
      if (avatarAnim.placeTimer <= 0) {
        avatarAnim.placeCarId = null;
      }
    }

    // Advance cheer bounce timer
    if (avatarAnim.cheerTimer > 0) {
      avatarAnim.cheerTimer = Math.max(0, avatarAnim.cheerTimer - dt);
    }

    // Compute natural lean angle based on race phase
    const startSample = track?.sampleAt ? track.sampleAt(track.startS) : null;
    const avatarX = (startSample ? startSample.x : 1.3) + 2.25;

    let targetLean = 0;
    if (avatarAnim.placeTimer > 0) {
      const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
      const reachWave = Math.sin(clamp(p, 0, 1) * Math.PI);
      targetLean = -0.095 * reachWave;
    } else if (state?.phase === 'placing') {
      targetLean = -0.045 + Math.sin(time * 2.4) * 0.02;
    } else if (state?.phase === 'ready' || state?.phase === 'countdown') {
      targetLean = -0.02 + Math.sin(time * 3.8) * 0.018;
    } else if (state?.phase === 'racing') {
      const active = cars.filter((c) => c.placed && !c.fellOff);
      if (active.length > 0) {
        let lead = active[0];
        for (const c of active) {
          if (c.s > lead.s) lead = c;
        }
        targetLean = clamp((lead.x - avatarX) * 0.014, -0.075, 0.095);
      }
    } else if (state?.phase === 'finished') {
      targetLean = Math.sin(time * 4.2) * 0.045;
    }

    const leanSmooth = 1 - Math.exp(-7.5 * dt);
    avatarAnim.lean = lerp(avatarAnim.lean, targetLean, leanSmooth);

    // Compute vertical bounce (excited hop on placement/cheer + gentle inviting bob)
    let bounce = 0;
    if (avatarAnim.placeTimer > 0) {
      const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;
      bounce += Math.sin(clamp(p, 0, 1) * Math.PI) * 0.14;
    }
    if (avatarAnim.cheerTimer > 0) {
      const p = 1 - avatarAnim.cheerTimer / avatarAnim.cheerDuration;
      const env = 1 - p;
      bounce += Math.abs(Math.sin(p * Math.PI * 3)) * avatarAnim.cheerIntensity * env;
    } else if (state?.phase === 'placing') {
      bounce += Math.max(0, Math.sin(time * 2.6)) * 0.035;
    }
    avatarAnim.bounceY = bounce;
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
        const wz = sampleDepthAtS(samples, cachedZOffsets, car.s) + getLaneZ(car.lane, track?.laneCount);

        if (car.boosting && state.phase === 'racing') {
          spawnBoostParticle(car, wz);
          if (Math.random() < 0.65) spawnBoostParticle(car, wz);
        }

        if (car.loopCompleted && !loopSparkledCarIds.has(car.id)) {
          loopSparkledCarIds.add(car.id);
          spawnLoopSparkle(car, wz);
        }

        if (car.finished && !finishedCarIds.has(car.id)) {
          finishedCarIds.add(car.id);
          spawnConfetti(car.x, car.y, wz);
        }
      }
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.type === 'confetti') {
        p.vy -= 4.2 * dt;
        p.vx *= 1 - 1.2 * dt;
        p.rot += p.vrot * dt;
      } else if (p.type === 'spark') {
        p.vy -= 2.2 * dt;
      }
    }
  }

  function drawBackdrop(track) {
    // Vibrant warm lime-green studio backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, '#9ccc65');
    bgGrad.addColorStop(0.55, '#8bc34a');
    bgGrad.addColorStop(1, '#7cb342');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle sunlit radial glow behind track center
    const glowCenter = proj(cam.x, Math.max(1.2, cam.y + 0.4), 0);
    const glowRadius = Math.max(width, height) * 0.6;
    const radGrad = ctx.createRadialGradient(
      glowCenter.x,
      glowCenter.y,
      glowRadius * 0.05,
      glowCenter.x,
      glowCenter.y,
      glowRadius
    );
    radGrad.addColorStop(0, 'rgba(232, 245, 178, 0.34)');
    radGrad.addColorStop(0.55, 'rgba(180, 224, 110, 0.12)');
    radGrad.addColorStop(1, 'rgba(124, 179, 66, 0)');
    ctx.fillStyle = radGrad;
    ctx.fillRect(0, 0, width, height);

    // Floor horizon plane (y = 0 at back edge z = 1.45)
    const horizonY = proj(cam.x, 0, 1.45).y;
    const clampedHorizon = clamp(horizonY, 0, height);

    const floorGrad = ctx.createLinearGradient(0, clampedHorizon, 0, height);
    floorGrad.addColorStop(0, '#82ba43');
    floorGrad.addColorStop(0.25, '#78b03b');
    floorGrad.addColorStop(1, '#689f32');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(0, clampedHorizon, width, height - clampedHorizon);

    // Soft horizon line highlight
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, clampedHorizon);
    ctx.lineTo(width, clampedHorizon);
    ctx.stroke();

    // Soft studio playmat cast shadow under the entire track span
    const bounds = track?.bounds;
    if (bounds) {
      const pL = proj(bounds.minX - 0.3, 0, 0.1);
      const pR = proj(bounds.maxX + 0.3, 0, 0.1);
      const midX = (pL.x + pR.x) * 0.5;
      const midY = (pL.y + pR.y) * 0.5 + 8;
      const rx = Math.max(80, Math.abs(pR.x - pL.x) * 0.54);
      const ry = Math.max(12, cam.scale * 0.22);

      ctx.save();
      ctx.fillStyle = 'rgba(42, 74, 16, 0.16)';
      ctx.beginPath();
      ctx.ellipse(midX, midY, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function computeAvatarLayout(track) {
    const startSample = track?.sampleAt ? track.sampleAt(track.startS) : null;
    const bounds = track?.bounds || { minX: 0, maxX: 12, minY: 0, maxY: 4.8 };
    const trackH = Math.max(3.4, bounds.maxY - Math.min(0, bounds.minY));

    const worldX = (startSample ? startSample.x : 1.3) + 2.25;
    const worldY = 0.0;
    const worldZ = 1.25;
    const worldH = clamp(trackH * 0.96, 3.6, 5.1);
    const aspect = avatarLoaded ? avatarImg.naturalWidth / avatarImg.naturalHeight : 0.78;
    const worldW = worldH * aspect;

    const anchor = proj(worldX, worldY + avatarAnim.bounceY, worldZ);
    const floorPt = proj(worldX, worldY, worldZ);
    const drawH = worldH * cam.scale;
    const drawW = worldW * cam.scale;

    // Gentle idle breathing scale
    const breath = 1 + Math.sin(time * 2.3) * 0.013;
    const sway = Math.sin(time * 1.45) * 0.016;
    const rot = avatarAnim.lean + sway;

    // Shoulder origin in screen space for the animated placement arm
    const localShoulderX = -drawW * 0.30;
    const localShoulderY = -drawH * 0.44 * breath;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const shoulderX = anchor.x + localShoulderX * cosR - localShoulderY * sinR;
    const shoulderY = anchor.y + localShoulderX * sinR + localShoulderY * cosR;

    return {
      anchor,
      floorPt,
      drawW,
      drawH,
      breath,
      rot,
      shoulderX,
      shoulderY,
    };
  }

  function drawAvatarBehindTrack(track) {
    const layout = computeAvatarLayout(track);
    avatarAnim.lastLayout = layout;

    if (!avatarLoaded || !avatarImg) return;

    const { anchor, floorPt, drawW, drawH, breath, rot } = layout;

    // Soft grounded shadow on the lime-green playmat behind the blocks
    ctx.save();
    ctx.fillStyle = 'rgba(38, 68, 16, 0.22)';
    ctx.beginPath();
    ctx.ellipse(
      floorPt.x,
      floorPt.y + 4,
      drawW * 0.38,
      Math.max(8, cam.scale * 0.16),
      0,
      0,
      Math.PI * 2
    );
    ctx.fill();
    ctx.restore();

    // Draw her cutout seated behind the track with gentle breathing & lean
    ctx.save();
    ctx.translate(anchor.x, anchor.y);
    ctx.rotate(rot);
    ctx.scale(1 / Math.sqrt(breath), breath);

    // Subtle soft drop shadow so her fluffy yellow sweater pops warmly off the lime backdrop
    ctx.shadowColor = 'rgba(30, 56, 12, 0.24)';
    ctx.shadowBlur = Math.max(8, cam.scale * 0.16);
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 4;

    ctx.drawImage(avatarImg, -drawW * 0.5, -drawH, drawW, drawH);
    ctx.restore();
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
    if (p >= 0.56) {
      // Tiny tactile settle spring right after landing on the track
      const settle = clamp((p - 0.56) / 0.14, 0, 1);
      const bump = Math.sin(settle * Math.PI) * 0.04;
      return { dx: 0, dy: bump };
    }
    // Smooth arc guiding the car down onto the start slot
    const u = smoothstep(p / 0.56);
    const liftY = (1 - u) * 0.72 + Math.sin(u * Math.PI) * 0.24;
    const shiftX = (1 - u) * 0.58;
    return { dx: shiftX, dy: liftY };
  }

  function drawAvatarPlacementArm(state, track) {
    if (avatarAnim.placeTimer <= 0 || !avatarAnim.placeTarget) return;
    const layout = avatarAnim.lastLayout || computeAvatarLayout(track);
    const { shoulderX, shoulderY } = layout;

    const target = avatarAnim.placeTarget;
    const targetScreen = proj(target.x, target.y, target.wz);
    const p = 1 - avatarAnim.placeTimer / avatarAnim.placeDuration;

    // 3-phase reach -> snap press -> retract
    let handX;
    let handY;
    let alpha = 1;
    let handGrip = 1; // 1 = holding/guiding car, 0 = open/releasing

    if (p < 0.54) {
      const u = smoothstep(p / 0.54);
      const arcLift = Math.sin(u * Math.PI) * Math.max(36, cam.scale * 0.65);
      handX = lerp(shoulderX, targetScreen.x, u);
      handY = lerp(shoulderY, targetScreen.y - Math.max(10, cam.scale * 0.16), u) - arcLift;
      handGrip = 1;
      alpha = smoothstep(p / 0.12);
    } else if (p < 0.66) {
      const u = (p - 0.54) / 0.12;
      const press = Math.sin(u * Math.PI) * 4;
      handX = targetScreen.x;
      handY = targetScreen.y - Math.max(10, cam.scale * 0.16) + press;
      handGrip = 1 - u;
      alpha = 1;
    } else {
      const u = smoothstep((p - 0.66) / 0.34);
      const arcLift = Math.sin(u * Math.PI) * Math.max(28, cam.scale * 0.5);
      handX = lerp(targetScreen.x, shoulderX, u);
      handY = lerp(targetScreen.y - Math.max(12, cam.scale * 0.18), shoulderY, u) - arcLift;
      handGrip = 0;
      alpha = 1 - smoothstep((p - 0.86) / 0.14);
    }

    if (alpha <= 0.01) return;

    const armThickness = clamp(cam.scale * 0.34, 14, 34);
    const midX = (shoulderX + handX) * 0.5;
    const midY = Math.min(shoulderY, handY) - Math.max(22, cam.scale * 0.42);
    const wristAngle = Math.atan2(handY - midY, handX - midX);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Soft cast shadow under reaching arm
    ctx.strokeStyle = 'rgba(28, 52, 14, 0.2)';
    ctx.lineWidth = armThickness * 1.05;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY + 8);
    ctx.quadraticCurveTo(midX, midY + 12, handX, handY + 10);
    ctx.stroke();

    // Fluffy bright-yellow sweater sleeve (matches her yellow fluffy sweater)
    const sleeveGrad = ctx.createLinearGradient(shoulderX, midY - armThickness, handX, handY + armThickness);
    sleeveGrad.addColorStop(0, '#fff176');
    sleeveGrad.addColorStop(0.42, '#fdd835');
    sleeveGrad.addColorStop(1, '#f9a825');

    ctx.strokeStyle = sleeveGrad;
    ctx.lineWidth = armThickness;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(shoulderX, shoulderY);
    ctx.quadraticCurveTo(midX, midY, handX, handY);
    ctx.stroke();

    // Fluffy sweater texture puffs along the sleeve
    ctx.fillStyle = '#ffee58';
    const puffs = 7;
    for (let i = 1; i < puffs; i++) {
      const t = i / puffs;
      const omt = 1 - t;
      const px = omt * omt * shoulderX + 2 * omt * t * midX + t * t * handX;
      const py = omt * omt * shoulderY + 2 * omt * t * midY + t * t * handY;
      ctx.beginPath();
      ctx.arc(px, py - armThickness * 0.34, armThickness * 0.24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft knit cuff + cute cartoon hand at the wrist
    ctx.save();
    ctx.translate(handX, handY);
    ctx.rotate(wristAngle);

    // Yellow knit cuff
    ctx.fillStyle = '#fbc02d';
    ctx.strokeStyle = '#e6a100';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-armThickness * 0.55, -armThickness * 0.44, armThickness * 0.42, armThickness * 0.88, 6);
    ctx.fill();
    ctx.stroke();

    // Cute warm-toned cartoon hand
    const handR = armThickness * 0.42;
    ctx.fillStyle = '#f5c29b';
    ctx.strokeStyle = '#d4966a';
    ctx.lineWidth = 1.5;

    // Palm
    ctx.beginPath();
    ctx.ellipse(handR * 0.35, 0, handR * 0.78, handR * 0.66, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rounded fingers (slightly curled when gripping car, relaxed when releasing)
    const fingerSpread = lerp(0.45, 0.22, handGrip);
    for (let f = -1; f <= 1; f++) {
      ctx.beginPath();
      ctx.ellipse(
        handR * 0.98,
        f * handR * fingerSpread * 1.45,
        handR * 0.44,
        handR * 0.22,
        f * 0.15,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.stroke();
    }

    // Thumb
    ctx.beginPath();
    ctx.ellipse(handR * 0.45, handR * 0.62, handR * 0.36, handR * 0.2, 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    ctx.restore();
  }

  function drawFoamBlocks(track) {
    const blocks = track?.blocks || [];
    if (blocks.length === 0) return;

    const laneCount = track?.laneCount || 2;
    const trackHalfW = (laneCount * LANE_WIDTH) * 0.5 + TRACK_EDGE_PAD;
    const zFront = -(trackHalfW + 0.14);
    const zBack = trackHalfW + 0.26;

    // Draw blocks slightly sorted from left to right (for clean 3D right-face overlap)
    const sorted = [...blocks].sort((a, b) => a.x - b.x || a.y - b.y);

    for (const b of sorted) {
      const { x, y, w, h } = b;

      // Soft cast shadow on floor (y = 0)
      const sBL = proj(x + 0.06, 0, zFront - 0.04);
      const sBR = proj(x + w + 0.18, 0, zFront - 0.04);
      const sTR = proj(x + w + 0.26, 0, zBack + 0.1);
      const sTL = proj(x + 0.14, 0, zBack + 0.1);
      ctx.fillStyle = 'rgba(35, 65, 14, 0.22)';
      ctx.beginPath();
      ctx.moveTo(sBL.x, sBL.y);
      ctx.lineTo(sBR.x, sBR.y);
      ctx.lineTo(sTR.x, sTR.y);
      ctx.lineTo(sTL.x, sTL.y);
      ctx.closePath();
      ctx.fill();

      // 8 corners of the 3D foam block
      const fBL = proj(x, y, zFront);
      const fBR = proj(x + w, y, zFront);
      const fTR = proj(x + w, y + h, zFront);
      const fTL = proj(x, y + h, zFront);

      const bBR = proj(x + w, y, zBack);
      const bTR = proj(x + w, y + h, zBack);
      const bTL = proj(x, y + h, zBack);

      // Right side face (shaded deep green foam)
      const rightGrad = ctx.createLinearGradient(fBR.x, fTR.y, bBR.x, bBR.y);
      rightGrad.addColorStop(0, '#5c932a');
      rightGrad.addColorStop(1, '#46741e');
      ctx.fillStyle = rightGrad;
      ctx.beginPath();
      ctx.moveTo(fBR.x, fBR.y);
      ctx.lineTo(bBR.x, bBR.y);
      ctx.lineTo(bTR.x, bTR.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.closePath();
      ctx.fill();

      // Top face (bright sunlit lime foam)
      const topGrad = ctx.createLinearGradient(fTL.x, fTL.y, bTR.x, bTR.y);
      topGrad.addColorStop(0, '#aedc70');
      topGrad.addColorStop(1, '#8fc44c');
      ctx.fillStyle = topGrad;
      ctx.beginPath();
      ctx.moveTo(fTL.x, fTL.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.lineTo(bTR.x, bTR.y);
      ctx.lineTo(bTL.x, bTL.y);
      ctx.closePath();
      ctx.fill();

      // Front face (rich chunky toy foam green)
      const frontGrad = ctx.createLinearGradient(fTL.x, fTL.y, fBL.x, fBL.y);
      frontGrad.addColorStop(0, '#7cb93b');
      frontGrad.addColorStop(0.5, '#6da832');
      frontGrad.addColorStop(1, '#5d9528');
      ctx.fillStyle = frontGrad;
      ctx.beginPath();
      ctx.moveTo(fBL.x, fBL.y);
      ctx.lineTo(fBR.x, fBR.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.lineTo(fTL.x, fTL.y);
      ctx.closePath();
      ctx.fill();

      // Crisp toy-block bevel highlights & subtle edge outline
      ctx.strokeStyle = 'rgba(235, 255, 200, 0.42)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(fTL.x, fTL.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.lineTo(bTR.x, bTR.y);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(46, 82, 18, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(fBL.x, fBL.y);
      ctx.lineTo(fBR.x, fBR.y);
      ctx.lineTo(bBR.x, bBR.y);
      ctx.moveTo(fBR.x, fBR.y);
      ctx.lineTo(fTR.x, fTR.y);
      ctx.stroke();
    }
  }

  function drawSuctionCups(track) {
    const cups = track?.suctionCups || [];
    if (cups.length === 0) return;

    const samples = track?.samples || [];
    const laneCount = track?.laneCount || 2;
    const halfW = (laneCount * LANE_WIDTH) * 0.5 + TRACK_EDGE_PAD * 0.5;
    const zPositions = laneCount > 1 ? [-halfW * 0.72, halfW * 0.72] : [0];

    for (const cup of cups) {
      // Find nearest sample depth so suction cup aligns with track
      let zBase = 0;
      if (samples.length > 0) {
        let bestDist = Infinity;
        for (let i = 0; i < samples.length; i += 3) {
          const dx = samples[i].x - cup.x;
          const dy = samples[i].y - cup.y;
          const d = dx * dx + dy * dy;
          if (d < bestDist) {
            bestDist = d;
            zBase = cachedZOffsets[i];
          }
        }
      }

      const angle = cup.angle || 0;
      for (const zOff of zPositions) {
        const p = proj(cup.x, cup.y, zBase + zOff);
        const r = Math.max(5, cam.scale * 0.11);

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(-angle);

        // Translucent suction cup bell/dome
        ctx.fillStyle = 'rgba(245, 250, 255, 0.78)';
        ctx.strokeStyle = 'rgba(180, 205, 235, 0.9)';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(-r * 1.05, r * 0.45);
        ctx.quadraticCurveTo(-r * 0.75, -r * 0.55, 0, -r * 0.55);
        ctx.quadraticCurveTo(r * 0.75, -r * 0.55, r * 1.05, r * 0.45);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Base suction rim ellipse
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.beginPath();
        ctx.ellipse(0, r * 0.45, r * 1.05, r * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Glossy specular highlight on the translucent dome
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.beginPath();
        ctx.ellipse(-r * 0.28, -r * 0.08, r * 0.26, r * 0.14, -0.45, 0, Math.PI * 2);
        ctx.fill();

        // Little attachment knob connecting up into track
        ctx.fillStyle = 'rgba(225, 238, 255, 0.9)';
        ctx.fillRect(-r * 0.24, -r * 0.9, r * 0.48, r * 0.42);

        ctx.restore();
      }
    }
  }

  function drawTrackSegment(s0, s1, z0, z1, laneCount, track) {
    const halfW = (laneCount * LANE_WIDTH) * 0.5 + TRACK_EDGE_PAD;
    const z0F = z0 - halfW;
    const z0B = z0 + halfW;
    const z1F = z1 - halfW;
    const z1B = z1 + halfW;

    // Top surface corners
    const t0F = proj(s0.x, s0.y, z0F);
    const t0B = proj(s0.x, s0.y, z0B);
    const t1F = proj(s1.x, s1.y, z1F);
    const t1B = proj(s1.x, s1.y, z1B);

    // Underside corners (offset along -normal for ribbon thickness)
    const u0x = s0.x - s0.nx * TRACK_THICKNESS;
    const u0y = s0.y - s0.ny * TRACK_THICKNESS;
    const u1x = s1.x - s1.nx * TRACK_THICKNESS;
    const u1y = s1.y - s1.ny * TRACK_THICKNESS;

    const b0F = proj(u0x, u0y, z0F);
    const b0B = proj(u0x, u0y, z0B);
    const b1F = proj(u1x, u1y, z1F);
    const b1B = proj(u1x, u1y, z1B);

    const avgNy = (s0.ny + s1.ny) * 0.5;
    const avgNx = (s0.nx + s1.nx) * 0.5;

    // 1. Underside / back face (visible on the outside/top of the 360° loop!)
    if (avgNy < 0.25) {
      const underLight = 0.72 + clamp(-avgNy, 0, 1) * 0.22;
      ctx.fillStyle = shadeHex('#2c3e9e', underLight);
      ctx.beginPath();
      ctx.moveTo(b0F.x, b0F.y);
      ctx.lineTo(b1F.x, b1F.y);
      ctx.lineTo(b1B.x, b1B.y);
      ctx.lineTo(b0B.x, b0B.y);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Top racing surface (royal blue flex track)
    const surfaceLight = 0.84 + clamp(avgNy * 0.5 + 0.5, 0, 1) * 0.26 + avgNx * 0.06;
    ctx.fillStyle = shadeHex('#4259c9', surfaceLight);
    ctx.beginPath();
    ctx.moveTo(t0F.x, t0F.y);
    ctx.lineTo(t1F.x, t1F.y);
    ctx.lineTo(t1B.x, t1B.y);
    ctx.lineTo(t0B.x, t0B.y);
    ctx.closePath();
    ctx.fill();

    // Subtle glossy center highlight on upper slopes
    if (avgNy > 0.15) {
      ctx.strokeStyle = 'rgba(170, 196, 255, 0.24)';
      ctx.lineWidth = Math.max(1, cam.scale * 0.03);
      ctx.beginPath();
      ctx.moveTo((t0F.x + t0B.x) * 0.5, (t0F.y + t0B.y) * 0.5);
      ctx.lineTo((t1F.x + t1B.x) * 0.5, (t1F.y + t1B.y) * 0.5);
      ctx.stroke();
    }

    // 3. Raised lane dividers (for 2 or 3 lanes)
    if (laneCount > 1) {
      ctx.strokeStyle = 'rgba(190, 212, 255, 0.62)';
      ctx.lineWidth = Math.max(1.2, cam.scale * 0.022);
      for (let d = 1; d < laneCount; d++) {
        const frac = (TRACK_EDGE_PAD + d * LANE_WIDTH) / (halfW * 2);
        const d0x = lerp(t0F.x, t0B.x, frac);
        const d0y = lerp(t0F.y, t0B.y, frac);
        const d1x = lerp(t1F.x, t1B.x, frac);
        const d1y = lerp(t1F.y, t1B.y, frac);
        ctx.beginPath();
        ctx.moveTo(d0x, d0y);
        ctx.lineTo(d1x, d1y);
        ctx.stroke();
      }
    }

    // 4. Boost pad animated chevrons
    if (s0.boost || s1.boost) {
      const pulse = 0.55 + 0.45 * Math.sin(time * 9 - s0.s * 6);
      ctx.fillStyle = `rgba(0, 229, 255, ${0.28 + pulse * 0.32})`;
      ctx.beginPath();
      ctx.moveTo(t0F.x, t0F.y);
      ctx.lineTo(t1F.x, t1F.y);
      ctx.lineTo(t1B.x, t1B.y);
      ctx.lineTo(t0B.x, t0B.y);
      ctx.closePath();
      ctx.fill();

      // Animated gold/white chevron stripe every ~0.32m
      const phase = ((s0.s - time * 1.9) % 0.34 + 0.34) % 0.34;
      if (phase < 0.12) {
        const m0x = (t0F.x + t0B.x) * 0.5;
        const m0y = (t0F.y + t0B.y) * 0.5;
        const m1x = (t1F.x + t1B.x) * 0.5;
        const m1y = (t1F.y + t1B.y) * 0.5;
        ctx.strokeStyle = '#fff59d';
        ctx.lineWidth = Math.max(1.6, cam.scale * 0.032);
        ctx.beginPath();
        ctx.moveTo(lerp(t0F.x, t0B.x, 0.2), lerp(t0F.y, t0B.y, 0.2));
        ctx.lineTo(m1x, m1y);
        ctx.lineTo(lerp(t0F.x, t0B.x, 0.8), lerp(t0F.y, t0B.y, 0.8));
        ctx.stroke();
        // Tiny glow dot
        ctx.fillStyle = 'rgba(255, 245, 157, 0.7)';
        ctx.beginPath();
        ctx.arc(m0x, m0y, Math.max(1.5, cam.scale * 0.02), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Start line strip
    if (track && s0.s <= track.startS && s1.s >= track.startS) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = Math.max(2, cam.scale * 0.04);
      ctx.beginPath();
      ctx.moveTo(t0F.x, t0F.y);
      ctx.lineTo(t0B.x, t0B.y);
      ctx.stroke();
    }

    // 6. Checkered finish strip
    if (s0.finish || (track && Math.abs(s0.s - track.finishS) < 0.14)) {
      const cells = laneCount * 2 + 2;
      const bandParity = Math.floor(s0.s / 0.09) & 1;
      for (let c = 0; c < cells; c++) {
        const fA = c / cells;
        const fB = (c + 1) / cells;
        ctx.fillStyle = (c + bandParity) % 2 === 0 ? '#ffffff' : '#1a237e';
        ctx.beginPath();
        ctx.moveTo(lerp(t0F.x, t0B.x, fA), lerp(t0F.y, t0B.y, fA));
        ctx.lineTo(lerp(t1F.x, t1B.x, fA), lerp(t1F.y, t1B.y, fA));
        ctx.lineTo(lerp(t1F.x, t1B.x, fB), lerp(t1F.y, t1B.y, fB));
        ctx.lineTo(lerp(t0F.x, t0B.x, fB), lerp(t0F.y, t0B.y, fB));
        ctx.closePath();
        ctx.fill();
      }
    }

    // 7. Front extruded side thickness wall (gives rich 3D flexible plastic ribbon look)
    ctx.fillStyle = '#25358c';
    ctx.beginPath();
    ctx.moveTo(t0F.x, t0F.y);
    ctx.lineTo(t1F.x, t1F.y);
    ctx.lineTo(b1F.x, b1F.y);
    ctx.lineTo(b0F.x, b0F.y);
    ctx.closePath();
    ctx.fill();

    // Raised outer guard rail highlights (front & back edges)
    ctx.strokeStyle = '#6f87f5';
    ctx.lineWidth = Math.max(1.5, cam.scale * 0.028);
    ctx.beginPath();
    ctx.moveTo(t0F.x, t0F.y);
    ctx.lineTo(t1F.x, t1F.y);
    ctx.stroke();

    ctx.strokeStyle = '#5870df';
    ctx.lineWidth = Math.max(1.2, cam.scale * 0.022);
    ctx.beginPath();
    ctx.moveTo(t0B.x, t0B.y);
    ctx.lineTo(t1B.x, t1B.y);
    ctx.stroke();
  }

  function drawFinishFlags(track) {
    if (!track?.sampleAt) return;
    const fin = track.sampleAt(track.finishS);
    if (!fin) return;

    const zBase = sampleDepthAtS(track.samples, cachedZOffsets, track.finishS);
    const halfW = ((track.laneCount || 2) * LANE_WIDTH) * 0.5 + TRACK_EDGE_PAD + 0.06;

    for (const side of [-1, 1]) {
      const z = zBase + side * halfW;
      const base = proj(fin.x, fin.y, z);
      const top = proj(fin.x, fin.y + 0.62, z);

      // Flag pole
      ctx.strokeStyle = '#eceff1';
      ctx.lineWidth = Math.max(2, cam.scale * 0.032);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(top.x, top.y);
      ctx.stroke();

      // Waving checkered flag pennant
      const fw = Math.max(14, cam.scale * 0.28);
      const fh = Math.max(9, cam.scale * 0.17);
      const wave = Math.sin(time * 7 + side) * 2.5;

      ctx.save();
      ctx.translate(top.x, top.y);
      const cols = 4;
      const rows = 2;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#1e293b';
          const x0 = (c / cols) * fw;
          const y0 = (r / rows) * fh + (c / cols) * wave;
          ctx.fillRect(x0, y0, fw / cols + 0.5, fh / rows + 0.5);
        }
      }
      ctx.restore();
    }
  }

  function drawCarGhost(car, track) {
    if (!track?.sampleAt) return;
    const startSample = track.sampleAt(track.startS);
    if (!startSample) return;

    const zBase = sampleDepthAtS(track.samples, cachedZOffsets, track.startS);
    const wz = zBase + getLaneZ(car.lane, track.laneCount);
    const p = proj(startSample.x, startSample.y, wz);
    const angle = Math.atan2(startSample.ty, startSample.tx);

    const len = Math.max(28, cam.scale * 0.62);
    const h = Math.max(13, cam.scale * 0.25);
    const pulse = 0.55 + 0.45 * Math.sin(time * 4.5 + car.lane * 1.4);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-angle);

    // Soft glowing halo inviting click/placement
    ctx.fillStyle = `rgba(255, 255, 255, ${0.14 + pulse * 0.18})`;
    ctx.beginPath();
    ctx.ellipse(0, -h * 0.55, len * 0.65, h * 0.85, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dashed car silhouette
    ctx.strokeStyle = car.accent || '#ffffff';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(-len * 0.48, -h * 0.22);
    ctx.lineTo(-len * 0.44, -h * 0.72);
    ctx.lineTo(-len * 0.12, -h * 1.05);
    ctx.lineTo(len * 0.22, -h * 0.95);
    ctx.lineTo(len * 0.48, -h * 0.45);
    ctx.lineTo(len * 0.48, -h * 0.2);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);

    // Small bouncing downward chevron above slot
    const bounce = Math.sin(time * 6 + car.lane) * 4;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-6, -h * 1.65 + bounce);
    ctx.lineTo(0, -h * 1.25 + bounce);
    ctx.lineTo(6, -h * 1.65 + bounce);
    ctx.stroke();

    ctx.restore();
  }

  function drawToyCar(car, wz, offset = null) {
    const renderX = car.x + (offset ? offset.dx : 0);
    const renderY = car.y + (offset ? offset.dy : 0);
    const p = proj(renderX, renderY, wz);
    const len = Math.max(28, cam.scale * 0.62);
    const h = Math.max(13, cam.scale * 0.25);
    const wheelR = Math.max(4.4, len * 0.155);

    // Speed trail behind fast-moving cars
    if (car.trail && car.trail.length > 2 && Math.abs(car.v) > 2.2) {
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 1; i < car.trail.length; i++) {
        const pt0 = car.trail[i - 1];
        const pt1 = car.trail[i];
        const a = (i / car.trail.length) * (car.boosting ? 0.55 : 0.25);
        const s0 = proj(pt0.x, pt0.y, wz);
        const s1 = proj(pt1.x, pt1.y, wz);
        ctx.strokeStyle = car.boosting
          ? `rgba(0, 229, 255, ${a})`
          : `rgba(255, 255, 255, ${a})`;
        ctx.lineWidth = Math.max(1.5, (i / car.trail.length) * h * 0.55);
        ctx.beginPath();
        ctx.moveTo(s0.x, s0.y - h * 0.35);
        ctx.lineTo(s1.x, s1.y - h * 0.35);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-(car.angle || 0));

    // Drop shadow right on the track surface
    if (!car.airborne) {
      ctx.fillStyle = 'rgba(15, 24, 65, 0.36)';
      ctx.beginPath();
      ctx.ellipse(0, 1, len * 0.52, Math.max(2.5, h * 0.2), 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Turbo flame jet when boosting
    if (car.boosting) {
      const flicker = 0.8 + Math.random() * 0.45;
      const flameLen = len * 0.58 * flicker;
      const fGrad = ctx.createLinearGradient(-len * 0.48, 0, -len * 0.48 - flameLen, 0);
      fGrad.addColorStop(0, '#ffffff');
      fGrad.addColorStop(0.3, '#ffeb3b');
      fGrad.addColorStop(0.7, '#ff5722');
      fGrad.addColorStop(1, 'rgba(0, 229, 255, 0)');
      ctx.fillStyle = fGrad;
      ctx.beginPath();
      ctx.moveTo(-len * 0.47, -wheelR * 1.45);
      ctx.lineTo(-len * 0.47 - flameLen, -wheelR * 0.95);
      ctx.lineTo(-len * 0.47, -wheelR * 0.45);
      ctx.closePath();
      ctx.fill();
    }

    // Rear aerodynamic spoiler / wing
    ctx.fillStyle = shadeHex(car.color, 0.72);
    ctx.beginPath();
    ctx.moveTo(-len * 0.44, -h * 0.66);
    ctx.lineTo(-len * 0.54, -h * 1.12);
    ctx.lineTo(-len * 0.35, -h * 1.04);
    ctx.lineTo(-len * 0.34, -h * 0.68);
    ctx.closePath();
    ctx.fill();

    // Main glossy sports-car body silhouette
    const bodyGrad = ctx.createLinearGradient(0, -h * 1.2, 0, -wheelR * 0.3);
    bodyGrad.addColorStop(0, car.accent || shadeHex(car.color, 1.22));
    bodyGrad.addColorStop(0.35, car.color || '#e53935');
    bodyGrad.addColorStop(1, shadeHex(car.color, 0.72));

    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.moveTo(-len * 0.48, -wheelR * 0.62);
    ctx.lineTo(-len * 0.5, -h * 0.68);
    ctx.quadraticCurveTo(-len * 0.36, -h * 0.85, -len * 0.22, -h * 1.12);
    ctx.quadraticCurveTo(0, -h * 1.24, len * 0.18, -h * 0.96);
    ctx.quadraticCurveTo(len * 0.38, -h * 0.76, len * 0.51, -h * 0.46);
    ctx.quadraticCurveTo(len * 0.53, -wheelR * 0.55, len * 0.46, -wheelR * 0.52);
    ctx.lineTo(-len * 0.48, -wheelR * 0.52);
    ctx.closePath();
    ctx.fill();

    // Crisp body outline
    ctx.strokeStyle = 'rgba(20, 20, 35, 0.45)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Dark tinted wrap-around cockpit windshield
    const glassGrad = ctx.createLinearGradient(-len * 0.15, -h * 1.12, len * 0.15, -h * 0.62);
    glassGrad.addColorStop(0, '#37474f');
    glassGrad.addColorStop(0.45, '#1c262b');
    glassGrad.addColorStop(1, '#0d1417');
    ctx.fillStyle = glassGrad;
    ctx.beginPath();
    ctx.moveTo(-len * 0.21, -h * 0.72);
    ctx.quadraticCurveTo(-len * 0.08, -h * 1.1, len * 0.08, -h * 1.04);
    ctx.lineTo(len * 0.24, -h * 0.72);
    ctx.closePath();
    ctx.fill();

    // Glass specular streak
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(1.2, h * 0.09);
    ctx.beginPath();
    ctx.moveTo(-len * 0.08, -h * 0.96);
    ctx.lineTo(len * 0.08, -h * 0.92);
    ctx.stroke();

    // Glossy white specular highlight across car hood/roof
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.62)';
    ctx.lineWidth = Math.max(1.2, h * 0.1);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(len * 0.25, -h * 0.68);
    ctx.quadraticCurveTo(len * 0.36, -h * 0.62, len * 0.43, -h * 0.52);
    ctx.stroke();

    // Racing stripe accent along side skirt
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.fillRect(-len * 0.28, -wheelR * 1.18, len * 0.54, Math.max(1.5, h * 0.12));

    // LED headlight
    ctx.fillStyle = '#fffde7';
    ctx.beginPath();
    ctx.ellipse(len * 0.45, -h * 0.48, len * 0.055, h * 0.12, -0.25, 0, Math.PI * 2);
    ctx.fill();

    // Taillight
    ctx.fillStyle = '#ff5252';
    ctx.fillRect(-len * 0.5, -h * 0.64, len * 0.045, h * 0.18);

    // Spinning wheels (rear & front)
    const wheelOffsets = [-len * 0.29, len * 0.3];
    const spin = car.wheelAngle || 0;
    for (const wx of wheelOffsets) {
      ctx.save();
      ctx.translate(wx, -wheelR);

      // Tire
      ctx.fillStyle = '#1e232a';
      ctx.beginPath();
      ctx.arc(0, 0, wheelR, 0, Math.PI * 2);
      ctx.fill();

      // Silver alloy rim
      ctx.fillStyle = '#cfd8dc';
      ctx.beginPath();
      ctx.arc(0, 0, wheelR * 0.58, 0, Math.PI * 2);
      ctx.fill();

      // Rotating spokes
      ctx.rotate(spin);
      ctx.strokeStyle = '#546e7a';
      ctx.lineWidth = Math.max(1, wheelR * 0.16);
      for (let k = 0; k < 3; k++) {
        const a = (k * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * wheelR * 0.52, Math.sin(a) * wheelR * 0.52);
        ctx.lineTo(-Math.cos(a) * wheelR * 0.52, -Math.sin(a) * wheelR * 0.52);
        ctx.stroke();
      }

      // Hubcap center
      ctx.fillStyle = car.accent || '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, wheelR * 0.18, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = clamp(p.life / p.maxLife, 0, 1);
      const pt = proj(p.x, p.y, p.z);

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pt.x, pt.y);

      if (p.type === 'confetti') {
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6);
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.4 + 0.6 * alpha), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  function render(state, track, uiState = {}, dt = 1 / 60) {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.1);
    time += safeDt;

    resize();
    ensureTrackCache(track);
    updateCamera(state, track, uiState, safeDt);
    updateAvatarState(state, track, safeDt);
    updateParticles(state, track, safeDt);

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Lime-green studio backdrop & floor shadow
    drawBackdrop(track);

    // 1.5. User avatar cutout seated behind the track & foam blocks
    drawAvatarBehindTrack(track);

    // 2. 3D extruded green foam support blocks
    drawFoamBlocks(track);

    // 3. Translucent white suction cups under the track
    drawSuctionCups(track);

    // 4. Depth-sorted 3D royal-blue track segments + cars (back-to-front)
    //    Ensures the 360° loop-the-loop spirals cleanly with proper occlusion!
    const samples = track?.samples || [];
    const laneCount = track?.laneCount || 2;
    const drawList = [];

    for (let i = 0; i < samples.length - 1; i++) {
      const s0 = samples[i];
      const s1 = samples[i + 1];
      const z0 = cachedZOffsets[i];
      const z1 = cachedZOffsets[i + 1];
      const avgZ = (z0 + z1) * 0.5;
      drawList.push({
        sortZ: avgZ,
        order: 0,
        idx: i,
        s0,
        s1,
        z0,
        z1,
      });
    }

    const cars = state?.cars || [];
    for (const car of cars) {
      const laneZ = getLaneZ(car.lane, laneCount);
      if (!car.placed) {
        const startZ = sampleDepthAtS(samples, cachedZOffsets, track?.startS || 0);
        drawList.push({
          sortZ: startZ - 0.015 + laneZ * 0.02,
          order: 1,
          ghost: true,
          car,
        });
      } else {
        const trackZ = car.airborne ? -0.35 : sampleDepthAtS(samples, cachedZOffsets, car.s);
        drawList.push({
          sortZ: trackZ - 0.015 + laneZ * 0.02,
          order: 1,
          ghost: false,
          car,
          wz: trackZ + laneZ,
        });
      }
    }

    // Descending sortZ: larger Z (farther back) draws first, smaller Z (closer front) draws on top
    drawList.sort((a, b) => b.sortZ - a.sortZ || a.order - b.order);

    for (const item of drawList) {
      if (item.order === 0) {
        drawTrackSegment(item.s0, item.s1, item.z0, item.z1, laneCount, track);
      } else if (item.ghost) {
        drawCarGhost(item.car, track);
      } else {
        const placeOffset = getPlacementCarOffset(item.car, state);
        drawToyCar(item.car, item.wz, placeOffset);
      }
    }

    // 5. Checkered finish flags
    drawFinishFlags(track);

    // 5.5. Animated fluffy-yellow-sweater arm reaching over start ramp when placing a car
    drawAvatarPlacementArm(state, track);

    // 6. Particles (turbo flames, loop sparkles, victory confetti)
    drawParticles();

    ctx.restore();
  }

  return {
    render,
    resize,
    screenToWorld,
  };
}
