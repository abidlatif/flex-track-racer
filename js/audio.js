/**
 * Procedural Web Audio API synthesizer for Flex Track Racer.
 * Zero external audio assets; handles autoplay restrictions gracefully.
 */

export function createAudio() {
  let ctx = null;
  let masterGain = null;
  let muted = false;
  let noiseBuffer = null;
  const lastPlayed = new Map();

  function ensureContext() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!ctx) {
      try {
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 0.7;
        masterGain.connect(ctx.destination);
      } catch {
        return null;
      }
    }

    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    return ctx;
  }

  function getNoiseBuffer(audioCtx) {
    if (noiseBuffer && noiseBuffer.sampleRate === audioCtx.sampleRate) {
      return noiseBuffer;
    }
    const length = Math.floor(audioCtx.sampleRate * 1.0);
    const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    noiseBuffer = buffer;
    return buffer;
  }

  function init() {
    ensureContext();
  }

  function setMuted(value) {
    muted = Boolean(value);
    if (masterGain && ctx) {
      const now = ctx.currentTime;
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.7, now, 0.015);
    }
  }

  function isMuted() {
    return muted;
  }

  function playSnap(audioCtx, now) {
    // Crisp plastic toy click-in: brief bandpass noise + snappy pitched pop
    const noise = audioCtx.createBufferSource();
    noise.buffer = getNoiseBuffer(audioCtx);
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2600, now);
    filter.Q.setValueAtTime(2.5, now);

    const nGain = audioCtx.createGain();
    nGain.gain.setValueAtTime(0.45, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.03);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(masterGain);
    noise.start(now);
    noise.stop(now + 0.035);

    const osc = audioCtx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(480, now);
    osc.frequency.exponentialRampToValueAtTime(1080, now + 0.045);

    const oGain = audioCtx.createGain();
    oGain.gain.setValueAtTime(0.32, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);

    osc.connect(oGain);
    oGain.connect(masterGain);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  function playCountdown(audioCtx, now) {
    // Friendly arcade beep
    const osc = audioCtx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(640, now + 0.09);

    const sub = audioCtx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(330, now);

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.34, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(gain);
    sub.connect(gain);
    gain.connect(masterGain);

    osc.start(now);
    sub.start(now);
    osc.stop(now + 0.17);
    sub.stop(now + 0.17);
  }

  function playGo(audioCtx, now) {
    // Energetic launch chime (bright C5-E5-G5-C6)
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.04;
      const osc = audioCtx.createOscillator();
      osc.type = idx === notes.length - 1 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3400, start);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(idx === notes.length - 1 ? 0.24 : 0.28, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.36);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);

      osc.start(start);
      osc.stop(start + 0.38);
    });
  }

  function playBoost(audioCtx, now) {
    // Whooshing turbo jet burst
    const noise = audioCtx.createBufferSource();
    noise.buffer = getNoiseBuffer(audioCtx);

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(380, now);
    filter.frequency.exponentialRampToValueAtTime(2500, now + 0.14);
    filter.frequency.exponentialRampToValueAtTime(750, now + 0.3);
    filter.Q.setValueAtTime(1.6, now);

    const nGain = audioCtx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.42, now + 0.03);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(masterGain);
    noise.start(now);
    noise.stop(now + 0.34);

    // Punchy turbo whine + sub thump
    const sub = audioCtx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(160, now);
    sub.frequency.exponentialRampToValueAtTime(55, now + 0.16);

    const sGain = audioCtx.createGain();
    sGain.gain.setValueAtTime(0.32, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    sub.connect(sGain);
    sGain.connect(masterGain);
    sub.start(now);
    sub.stop(now + 0.19);

    const whine = audioCtx.createOscillator();
    whine.type = 'sawtooth';
    whine.frequency.setValueAtTime(340, now);
    whine.frequency.exponentialRampToValueAtTime(920, now + 0.22);

    const wFilter = audioCtx.createBiquadFilter();
    wFilter.type = 'lowpass';
    wFilter.frequency.setValueAtTime(1800, now);

    const wGain = audioCtx.createGain();
    wGain.gain.setValueAtTime(0.001, now);
    wGain.gain.linearRampToValueAtTime(0.12, now + 0.04);
    wGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);

    whine.connect(wFilter);
    wFilter.connect(wGain);
    wGain.connect(masterGain);
    whine.start(now);
    whine.stop(now + 0.28);
  }

  function playLoop(audioCtx, now) {
    // Exciting ascending synth whoosh when clearing the 360° loop
    const notes = [440, 554.37, 659.25, 880, 1108.73];
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.045;
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, start + 0.18);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.22);

      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    });

    const noise = audioCtx.createBufferSource();
    noise.buffer = getNoiseBuffer(audioCtx);
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(500, now);
    filter.frequency.exponentialRampToValueAtTime(3200, now + 0.34);
    filter.Q.setValueAtTime(3.0, now);

    const nGain = audioCtx.createGain();
    nGain.gain.setValueAtTime(0.001, now);
    nGain.gain.linearRampToValueAtTime(0.2, now + 0.08);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(masterGain);
    noise.start(now);
    noise.stop(now + 0.4);
  }

  function playFall(audioCtx, now) {
    // Playful cartoon tumble/clatter
    const slide = audioCtx.createOscillator();
    slide.type = 'sine';
    slide.frequency.setValueAtTime(760, now);
    slide.frequency.exponentialRampToValueAtTime(190, now + 0.32);

    const sGain = audioCtx.createGain();
    sGain.gain.setValueAtTime(0.28, now);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    slide.connect(sGain);
    sGain.connect(masterGain);
    slide.start(now);
    slide.stop(now + 0.36);

    // Two light plastic clatter knocks
    [0.14, 0.25].forEach((offset, idx) => {
      const t = now + offset;
      const noise = audioCtx.createBufferSource();
      noise.buffer = getNoiseBuffer(audioCtx);
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(idx === 0 ? 1400 : 1050, t);
      filter.Q.setValueAtTime(2.0, t);

      const nGain = audioCtx.createGain();
      nGain.gain.setValueAtTime(0.28 - idx * 0.08, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(masterGain);
      noise.start(t);
      noise.stop(t + 0.06);
    });
  }

  function playFinish(audioCtx, now) {
    // Cheerful victory fanfare arpeggio
    const melody = [
      { freq: 523.25, t: 0.0, dur: 0.14 },
      { freq: 659.25, t: 0.09, dur: 0.14 },
      { freq: 783.99, t: 0.18, dur: 0.14 },
      { freq: 1046.5, t: 0.28, dur: 0.36 },
      { freq: 783.99, t: 0.44, dur: 0.16 },
      { freq: 1046.5, t: 0.56, dur: 0.55 },
    ];

    melody.forEach(({ freq, t, dur }) => {
      const start = now + t;
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      const overtone = audioCtx.createOscillator();
      overtone.type = 'sine';
      overtone.frequency.setValueAtTime(freq * 2, start);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.26, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

      const oGain = audioCtx.createGain();
      oGain.gain.setValueAtTime(0.07, start);
      oGain.gain.exponentialRampToValueAtTime(0.001, start + dur * 0.8);

      osc.connect(gain);
      overtone.connect(oGain);
      oGain.connect(gain);
      gain.connect(masterGain);

      osc.start(start);
      overtone.start(start);
      osc.stop(start + dur + 0.02);
      overtone.stop(start + dur + 0.02);
    });
  }

  function play(eventType) {
    if (muted || !eventType) return;

    const nowMs = performance.now();
    const minGap = eventType === 'boost' ? 160 : 45;
    const prev = lastPlayed.get(eventType) || 0;
    if (nowMs - prev < minGap) return;
    lastPlayed.set(eventType, nowMs);

    const audioCtx = ensureContext();
    if (!audioCtx || !masterGain) return;

    try {
      const now = audioCtx.currentTime;
      switch (eventType) {
        case 'snap':
          playSnap(audioCtx, now);
          break;
        case 'countdown':
          playCountdown(audioCtx, now);
          break;
        case 'go':
          playGo(audioCtx, now);
          break;
        case 'boost':
          playBoost(audioCtx, now);
          break;
        case 'loop':
          playLoop(audioCtx, now);
          break;
        case 'fall':
          playFall(audioCtx, now);
          break;
        case 'finish':
          playFinish(audioCtx, now);
          break;
        default:
          break;
      }
    } catch {
      // Ignore transient Web Audio errors
    }
  }

  return {
    init,
    setMuted,
    isMuted,
    play,
  };
}
