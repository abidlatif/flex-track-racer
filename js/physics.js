/**
 * js/physics.js
 * Tactile 1D-arc-length + 2D-airborne-detachment race physics for toy cars
 * on flexible loop-the-loop tracks. Zero dependencies.
 */

export const CAR_PALETTE = [
  { id: 'red', name: 'Red Racer', color: '#e53935', accent: '#ff8a80' },
  { id: 'blue', name: 'Blue Bolt', color: '#1e88e5', accent: '#82b1ff' },
  { id: 'gold', name: 'Gold Flash', color: '#fbc02d', accent: '#fff59d' },
];

const GRAVITY = 9.81; // m/s^2
const MU_ROLL = 0.014; // mild rolling resistance (smooth plastic wheels on flexible vinyl)
const DRAG_COEFF = 0.0045; // mild aerodynamic drag
const BOOST_ACCEL = 9.8; // m/s^2 forward boost thrust
const BOOST_DRAIN = 38; // energy units per second (from 100)
const BOOST_PAD_ACCEL = 15.0; // m/s^2 track boost strip
const WHEEL_RADIUS = 0.09; // m (visual wheel spin)
const SUBSTEP = 1 / 120; // fixed physics substep (120 Hz)
const COUNTDOWN_DURATION = 2.4; // snappy 2.4s countdown
const LOOP_DETACH_MARGIN = 0.82; // forgiving centripetal margin for fun gameplay
const MAX_TRAIL = 24;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function findCar(state, carId) {
  if (!state || !state.cars) return null;
  if (typeof carId === 'number') {
    return state.cars[carId] ?? null;
  }
  return state.cars.find((c) => c.id === carId) ?? null;
}

/**
 * Create a fresh race state for the given track.
 */
export function createRaceState(track, options = {}) {
  const carCount = clamp(Math.round(options.carCount ?? track?.laneCount ?? 2), 1, 3);
  const modes = options.modes ?? ['player', 'ai', 'ai'];
  const startSample = track.sampleAt(track.startS);
  const startAngle = Math.atan2(startSample.ty, startSample.tx);

  const cars = [];
  for (let i = 0; i < carCount; i++) {
    const pal = CAR_PALETTE[i % CAR_PALETTE.length];
    const mode = modes[i] ?? (i === 0 ? 'player' : 'ai');

    // Subtle per-car personality variance so races are lively and close
    const jitter = (Math.random() - 0.5) * 2; // -1..1
    cars.push({
      id: pal.id,
      name: pal.name,
      color: pal.color,
      accent: pal.accent,
      lane: i,
      mode,
      placed: false,
      s: track.startS,
      v: 0,
      x: startSample.x,
      y: startSample.y,
      angle: startAngle,
      airborne: false,
      vx: 0,
      vy: 0,
      angularVel: 0,
      wheelAngle: 0,
      boostEnergy: 100,
      boosting: false,
      finished: false,
      finishTime: null,
      fellOff: false,
      maxSpeed: 0,
      loopCompleted: false,
      trail: [],
      // Internal simulation helpers
      _rollFactor: 1 + jitter * 0.16,
      _dragFactor: 1 - jitter * 0.12,
      _boostFactor: 1 + (Math.random() - 0.5) * 0.12,
      _inLoopApex: false,
      _aiBoostCooldown: 0.4 + Math.random() * 0.6,
      _aiSprintFrac: 0.58 + Math.random() * 0.18,
    });
  }

  return {
    phase: 'placing',
    countdown: COUNTDOWN_DURATION,
    elapsed: 0,
    cars,
    finishOrder: [],
    events: [],
    _lastCountdownTick: 3,
  };
}

/**
 * Place a single car onto the track at startS.
 */
export function placeCar(state, track, carId) {
  const car = findCar(state, carId);
  if (!car || car.placed) return car;

  const sample = track.sampleAt(track.startS);
  car.placed = true;
  car.s = track.startS;
  car.v = 0;
  car.x = sample.x;
  car.y = sample.y;
  car.angle = Math.atan2(sample.ty, sample.tx);
  car.airborne = false;
  car.vx = 0;
  car.vy = 0;
  car.angularVel = 0;
  car.fellOff = false;
  car.finished = false;
  car.finishTime = null;
  car.trail = [];

  state.events.push({
    type: 'snap',
    carId: car.id,
    x: car.x,
    y: car.y,
  });

  if (state.phase === 'placing' && state.cars.every((c) => c.placed)) {
    state.phase = 'ready';
  }

  return car;
}

/**
 * Place any unplaced cars onto the track.
 */
export function placeAllCars(state, track) {
  for (const car of state.cars) {
    if (!car.placed) {
      placeCar(state, track, car.id);
    }
  }
  return state;
}

/**
 * Ensure all cars are placed, reset race telemetry, and start the snappy countdown.
 */
export function startRace(state, track) {
  placeAllCars(state, track);

  const startSample = track.sampleAt(track.startS);
  const startAngle = Math.atan2(startSample.ty, startSample.tx);

  for (const car of state.cars) {
    const jitter = (Math.random() - 0.5) * 2;
    car.s = track.startS;
    car.v = 0;
    car.x = startSample.x;
    car.y = startSample.y;
    car.angle = startAngle;
    car.airborne = false;
    car.vx = 0;
    car.vy = 0;
    car.angularVel = 0;
    car.wheelAngle = 0;
    car.boostEnergy = 100;
    car.boosting = false;
    car.finished = false;
    car.finishTime = null;
    car.fellOff = false;
    car.maxSpeed = 0;
    car.loopCompleted = false;
    car.trail = [];
    car._inLoopApex = false;
    car._rollFactor = 1 + jitter * 0.16;
    car._dragFactor = 1 - jitter * 0.12;
    car._boostFactor = 1 + (Math.random() - 0.5) * 0.12;
    car._aiBoostCooldown = 0.4 + Math.random() * 0.6;
    car._aiSprintFrac = 0.58 + Math.random() * 0.18;
  }

  state.phase = 'countdown';
  state.countdown = COUNTDOWN_DURATION;
  state.elapsed = 0;
  state.finishOrder = [];
  state._lastCountdownTick = 3;

  state.events.push({
    type: 'countdown',
    carId: null,
    x: startSample.x,
    y: startSample.y,
    value: 3,
  });

  return state;
}

/**
 * Toggle boost for a car (consumes boostEnergy 0..100).
 */
export function triggerBoost(state, carId, active) {
  const car = findCar(state, carId);
  if (!car) return;

  if (state.phase !== 'racing' || car.finished || car.fellOff || car.airborne) {
    car.boosting = false;
    return;
  }

  if (active && car.boostEnergy > 1) {
    if (!car.boosting) {
      state.events.push({
        type: 'boost',
        carId: car.id,
        x: car.x,
        y: car.y,
      });
    }
    car.boosting = true;
  } else {
    car.boosting = false;
  }
}

/**
 * Smart AI boost decision: boosts when entering a loop at moderate speed,
 * climbing waves, or sprinting to the finish.
 */
function updateAiBoost(state, track, car, sample, dt) {
  if (car.mode !== 'ai' || state.phase !== 'racing' || car.finished || car.fellOff || car.airborne) {
    return;
  }

  car._aiBoostCooldown = Math.max(0, car._aiBoostCooldown - dt);
  const progress = (car.s - track.startS) / Math.max(1, track.finishS - track.startS);

  // Look ahead slightly for an upcoming loop
  const ahead = track.sampleAt(car.s + 1.4);
  const approachingLoop = ahead.isLoop && !sample.isLoop && car.v < 9.5;
  const climbingUphill = !sample.isLoop && sample.ty > 0.18 && car.v < 8.5;
  const finalSprint = progress >= car._aiSprintFrac && !sample.isLoop;

  if (car.boostEnergy > 15 && car._aiBoostCooldown <= 0 && (approachingLoop || climbingUphill || finalSprint)) {
    triggerBoost(state, car.id, true);
  } else if (car.boosting && (car.boostEnergy <= 2 || (!approachingLoop && !climbingUphill && !finalSprint))) {
    triggerBoost(state, car.id, false);
    car._aiBoostCooldown = 0.55 + Math.random() * 0.5;
  }
}

/**
 * Single fixed substep for one car.
 */
function stepCarSubstep(state, track, car, dt) {
  if (!car.placed) return;

  // --- Airborne tumble physics (after loop detachment) ---
  if (car.airborne) {
    car.vy -= GRAVITY * dt;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    car.angle += car.angularVel * dt;

    // Ground bounce
    const groundY = 0.14;
    if (car.y <= groundY) {
      car.y = groundY;
      car.vy = -car.vy * 0.34;
      car.vx *= 0.78;
      car.angularVel *= 0.65;
      if (Math.abs(car.vy) < 0.25) car.vy = 0;
      if (Math.abs(car.vx) < 0.08) {
        car.vx = 0;
        car.angularVel = 0;
      }
    }
    return;
  }

  const sample = track.sampleAt(car.s);

  // AI boost control
  updateAiBoost(state, track, car, sample, dt);

  // --- Forces along track tangent ---
  // Gravity projected onto tangent: g_vec = (0, -GRAVITY), dot(g_vec, t) = -GRAVITY * ty
  const aGrav = -GRAVITY * sample.ty;

  // Normal reaction force for rolling resistance
  const normalAccel = Math.max(0, GRAVITY * sample.ny + car.v * car.v * sample.curvature);
  const aRoll = Math.abs(car.v) > 0.01 ? -Math.sign(car.v) * MU_ROLL * car._rollFactor * normalAccel : 0;

  // Aerodynamic drag
  const aDrag = -DRAG_COEFF * car._dragFactor * car.v * Math.abs(car.v);

  // Boost pad on track
  let aBoostPad = 0;
  if (sample.boost && !car.finished) {
    aBoostPad = BOOST_PAD_ACCEL;
    car.boostEnergy = Math.min(100, car.boostEnergy + 12 * dt);
  }

  // Player / AI active boost
  let aBoost = 0;
  if (car.boosting && !car.finished && car.boostEnergy > 0) {
    aBoost = BOOST_ACCEL * car._boostFactor;
    car.boostEnergy = Math.max(0, car.boostEnergy - BOOST_DRAIN * dt);
    if (car.boostEnergy <= 0) {
      car.boosting = false;
    }
  } else if (car.boosting) {
    car.boosting = false;
  }

  // Smooth braking after crossing finish line
  let aBrake = 0;
  if (car.finished && car.v > 0) {
    const remaining = Math.max(0.35, track.length - car.s);
    const neededBrake = (car.v * car.v) / (2 * remaining);
    aBrake = -Math.max(4.8, neededBrake * 1.15);
  }

  // Integrate velocity and arc length
  const aTotal = aGrav + aRoll + aDrag + aBoostPad + aBoost + aBrake;
  car.v += aTotal * dt;

  if (car.finished && car.v < 0) car.v = 0;
  if (!car.finished && car.s <= track.startS && car.v < 0) car.v = 0;

  car.s += car.v * dt;

  if (car.s >= track.length) {
    car.s = track.length;
    car.v = 0;
  } else if (car.s < 0) {
    car.s = 0;
    car.v = 0;
  }

  // Update world pose from new arc-length
  const nextSample = track.sampleAt(car.s);
  car.x = nextSample.x;
  car.y = nextSample.y;
  car.angle = Math.atan2(nextSample.ty, nextSample.tx);
  car.wheelAngle += (car.v * dt) / WHEEL_RADIUS;
  if (Math.abs(car.v) > car.maxSpeed) {
    car.maxSpeed = Math.abs(car.v);
  }

  // Track loop apex & loop completion
  if (nextSample.isLoop && nextSample.loopPhase >= 0.42 && nextSample.loopPhase <= 0.65) {
    car._inLoopApex = true;
  }
  if (car._inLoopApex && (!nextSample.isLoop || nextSample.loopPhase >= 0.88)) {
    car._inLoopApex = false;
    car.loopCompleted = true;
    state.events.push({
      type: 'loop',
      carId: car.id,
      x: car.x,
      y: car.y,
    });
  }

  // Centripetal loop check in upper half of loop (ny < -0.15 means normal points downward)
  if (nextSample.isLoop && nextSample.ny < -0.15 && !car.finished) {
    const requiredCentripetal = GRAVITY * (-nextSample.ny) * LOOP_DETACH_MARGIN;
    const actualCentripetal = car.v * car.v * nextSample.curvature;
    if (actualCentripetal < requiredCentripetal) {
      car.airborne = true;
      car.fellOff = true;
      car.boosting = false;
      car.vx = car.v * nextSample.tx;
      car.vy = car.v * nextSample.ty;
      car.angularVel = (car.v >= 0 ? -1 : 1) * (4.5 + Math.random() * 2.5);
      state.events.push({
        type: 'fall',
        carId: car.id,
        x: car.x,
        y: car.y,
      });
      return;
    }
  }

  // Finish line detection
  if (!car.finished && car.s >= track.finishS) {
    car.finished = true;
    car.finishTime = state.elapsed;
    car.boosting = false;
    state.finishOrder.push(car.id);
    state.events.push({
      type: 'finish',
      carId: car.id,
      x: car.x,
      y: car.y,
    });
  }
}

/**
 * Step the race simulation forward by dt seconds using fixed substeps.
 */
export function stepPhysics(state, track, dt) {
  const clampedDt = clamp(dt || 0, 0, 0.05);
  if (clampedDt <= 0) return state;

  if (state.phase === 'placing' || state.phase === 'ready') {
    return state;
  }

  // Countdown phase
  if (state.phase === 'countdown') {
    state.countdown = Math.max(0, state.countdown - clampedDt);
    const startSample = track.sampleAt(track.startS);

    const tick = Math.ceil((state.countdown / COUNTDOWN_DURATION) * 3);
    if (tick > 0 && tick < state._lastCountdownTick) {
      state._lastCountdownTick = tick;
      state.events.push({
        type: 'countdown',
        carId: null,
        x: startSample.x,
        y: startSample.y,
        value: tick,
      });
    }

    if (state.countdown <= 0) {
      state.phase = 'racing';
      state._lastCountdownTick = 0;
      state.events.push({
        type: 'go',
        carId: null,
        x: startSample.x,
        y: startSample.y,
      });
    }
    return state;
  }

  // Fixed-substep integration for racing & post-finish coasting
  let remaining = clampedDt;
  while (remaining > 1e-6) {
    const stepDt = Math.min(remaining, SUBSTEP);
    if (state.phase === 'racing') {
      state.elapsed += stepDt;
    }
    for (const car of state.cars) {
      stepCarSubstep(state, track, car, stepDt);
    }
    remaining -= stepDt;
  }

  // Update visual motion trails once per frame
  for (const car of state.cars) {
    if (car.placed && (Math.abs(car.v) > 0.35 || car.airborne)) {
      car.trail.push({
        x: car.x,
        y: car.y,
        v: car.v,
        boosting: car.boosting,
      });
      if (car.trail.length > MAX_TRAIL) {
        car.trail.shift();
      }
    }
  }

  // Transition to finished once every car has either finished or fallen off
  if (state.phase === 'racing' && state.cars.every((c) => c.finished || c.fellOff)) {
    state.phase = 'finished';
  }

  return state;
}
