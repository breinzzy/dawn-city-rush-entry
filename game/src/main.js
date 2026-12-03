// Boot and the one loop: input is read every frame, the world advances in fixed 1/60 s
// steps (several in a slow frame, none in a fast one), the 3D scene paints what is there,
// and the DOM HUD carries the lap counter, speed, position, timer and minimap. The game
// moves between five screens: title, countdown, play, paused and results.
//
// ?seed=N fixes the city layout's random details. ?shot=start|play|boost|end (with &seed=N)
// stages that scene instead of running the loop, paints it twice and sets window.__shotReady
// for a screenshot.
import { BEST_KEY, KMH, LAPS, STEP } from './config.js';
import { createRandom } from './random.js';
import { COUNTDOWN_SECONDS, createWorld, EVENT_BOOST, EVENT_BUMP, EVENT_CHECKPOINT, EVENT_COUNTDOWN, EVENT_FINISH, EVENT_LAP, EVENT_PUDDLE } from './world.js';
import { ACTION_CONFIRM, ACTION_MUTE, ACTION_PAUSE, ACTION_RESTART, createInput } from './input.js';
import { createAudio } from './audio.js';
import { createScene3D, SCREEN_COUNTDOWN, SCREEN_OVER, SCREEN_PAUSED, SCREEN_PLAY, SCREEN_TITLE } from './scene3d.js';
import { stageShot } from './shots.js';

/** The longest frame the loop catches up on; a longer hitch (a hidden tab) is dropped. */
const MAX_FRAME = 0.25;

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '', 10);
const seed = Number.isInteger(seedParam) ? seedParam : Math.floor(Math.random() * 4294967296);

const canvas = document.getElementById('game');
const status = document.getElementById('status');
const minimap = document.getElementById('minimap');
const world = createWorld(createRandom(seed));
const scene3d = createScene3D(canvas, createRandom(seed ^ 0x9e3779b9), world);
const audio = createAudio();

// Test hook: the play-test driver steers and reads the race through this.
window.__game = { world, get screen() { return currentScreen; } };
let currentScreen = SCREEN_TITLE;

const el = (id) => document.getElementById(id);
const hud = {
  lap: el('lap'), pos: el('pos'), clock: el('clock'), best: el('best-lap'),
  speed: el('speed'), boostState: el('boost-state'), boostCount: el('boost-count'),
  positions: el('positions'), message: el('message'), countdown: el('countdown'),
  banner: el('banner'), title: el('title'), results: el('results'),
  resultsTable: el('results-table'), resultsHead: el('results-head'),
  pause: el('pause'), wrongway: el('wrongway'),
};

function fmtTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--.-';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

function readBest() {
  try {
    return Number.parseFloat(window.localStorage.getItem(BEST_KEY) ?? '') || null;
  } catch {
    return null;
  }
}

function saveBest(value) {
  try {
    window.localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage can be off (private windows): the best time then lasts this visit only.
  }
}

function updateHUD(state, screen, ui) {
  const player = state.cars[0];
  const order = ui.order;
  const rank = order.indexOf(player) + 1;
  hud.lap.textContent = `${Math.min(player.lap, LAPS)}/${LAPS}`;
  hud.pos.textContent = `${rank}/4`;
  hud.clock.textContent = fmtTime(state.elapsed);
  hud.best.textContent = state.bestLap === null ? 'BEST LAP --:--.-' : `BEST LAP ${fmtTime(state.bestLap)}`;
  hud.speed.textContent = String(Math.round(Math.abs(player.speed) * KMH));
  hud.boostState.textContent = player.boost > 0 ? 'BOOST!' : 'BOOST';
  hud.boostState.classList.toggle('on', player.boost > 0);
  hud.boostCount.textContent = `⚡ BOOST ×${player.boostCount}`;
  const leader = order[0];
  hud.positions.innerHTML = order.map((car, i) => {
    const gap = car.finished ? '✓' : (i === 0 ? '' : `+${((leader.progress - car.progress) * 0.15).toFixed(1)}m`);
    return `<span class="${car.isPlayer ? 'me' : ''}"><i style="background:${car.color}"></i>${i + 1} ${car.name} ${gap}</span>`;
  }).join('');
  hud.message.textContent = state.message;
  hud.message.style.display = state.message ? 'block' : 'none';
  hud.wrongway.style.display = player.wrongWay && screen === SCREEN_PLAY ? 'block' : 'none';
  hud.banner.style.display = screen === SCREEN_COUNTDOWN ? 'block' : 'none';
  hud.title.style.display = screen === SCREEN_TITLE ? 'flex' : 'none';
  hud.results.style.display = screen === SCREEN_OVER ? 'flex' : 'none';
  hud.pause.style.display = screen === SCREEN_PAUSED ? 'flex' : 'none';
  if (screen === SCREEN_COUNTDOWN) {
    hud.countdown.textContent = String(ui.countdown);
    hud.countdown.style.display = 'block';
  } else {
    hud.countdown.style.display = 'none';
  }
}

function fillResults(state) {
  const order = world.positions();
  const player = state.cars[0];
  const rank = order.indexOf(player) + 1;
  hud.resultsHead.textContent = rank === 1 ? '🏆 YOU WIN THE DEPOT!' : `FINISHED ${rank} OF 4`;
  hud.resultsTable.innerHTML = '<tr><th>POS</th><th>DRIVER</th><th>TOTAL</th><th>BEST LAP</th></tr>'
    + order.map((car, i) => {
      const best = car.lapTimes.length ? Math.min(...car.lapTimes) : null;
      return `<tr class="${car.isPlayer ? 'me' : ''}"><td>${i + 1}</td>`
        + `<td><i style="background:${car.color}"></i> ${car.name}${car.isPlayer ? ' (YOU)' : ''}</td>`
        + `<td>${car.finishTime === null ? '—' : fmtTime(car.finishTime)}</td>`
        + `<td>${best === null ? '—' : fmtTime(best)}</td></tr>`;
    }).join('');
}

function runShot(name) {
  const scene = stageShot(name, world);
  const ui = {
    best: scene.best || readBest(),
    countdown: scene.countdown,
    order: world.positions(),
    minimap,
  };
  currentScreen = scene.screen;
  if (scene.screen === SCREEN_OVER) fillResults(world.state);
  let painted = 0;
  function paint() {
    updateHUD(world.state, scene.screen, ui);
    scene3d.draw(world.state, scene.screen, ui, STEP, true);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

function runGame() {
  const input = createInput();
  const audioUnlock = () => audio.unlock();
  window.addEventListener('keydown', audioUnlock);
  canvas.addEventListener('pointerdown', audioUnlock);
  let screen = SCREEN_TITLE;
  let best = readBest();
  let accumulator = 0;
  let last = performance.now();
  let lastCountdown = COUNTDOWN_SECONDS;
  let finishPending = false;

  function announce(message) {
    status.textContent = message;
  }

  function startCountdown() {
    world.reset();
    lastCountdown = COUNTDOWN_SECONDS;
    screen = SCREEN_COUNTDOWN;
    currentScreen = screen;
    announce('Dawn City Rush. Three laps to the depot gate.');
  }

  function startRace() {
    screen = SCREEN_PLAY;
    currentScreen = screen;
  }

  function finishRace() {
    screen = SCREEN_OVER;
    currentScreen = screen;
    fillResults(world.state);
    const player = world.state.cars[0];
    const total = player.finishTime;
    if (total !== null && (best === null || total < best)) {
      best = total;
      saveBest(best);
    }
    const rank = world.positions().indexOf(player) + 1;
    announce(rank === 1 ? `You win the depot! Total time ${total.toFixed(1)} seconds.` : `Finished ${rank} of 4. Total time ${total.toFixed(1)} seconds.`);
    audio.fanfare();
  }

  function handleEvents(events) {
    if (events & EVENT_CHECKPOINT) audio.chime();
    if (events & EVENT_LAP) {
      const player = world.state.cars[0];
      announce(`Lap ${Math.min(player.lap, LAPS)} of ${LAPS}.`);
    }
    if (events & EVENT_BOOST) audio.boost();
    if (events & EVENT_PUDDLE) audio.puddle();
    if (events & EVENT_BUMP) audio.bump();
    if (events & EVENT_COUNTDOWN) audio.countdownBeep(true);
    // The player is home, but the results wait until the race itself is called (the rivals
    // roll in behind), so every total on the table is a real finish time.
    if (events & EVENT_FINISH) finishPending = true;
  }

  function handleActions() {
    const actions = input.takeActions();
    if (actions & ACTION_MUTE) {
      const muted = audio.toggleMute();
      announce(muted ? 'Muted.' : 'Sound on.');
    }
    if (actions & ACTION_RESTART && screen !== SCREEN_TITLE) {
      startCountdown();
      return;
    }
    if (actions & ACTION_CONFIRM) {
      if (screen === SCREEN_TITLE) startCountdown();
      else if (screen === SCREEN_OVER) startCountdown();
      else if (screen === SCREEN_PAUSED) screen = SCREEN_PLAY;
    } else if (actions & ACTION_PAUSE) {
      if (screen === SCREEN_PLAY) {
        screen = SCREEN_PAUSED;
        announce('Paused.');
      } else if (screen === SCREEN_PAUSED) {
        screen = SCREEN_PLAY;
        announce('Playing.');
      }
    }
    currentScreen = screen;
  }

  // A click or tap anywhere that is not a pedal starts the game or races again.
  canvas.addEventListener('click', () => {
    if (screen === SCREEN_TITLE || screen === SCREEN_OVER) startCountdown();
    else if (screen === SCREEN_PAUSED) screen = SCREEN_PLAY;
  });

  function step() {
    if (screen === SCREEN_TITLE) {
      world.step(STEP, { steer: 0, throttle: 0, brake: 0 }, true);
      return;
    }
    if (screen === SCREEN_COUNTDOWN) {
      const events = world.step(STEP, { steer: 0, throttle: 0, brake: 0 }, false);
      const whole = Math.ceil(world.state.countdown);
      if (whole !== lastCountdown && whole > 0) {
        audio.countdownBeep(false);
        lastCountdown = whole;
      }
      if (world.state.running) startRace();
      handleEvents(events);
      return;
    }
    if (screen !== SCREEN_PLAY) return;
    const events = world.step(STEP, input.direction(), false);
    handleEvents(events);
    const player = world.state.cars[0];
    audio.setEngine(Math.abs(player.speed) / 300, player.boost > 0);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, MAX_FRAME);
    last = now;
    accumulator += dt;
    handleActions();
    while (accumulator >= STEP && (screen === SCREEN_TITLE || screen === SCREEN_COUNTDOWN || screen === SCREEN_PLAY)) {
      step();
      accumulator -= STEP;
    }
    if (screen !== SCREEN_TITLE && screen !== SCREEN_COUNTDOWN && screen !== SCREEN_PLAY) accumulator = 0;
    if (finishPending && world.state.finished) {
      finishPending = false;
      finishRace();
    }
    const ui = {
      best,
      countdown: Math.ceil(world.state.countdown),
      order: world.positions(),
      minimap,
    };
    updateHUD(world.state, screen, ui);
    scene3d.draw(world.state, screen, ui, dt, false);
  }

  // Leaving the tab pauses a running race rather than letting vans race unseen.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === SCREEN_PLAY) {
      screen = SCREEN_PAUSED;
      currentScreen = screen;
      announce('Paused.');
    }
  });

  announce('Dawn City Rush. Press Enter or click to start.');
  requestAnimationFrame(frame);
}

if (shot) runShot(shot);
else runGame();
