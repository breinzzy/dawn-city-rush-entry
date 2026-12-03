// Synthesised sound only (WebAudio, no audio files): an engine hum that follows the player's
// speed, a chime for checkpoints, a whoosh for boost, a thud for bumps and a short fanfare at
// the finish. Everything is lazy: nothing is created until the player first presses a key or
// clicks, so a headless screenshot run stays silent.
export function createAudio() {
  let ctx = null;
  let engine = null;
  let engineGain = null;
  let muted = false;

  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext ?? window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      engine = ctx.createOscillator();
      engine.type = 'sawtooth';
      engine.frequency.value = 60;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 700;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engine.connect(filter);
      filter.connect(engineGain);
      engineGain.connect(ctx.destination);
      engine.start();
      return true;
    } catch {
      return false;
    }
  }

  function unlock() {
    if (ensure() && ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  function beep(freq, seconds, type, volume, when = 0) {
    if (!ctx || muted) return;
    try {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(volume, ctx.currentTime + when);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + when + seconds);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + when);
      osc.stop(ctx.currentTime + when + seconds + 0.02);
    } catch {
      // Sound is garnish: never let it break the game.
    }
  }

  function setEngine(speedFraction, boosting) {
    if (!ctx || muted || !engineGain) return;
    try {
      const target = 0.028 + speedFraction * 0.05 + (boosting ? 0.02 : 0);
      engineGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);
      engine.frequency.setTargetAtTime(55 + speedFraction * 130 + (boosting ? 40 : 0), ctx.currentTime, 0.08);
    } catch {
      // Ignore audio errors.
    }
  }

  function chime() {
    beep(880, 0.12, 'sine', 0.12);
    beep(1318, 0.18, 'sine', 0.1, 0.08);
  }

  function boost() {
    if (!ctx || muted) return;
    try {
      const noise = ctx.createBufferSource();
      const buffer = ctx.createBuffer(1, ctx.sampleRate * 0.35, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
      noise.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      const gain = ctx.createGain();
      gain.gain.value = 0.18;
      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    } catch {
      // Ignore audio errors.
    }
    beep(520, 0.25, 'triangle', 0.12);
  }

  function bump() {
    beep(90, 0.12, 'square', 0.14);
  }

  function puddle() {
    beep(300, 0.2, 'sine', 0.08);
  }

  function countdownBeep(final) {
    beep(final ? 1046 : 660, final ? 0.35 : 0.15, 'square', 0.12);
  }

  function fanfare() {
    [523, 659, 784, 1046].forEach((freq, i) => beep(freq, 0.3, 'triangle', 0.14, i * 0.13));
  }

  function toggleMute() {
    muted = !muted;
    if (engineGain && ctx) engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    return muted;
  }

  return { unlock, setEngine, chime, boost, bump, puddle, countdownBeep, fanfare, toggleMute, isMuted: () => muted };
}
