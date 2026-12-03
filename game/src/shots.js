// The screenshot scenes behind ?shot=start|play|boost|end. Each one plays the real rules
// forward from a fresh world for a fixed number of steps, steered by the same autopilot the
// rival AI uses, so the frame is what a short game really looks like and the same seed always
// gives the same frame.
import { STEP } from './config.js';
import { COUNTDOWN_SECONDS, EVENT_FINISH } from './world.js';
import { SCREEN_COUNTDOWN, SCREEN_OVER, SCREEN_PLAY } from './scene3d.js';

const PLAY_SECONDS = 18;
const BOOST_LIMIT_SECONDS = 120;
const END_LIMIT_SECONDS = 300;
const ZERO_INPUT = { steer: 0, throttle: 0, brake: 0 };

/** Fraction of the lap the Plaza Hairpin covers: the boost shot is taken there. */
const HAIRPIN_START = 0.3;
const HAIRPIN_END = 0.48;

/** Lap fraction the Chicane covers: the play shot is taken there, on lap 2. */
const CHICANE_START = 0.54;
const CHICANE_END = 0.66;

function lapFraction(car, trackLength) {
  const wrapped = ((car.progress % trackLength) + trackLength) % trackLength;
  return wrapped / trackLength;
}

function rivalsSpread(cars) {
  let min = Infinity;
  for (let i = 1; i < cars.length; i += 1) {
    for (let j = i + 1; j < cars.length; j += 1) {
      min = Math.min(min, Math.hypot(cars[i].x - cars[j].x, cars[i].y - cars[j].y));
    }
  }
  return min;
}

/** Progress gap to the closest rival ahead of the player, in playfield units (null: none). */
function rivalAheadGap(player, cars) {
  let best = null;
  for (const car of cars) {
    if (car.isPlayer) continue;
    const gap = car.progress - player.progress;
    if (gap > 0 && (best === null || gap < best)) best = gap;
  }
  return best;
}

/** Distance from the player to the closest rival, in playfield units. */
function minRivalDistance(player, cars) {
  let min = Infinity;
  for (const car of cars) {
    if (car.isPlayer) continue;
    min = Math.min(min, Math.hypot(car.x - player.x, car.y - player.y));
  }
  return min;
}

/**
 * Set `world` to the named scene and return the screen to draw over it, the countdown number
 * to show (start only) and the best time to show (0: no best yet).
 */
export function stageShot(name, world) {
  const state = world.state;
  world.reset();
  const player = state.cars[0];

  if (name === 'start') {
    // Vans on the grid, countdown at 3: the chase camera, LAP 1/3 and 0 km/h.
    return { screen: SCREEN_COUNTDOWN, countdown: 3, best: 0 };
  }

  if (name === 'play') {
    // Target the most technical moment: lap 2, in the Chicane, with a rival ahead at a
    // readable distance and none close enough to cover the player van. If the pack never
    // lines up that way, fall back to a plain 18 s of racing.
    for (let i = 0; i < 40 / STEP; i += 1) {
      const input = state.running ? world.autodrive(player, true) : ZERO_INPUT;
      world.step(STEP, input, false);
      if (!state.running || player.lap !== 2) continue;
      const fraction = lapFraction(player, state.track.length);
      if (fraction < CHICANE_START || fraction > CHICANE_END) continue;
      const ahead = rivalAheadGap(player, state.cars);
      if (ahead === null || ahead < 50 || ahead > 200) continue;
      if (minRivalDistance(player, state.cars) < 35) continue;
      return { screen: SCREEN_PLAY, countdown: 0, best: state.bestLap };
    }
    world.reset();
    const fresh = state.cars[0];
    for (let i = 0; i < PLAY_SECONDS / STEP; i += 1) {
      const input = state.running ? world.autodrive(fresh, true) : ZERO_INPUT;
      world.step(STEP, input, false);
    }
    return { screen: SCREEN_PLAY, countdown: 0, best: state.bestLap };
  }

  if (name === 'boost') {
    // Race until the player is boosting through the hairpin with a rival visible ahead and
    // the pack spread out. The search stops the moment the race is called (state.finished):
    // past the finish the vans only coast, so a late frame would show a finished race,
    // not a boost. If no ideal frame lines up, replay to the latest boosting hairpin
    // frame found (lap 3 preferred) instead of keeping a post-finish frame.
    let candidate = null;
    let idealFound = false;
    for (let i = 0; i < BOOST_LIMIT_SECONDS / STEP; i += 1) {
      const input = state.running ? world.autodrive(player, true) : ZERO_INPUT;
      world.step(STEP, input, false);
      if (state.finished) break;
      const fraction = lapFraction(player, state.track.length);
      const boosting = state.running && player.boost > 0.8 && Math.abs(player.speed) > 120
        && fraction > HAIRPIN_START && fraction < HAIRPIN_END;
      if (!boosting) continue;
      if (candidate === null || player.lap >= candidate.lap) {
        candidate = { elapsed: state.elapsed, lap: player.lap };
      }
      const ahead = rivalAheadGap(player, state.cars);
      // Prefer a lap-3 frame: the boost shot is the race's late climax, not an early
      // lap. An earlier ideal frame is kept as the replay candidate instead.
      if (player.lap === 3 && ahead !== null && ahead > 0 && ahead < 220 && rivalsSpread(state.cars) > 40) {
        idealFound = true;
        break;
      }
    }
    if (!idealFound && candidate !== null && state.finished) {
      // Replay from a fresh world to the candidate's racing time; the countdown steps
      // count too, because elapsed only starts counting at the green light.
      world.reset();
      const fresh = state.cars[0];
      const steps = Math.round((COUNTDOWN_SECONDS + candidate.elapsed) / STEP);
      for (let i = 0; i < steps; i += 1) {
        const input = state.running ? world.autodrive(fresh, true) : ZERO_INPUT;
        world.step(STEP, input, false);
      }
    }
    return { screen: SCREEN_PLAY, countdown: 0, best: state.bestLap };
  }

  // end: race until the player van crosses the depot gate after lap 3, then let the rivals
  // roll in until the race is called, so the results table holds real finish times.
  for (let i = 0; i < END_LIMIT_SECONDS / STEP; i += 1) {
    const input = state.running ? world.autodrive(player, true) : ZERO_INPUT;
    const events = world.step(STEP, input, false);
    if (events & EVENT_FINISH) break;
  }
  for (let i = 0; i < 6 / STEP && !state.finished; i += 1) {
    world.step(STEP, world.autodrive(player, true), false);
  }
  // The win banner has served its purpose by the time the results table is up: clear it so
  // it does not duplicate the card's title in the frame.
  state.message = '';
  state.messageTimer = 0;
  return { screen: SCREEN_OVER, countdown: 0, best: state.bestLap };
}
