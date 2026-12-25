/**
 * js/tracks.js
 * Procedural geometry for flexible roll-up racing tracks with 360° loops,
 * camelback waves, green foam support blocks, and suction cups.
 *
 * Coordinate system (world meters):
 *   x: right
 *   y: UP (y = 0 is ground)
 *   (tx, ty): unit tangent along direction of travel
 *   (nx, ny) = (-ty, tx): upward / inward normal
 */

export const PRESET_TRACKS = [
  {
    id: 'classic-loop',
    name: 'Classic Loop',
    description: 'High green tower drop into a signature 360° vertical loop and fast finish ramp.',
    defaults: {
      dropHeight: 4.8,
      loopRadius: 1.25,
      hasLoop: true,
      loopCount: 1,
      waveAmp: 0,
      hasBoostPad: false,
    },
  },
  {
    id: 'double-loop',
    name: 'Double Loop Stunt',
    description: 'Tall stunt tower launching through two sequential 360° loops to the finish.',
    defaults: {
      dropHeight: 6.0,
      loopRadius: 1.2,
      hasLoop: true,
      loopCount: 2,
      waveAmp: 0,
      hasBoostPad: true,
    },
  },
  {
    id: 'wave-jump',
    name: 'Wave & Boost',
    description: 'Steep drop into a big loop, then over camelback waves with a turbo boost pad.',
    defaults: {
      dropHeight: 5.2,
      loopRadius: 1.3,
      hasLoop: true,
      loopCount: 1,
      waveAmp: 0.72,
      hasBoostPad: true,
    },
  },
  {
    id: 'custom',
    name: 'Custom Builder',
    description: 'Tune drop height, loop size, loop toggle, and wave height to build your own stunt.',
    defaults: {
      dropHeight: 4.8,
      loopRadius: 1.25,
      hasLoop: true,
      loopCount: 1,
      waveAmp: 0.35,
      hasBoostPad: true,
    },
  },
];

const SAMPLE_SPACING = 0.08; // ~0.08 m between samples
const BASE_Y = 0.16; // Track resting height above ground on flat runout

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Helper to append dense raw points along a parametric curve,
 * then resample uniformly by arc length.
 */
function buildRawPolyline(segments) {
  const pts = [];
  for (const seg of segments) {
    const steps = Math.max(2, seg.steps);
    const startIdx = pts.length === 0 ? 0 : 1;
    for (let i = startIdx; i <= steps; i++) {
      const u = i / steps;
      const p = seg.eval(u);
      pts.push({
        x: p.x,
        y: p.y,
        isLoop: !!seg.isLoop,
        loopIndex: seg.loopIndex ?? -1,
        loopPhase: seg.isLoop ? u : 0,
        boost: typeof seg.boost === 'function' ? !!seg.boost(u) : !!seg.boost,
        exactCurvature: typeof seg.curvature === 'function' ? seg.curvature(u) : null,
        exactAngle: typeof seg.angle === 'function' ? seg.angle(u) : null,
      });
    }
  }

  // Compute cumulative arc length
  let totalS = 0;
  pts[0].s = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    const dy = pts[i].y - pts[i - 1].y;
    totalS += Math.hypot(dx, dy);
    pts[i].s = totalS;
  }

  return { pts, totalS };
}

/**
 * Resample raw polyline to uniform ~0.08 m spacing and compute smooth tangents,
 * normals, and signed curvature.
 */
function resamplePolyline(pts, totalS, spacing = SAMPLE_SPACING) {
  const count = Math.max(2, Math.round(totalS / spacing));
  const ds = totalS / count;
  const samples = [];

  let j = 0;
  for (let i = 0; i <= count; i++) {
    const targetS = i === count ? totalS : i * ds;
    while (j < pts.length - 2 && pts[j + 1].s < targetS) {
      j++;
    }
    const a = pts[j];
    const b = pts[j + 1];
    const span = Math.max(1e-9, b.s - a.s);
    const t = clamp((targetS - a.s) / span, 0, 1);

    const x = lerp(a.x, b.x, t);
    const y = lerp(a.y, b.y, t);
    const useB = t >= 0.5;
    const ref = useB ? b : a;

    // Interpolate loopPhase cleanly when both endpoints are in the same loop
    let loopPhase = 0;
    if (a.isLoop && b.isLoop && a.loopIndex === b.loopIndex) {
      loopPhase = lerp(a.loopPhase, b.loopPhase, t);
    } else if (ref.isLoop) {
      loopPhase = ref.loopPhase;
    }

    let exactCurvature = null;
    if (a.exactCurvature !== null && b.exactCurvature !== null && a.isLoop === b.isLoop) {
      exactCurvature = lerp(a.exactCurvature, b.exactCurvature, t);
    }

    let exactAngle = null;
    if (a.exactAngle !== null && b.exactAngle !== null && a.isLoop === b.isLoop) {
      exactAngle = lerp(a.exactAngle, b.exactAngle, t);
    }

    samples.push({
      s: targetS,
      x,
      y,
      tx: 1,
      ty: 0,
      nx: 0,
      ny: 1,
      curvature: exactCurvature ?? 0,
      isLoop: ref.isLoop,
      loopPhase,
      boost: ref.boost,
      finish: false,
      _exactCurvature: exactCurvature,
      _exactAngle: exactAngle,
    });
  }

  // Compute tangents & normals using central differences (or exact analytical angle inside loops)
  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    if (cur._exactAngle !== null) {
      cur.tx = Math.cos(cur._exactAngle);
      cur.ty = Math.sin(cur._exactAngle);
    } else {
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      cur.tx = dx / len;
      cur.ty = dy / len;
    }
    cur.nx = -cur.ty;
    cur.ny = cur.tx;
  }

  // Compute signed curvature d(theta)/ds (positive for CCW / upward curving)
  for (let i = 0; i < samples.length; i++) {
    const cur = samples[i];
    if (cur._exactCurvature !== null) {
      cur.curvature = cur._exactCurvature;
    } else {
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(samples.length - 1, i + 1)];
      const dsSpan = Math.max(1e-6, next.s - prev.s);
      let dTheta = Math.atan2(next.ty, next.tx) - Math.atan2(prev.ty, prev.tx);
      while (dTheta > Math.PI) dTheta -= Math.PI * 2;
      while (dTheta < -Math.PI) dTheta += Math.PI * 2;
      cur.curvature = dTheta / dsSpan;
    }
    delete cur._exactCurvature;
    delete cur._exactAngle;
  }

  return samples;
}

/**
 * Build a complete Track object from preset + optional overrides.
 */
export function buildTrack(config = {}) {
  const presetId = config.presetId ?? 'classic-loop';
  const preset = PRESET_TRACKS.find((p) => p.id === presetId) ?? PRESET_TRACKS[0];
  const d = preset.defaults;

  const dropHeight = clamp(config.dropHeight ?? d.dropHeight, 1.8, 7.5);
  const loopRadius = clamp(config.loopRadius ?? d.loopRadius, 0.7, 2.0);
  const laneCount = clamp(Math.round(config.laneCount ?? 2), 1, 3);
  const hasLoop = config.hasLoop ?? d.hasLoop;
  const waveAmp = clamp(config.waveAmp ?? d.waveAmp, 0, 1.6);
  const loopCount = hasLoop ? (presetId === 'double-loop' ? 2 : 1) : 0;
  const hasBoostPad = config.hasBoostPad ?? d.hasBoostPad;

  const segments = [];
  const blocks = [];
  const suctionCups = [];

  // --- 1. Start anchor platform on top of green foam tower ---
  const startFlatLen = 0.75;
  let curX = 0;
  let curY = dropHeight;
  const startX0 = curX;
  const startY0 = curY;

  segments.push({
    steps: 14,
    eval: (u) => ({ x: startX0 + u * startFlatLen, y: startY0 }),
  });

  // Stacked green foam blocks under the start tower
  const towerW = 1.45;
  const towerX = curX - 0.35;
  const stackCount = dropHeight >= 4.2 ? 3 : 2;
  const blockH = dropHeight / stackCount;
  for (let b = 0; b < stackCount; b++) {
    const extraW = (stackCount - 1 - b) * 0.24;
    blocks.push({
      x: towerX - extraW * 0.5,
      y: b * blockH,
      w: towerW + extraW,
      h: blockH,
      type: b === stackCount - 1 ? 'start-top' : 'start',
    });
  }

  // Suction cups anchoring the blue track to the top start block
  suctionCups.push({ x: curX + 0.18, y: curY, angle: 0 });
  suctionCups.push({ x: curX + 0.56, y: curY, angle: 0 });

  curX += startFlatLen;

  // --- 2. Steep smooth cosine drop from dropHeight down to BASE_Y ---
  const dropDeltaY = curY - BASE_Y;
  // Horizontal drop width scales with height for an exciting ~44-48 deg peak slope
  const dropWidth = Math.max(3.6, dropDeltaY * 1.42);
  const dropStartX = curX;
  const dropStartY = curY;

  segments.push({
    steps: 90,
    eval: (u) => ({
      x: dropStartX + u * dropWidth,
      y: BASE_Y + dropDeltaY * 0.5 * (1 + Math.cos(Math.PI * u)),
    }),
  });

  // Mid-slope foam support block under the upper shoulder of the drop
  const supportU = 0.22;
  const supportX = dropStartX + supportU * dropWidth;
  const supportY = BASE_Y + dropDeltaY * 0.5 * (1 + Math.cos(Math.PI * supportU));
  if (supportY > 0.9) {
    blocks.push({
      x: supportX - 0.55,
      y: 0,
      w: 1.05,
      h: Math.max(0.4, supportY - 0.14),
      type: 'support',
    });
  }

  curX += dropWidth;
  curY = BASE_Y;

  // --- 3. Flat approach into loop(s) ---
  const approachLen = hasLoop ? 1.15 : 1.5;
  const approachStartX = curX;
  const approachY = curY;
  segments.push({
    steps: 20,
    boost: hasBoostPad && !hasLoop ? (u) => u > 0.2 && u < 0.85 : false,
    eval: (u) => ({ x: approachStartX + u * approachLen, y: approachY }),
  });
  curX += approachLen;

  // --- 4. 360-degree Vertical Loop(s) ---
  for (let li = 0; li < loopCount; li++) {
    // Slightly smaller second loop on double-loop for crisp visual variety & guaranteed clearance
    const R = li === 0 ? loopRadius : Math.max(0.85, loopRadius * 0.88);
    const cx = curX;
    const cy = curY + R;

    // Green foam cradle blocks supporting the loop base
    blocks.push({
      x: cx - R * 0.92,
      y: 0,
      w: R * 0.62,
      h: BASE_Y + R * 0.28,
      type: 'loop-support',
    });
    blocks.push({
      x: cx + R * 0.3,
      y: 0,
      w: R * 0.62,
      h: BASE_Y + R * 0.28,
      type: 'loop-support',
    });
    suctionCups.push({ x: cx, y: curY, angle: 0 });

    segments.push({
      steps: 120,
      isLoop: true,
      loopIndex: li,
      eval: (u) => {
        const theta = -Math.PI * 0.5 + u * Math.PI * 2;
        return {
          x: cx + R * Math.cos(theta),
          y: cy + R * Math.sin(theta),
        };
      },
      angle: (u) => u * Math.PI * 2,
      curvature: () => 1 / R,
    });

    // Connector after loop
    const connLen = li < loopCount - 1 ? 1.75 : 1.15;
    const connStartX = curX;
    const connY = curY;
    const boostConnector = li < loopCount - 1 && hasBoostPad;
    segments.push({
      steps: 24,
      boost: boostConnector ? (u) => u > 0.15 && u < 0.85 : false,
      eval: (u) => ({ x: connStartX + u * connLen, y: connY }),
    });
    curX += connLen;
  }

  // --- 5. Optional Camelback Waves (Wave & Boost / Custom) ---
  if (waveAmp > 0.05) {
    const waveCount = 2;
    const waveWidth = 5.4;
    const waveStartX = curX;
    const waveBaseY = curY;

    segments.push({
      steps: 120,
      boost: hasBoostPad ? (u) => u > 0.03 && u < 0.24 : false,
      eval: (u) => ({
        x: waveStartX + u * waveWidth,
        y: waveBaseY + waveAmp * 0.5 * (1 - Math.cos(2 * Math.PI * waveCount * u)),
      }),
    });

    // Low green foam blocks under each wave peak
    for (let w = 0; w < waveCount; w++) {
      const peakX = waveStartX + ((w + 0.5) / waveCount) * waveWidth;
      const peakH = curY + waveAmp - 0.04;
      blocks.push({
        x: peakX - 0.42,
        y: 0,
        w: 0.84,
        h: Math.max(0.22, peakH),
        type: 'wave-support',
      });
    }

    curX += waveWidth;
  }

  // --- 6. Curved Finish Ramp & Runout Platform ---
  // Gentle rise onto a low green finish platform, then flat finish straight & runout
  const finishPlatformY = 0.52;
  const rampRiseLen = 2.0;
  const rampStartX = curX;
  const rampStartY = curY;

  segments.push({
    steps: 36,
    boost: hasBoostPad && waveAmp <= 0.05 && loopCount <= 1 ? (u) => u < 0.45 : false,
    eval: (u) => ({
      x: rampStartX + u * rampRiseLen,
      y: rampStartY + (finishPlatformY - rampStartY) * 0.5 * (1 - Math.cos(Math.PI * u)),
    }),
  });
  curX += rampRiseLen;
  curY = finishPlatformY;

  // Flat finish straight + runout so cars cross finish cleanly and decelerate to a stop
  const finishRunoutLen = 4.2;
  const finishStartX = curX;
  const finishY = curY;
  segments.push({
    steps: 54,
    eval: (u) => ({ x: finishStartX + u * finishRunoutLen, y: finishY }),
  });

  // Green foam finish platform block + suction cups
  blocks.push({
    x: finishStartX - 0.2,
    y: 0,
    w: finishRunoutLen + 0.4,
    h: finishPlatformY,
    type: 'finish',
  });
  suctionCups.push({ x: finishStartX + 0.35, y: curY, angle: 0 });
  suctionCups.push({ x: finishStartX + finishRunoutLen - 0.4, y: curY, angle: 0 });

  // Build and resample track polyline
  const { pts, totalS } = buildRawPolyline(segments);
  const samples = resamplePolyline(pts, totalS, SAMPLE_SPACING);

  // Determine startS (slightly past the flat lip onto the downward launch pitch so gravity pulls cars immediately)
  const startS = startFlatLen + 0.55;
  // Determine finishS (about 0.75m onto the finish platform, leaving ~3.45m of runout)
  const finishS = Math.max(startS + 2, totalS - (finishRunoutLen - 0.75));

  // Mark finish strip samples
  for (const s of samples) {
    if (Math.abs(s.s - finishS) <= 0.16) {
      s.finish = true;
    }
  }

  // Compute world bounds across samples and blocks
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = 0;
  let maxY = -Infinity;

  for (const s of samples) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
  }
  for (const b of blocks) {
    if (b.x < minX) minX = b.x;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y < minY) minY = b.y;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }

  const ds = totalS / (samples.length - 1);

  /**
   * Linearly interpolate sample properties at arc-length s (clamped to [0, totalS]).
   */
  function sampleAt(s) {
    const clampedS = clamp(s, 0, totalS);
    const exactIdx = clampedS / ds;
    const i0 = Math.min(samples.length - 2, Math.max(0, Math.floor(exactIdx)));
    const i1 = i0 + 1;
    const t = clamp(exactIdx - i0, 0, 1);
    const a = samples[i0];
    const b = samples[i1];

    let tx = lerp(a.tx, b.tx, t);
    let ty = lerp(a.ty, b.ty, t);
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;

    const ref = t >= 0.5 ? b : a;
    return {
      s: clampedS,
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      tx,
      ty,
      nx: -ty,
      ny: tx,
      curvature: lerp(a.curvature, b.curvature, t),
      isLoop: ref.isLoop,
      loopPhase: a.isLoop && b.isLoop ? lerp(a.loopPhase, b.loopPhase, t) : ref.loopPhase,
      boost: ref.boost,
      finish: ref.finish,
    };
  }

  return {
    id: preset.id,
    name: preset.name,
    laneCount,
    length: totalS,
    startS,
    finishS,
    samples,
    sampleAt,
    blocks,
    suctionCups,
    bounds: { minX, maxX, minY, maxY },
    config: {
      presetId: preset.id,
      dropHeight,
      loopRadius,
      laneCount,
      hasLoop,
      waveAmp,
    },
  };
}
