// The downtown street circuit, rebuilt technical: no longer a rounded oval. The centreline is
// a Catmull-Rom spline through 23 control points, sampled into a dense polyline so the game
// can ask, for any van, how far along the lap it is and how far off the road it has run.
//
// Control points run clockwise: the wide Depot Straight along the bottom (the start/finish
// line sits on it), the fast Tower Turn sweeper climbing the right side, the Skyline Crest
// hilltop, the tight 180° Plaza Hairpin at the top right (the road doubles back on itself,
// approach and exit legs ~150 units apart), the top straight westbound, the quick Chicane S,
// the Esses down the left side, the narrow Back Alley between the towers, and back along
// the bottom to the line.
import { CHECKPOINTS, TRACK_HALF } from './config.js';

const CONTROL = [
  [850, 408],
  [1060, 402],
  [1150, 355],
  [1185, 275],
  [1180, 190],
  [1178, 132],
  [1152, 90],
  [1105, 70],
  [1058, 76],
  [1038, 112],
  [1038, 160],
  [1005, 188],
  [880, 192],
  [798, 177],
  [712, 192],
  [642, 177],
  [565, 230],
  [580, 280],
  [545, 300],
  [495, 320],
  [470, 345],
  [472, 377],
  [498, 401],
  [530, 410],
  [700, 409],
];

/**
 * Elevation of the road, in 3D metres, by lap fraction: flat on the start straight, a climb
 * up the sweeper to the Skyline Crest, a descent through the hairpin, a small bump through the
 * chicane, a rolling rise through the esses, flat through the alley. Cosine interpolation
 * between the control points, so the profile is smooth and the vans never see a kink.
 */
const ELEVATION = [
  [0.0, 0], [0.1, 0], [0.16, 1.4], [0.22, 3.4], [0.27, 4.2], [0.32, 3.4],
  [0.38, 1.4], [0.44, 0.2], [0.52, 0], [0.58, 0.9], [0.64, 0], [0.72, 1.3],
  [0.78, 0], [1.0, 0],
];

/**
 * Half the road's width, in playfield units, by lap fraction: wide on the straights, pinched
 * in the hairpin and the chicane, narrowest in the Back Alley. Same smooth interpolation.
 */
const WIDTH = [
  [0.0, 44], [0.12, 44], [0.18, 42], [0.26, 40], [0.33, 32], [0.39, 30],
  [0.45, 34], [0.52, 40], [0.58, 34], [0.64, 34], [0.7, 36], [0.76, 36],
  [0.79, 27], [0.83, 26], [0.87, 36], [0.93, 44], [1.0, 44],
];

/** Smooth (cosine) interpolation of a [[fraction, value], ...] profile at lap fraction `f`. */
function profileAt(profile, f) {
  let wrapped = f % 1;
  if (wrapped < 0) wrapped += 1;
  for (let i = 0; i < profile.length - 1; i += 1) {
    const [f0, v0] = profile[i];
    const [f1, v1] = profile[i + 1];
    if (wrapped >= f0 && wrapped <= f1) {
      const t = f1 === f0 ? 0 : (wrapped - f0) / (f1 - f0);
      const smooth = 0.5 - 0.5 * Math.cos(Math.PI * t);
      return v0 + (v1 - v0) * smooth;
    }
  }
  return profile[profile.length - 1][1];
}

/** Samples per spline segment: 640 points around the loop. */
const SAMPLES_PER_SEGMENT = 40;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

function buildPoints() {
  const points = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i += 1) {
    const p0 = CONTROL[(i - 1 + n) % n];
    const p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n];
    const p3 = CONTROL[(i + 2) % n];
    for (let j = 0; j < SAMPLES_PER_SEGMENT; j += 1) {
      points.push(catmullRom(p0, p1, p2, p3, j / SAMPLES_PER_SEGMENT));
    }
  }
  return points;
}

/**
 * The track: the sampled centreline, the distance along the lap of each sample, the total lap
 * length, and the helpers the world and the renderer use. `nearest(x, y, hint)` searches a window
 * around the caller's last index, so it stays cheap at 60 steps a second.
 */
export function createTrack() {
  const points = buildPoints();
  const count = points.length;
  const dist = new Float64Array(count + 1);
  for (let i = 0; i < count; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % count];
    dist[i + 1] = dist[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const length = dist[count];
  // Curvature at each sample, smoothed, so the AI and the curbs know where the corners are.
  const curve = new Float64Array(count);
  for (let i = 0; i < count; i += 1) {
    const a = points[(i - 4 + count) % count];
    const b = points[i];
    const c = points[(i + 4) % count];
    const angA = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const angB = Math.atan2(c[1] - b[1], c[0] - b[0]);
    let d = angB - angA;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    curve[i] = Math.abs(d);
  }

  /** Distance along the lap (0..length) of the sample `index`. */
  function sOf(index) {
    return dist[((index % count) + count) % count];
  }

  /** Height of the road surface, in 3D metres, at distance `s` along the lap. */
  function elevationAt(s) {
    return profileAt(ELEVATION, s / length);
  }

  /** Half the road's width, in playfield units, at distance `s` along the lap. */
  function halfWidthAt(s) {
    return profileAt(WIDTH, s / length);
  }

  /** The centreline point at distance `s` along the lap, plus its heading. */
  function pointAt(s, out) {
    let wrapped = s % length;
    if (wrapped < 0) wrapped += length;
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (dist[mid] <= wrapped) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(0, lo - 1);
    const j = (i + 1) % count;
    const segLen = dist[i + 1] - dist[i];
    const t = segLen > 0 ? (wrapped - dist[i]) / segLen : 0;
    const a = points[i];
    const b = points[j];
    out.x = a[0] + (b[0] - a[0]) * t;
    out.y = a[1] + (b[1] - a[1]) * t;
    out.heading = Math.atan2(b[1] - a[1], b[0] - a[0]);
    out.index = i;
    out.s = wrapped;
    out.curve = curve[i];
    out.elev = elevationAt(wrapped);
    out.half = halfWidthAt(wrapped);
    return out;
  }

  /**
   * The nearest centreline sample to (x, y). `hint` is the index found last step: the search
   * walks a window around it, which is exact while a car moves less than the window per step.
   */
  function nearest(x, y, hint) {
    const window = 48;
    let best = hint;
    let bestD = Infinity;
    for (let k = -window; k <= window; k += 1) {
      const i = ((hint + k) % count + count) % count;
      const p = points[i];
      const dx = p[0] - x;
      const dy = p[1] - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    // If the window found nothing close, the car has teleported: fall back to a full scan.
    if (bestD > TRACK_HALF * TRACK_HALF * 9) {
      for (let i = 0; i < count; i += 1) {
        const p = points[i];
        const dx = p[0] - x;
        const dy = p[1] - y;
        const d = dx * dx + dy * dy;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
    }
    return { index: best, distance: Math.sqrt(bestD), s: sOf(best), curve: curve[best], elev: elevationAt(sOf(best)), half: halfWidthAt(sOf(best)) };
  }

  /**
   * The nearest centreline sample to (x, y), by a full scan: exact anywhere on the field,
   * for one-off placements (buildings, trees, people) where no last index exists to hint from.
   */
  function nearestFull(x, y) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < count; i += 1) {
      const p = points[i];
      const dx = p[0] - x;
      const dy = p[1] - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return { index: best, distance: Math.sqrt(bestD), s: sOf(best), curve: curve[best], elev: elevationAt(sOf(best)), half: halfWidthAt(sOf(best)) };
  }
  function inside(x, y) {
    let c = false;
    for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
      const xi = points[i][0];
      const yi = points[i][1];
      const xj = points[j][0];
      const yj = points[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }

  /** Distance along the lap of checkpoint `k` (0..CHECKPOINTS-1): seven gates spread over the
   *  lap, the last one just before the start line, which closes the lap itself. */
  function checkpointS(k) {
    return (length * (k + 1)) / (CHECKPOINTS + 1);
  }

  return { points, count, length, curve, sOf, pointAt, nearest, nearestFull, inside, checkpointS, elevationAt, halfWidthAt };
}
