// Every tuning number and colour for Dawn City Rush (Three.js), in one place. The race
// simulation still runs on the proven 2D playfield (1280x480 logical units: the track spline,
// checkpoints, AI and lap logic), and the 3D renderer maps that plane onto the ground:
// world x = (x - 640) * SCALE, world z = (y - 240) * SCALE, y is up. So no rule below
// depends on the screen size, and the chase camera keeps the track readable in one shot.
export const FIELD = { width: 1280, height: 480 };

/** Metres per 2D playfield unit. A van (38 units long) is ~5.7 m; the street circuit is ~190 m long. */
export const SCALE = 0.15;

/** The simulation's fixed step, in seconds: 60 updates a second whatever the display's rate. */
export const STEP = 1 / 60;

/** Laps in one race. */
export const LAPS = 3;

/** Half the road's width, in playfield units. */
export const TRACK_HALF = 44;

/** How far past the road's edge a car may run before the barrier pushes it back. */
export const RUNOFF = 26;

/** Playfield units per second shown as one km/h on the speedometer. */
export const KMH = 0.55;

/** Chase camera: distance behind the van, height above the ground, look-ahead. */
export const CAMERA = { distance: 28, height: 17, lookAhead: 24, fov: 55 };

export const PLAYER = {
  accel: 380,
  brake: 760,
  reverseAccel: 260,
  maxSpeed: 302,
  reverseMax: 120,
  /** Radians per second of steering at full speed. */
  steerRate: 2.9,
  /** How quickly the car's velocity lines up with where it points (drift feel). */
  grip: 7.5,
  offTrackGrip: 3.2,
  offTrackMax: 0.55,
  offTrackAccel: 0.45,
  boostMax: 1.45,
  boostAccel: 1.8,
  boostSeconds: 2.5,
  radius: 17,
  invulnerable: 0,
};

/** Rival vans: name, colour, load, skill (1.0 = as fast as the player). */
export const RIVALS = [
  { name: 'SITI', color: '#e5484d', dark: '#8f1d20', load: 'standard', skill: 0.99, offset: -16, wobble: 0.05 },
  { name: 'BUDI', color: '#2f7fe0', dark: '#17457e', load: 'fragile', skill: 0.95, offset: 14, wobble: 0.09 },
  { name: 'AGUS', color: '#f2b705', dark: '#8a6500', load: 'sameday', skill: 0.91, offset: 2, wobble: 0.13 },
];

export const DRIVER = { name: 'UDIN', color: '#2fae5f', dark: '#145c30', load: 'express' };

/** Checkpoints around the loop: 9 gates, in order, that a lap must pass through; the start
 *  line itself is the 10th gate, closing the lap. */
export const CHECKPOINTS = 9;

/** Boost crates: where on the loop they sit (fraction of lap), and which side of the road. */
export const CRATES = [
  { at: 0.08, side: -18 },
  { at: 0.24, side: 18 },
  { at: 0.38, side: -18 },
  { at: 0.52, side: 18 },
  { at: 0.68, side: -18 },
  { at: 0.86, side: 18 },
  // Second crates on the opposite side of the road at the three technical sections: with
  // a single crate per section the leader sweeps every one and the other three vans
  // never boost at all. A pair leaves one for the van behind.
  { at: 0.24, side: -18 },
  { at: 0.38, side: 18 },
  { at: 0.68, side: 18 },
];

/** Puddles: slick spots on the road that slow a car that drives through. */
export const PUDDLES = [
  { at: 0.16, side: 10 },
  { at: 0.45, side: -12 },
  { at: 0.6, side: 12 },
  { at: 0.93, side: -10 },
];

/** Corner names, on 3D sign boards at each corner's approach (fraction of the lap). */
export const CORNERS = [
  { name: 'TOWER TURN', at: 0.17 },
  { name: 'SKYLINE CREST', at: 0.27 },
  { name: 'PLAZA HAIRPIN', at: 0.36 },
  { name: 'CHICANE', at: 0.6 },
  { name: 'PARK BEND', at: 0.72 },
  { name: 'BACK ALLEY', at: 0.79 },
  { name: 'DEPOT STRAIGHT', at: 0.94 },
];

export const PALETTE = {
  grass: '#6f9a4e',
  grassDark: '#5d8a42',
  asphalt: '#17171b',
  curbRed: '#d8443c',
  curbWhite: '#f2ede2',
  centreLine: '#e8d44d',
  cityGround: '#8f8f96',
  sidewalk: '#a9a9ae',
  buildingRoof: '#4a4f5c',
  facadeBlue: '#3d4a63',
  facadeBrown: '#5d4a3a',
  facadeSlate: '#46525e',  tree: '#2e7d32',
  treeDark: '#1f5c24',
  water: '#4d8fd1',
  panel: 'rgba(16, 18, 24, 0.82)',
  panelEdge: 'rgba(255, 255, 255, 0.16)',
  text: '#f7f2e6',
  muted: '#c9c2b2',
  accent: '#ffb02e',
  dawnTop: '#5a4a8a',
  dawnMid: '#ff9d5c',
  dawnLow: '#ffd9a0',
};

export const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where the best total time is kept between visits (this browser only). */
export const BEST_KEY = 'dawn-city-rush.best';
