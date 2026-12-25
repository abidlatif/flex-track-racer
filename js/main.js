import { PRESET_TRACKS, buildTrack } from './tracks.js';
import {
  CAR_PALETTE,
  createRaceState,
  placeCar,
  placeAllCars,
  startRace,
  triggerBoost,
  stepPhysics,
} from './physics.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

// Keyboard bindings per car index (0, 1, 2)
const BOOST_KEYS = [
  { codes: ['Space', 'KeyW'], label: 'Space/W' },
  { codes: ['ArrowUp', 'Enter'], label: '↑/Enter' },
  { codes: ['KeyL'], label: 'L' },
];

const MEDALS = ['🥇', '🥈', '🥉'];

const SOUND_ON_SVG = `
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path>
  </svg>
`;

const SOUND_OFF_SVG = `
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
    <line x1="23" y1="9" x2="17" y2="15"></line>
    <line x1="17" y1="9" x2="23" y2="15"></line>
  </svg>
`;

// ==================== DOM ELEMENTS ====================

const canvas = document.getElementById('game-canvas');
const trackSelector = document.getElementById('track-selector');
const carCountSelector = document.getElementById('car-count-selector');
const cameraToggleBtn = document.getElementById('camera-toggle');
const cameraLabel = document.getElementById('camera-label');
const muteToggleBtn = document.getElementById('mute-toggle');
const muteIcon = document.getElementById('mute-icon');
const resetBtn = document.getElementById('reset-btn');

const customPanel = document.getElementById('custom-panel');
const customCollapseBtn = document.getElementById('custom-collapse-btn');
const sliderDropHeight = document.getElementById('slider-drop-height');
const sliderLoopRadius = document.getElementById('slider-loop-radius');
const sliderWaveAmp = document.getElementById('slider-wave-amp');
const toggleHasLoop = document.getElementById('toggle-has-loop');
const valDropHeight = document.getElementById('val-drop-height');
const valLoopRadius = document.getElementById('val-loop-radius');
const valWaveAmp = document.getElementById('val-wave-amp');

const countdownOverlay = document.getElementById('countdown-overlay');
const countdownText = document.getElementById('countdown-text');

const placementDock = document.getElementById('placement-dock');
const placementAvatar = document.getElementById('placement-avatar');
const placementHint = document.getElementById('placement-hint');
const carPlaceBadges = document.getElementById('car-place-badges');
const launchBtn = document.getElementById('launch-btn');

const raceDock = document.getElementById('race-dock');
const raceAvatar = document.getElementById('race-avatar');
const raceTimer = document.getElementById('race-timer');
const raceCarCards = document.getElementById('race-car-cards');

const podiumOverlay = document.getElementById('podium-overlay');
const podiumAvatar = document.getElementById('podium-avatar');
const podiumTitle = document.getElementById('podium-title');
const podiumList = document.getElementById('podium-list');
const raceAgainBtn = document.getElementById('race-again-btn');

// ==================== GAME STATE ====================

const renderer = createRenderer(canvas);
const audio = createAudio();

let currentPresetId = 'classic-loop';
let carCount = 2;
const carModes = ['player', 'ai', 'ai'];

const customConfig = {
  dropHeight: parseFloat(sliderDropHeight.value),
  loopRadius: parseFloat(sliderLoopRadius.value),
  waveAmp: parseFloat(sliderWaveAmp.value),
  hasLoop: toggleHasLoop.checked,
};

const uiState = {
  cameraMode: 'auto',
  shake: 0,
};

let track = null;
let state = null;
let lastRenderedPhase = null;
let lastCountdownDisplay = '';
let goFlashTimer = 0;

// Track held keys and pointer boosts per car index
const heldKeyCodes = new Set();
const pointerBoostCars = new Set();

// Cached DOM references for live race cards so we don't rebuild DOM every frame
let raceCardRefs = [];

// ==================== TRACK & RACE SETUP ====================

function getTrackConfig() {
  if (currentPresetId === 'custom') {
    return {
      presetId: 'custom',
      laneCount: carCount,
      dropHeight: customConfig.dropHeight,
      loopRadius: customConfig.loopRadius,
      waveAmp: customConfig.waveAmp,
      hasLoop: customConfig.hasLoop,
    };
  }
  return {
    presetId: currentPresetId,
    laneCount: carCount,
  };
}

function rebuildTrackAndRace({ preservePlaced = false } = {}) {
  const prevPlacedIds = new Set();
  if (preservePlaced && state && Array.isArray(state.cars)) {
    for (const car of state.cars) {
      if (car.placed) prevPlacedIds.add(car.id);
    }
  }

  track = buildTrack(getTrackConfig());
  state = createRaceState(track, {
    carCount,
    modes: carModes.slice(0, carCount),
  });

  if (preservePlaced && prevPlacedIds.size > 0) {
    for (const car of state.cars) {
      if (prevPlacedIds.has(car.id)) {
        placeCar(state, track, car.id);
      }
    }
    // Clear snap events from silent re-placement during slider drag
    if (Array.isArray(state.events)) {
      state.events.length = 0;
    }
  }

  pointerBoostCars.clear();
  goFlashTimer = 0;
  lastRenderedPhase = null;
  lastCountdownDisplay = '';
  syncPhaseUI(true);
}

// ==================== UI BUILDERS ====================

function shortCarName(car) {
  return (car.name || `Car ${car.id + 1}`).split(' ')[0];
}

function buildPlacementBadges() {
  carPlaceBadges.innerHTML = '';
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    const palette = CAR_PALETTE[i] || car;

    const wrap = document.createElement('div');
    wrap.className = `place-badge-wrap${car.placed ? ' placed' : ''}`;
    wrap.dataset.carId = String(car.id);

    const placeBtn = document.createElement('button');
    placeBtn.type = 'button';
    placeBtn.className = 'place-car-btn';
    placeBtn.innerHTML = `
      <span class="car-swatch" style="background:${car.color || palette.color}"></span>
      <span>${car.placed ? shortCarName(car) : `Place ${shortCarName(car)}`}</span>
      <span class="place-status">${car.placed ? 'Ready ✓' : 'Snap'}</span>
    `;
    placeBtn.addEventListener('click', () => {
      audio.init();
      if (!car.placed) {
        placeCar(state, track, car.id);
        buildPlacementBadges();
        updatePlacementHint();
      }
    });

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    const isPlayer = car.mode === 'player';
    modeBtn.className = `mode-toggle-btn${isPlayer ? ' is-player' : ''}`;
    modeBtn.textContent = isPlayer ? 'Player' : 'Auto';
    modeBtn.title = `Switch ${car.name} between Player and Auto AI`;
    modeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      audio.init();
      toggleCarMode(i);
      buildPlacementBadges();
    });

    wrap.appendChild(placeBtn);
    wrap.appendChild(modeBtn);
    carPlaceBadges.appendChild(wrap);
  }
  updatePlacementHint();
}

function triggerAvatarBounce(el) {
  if (!el) return;
  el.classList.remove('avatar-bounce');
  void el.offsetWidth;
  el.classList.add('avatar-bounce');
}

function updatePlacementHint() {
  const placedCount = state.cars.filter((c) => c.placed).length;
  const unplaced = state.cars.length - placedCount;
  if (unplaced === 0) {
    placementHint.textContent = 'All set! Hit LAUNCH!';
  } else if (placedCount === 0) {
    placementHint.textContent = 'Tap a car or the track to place it!';
  } else {
    placementHint.textContent = `Nice snap! ${unplaced} more to place — or hit LAUNCH!`;
  }
}

function buildRaceCards() {
  raceCarCards.innerHTML = '';
  raceCardRefs = [];

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    const keyInfo = BOOST_KEYS[i] || { label: '' };

    const card = document.createElement('div');
    card.className = 'car-card';

    const info = document.createElement('div');
    info.className = 'car-card-info';

    const topRow = document.createElement('div');
    topRow.className = 'car-card-top';

    const nameWrap = document.createElement('span');
    nameWrap.className = 'car-card-name-wrap';
    nameWrap.innerHTML = `<span class="car-swatch" style="background:${car.color}"></span><span>${shortCarName(car)}</span>`;

    const modeBtn = document.createElement('button');
    modeBtn.type = 'button';
    modeBtn.className = `mode-toggle-btn${car.mode === 'player' ? ' is-player' : ''}`;
    modeBtn.textContent = car.mode === 'player' ? 'Player' : 'Auto';
    modeBtn.addEventListener('click', () => {
      audio.init();
      toggleCarMode(i);
      updateRaceCardModes();
    });

    topRow.appendChild(nameWrap);
    topRow.appendChild(modeBtn);

    const speedEl = document.createElement('div');
    speedEl.className = 'car-card-speed';
    speedEl.textContent = '0 km/h';

    const barTrack = document.createElement('div');
    barTrack.className = 'boost-bar-track';
    const barFill = document.createElement('div');
    barFill.className = 'boost-bar-fill';
    barTrack.appendChild(barFill);

    info.appendChild(topRow);
    info.appendChild(speedEl);
    info.appendChild(barTrack);

    const boostBtn = document.createElement('button');
    boostBtn.type = 'button';
    boostBtn.className = 'boost-btn';
    boostBtn.innerHTML = `<span>BOOST</span><span class="boost-key-hint">${keyInfo.label}</span>`;

    const setPointerBoost = (active) => {
      audio.init();
      if (active) {
        // If user clicks boost on an Auto car, let them take manual control!
        if (car.mode !== 'player') {
          car.mode = 'player';
          carModes[i] = 'player';
          updateRaceCardModes();
        }
        pointerBoostCars.add(car.id);
      } else {
        pointerBoostCars.delete(car.id);
      }
      syncCarBoostInput(i);
    };

    boostBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (boostBtn.setPointerCapture) {
        try {
          boostBtn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore if synthetic event
        }
      }
      setPointerBoost(true);
    });
    boostBtn.addEventListener('pointerup', () => setPointerBoost(false));
    boostBtn.addEventListener('pointercancel', () => setPointerBoost(false));
    boostBtn.addEventListener('lostpointercapture', () => setPointerBoost(false));

    card.appendChild(info);
    card.appendChild(boostBtn);
    raceCarCards.appendChild(card);

    raceCardRefs.push({
      carId: car.id,
      index: i,
      card,
      modeBtn,
      speedEl,
      barFill,
      boostBtn,
    });
  }
}

function updateRaceCardModes() {
  for (const ref of raceCardRefs) {
    const car = state.cars[ref.index];
    if (!car) continue;
    const isPlayer = car.mode === 'player';
    ref.modeBtn.textContent = isPlayer ? 'Player' : 'Auto';
    ref.modeBtn.classList.toggle('is-player', isPlayer);
  }
}

function updateLiveRaceCards() {
  raceTimer.textContent = `${(state.elapsed || 0).toFixed(2)}s`;

  for (const ref of raceCardRefs) {
    const car = state.cars[ref.index];
    if (!car) continue;

    const speedKmh = Math.round(Math.abs(car.v || 0) * 3.6);
    if (car.finished) {
      const rank = state.finishOrder.indexOf(car.id) + 1;
      const suffix = rank === 1 ? '1st' : rank === 2 ? '2nd' : rank === 3 ? '3rd' : `${rank}th`;
      ref.speedEl.textContent = `${suffix} • ${(car.finishTime || 0).toFixed(2)}s`;
    } else if (car.fellOff) {
      ref.speedEl.textContent = 'Tumbled!';
    } else {
      ref.speedEl.textContent = `${speedKmh} km/h`;
    }

    const energy = Math.max(0, Math.min(100, car.boostEnergy ?? 0));
    ref.barFill.style.width = `${energy}%`;

    ref.card.classList.toggle('boosting', Boolean(car.boosting));
    ref.card.classList.toggle('finished', Boolean(car.finished));
    ref.card.classList.toggle('fell', Boolean(car.fellOff));

    const canBoost =
      state.phase === 'racing' && !car.finished && !car.fellOff && energy > 1;
    ref.boostBtn.disabled = !canBoost;
    ref.boostBtn.classList.toggle('active', Boolean(car.boosting));
  }
}

function buildPodiumOverlay() {
  // Rank finished cars by finishOrder, then remaining cars by progress s
  const ranked = [...state.cars].sort((a, b) => {
    const idxA = state.finishOrder.indexOf(a.id);
    const idxB = state.finishOrder.indexOf(b.id);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return (b.s || 0) - (a.s || 0);
  });

  const winner = ranked[0];
  if (winner && winner.finished) {
    podiumTitle.textContent = `${winner.name} Wins!`;
  } else {
    podiumTitle.textContent = 'Race Complete!';
  }

  podiumList.innerHTML = '';
  ranked.forEach((car, idx) => {
    const row = document.createElement('div');
    row.className = `podium-row rank-${idx + 1}`;

    const timeText = car.finished
      ? `${(car.finishTime || 0).toFixed(2)}s`
      : car.fellOff
        ? 'Tumbled'
        : 'DNF';
    const maxKmh = Math.round((car.maxSpeed || 0) * 3.6);

    row.innerHTML = `
      <div class="podium-row-left">
        <span class="podium-rank">${MEDALS[idx] || `${idx + 1}`}</span>
        <span class="car-swatch" style="background:${car.color}"></span>
        <span class="podium-car-name">${car.name}</span>
      </div>
      <div class="podium-stats">
        <span class="podium-time">${timeText}</span>
        <span class="podium-speed">Top ${maxKmh} km/h</span>
      </div>
    `;
    podiumList.appendChild(row);
  });
}

function syncPhaseUI(force = false) {
  if (!force && state.phase === lastRenderedPhase) return;
  const prevPhase = lastRenderedPhase;
  lastRenderedPhase = state.phase;

  const isPreRace = state.phase === 'placing' || state.phase === 'ready';
  const isRacingOrCountdown =
    state.phase === 'countdown' || state.phase === 'racing';
  const isFinished = state.phase === 'finished';

  placementDock.classList.toggle('hidden', !isPreRace);
  raceDock.classList.toggle('hidden', !isRacingOrCountdown);
  podiumOverlay.classList.toggle('hidden', !isFinished);

  if (isPreRace) {
    buildPlacementBadges();
    countdownOverlay.classList.add('hidden');
  } else if (isRacingOrCountdown) {
    if (prevPhase !== 'countdown' && prevPhase !== 'racing') {
      buildRaceCards();
    }
    updateLiveRaceCards();
  } else if (isFinished) {
    countdownOverlay.classList.add('hidden');
    buildPodiumOverlay();
    triggerAvatarBounce(podiumAvatar);
  }
}

function updateCountdownUI(dt) {
  if (state.phase === 'countdown') {
    const num = Math.max(1, Math.ceil(state.countdown));
    const text = String(num);
    countdownOverlay.classList.remove('hidden');
    if (text !== lastCountdownDisplay) {
      lastCountdownDisplay = text;
      countdownText.textContent = text;
      countdownText.classList.remove('go');
      // Retrigger pop animation
      countdownText.style.animation = 'none';
      void countdownText.offsetWidth;
      countdownText.style.animation = '';
    }
  } else if (goFlashTimer > 0) {
    goFlashTimer = Math.max(0, goFlashTimer - dt);
    countdownOverlay.classList.remove('hidden');
    if (lastCountdownDisplay !== 'GO!') {
      lastCountdownDisplay = 'GO!';
      countdownText.textContent = 'GO!';
      countdownText.classList.add('go');
      countdownText.style.animation = 'none';
      void countdownText.offsetWidth;
      countdownText.style.animation = '';
    }
    if (goFlashTimer <= 0) {
      countdownOverlay.classList.add('hidden');
    }
  } else {
    countdownOverlay.classList.add('hidden');
  }
}

// ==================== INPUT & CONTROLS ====================

function toggleCarMode(index) {
  const car = state.cars[index];
  if (!car) return;
  const nextMode = car.mode === 'player' ? 'ai' : 'player';
  car.mode = nextMode;
  carModes[index] = nextMode;
  if (nextMode === 'ai') {
    pointerBoostCars.delete(car.id);
    triggerBoost(state, car.id, false);
  }
}

function syncCarBoostInput(carIndex) {
  const car = state.cars[carIndex];
  if (!car || car.mode !== 'player') return;
  const keyBinding = BOOST_KEYS[carIndex];
  const keyHeld =
    keyBinding && keyBinding.codes.some((code) => heldKeyCodes.has(code));
  const pointerHeld = pointerBoostCars.has(car.id);
  const active = state.phase === 'racing' && (keyHeld || pointerHeld);
  triggerBoost(state, car.id, active);
}

function syncAllBoostInputs() {
  for (let i = 0; i < state.cars.length; i++) {
    syncCarBoostInput(i);
  }
}

function handleLaunch() {
  audio.init();
  if (state.phase !== 'placing' && state.phase !== 'ready') return;
  placeAllCars(state, track);
  startRace(state, track);
  syncPhaseUI(true);
}

function toggleCameraMode() {
  uiState.cameraMode = uiState.cameraMode === 'auto' ? 'overview' : 'auto';
  cameraLabel.textContent = uiState.cameraMode === 'auto' ? 'Auto' : 'Full Track';
}

function toggleMute() {
  audio.init();
  const nextMuted = !audio.isMuted();
  audio.setMuted(nextMuted);
  muteToggleBtn.classList.toggle('muted', nextMuted);
  muteToggleBtn.setAttribute('aria-pressed', String(nextMuted));
  muteIcon.innerHTML = nextMuted ? SOUND_OFF_SVG : SOUND_ON_SVG;
}

// Track selector pills
trackSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-preset]');
  if (!btn) return;
  audio.init();

  const presetId = btn.dataset.preset;
  currentPresetId = presetId;

  trackSelector.querySelectorAll('.pill-btn').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });

  customPanel.classList.toggle('hidden', presetId !== 'custom');
  rebuildTrackAndRace();
});

// Car count selector pills
carCountSelector.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-cars]');
  if (!btn) return;
  audio.init();

  const nextCount = parseInt(btn.dataset.cars, 10);
  if (nextCount === carCount) return;
  carCount = nextCount;

  carCountSelector.querySelectorAll('.pill-btn').forEach((b) => {
    b.classList.toggle('active', b === btn);
  });

  rebuildTrackAndRace();
});

// Utility buttons
cameraToggleBtn.addEventListener('click', () => {
  audio.init();
  toggleCameraMode();
});

muteToggleBtn.addEventListener('click', toggleMute);

resetBtn.addEventListener('click', () => {
  audio.init();
  rebuildTrackAndRace();
});

// Custom track controls (live rebuild)
customCollapseBtn.addEventListener('click', () => {
  const collapsed = customPanel.classList.toggle('collapsed');
  customCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
});

function onCustomInputChange() {
  customConfig.dropHeight = parseFloat(sliderDropHeight.value);
  customConfig.loopRadius = parseFloat(sliderLoopRadius.value);
  customConfig.waveAmp = parseFloat(sliderWaveAmp.value);
  customConfig.hasLoop = toggleHasLoop.checked;

  valDropHeight.textContent = `${customConfig.dropHeight.toFixed(1)} m`;
  valLoopRadius.textContent = `${customConfig.loopRadius.toFixed(2)} m`;
  valWaveAmp.textContent = `${customConfig.waveAmp.toFixed(2)} m`;

  if (currentPresetId === 'custom') {
    rebuildTrackAndRace({ preservePlaced: true });
  }
}

sliderDropHeight.addEventListener('input', onCustomInputChange);
sliderLoopRadius.addEventListener('input', onCustomInputChange);
sliderWaveAmp.addEventListener('input', onCustomInputChange);
toggleHasLoop.addEventListener('change', onCustomInputChange);

// Launch & Race Again buttons
launchBtn.addEventListener('click', handleLaunch);

raceAgainBtn.addEventListener('click', () => {
  audio.init();
  rebuildTrackAndRace();
});

// Click-to-place on canvas near start of track
canvas.addEventListener('pointerdown', (e) => {
  audio.init();
  if (state.phase !== 'placing' && state.phase !== 'ready') return;

  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left;
  const py = e.clientY - rect.top;
  const world = renderer.screenToWorld(px, py);
  if (!world) return;

  const startSample = track.sampleAt(track.startS);
  const dx = world.x - startSample.x;
  const dy = world.y - startSample.y;
  const dist = Math.hypot(dx, dy);

  // Generous clickable area around start ramp / ghost cars
  if (dist <= 3.0) {
    const nextUnplaced = state.cars.find((c) => !c.placed);
    if (nextUnplaced) {
      placeCar(state, track, nextUnplaced.id);
      buildPlacementBadges();
    }
  }
});

// Keyboard shortcuts & boost controls
window.addEventListener('keydown', (e) => {
  // Don't hijack sliders or checkboxes
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT') return;

  if (e.code === 'KeyR' && !e.repeat) {
    audio.init();
    rebuildTrackAndRace();
    return;
  }
  if (e.code === 'KeyM' && !e.repeat) {
    toggleMute();
    return;
  }
  if (e.code === 'KeyC' && !e.repeat) {
    audio.init();
    toggleCameraMode();
    return;
  }

  for (let i = 0; i < BOOST_KEYS.length; i++) {
    if (BOOST_KEYS[i].codes.includes(e.code)) {
      if (state.phase === 'racing') {
        e.preventDefault();
        audio.init();
        if (!heldKeyCodes.has(e.code)) {
          heldKeyCodes.add(e.code);
          syncCarBoostInput(i);
        }
      }
      return;
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (heldKeyCodes.delete(e.code)) {
    syncAllBoostInputs();
  }
});

window.addEventListener('blur', () => {
  heldKeyCodes.clear();
  pointerBoostCars.clear();
  syncAllBoostInputs();
});

// Responsive resize
window.addEventListener('resize', () => {
  renderer.resize();
});

// ==================== EVENT DRAIN & MAIN LOOP ====================

function processEvents() {
  if (!state || !Array.isArray(state.events) || state.events.length === 0) return;

  for (const ev of state.events) {
    if (!ev || !ev.type) continue;
    audio.play(ev.type);

    switch (ev.type) {
      case 'snap':
        triggerAvatarBounce(placementAvatar);
        break;
      case 'go':
        goFlashTimer = 0.65;
        uiState.shake = Math.max(uiState.shake, 0.28);
        triggerAvatarBounce(raceAvatar);
        break;
      case 'boost':
        uiState.shake = Math.max(uiState.shake, 0.22);
        break;
      case 'loop':
        uiState.shake = Math.max(uiState.shake, 0.35);
        triggerAvatarBounce(raceAvatar);
        break;
      case 'fall':
        uiState.shake = Math.max(uiState.shake, 0.55);
        break;
      case 'finish':
        uiState.shake = Math.max(uiState.shake, 0.35);
        triggerAvatarBounce(raceAvatar);
        break;
      default:
        break;
    }
  }
}

let lastTime = performance.now();

function frame(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  // Keep player boost keys synced once race transitions from countdown -> racing
  if (state.phase === 'racing' && (heldKeyCodes.size > 0 || pointerBoostCars.size > 0)) {
    syncAllBoostInputs();
  }

  stepPhysics(state, track, dt);
  processEvents();

  uiState.shake = Math.max(0, uiState.shake - dt * 2.2);

  syncPhaseUI();
  updateCountdownUI(dt);
  if (state.phase === 'countdown' || state.phase === 'racing') {
    updateLiveRaceCards();
  }

  renderer.render(state, track, uiState, dt);

  // Clear events after renderer has had a chance to inspect them too
  if (state && Array.isArray(state.events) && state.events.length > 0) {
    state.events.length = 0;
  }

  requestAnimationFrame(frame);
}

// ==================== BOOT ====================

// Verify preset IDs align with PRESET_TRACKS if available
if (Array.isArray(PRESET_TRACKS) && PRESET_TRACKS.length > 0) {
  const availableIds = new Set(PRESET_TRACKS.map((p) => p.id));
  if (!availableIds.has(currentPresetId)) {
    currentPresetId = PRESET_TRACKS[0].id;
  }
}

renderer.resize();
rebuildTrackAndRace();
requestAnimationFrame(frame);
