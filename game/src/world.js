// The race itself, with no drawing and no browser in it: four courier vans, their physics,
// the rival AI, lap counting through ordered checkpoints, boost crates, puddles, collisions and
// particles. step() advances one fixed step and returns what happened as bit flags, so the
// caller can react (sounds, announcements) without the world knowing about screens or sound.
import { CHECKPOINTS, CRATES, DRIVER, FIELD, LAPS, PLAYER, PUDDLES, RIVALS, RUNOFF, STEP } from './config.js';
import { createTrack } from './track.js';

export const EVENT_CHECKPOINT = 1;
export const EVENT_LAP = 2;
export const EVENT_BOOST = 4;
export const EVENT_PUDDLE = 8;
export const EVENT_BUMP = 16;
export const EVENT_FINISH = 32;
export const EVENT_COUNTDOWN = 64;

const CAR_LENGTH = 38;
const CAR_WIDTH = 20;
const GRID_GAP = 56;

/** Seconds of countdown before the vans may move. */
export const COUNTDOWN_SECONDS = 3;

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function createWorld(random) {
  const track = createTrack();
  const cars = [];
  const bumpCooldown = {};
  const particles = [];
  for (let i = 0; i < 160; i += 1) {
    particles.push({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 1, size: 2, color: '#fff', kind: 0 });
  }
  const skids = [];
  for (let i = 0; i < 240; i += 1) {
    skids.push({ active: false, x: 0, y: 0, angle: 0, life: 0 });
  }
  let skidNext = 0;

  const crates = CRATES.map((c) => ({ at: c.at, side: c.side, active: true, timer: 0, taken: [false, false, false, false], x: 0, y: 0 }));
  const puddles = PUDDLES.map((p) => ({ at: p.at, side: p.side, x: 0, y: 0 }));
  const probe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  for (const item of [...crates, ...puddles]) {
    track.pointAt(item.at * track.length, probe);
    const nx = Math.cos(probe.heading + Math.PI / 2);
    const ny = Math.sin(probe.heading + Math.PI / 2);
    item.x = probe.x + nx * item.side;
    item.y = probe.y + ny * item.side;
  }

  const state = {
    cars,
    crates,
    puddles,
    particles,
    skids,
    track,
    elapsed: 0,
    countdown: COUNTDOWN_SECONDS,
    running: false,
    finished: false,
    playerFinished: false,
    winner: null,
    bestLap: null,
    message: '',
    messageTimer: 0,
  };

  function makeCar(def, isPlayer, gridSlot) {
    const s = track.length - 190 + gridSlot * GRID_GAP;
    track.pointAt(s, probe);
    const side = gridSlot % 2 === 0 ? -20 : 20;
    const nx = Math.cos(probe.heading + Math.PI / 2);
    const ny = Math.sin(probe.heading + Math.PI / 2);
    return {
      name: def.name,
      color: def.color,
      dark: def.dark,
      load: def.load,
      isPlayer,
      skill: def.skill ?? 1,
      offset: def.offset ?? 0,
      wobble: def.wobble ?? 0,
      x: probe.x + nx * side,
      y: probe.y + ny * side,
      angle: probe.heading,
      vx: 0,
      vy: 0,
      speed: 0,
      steer: 0,
      throttle: 0,
      brake: false,
      boost: 0,
      boostCount: 0,
      crateCooldown: 0,
      lap: 1,
      checkpoint: 0,
      s,
      progress: s - track.length,
      trackIndex: probe.index,
      offTrack: false,
      wrongWay: false,
      wrongWayTimer: 0,
      finished: false,
      finishTime: null,
      lapTimes: [],
      lapStart: 0,
      lastS: s,
      puddleCooldown: 0,
      skidTimer: 0,
    };
  }

  function reset() {
    cars.length = 0;
    cars.push(makeCar(DRIVER, true, 0));
    cars.push(makeCar(RIVALS[0], false, 3));
    cars.push(makeCar(RIVALS[1], false, 2));
    cars.push(makeCar(RIVALS[2], false, 1));
    for (const crate of crates) {
      crate.active = true;
      crate.timer = 0;
      crate.taken = [false, false, false, false];
    }
    for (const p of particles) p.active = false;
    for (const s of skids) s.active = false;
    state.elapsed = 0;
    state.countdown = COUNTDOWN_SECONDS;
    state.running = false;
    state.finished = false;
    state.playerFinished = false;
    state.winner = null;
    state.bestLap = null;
    state.message = '';
    state.messageTimer = 0;
  }

  function freeParticle() {
    for (let i = 0; i < particles.length; i += 1) if (!particles[i].active) return particles[i];
    return particles[0];
  }

  function puff(x, y, vx, vy, life, size, color, kind) {
    const p = freeParticle();
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.life = life;
    p.max = life;
    p.size = size;
    p.color = color;
    p.kind = kind;
  }

  function skidMark(x, y, angle) {
    const s = skids[skidNext];
    skidNext = (skidNext + 1) % skids.length;
    s.active = true;
    s.x = x;
    s.y = y;
    s.angle = angle;
    s.life = 2.2;
  }

  function positions() {
    return [...cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
  }

  function rankOf(car) {
    return positions().indexOf(car) + 1;
  }

  /**
   * The AI: steer at a point ahead on the racing line, brake for tight corners, chase crates.
   * `hero` is the staged player autopilot (screenshots only): a skilled run that overtakes
   * where the road is wide enough. The rivals and the human player's van never use it.
   */
  function driveAI(car, dt, hero = false) {
    const look = 90 + car.speed * 0.45;
    const ahead = track.pointAt(car.s + look, { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 });
    let targetX = ahead.x;
    let targetY = ahead.y;
    const wob = Math.sin(state.elapsed * 0.9 + car.offset) * car.wobble * 14;
    const nx = Math.cos(ahead.heading + Math.PI / 2);
    const ny = Math.sin(ahead.heading + Math.PI / 2);
    targetX += nx * (car.offset + wob);
    targetY += ny * (car.offset + wob);
    // A crate just ahead is worth swerving for — but only one this van has not taken
    // yet, close by and roughly on its heading: chasing one around a bend cuts the
    // corner and drags the van off the road.
    const me = cars.indexOf(car);
    for (const crate of crates) {
      if (!crate.active || crate.taken[me] || car.crateCooldown > 0) continue;
      const dx = crate.x - car.x;
      const dy = crate.y - car.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 80 && dist > 10) {
        const along = Math.cos(car.angle) * dx + Math.sin(car.angle) * dy;
        const angleTo = Math.abs(angleDiff(Math.atan2(dy, dx), car.angle));
        if (along > 0 && angleTo < 0.35) {
          targetX = crate.x;
          targetY = crate.y;
        }
      }
    }
    // The corner ahead, for the target speed and (for the hero) the inside line.
    const corner = track.pointAt(car.s + 150, { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 });
    if (hero) {
      // Pass a slower van ahead, but only where the road is wide: aim a little to the
      // clear side of the road. A skilled run overtakes instead of sitting in the pack
      // the way the plain AI does; in the hairpin and the Back Alley there is no room
      // to pass, so it waits. Gentle on purpose: a hard swerve puts the van in the
      // barrier and the hairpin's legs are close enough to trap it there.
      let blockerLat = null;
      let blockerAlong = 90;
      for (const other of cars) {
        if (other.isPlayer) continue;
        const dx = other.x - car.x;
        const dy = other.y - car.y;
        const along = Math.cos(car.angle) * dx + Math.sin(car.angle) * dy;
        const lat = -Math.sin(car.angle) * dx + Math.cos(car.angle) * dy;
        if (along > 0 && along < blockerAlong && Math.abs(lat) < 26) {
          blockerLat = lat;
          blockerAlong = along;
        }
      }
      if (blockerLat !== null && ahead.half > 38) {
        const room = Math.max(0, ahead.half - 20 - Math.abs(car.offset + wob));
        if (room > 8) {
          const shift = (blockerLat >= 0 ? -1 : 1) * Math.min(ahead.half > 42 ? 22 : 14, room);
          targetX += nx * shift;
          targetY += ny * shift;
        }
      }
      // Inside line through a tight corner: the racing line is the centreline, but a
      // skilled run cuts to the inner edge of the hairpin, where the path is shortest.
      // The inside is the side the road bends toward, read from the heading change.
      if (corner.curve > 0.1) {
        const tmp = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
        const hA = track.pointAt(car.s + 100, tmp).heading;
        const hB = track.pointAt(car.s + 200, tmp).heading;
        const turn = angleDiff(hB, hA);
        const cnx = Math.cos(corner.heading + Math.PI / 2);
        const cny = Math.sin(corner.heading + Math.PI / 2);
        const amount = Math.min(20, Math.max(0, corner.half - 20));
        targetX += cnx * (turn > 0 ? -amount : amount);
        targetY += cny * (turn > 0 ? -amount : amount);
      }
    }
    const want = Math.atan2(targetY - car.y, targetX - car.x);
    const diff = angleDiff(want, car.angle);
    car.steer = clamp(diff * 2.4, -1, 1);
    // Target speed from the corner ahead: the hairpin and the esses want a real lift, a
    // bend a feather, and a straight wants everything the van has. The hero run carries
    // a touch more speed everywhere — the plain AI is cautious in the corners, a skilled
    // run is not.
    const targetSpeed = corner.curve > 0.15 ? (hero ? 122 : 110)
      : corner.curve > 0.055 ? (hero ? 160 : 150)
      : corner.curve > 0.03 ? (hero ? 240 : 230)
      : PLAYER.maxSpeed * car.skill * (hero ? 1.05 : 1);
    let speedTarget = targetSpeed;
    const player = cars[0];
    if (!car.isPlayer && player && !player.finished) {
      const gap = player.progress - car.progress;
      if (gap > 420) speedTarget *= 1.03;
      else if (gap < -420) speedTarget *= 0.97;
    }
    car.throttle = car.speed < speedTarget ? 1 : 0;
    car.brake = car.speed > speedTarget + 25;
  }

  function stepCar(car, dt, input) {
    if (car.finished) {
      car.throttle = 0.4;
      car.brake = false;
      car.steer *= 0.9;
    } else if (car.isPlayer) {
      car.steer = input.steer;
      car.throttle = input.throttle;
      car.brake = input.brake;
    } else {
      driveAI(car, dt);
    }
    const near = track.nearest(car.x, car.y, car.trackIndex);
    car.trackIndex = near.index;
    car.offTrack = near.distance > near.half;
    const maxSpeed = PLAYER.maxSpeed * (car.isPlayer ? 1 : car.skill)
      * (car.boost > 0 ? PLAYER.boostMax : 1)
      * (car.offTrack ? PLAYER.offTrackMax : 1);
    const accel = PLAYER.accel * (car.boost > 0 ? PLAYER.boostAccel : 1) * (car.offTrack ? PLAYER.offTrackAccel : 1);
    if (car.throttle > 0) car.speed += accel * dt;
    if (car.brake) car.speed -= PLAYER.brake * dt;
    if (car.throttle === 0 && !car.brake) car.speed -= car.speed * 0.55 * dt;
    if (car.speed < 0) car.speed = Math.max(car.speed, -PLAYER.reverseMax);
    car.speed = clamp(car.speed, -PLAYER.reverseMax, maxSpeed + 40);
    if (car.boost > 0) car.boost = Math.max(0, car.boost - dt);
    if (car.crateCooldown > 0) car.crateCooldown = Math.max(0, car.crateCooldown - dt);
    if (car.puddleCooldown > 0) car.puddleCooldown -= dt;

    // Steering bites harder the faster the car goes, then fades near the top speed.
    const speedFactor = clamp(Math.abs(car.speed) / 130, 0, 1);
    const dir = car.speed >= 0 ? 1 : -1;
    car.angle += car.steer * PLAYER.steerRate * speedFactor * dir * dt;

    // Arcade drift: the velocity chases the heading instead of snapping to it.
    const grip = car.offTrack ? PLAYER.offTrackGrip : PLAYER.grip;
    const vx = Math.cos(car.angle) * car.speed;
    const vy = Math.sin(car.angle) * car.speed;
    const blend = clamp(grip * dt, 0, 1);
    car.vx += (vx - car.vx) * blend;
    car.vy += (vy - car.vy) * blend;
    car.x += car.vx * dt;
    car.y += car.vy * dt;
    // Keep the vans inside the world.
    car.x = clamp(car.x, 16, FIELD.width - 16);
    car.y = clamp(car.y, 16, FIELD.height - 16);

    // The barrier: past the runoff, shove the car back toward the road and scrub speed.
    // The road's width varies (narrow in the alley and the hairpin), so the barrier follows
    // the local half-width rather than the old constant.
    const after = track.nearest(car.x, car.y, car.trackIndex);
    car.trackIndex = after.index;
    const edge = after.half + RUNOFF;
    if (after.distance > edge) {
      const p = track.points[after.index];
      const dx = p[0] - car.x;
      const dy = p[1] - car.y;
      const d = Math.hypot(dx, dy) || 1;
      car.x = p[0] - (dx / d) * (edge - 2);
      car.y = p[1] - (dy / d) * (edge - 2);
      car.vx *= 0.55;
      car.vy *= 0.55;
      car.speed *= 0.6;
    }

    // Skid marks when steering hard at speed, or when sliding off the road.
    const sliding = Math.abs(car.steer) > 0.75 && Math.abs(car.speed) > 170;
    car.skidTimer -= dt;
    if ((sliding || car.offTrack) && Math.abs(car.speed) > 120 && car.skidTimer <= 0) {
      const bx = car.x - Math.cos(car.angle) * 14;
      const by = car.y - Math.sin(car.angle) * 14;
      skidMark(bx, by, car.angle);
      car.skidTimer = 0.09;
      if (random() < 0.4) puff(bx, by, -car.vx * 0.08, -car.vy * 0.08, 0.5, 3, car.offTrack ? '#9a8a68' : '#cfc8b8', 0);
    }
    if (car.boost > 0) {
      const bx = car.x - Math.cos(car.angle) * 22;
      const by = car.y - Math.sin(car.angle) * 22;
      puff(bx, by, -Math.cos(car.angle) * 60, -Math.sin(car.angle) * 60, 0.35, 4, '#ffb02e', 1);
    }
  }

  function stepCollisions() {
    // Bumper cars, not a pile-up: separate overlapping vans and trade a little speed, but
    // only once per pair per short while, so a bunched pack does not grind to a halt.
    for (let i = 0; i < cars.length; i += 1) {
      for (let j = i + 1; j < cars.length; j += 1) {
        const a = cars[i];
        const b = cars[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const min = PLAYER.radius * 2 - 4;
        if (d > 0 && d < min) {
          const push = (min - d) / 2;
          const nx = dx / d;
          const ny = dy / d;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
          const key = i * 4 + j;
          if (state.elapsed - (bumpCooldown[key] ?? -99) > 0.4) {
            bumpCooldown[key] = state.elapsed;
            const aSpeed = a.speed;
            a.speed = a.speed * 0.96 + b.speed * 0.03;
            b.speed = b.speed * 0.96 + aSpeed * 0.03;
            if (a.isPlayer || b.isPlayer) return EVENT_BUMP;
          }
        }
      }
    }
    return 0;
  }

  function stepLaps(car, events, attract) {
    // Progress along the lap, unwrapped so it never jumps when the line is crossed.
    let ds = car.s - car.lastS;
    if (ds < -track.length / 2) ds += track.length;
    if (ds > track.length / 2) ds -= track.length;
    car.progress += ds;
    car.lastS = car.s;
    if (car.finished) return events;
    // Wrong way: the car is losing lap distance for a while.
    if (ds < -0.4) {
      car.wrongWayTimer += STEP;
      car.wrongWay = car.wrongWayTimer > 0.8;
    } else {
      car.wrongWayTimer = Math.max(0, car.wrongWayTimer - STEP * 2);
      car.wrongWay = false;
    }
    // Checkpoints, in order, then the start line closes the lap.
    const nextS = track.checkpointS(car.checkpoint);
    const prevProgress = car.progress - ds;
    const crossed = (mark) => {
      const before = prevProgress - Math.floor(prevProgress / track.length) * track.length;
      const after = car.progress - Math.floor(car.progress / track.length) * track.length;
      return before < mark && after >= mark;
    };
    if (car.checkpoint < CHECKPOINTS && crossed(nextS)) {
      car.checkpoint += 1;
      if (car.isPlayer) events |= EVENT_CHECKPOINT;
    }
    // The lap closes when the car wraps past the line with all checkpoints done.
    if (car.checkpoint >= CHECKPOINTS) {
      const wrappedBefore = Math.floor(prevProgress / track.length);
      const wrappedAfter = Math.floor(car.progress / track.length);
      if (wrappedAfter > wrappedBefore) {
        const lapTime = state.elapsed - car.lapStart;
        car.lapTimes.push(lapTime);
        if (!attract && (state.bestLap === null || lapTime < state.bestLap)) state.bestLap = lapTime;
        car.lap += 1;
        car.lapStart = state.elapsed;
        car.checkpoint = 0;
        if (attract) {
          // Attract mode never finishes: loop the lap counter back to 1.
          if (car.lap > LAPS) {
            car.lap = 1;
            car.progress -= track.length * LAPS;
          }
          return events;
        }
        if (car.isPlayer) {
          events |= EVENT_LAP;
          if (car.lap === LAPS) {
            state.message = 'FINAL LAP!';
            state.messageTimer = 2;
          }
        }
        if (car.lap > LAPS) {
          car.finished = true;
          car.finishTime = state.elapsed;
          if (car.isPlayer) {
            state.playerFinished = true;
            events |= EVENT_FINISH;
            const order = positions();
            state.winner = order[0];
            if (order[0].isPlayer) {
              state.message = 'YOU WIN THE DEPOT!';
              state.messageTimer = 4;
            }
          }
        }
      }
    }
    return events;
  }

  function stepPickups(car, events) {
    // A crate is personal: every van can take it once per cycle, so the leader cannot
    // sweep them all and the van behind never boosts. The crate stays on the road
    // until all four vans have taken it, then it respawns after six seconds.
    const me = cars.indexOf(car);
    for (const crate of crates) {
      if (!crate.active || crate.taken[me] || car.crateCooldown > 0) continue;
      const dx = crate.x - car.x;
      const dy = crate.y - car.y;
      if (dx * dx + dy * dy < 26 * 26) {
        crate.taken[me] = true;
        if (crate.taken.every(Boolean)) {
          crate.active = false;
          crate.timer = 6;
        }
        car.boost = PLAYER.boostSeconds;
        car.boostCount += 1;
        // One boost per van every few seconds: without a cooldown a van grabs
        // every crate it passes and spends the whole race at boost speed, which the
        // corners cannot take.
        car.crateCooldown = 4;
        if (car.isPlayer) events |= EVENT_BOOST;
        for (let i = 0; i < 10; i += 1) {
          puff(crate.x, crate.y, (random() - 0.5) * 160, (random() - 0.5) * 160, 0.6, 4, '#ffb02e', 1);
        }
      }
    }
    if (car.puddleCooldown <= 0) {
      for (const puddle of puddles) {
        const dx = puddle.x - car.x;
        const dy = puddle.y - car.y;
        if (dx * dx + dy * dy < 22 * 22) {
          car.speed *= 0.55;
          car.puddleCooldown = 1;
          if (car.isPlayer) events |= EVENT_PUDDLE;
          for (let i = 0; i < 8; i += 1) {
            puff(puddle.x, puddle.y, (random() - 0.5) * 200, (random() - 0.5) * 200, 0.5, 3, '#7fb8e8', 0);
          }
          break;
        }
      }
    }
    return events;
  }

  /**
   * One fixed step. `input` is the player's controls { steer, throttle, brake }; with
   * `attract` set the player van drives itself too (the title screen's backdrop).
   */
  function step(dt, input, attract) {
    let events = 0;
    if (state.messageTimer > 0) {
      state.messageTimer -= dt;
      if (state.messageTimer <= 0) state.message = '';
    }
    for (const crate of crates) {
      if (!crate.active) {
        crate.timer -= dt;
        if (crate.timer <= 0) {
          crate.active = true;
          crate.taken = [false, false, false, false];
        }
      }
    }
    for (const p of particles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
    }
    for (const s of skids) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) s.active = false;
    }

    if (!state.running) {
      // Countdown: the vans sit on the grid, engines revving.
      if (!attract) {
        state.countdown -= dt;
        if (state.countdown <= 0) {
          state.running = true;
          state.elapsed = 0;
          for (const car of cars) car.lapStart = 0;
          events |= EVENT_COUNTDOWN;
        }
      } else {
        // Attract mode: all four vans race on their own behind the title.
        state.elapsed += dt;
        for (const car of cars) {
          const near = track.nearest(car.x, car.y, car.trackIndex);
          car.trackIndex = near.index;
          car.s = near.s;
          stepCar(car, dt, input);
          events = stepLaps(car, events, true);
        }
      }
      return events;
    }

    state.elapsed += dt;
    for (const car of cars) {
      const near = track.nearest(car.x, car.y, car.trackIndex);
      car.trackIndex = near.index;
      car.s = near.s;
      stepCar(car, dt, input);
      events = stepLaps(car, events);
      events = stepPickups(car, events);
    }
    events |= stepCollisions();
    if (state.playerFinished && !state.finished) {
      // The player is home: the race is called once every van is in, or after three seconds
      // so a straggler cannot hold the results hostage.
      const allIn = cars.every((c) => c.finished);
      if (allIn || state.elapsed - cars[0].finishTime > 3) state.finished = true;
    }
    return events;
  }

  /**
   * The rival AI's steering, as an input, so a screenshot scene can drive the player van.
   * `hero` (screenshots only) drives it like a skilled run; live play never calls this.
   */
  function autodrive(car, hero = false) {
    driveAI(car, STEP, hero);
    return { steer: car.steer, throttle: car.throttle, brake: car.brake };
  }

  reset();
  return { state, reset, step, positions, rankOf, autodrive, CAR_LENGTH, CAR_WIDTH, angleDiff };
}
