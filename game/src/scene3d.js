// The 3D world: a Three.js scene built from the 2D race simulation. The simulation still
// runs on the 1280x480 playfield (track spline, physics, AI, laps); this file maps that
// plane onto the ground (world x = (x - 640) * SCALE, world z = (y - 240) * SCALE, y up),
// builds the low-poly downtown in code, and drives a high chase camera so the track's shape
// and the next corner stay readable in one screenshot. A 2D minimap in the HUD carries the
// whole track as well.
import * as THREE from 'three';
import { CAMERA, CORNERS, CRATES, FIELD, PALETTE, PUDDLES, SCALE, TRACK_HALF } from './config.js';
import { createRandom } from './random.js';
import {
  asphaltTexture, billboardTexture, checkerTexture, crateTexture, crosswalkTexture, curbTexture,
  dashTexture, groundTexture, nameSprite, pavementTexture, signTexture,
  skyTexture, storefrontTexture, windowsTexture,
} from './textures.js';

export const SCREEN_TITLE = 'title';
export const SCREEN_COUNTDOWN = 'countdown';
export const SCREEN_PLAY = 'play';
export const SCREEN_PAUSED = 'paused';
export const SCREEN_OVER = 'over';

const LOAD_COLORS = {
  express: ['#3fae5a', '#ff7a1a', '#e5484d', '#f2b705'],
  standard: ['#b8d4e8', '#7fb8e8', '#e8eef2', '#5a8ab0'],
  fragile: ['#ff7a1a', '#f2b705', '#e5484d', '#7fbf3f'],
  sameday: ['#ff7fb0', '#b07fe8', '#f2b705', '#ff5a5a'],
};

function toX(x) {
  return (x - FIELD.width / 2) * SCALE;
}

function toZ(y) {
  return (y - FIELD.height / 2) * SCALE;
}

function headingRotY(angle) {
  return -angle;
}

/**
 * A ribbon along the centreline: `offsetFn` and `widthFn` give the lateral offset and the
 * width in playfield units at each sample, so the road can narrow in the alley and the
 * hairpin; the ribbon follows the road's elevation, `y` above the surface at each sample.
 */
function ribbonGeometry(track, offsetFn, widthFn, y, uScale) {
  const n = track.count;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices = [];
  const probe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  for (let i = 0; i < n; i += 1) {
    const p = track.points[i];
    const q = track.points[(i + 1) % n];
    const r = track.points[(i - 1 + n) % n];
    let tx = q[0] - r[0];
    let ty = q[1] - r[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    const nx = -ty;
    const ny = tx;
    const offset = offsetFn(i);
    const cx = p[0] + nx * offset;
    const cy = p[1] + ny * offset;
    const hw = widthFn(i) / 2;
    const elev = track.elevationAt(track.sOf(i));
    track.pointAt(track.sOf(i), probe);
    const u = probe.s / uScale;
    positions.set([toX(cx + nx * hw), y + elev, toZ(cy + ny * hw)], i * 6);
    positions.set([toX(cx - nx * hw), y + elev, toZ(cy - ny * hw)], i * 6 + 3);
    uvs.set([u, 1], i * 4);
    uvs.set([u, 0], i * 4 + 2);
    const a = i * 2;
    const b = (i + 1) % n * 2;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * A vertical skirt under one edge of the road, from the ribbon's edge down to the flat
 * ground: where the road climbs the Dawn Crest it sits on an embankment, not thin air.
 */
function skirtGeometry(track, side) {
  const n = track.count;
  const positions = new Float32Array(n * 2 * 3);
  const indices = [];
  for (let i = 0; i < n; i += 1) {
    const p = track.points[i];
    const q = track.points[(i + 1) % n];
    const r = track.points[(i - 1 + n) % n];
    let tx = q[0] - r[0];
    let ty = q[1] - r[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    const nx = -ty;
    const ny = tx;
    const half = track.halfWidthAt(track.sOf(i));
    const ex = p[0] + nx * side * (half + 0.2);
    const ey = p[1] + ny * side * (half + 0.2);
    const elev = track.elevationAt(track.sOf(i));
    positions.set([toX(ex), elev + 0.04, toZ(ey)], i * 6);
    positions.set([toX(ex), -0.1, toZ(ey)], i * 6 + 3);
    const a = i * 2;
    const b = (i + 1) % n * 2;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function box(w, h, d, material, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function makeVan(def, isPlayer) {
  const group = new THREE.Group();
  // Yaw first, then pitch: the van leans into the Skyline Crest's slopes instead of
  // staying level while the road rises under it.
  group.rotation.order = 'YXZ';
  const paint = new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.45, metalness: 0.25 });
  const dark = new THREE.MeshStandardMaterial({ color: def.dark, roughness: 0.6, metalness: 0.2 });
  const glass = new THREE.MeshStandardMaterial({ color: '#20242e', roughness: 0.15, metalness: 0.7 });
  const tyre = new THREE.MeshStandardMaterial({ color: '#1a1a1e', roughness: 0.9 });
  const hub = new THREE.MeshStandardMaterial({ color: '#9aa0a8', roughness: 0.35, metalness: 0.7 });

  group.add(box(5.4, 0.7, 2.5, paint, 0, 0.85, 0)); // chassis
  group.add(box(1.9, 1.25, 2.3, paint, 1.75, 1.75, 0)); // cab
  group.add(box(0.12, 0.85, 2.1, glass, 2.72, 1.8, 0)); // windshield
  group.add(box(2.9, 0.15, 2.4, dark, -1.15, 1.25, 0)); // bed floor
  group.add(box(0.15, 0.7, 2.4, dark, -2.6, 1.6, 0)); // bed rear wall
  group.add(box(2.9, 0.7, 0.15, dark, -1.15, 1.6, 1.18)); // bed side
  group.add(box(2.9, 0.7, 0.15, dark, -1.15, 1.6, -1.18)); // bed side
  const loadColors = LOAD_COLORS[def.load] ?? LOAD_COLORS.express;
  const loadMat = loadColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7 }));
  let k = 0;
  for (const lx of [-2.2, -1.15, -0.1]) {
    for (const lz of [-0.6, 0.6]) {
      group.add(box(0.85, 0.55, 0.7, loadMat[k % loadMat.length], lx, 1.62, lz));
      k += 1;
    }
  }
  const wheels = [];
  for (const wx of [-1.85, 1.85]) {
    for (const wz of [-1.28, 1.28]) {
      const spin = new THREE.Group();
      spin.position.set(wx, 0.62, wz);
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.42, 18), tyre);
      wheel.rotation.x = Math.PI / 2;
      wheel.castShadow = true;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.44, 12), hub);
      cap.rotation.x = Math.PI / 2;
      spin.add(wheel, cap);
      group.add(spin);
      wheels.push(spin);
    }
  }
  const headMat = new THREE.MeshStandardMaterial({ color: '#fff8d0', emissive: '#fff2b0', emissiveIntensity: 1.4 });
  group.add(box(0.1, 0.25, 0.4, headMat, 2.76, 0.95, 0.8));
  group.add(box(0.1, 0.25, 0.4, headMat, 2.76, 0.95, -0.8));
  const tailMat = new THREE.MeshStandardMaterial({ color: '#a01818', emissive: '#e5484d', emissiveIntensity: 0.9 });
  group.add(box(0.1, 0.2, 0.35, tailMat, -2.72, 0.95, 0.85));
  group.add(box(0.1, 0.2, 0.35, tailMat, -2.72, 0.95, -0.85));
  const label = nameSprite(isPlayer ? 'YOU' : def.name, isPlayer ? '#ffd94d' : '#ffffff');
  label.position.set(0, 3.5, 0);
  group.add(label);
  let marker = null;
  let flames = null;
  if (isPlayer) {
    marker = new THREE.Mesh(
      new THREE.ConeGeometry(0.55, 1.0, 4),
      new THREE.MeshBasicMaterial({ color: '#ffd94d' }),
    );
    marker.rotation.x = Math.PI;
    marker.position.set(0, 4.6, 0);
    group.add(marker);
    // Boost flames at the exhausts: only visible while boosting, so the boost shot reads.
    flames = [];
    const flameMat = new THREE.MeshBasicMaterial({ color: '#ff8c1a', transparent: true, opacity: 0.9 });
    const flameMat2 = new THREE.MeshBasicMaterial({ color: '#ffe14d', transparent: true, opacity: 0.95 });
    for (const [fz, mat] of [[-0.85, flameMat], [0.85, flameMat2]]) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.2, 8), mat);
      flame.rotation.z = Math.PI / 2 + 0.45;
      flame.position.set(-3.3, 0.75, fz);
      flame.visible = false;
      group.add(flame);
      flames.push(flame);
    }
  }
  return { group, wheels, marker, flames };
}

export function createScene3D(canvas, random, world) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xf7c489, 150, 380);
  const camera = new THREE.PerspectiveCamera(CAMERA.fov, 1280 / 480, 0.1, 900);

  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(380, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false }),
  );
  scene.add(sky);

  const hemi = new THREE.HemisphereLight(0xffd9b0, 0x55663f, 0.85);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffb36b, 1.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -75;
  sun.shadow.camera.right = 75;
  sun.shadow.camera.top = 75;
  sun.shadow.camera.bottom = -75;
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 300;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  scene.add(sun.target);

  const track = world.state.track;

  // Ground: concrete pavement far out, the downtown blocks inside the ring road, painted
  // in the same playfield coordinates the road ribbon uses, so the two line up exactly.
  const outer = new THREE.Mesh(
    new THREE.PlaneGeometry(600, 600),
    new THREE.MeshStandardMaterial({ map: pavementTexture(), roughness: 1 }),
  );
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.05;
  outer.receiveShadow = true;
  scene.add(outer);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(FIELD.width * SCALE, FIELD.height * SCALE),
    new THREE.MeshStandardMaterial({ map: groundTexture(track), roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // The road: asphalt ribbon (narrow in the alley and the hairpin, wide on the straights),
  // red/white curbs, dashed centre line, checkered start line, and an embankment skirt
  // under each edge so the climbing road never floats.
  const halfAt = (i) => track.halfWidthAt(track.sOf(i));
  const asphalt = new THREE.Mesh(
    ribbonGeometry(track, () => 0, (i) => halfAt(i) * 2, 0.05, 12),
    new THREE.MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.95 }),
  );
  asphalt.receiveShadow = true;
  scene.add(asphalt);
  for (const side of [-1, 1]) {
    const curb = new THREE.Mesh(
      ribbonGeometry(track, (i) => side * (halfAt(i) + 1.5), () => 3, 0.06, 2.4),
      new THREE.MeshStandardMaterial({ map: curbTexture(), roughness: 0.9 }),
    );
    curb.receiveShadow = true;
    scene.add(curb);
    const skirt = new THREE.Mesh(
      skirtGeometry(track, side),
      new THREE.MeshStandardMaterial({ color: '#2e2c33', roughness: 1 }),
    );
    scene.add(skirt);
  }
  const dashes = new THREE.Mesh(
    ribbonGeometry(track, () => 0, () => 4, 0.08, 9),
    new THREE.MeshBasicMaterial({ map: dashTexture(), transparent: true, alphaTest: 0.1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
  );
  scene.add(dashes);
  // Solid white edge lines just inside both curbs, so the black asphalt reads as a road.
  const edgeMat = new THREE.MeshBasicMaterial({ color: '#f2ede2', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  for (const side of [-1, 1]) {
    const edge = new THREE.Mesh(
      ribbonGeometry(track, (i) => side * (halfAt(i) - 1.5), () => 1.4, 0.085, 12),
      edgeMat,
    );
    scene.add(edge);
  }
  const startProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  track.pointAt(0, startProbe);
  const startLine = new THREE.Mesh(
    new THREE.BoxGeometry(TRACK_HALF * 2 * SCALE, 0.06, 1.4),
    new THREE.MeshStandardMaterial({ map: checkerTexture(8), roughness: 0.8 }),
  );
  startLine.position.set(toX(startProbe.x), 0.09, toZ(startProbe.y));
  startLine.rotation.y = headingRotY(startProbe.heading) - Math.PI / 2;
  startLine.receiveShadow = true;
  scene.add(startLine);

  // Start/finish gantry over the depot gate.
  const gantry = new THREE.Group();
  const poleMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.5, metalness: 0.5 });
  const poleGeo = new THREE.CylinderGeometry(0.28, 0.34, 6.4, 10);
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(0, 3.2, side * (TRACK_HALF + 4) * SCALE);
    pole.castShadow = true;
    gantry.add(pole);
  }
  const beam = new THREE.Mesh(
    new THREE.BoxGeometry(1.1, 1.5, (TRACK_HALF + 4) * 2 * SCALE),
    new THREE.MeshStandardMaterial({ map: checkerTexture(16), roughness: 0.7 }),
  );
  beam.position.set(0, 6.2, 0);
  beam.castShadow = true;
  gantry.add(beam);
  const gateSign = new THREE.Mesh(
    new THREE.PlaneGeometry(13, 2.4),
    new THREE.MeshStandardMaterial({ map: signTexture('FINISH \u2022 DEPOT GATE'), roughness: 0.7 }),
  );
  gateSign.position.set(-0.65, 4.6, 0);
  gateSign.rotation.y = -Math.PI / 2;
  gantry.add(gateSign);
  gantry.position.set(toX(startProbe.x), 0, toZ(startProbe.y));
  gantry.rotation.y = headingRotY(startProbe.heading);
  scene.add(gantry);

  // Corner sign boards, facing the road.
  const signProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  for (const corner of CORNERS) {
    track.pointAt(corner.at * track.length, signProbe);
    const nx = Math.cos(signProbe.heading + Math.PI / 2);
    const ny = Math.sin(signProbe.heading + Math.PI / 2);
    let side = 1;
    if (track.inside(signProbe.x + nx * 24, signProbe.y + ny * 24)) side = -1;
    const bx = signProbe.x + nx * side * (TRACK_HALF + 12);
    const by = signProbe.y + ny * side * (TRACK_HALF + 12);
    const board = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: '#3a3f4a', roughness: 0.7 });
    for (const px of [-2.4, 2.4]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 2.6, 8), postMat);
      post.position.set(px, 1.3, 0);
      post.castShadow = true;
      board.add(post);
    }
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(7, 1.75),
      new THREE.MeshStandardMaterial({ map: signTexture(corner.name), roughness: 0.7 }),
    );
    face.position.set(0, 3.1, 0);
    board.add(face);
    board.position.set(toX(bx), signProbe.elev, toZ(by));
    board.lookAt(toX(signProbe.x), 2.4 + signProbe.elev, toZ(signProbe.y));
    scene.add(board);
  }

  // Sidewalks: pale concrete ribbons hugging both curbs, following the road's elevation.
  const sidewalkMat = new THREE.MeshStandardMaterial({ color: PALETTE.sidewalk, roughness: 1 });
  for (const side of [-1, 1]) {
    const walk = new THREE.Mesh(
      ribbonGeometry(track, (i) => side * (halfAt(i) + 6), () => 6, 0.055, 12),
      sidewalkMat,
    );
    walk.receiveShadow = true;
    scene.add(walk);
  }

  // Zebra crossings over the road at three spots: white stripes across the asphalt.
  const zebraProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  const zebraMat = new THREE.MeshBasicMaterial({ map: crosswalkTexture(), transparent: true, alphaTest: 0.1 });
  for (const at of [0.02, 0.5, 0.9]) {
    track.pointAt(at * track.length, zebraProbe);
    const zw = track.halfWidthAt(at * track.length) * 2 * SCALE;
    const zebraGroup = new THREE.Group();
    const zebra = new THREE.Mesh(new THREE.PlaneGeometry(3.4, zw), zebraMat);
    zebra.rotation.x = -Math.PI / 2;
    zebraGroup.add(zebra);
    zebraGroup.position.set(toX(zebraProbe.x), zebraProbe.elev + 0.09, toZ(zebraProbe.y));
    zebraGroup.rotation.y = headingRotY(zebraProbe.heading);
    scene.add(zebraGroup);
  }

  // The start/finish straight is where the chase camera sits for the countdown shot:
  // keep the whole start area clear of buildings and trees, or a foreground roof hides
  // the road and the vans behind it (the green-circled building in shot 1).
  const START_X = 850;
  const START_Y = 408;
  const START_CLEAR = 260;
  function nearStart(bx, by) {
    return Math.hypot(bx - START_X, by - START_Y) < START_CLEAR;
  }
  /**
   * The whole approach to the line, not just the line itself: the countdown camera
   * sits ~330 units west of the start point (behind the grid), so a building north
   * of the Depot Straight anywhere along it looms in the foreground and hides the
   * road. Keep a 220-unit capsule around the straight clear of buildings and trees.
   */
  function nearStartStraight(bx, by) {
    const ax = 440, ay = 408, cx = 900, cy = 408;
    const dx = cx - ax, dy = cy - ay;
    const len2 = dx * dx + dy * dy;
    let t = ((bx - ax) * dx + (by - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(bx - (ax + t * dx), by - (ay + t * dy)) < 220;
  }

  // Downtown: three building types, so the city never reads as one slab repeated.
  // Office towers are blue glass with a stepped crown; apartments are brick, concrete
  // or cream with framed windows and balcony rails; shophouses get a lit shopfront
  // base. Every roof has a parapet rim plus AC units, a water tank, an antenna or a
  // hut, so no roofline is a bare slab. Facades are mid-tone, never near-black: the
  // old dark bases + dot windows read as black monoliths under the dawn light.
  const FACADE = {
    office: ['#4a6a8a', '#3a5a7a', '#5a7a9a'],
    apartment: ['#8d5f47', '#9a9da3', '#b3a284', '#7a5a48'],
    shophouse: ['#9a9da3', '#b3a284', '#8d5f47'],
  };
  const SHOP_ACCENTS = ['#d8443c', '#2f7fe0', '#2fae5f', '#e8a13c'];
  const roofMat = new THREE.MeshStandardMaterial({ color: PALETTE.buildingRoof, roughness: 0.95 });
  const darkMat = new THREE.MeshStandardMaterial({ color: '#20242e', roughness: 1 });
  const metalMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.5, metalness: 0.5 });
  const acMat = new THREE.MeshStandardMaterial({ color: '#8a8f98', roughness: 0.9 });
  const tankMat = new THREE.MeshStandardMaterial({ color: '#7a6a55', roughness: 0.9 });
  let buildingBase = 0;
  function facadeMaterialFor(base, kind, w, h) {
    const tex = windowsTexture(base, kind);
    // One storey per tile: a window is ~1 m wide and ~1.9 m tall in the world.
    tex.repeat.set(Math.max(1, Math.round(w / 18)), Math.max(1, Math.round(h / 3.2)));
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 });
  }
  /**
   * One building at playfield (bx, by): `w`/`d` in playfield units, `h` in metres,
   * `rotY` optional (alley buildings line up with the road), `type` picks the model
   * (office / apartment / shophouse). `detail` false skips parapet and roof props:
   * the far outer blocks only need a silhouette.
   */
  function addBuilding(bx, by, w, d, h, rotY = 0, type = 'apartment', detail = true) {
    const group = new THREE.Group();
    const kind = type === 'office' ? 'glass' : 'apartment';
    const bases = FACADE[type] ?? FACADE.apartment;
    const base = bases[buildingBase % bases.length];
    const side = facadeMaterialFor(base, kind, w, h);
    const main = new THREE.Mesh(
      new THREE.BoxGeometry(w * SCALE, h, d * SCALE),
      [side, side, roofMat, darkMat, side, side],
    );
    main.position.y = h / 2;
    main.castShadow = true;
    main.receiveShadow = true;
    group.add(main);
    // Ground floor: a shopfront / glass lobby base, slightly proud of the facade, so
    // the foot of every building reads as entrances and shops, not a blank wall.
    if (type === 'shophouse' || type === 'office') {
      const shopTex = storefrontTexture(SHOP_ACCENTS[buildingBase % SHOP_ACCENTS.length]);
      shopTex.repeat.set(Math.max(1, Math.round(w / 18)), 1);
      const shopMat = new THREE.MeshStandardMaterial({ map: shopTex, roughness: 0.8 });
      const shop = new THREE.Mesh(
        new THREE.BoxGeometry(w * SCALE + 0.5, 3.2, d * SCALE + 0.5),
        [shopMat, shopMat, darkMat, darkMat, shopMat, shopMat],
      );
      shop.position.y = 1.6;
      shop.castShadow = true;
      shop.receiveShadow = true;
      group.add(shop);
    }
    // Stepped roof: tall towers get a smaller crown box instead of a flat slab.
    if (h >= 18) {
      const crownH = Math.max(1.5, h * 0.12);
      const crown = new THREE.Mesh(
        new THREE.BoxGeometry(w * SCALE * 0.55, crownH, d * SCALE * 0.55),
        [side, side, roofMat, darkMat, side, side],
      );
      crown.position.y = h + crownH / 2;
      crown.castShadow = true;
      group.add(crown);
    }
    if (detail) {
      // Parapet rim around the roof edge.
      const pw = w * SCALE;
      const pd = d * SCALE;
      for (const [bw, bh, bd, px, py, pz] of [
        [pw + 0.3, 0.7, 0.35, 0, h + 0.35, pd / 2],
        [pw + 0.3, 0.7, 0.35, 0, h + 0.35, -pd / 2],
        [0.35, 0.7, pd + 0.3, pw / 2, h + 0.35, 0],
        [0.35, 0.7, pd + 0.3, -pw / 2, h + 0.35, 0],
      ]) {
        group.add(box(bw, bh, bd, roofMat, px, py, pz));
      }
      // Rooftop clutter: AC units, a water tank, an antenna, or a small hut.
      const propCount = 1 + (random() < 0.5 ? 1 : 0);
      for (let p = 0; p < propCount; p += 1) {
        const px = (random() - 0.5) * Math.max(0.5, pw - 3);
        const pz = (random() - 0.5) * Math.max(0.5, pd - 3);
        const roll = random();
        if (roll < 0.35) {
          group.add(box(1.6, 0.9, 1.6, acMat, px, h + 0.45, pz));
        } else if (roll < 0.6) {
          const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 2.4, 12), tankMat);
          tank.position.set(px, h + 1.2, pz);
          tank.castShadow = true;
          group.add(tank);
          const cone = new THREE.Mesh(new THREE.ConeGeometry(1.05, 0.8, 12), roofMat);
          cone.position.set(px, h + 2.8, pz);
          group.add(cone);
        } else if (roll < 0.8) {
          const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, 5, 6), metalMat);
          mast.position.set(px, h + 2.5, pz);
          group.add(mast);
          const tip = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: '#e5484d' }));
          tip.position.set(px, h + 5, pz);
          group.add(tip);
        } else {
          group.add(box(1.8, 1.0, 1.8, roofMat, px, h + 0.5, pz));
        }
      }
    }
    group.position.set(toX(bx), 0, toZ(by));
    group.rotation.y = rotY;
    scene.add(group);
    buildingBase += 1;
  }
  // Low-rise blocks inside the ring: shops and offices, low enough that the far road
  // stays visible over them from the high chase camera. Not on the road, not in the park.
  for (const rowY of [150, 230, 310]) {
    for (let gx = 280; gx <= 1000; gx += 120) {
      const bx = gx + (random() - 0.5) * 40;
      const by = rowY + (random() - 0.5) * 24;
      if (bx > 550 && bx < 750 && by > 190 && by < 300) continue; // the park
      if (nearStartStraight(bx, by)) continue; // keep the countdown shot's foreground clear
      // A full scan, not the hinted window: the new track cuts through the block field,
      // so a building far along the lap from the start line still needs its true distance.
      const near = track.nearestFull(bx, by);
      if (near.distance < near.half + 28) continue;
      addBuilding(bx, by, 55 + random() * 30, 45 + random() * 20, 4 + random() * 5, 0, random() < 0.5 ? 'shophouse' : 'apartment');
    }
  }
  // Mid-rise ring just outside the road, then the tall skyline further out. Both stay
  // low and far enough that a tall tower never fills the chase camera's frame: the
  // mid-rise tops out below the camera's height, and the skyline sits well back, so
  // the road ahead stays visible even through the hairpin's turn.
  let midrise = 0;
  let g2 = 0;
  while (midrise < 10 && g2 < 300) {
    g2 += 1;
    const bx = 40 + random() * 1200;
    const by = 20 + random() * 440;
    if (track.inside(bx, by)) continue;
    if (nearStartStraight(bx, by)) continue;
    const near = track.nearestFull(bx, by);
    if (near.distance < near.half + 45 || near.distance > near.half + 95) continue;
    addBuilding(bx, by, 55 + random() * 25, 45 + random() * 20, 6 + random() * 4, 0, random() < 0.5 ? 'apartment' : 'office');
    midrise += 1;
  }
  let skyline = 0;
  g2 = 0;
  while (skyline < 20 && g2 < 800) {
    g2 += 1;
    const bx = -300 + random() * 1900;
    const by = -160 + random() * 800;
    if (track.inside(bx, by)) continue;
    if (nearStart(bx, by)) continue;
    const near = track.nearestFull(bx, by);
    if (near.distance < near.half + 140) continue;
    addBuilding(bx, by, 70 + random() * 40, 60 + random() * 35, 14 + random() * 16, 0, 'office');
    skyline += 1;
  }
  // Tall buildings flanking the Back Alley itself, so the narrow section reads as a lane
  // between the towers rather than an empty gap: one each side at three points along it.
  const alleyProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  for (const at of [0.74, 0.76, 0.78]) {
    track.pointAt(at * track.length, alleyProbe);
    const nx = Math.cos(alleyProbe.heading + Math.PI / 2);
    const ny = Math.sin(alleyProbe.heading + Math.PI / 2);
    for (const side of [-1, 1]) {
      const bx = alleyProbe.x + nx * side * (alleyProbe.half + 14);
      const by = alleyProbe.y + ny * side * (alleyProbe.half + 14);
      // The east flankers sit ~10 m from the countdown camera and fill the foreground
      // of shot 1 with a roof; the west flankers are outside that camera's view cone,
      // so only the east side is cleared here.
      if (side === -1 && nearStartStraight(bx, by)) continue;
      const near = track.nearestFull(bx, by);
      if (near.distance < near.half + 8) continue;
      addBuilding(bx, by, 60, 50, 10 + random() * 5, headingRotY(alleyProbe.heading), random() < 0.5 ? 'apartment' : 'office');
    }
  }

  // Street lights along the curbs, lamps glowing at dawn, alternating sides.
  const lampPoleMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.5, metalness: 0.5 });
  const lampMat = new THREE.MeshStandardMaterial({ color: '#fff2b0', emissive: '#ffdf80', emissiveIntensity: 1.6 });
  const lightProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  for (let k = 0; k < 14; k += 1) {
    const at = k / 14;
    track.pointAt(at * track.length, lightProbe);
    const side = k % 2 === 0 ? 1 : -1;
    const nx = Math.cos(lightProbe.heading + Math.PI / 2);
    const ny = Math.sin(lightProbe.heading + Math.PI / 2);
    const half = track.halfWidthAt(at * track.length);
    const lx = lightProbe.x + nx * side * (half + 7);
    const ly = lightProbe.y + ny * side * (half + 7);
    const lamp = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5.2, 8), lampPoleMat);
    pole.position.y = 2.6;
    pole.castShadow = true;
    lamp.add(pole);
    lamp.add(box(0.12, 0.12, 2.4, lampPoleMat, 0, 5.1, -side * 1.1));
    lamp.add(box(0.55, 0.18, 0.95, lampMat, 0, 5.0, -side * 2.2));
    lamp.position.set(toX(lx), lightProbe.elev, toZ(ly));
    lamp.rotation.y = headingRotY(lightProbe.heading);
    scene.add(lamp);
  }

  // Traffic lights at three corners: one green lit, the rest dim.
  const tlProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  const tlPoleMat = new THREE.MeshStandardMaterial({ color: '#2b2f38', roughness: 0.5, metalness: 0.5 });
  const tlHeadMat = new THREE.MeshStandardMaterial({ color: '#14161c', roughness: 0.6 });
  const tlColors = ['#e5484d', '#f2b705', '#2fae5f'];
  for (const at of [0.1, 0.45, 0.85]) {
    track.pointAt(at * track.length, tlProbe);
    const nx = Math.cos(tlProbe.heading + Math.PI / 2);
    const ny = Math.sin(tlProbe.heading + Math.PI / 2);
    const half = track.halfWidthAt(at * track.length);
    const tx = tlProbe.x + nx * (half + 9);
    const ty = tlProbe.y + ny * (half + 9);
    const tl = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 4.6, 8), tlPoleMat);
    pole.position.y = 2.3;
    pole.castShadow = true;
    tl.add(pole);
    tl.add(box(0.7, 1.9, 0.7, tlHeadMat, 0, 4.9, 0));
    for (let d = 0; d < 3; d += 1) {
      const lit = d === 2;
      const dot = new THREE.Mesh(
        new THREE.SphereGeometry(0.22, 10, 8),
        new THREE.MeshStandardMaterial({
          color: tlColors[d], emissive: tlColors[d], emissiveIntensity: lit ? 1.6 : 0.2,
        }),
      );
      dot.position.set(0, 5.5 - d * 0.55, 0.4);
      tl.add(dot);
    }
    tl.position.set(toX(tx), tlProbe.elev, toZ(ty));
    tl.rotation.y = headingRotY(tlProbe.heading);
    scene.add(tl);
  }

  // Billboards facing the road: dawn ads for the rush itself.
  const bbProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  const billboards = [
    { at: 0.12, text: 'DAWN CITY RUSH', bg: '#d8443c' },
    { at: 0.55, text: 'EXPRESS • 6 AM', bg: '#2f7fe0' },
    { at: 0.9, text: 'COURIER RUSH', bg: '#2fae5f' },
  ];
  for (const bb of billboards) {
    track.pointAt(bb.at * track.length, bbProbe);
    const nx = Math.cos(bbProbe.heading + Math.PI / 2);
    const ny = Math.sin(bbProbe.heading + Math.PI / 2);
    let side = 1;
    if (track.inside(bbProbe.x + nx * 24, bbProbe.y + ny * 24)) side = -1;
    const bx = bbProbe.x + nx * side * (TRACK_HALF + 22);
    const by = bbProbe.y + ny * side * (TRACK_HALF + 22);
    const board = new THREE.Group();
    for (const px of [-3.2, 3.2]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 4.4, 8), lampPoleMat);
      post.position.set(px, 2.2, 0);
      post.castShadow = true;
      board.add(post);
    }
    const face = new THREE.Mesh(
      new THREE.PlaneGeometry(9.5, 3.4),
      new THREE.MeshStandardMaterial({ map: billboardTexture(bb.text, bb.bg), roughness: 0.7 }),
    );
    face.position.set(0, 5.2, 0);
    board.add(face);
    board.position.set(toX(bx), bbProbe.elev, toZ(by));
    board.lookAt(toX(bbProbe.x), 4 + bbProbe.elev, toZ(bbProbe.y));
    scene.add(board);
  }

  // Parked cars just beyond the barrier on the wide sections, nose to the road.
  const parkedColors = ['#8a8f98', '#b0483f', '#3f6ea8', '#c9a13b', '#5d6b54'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.4 }),
  );
  const parkedDark = new THREE.MeshStandardMaterial({ color: '#20242e', roughness: 0.2, metalness: 0.6 });
  const parkProbe = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
  let parked = 0;
  for (const at of [0.03, 0.06, 0.47, 0.52, 0.88, 0.92]) {
    const half = track.halfWidthAt(at * track.length);
    if (half < 40) continue;
    track.pointAt(at * track.length, parkProbe);
    const side = parked % 2 === 0 ? 1 : -1;
    const nx = Math.cos(parkProbe.heading + Math.PI / 2);
    const ny = Math.sin(parkProbe.heading + Math.PI / 2);
    const px = parkProbe.x + nx * side * (half + 30);
    const py = parkProbe.y + ny * side * (half + 30);
    const car = new THREE.Group();
    car.add(box(4.4, 0.95, 1.9, parkedColors[parked % parkedColors.length], 0, 0.75, 0));
    car.add(box(2.3, 0.75, 1.7, parkedDark, -0.2, 1.55, 0));
    car.position.set(toX(px), parkProbe.elev, toZ(py));
    car.rotation.y = headingRotY(parkProbe.heading) + (side === 1 ? 0 : Math.PI);
    scene.add(car);
    parked += 1;
  }

  // Trees along the street, just past the barrier so a sliding van never ghosts through
  // one, and people on the forecourts beside the sidewalks.
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5a4028', roughness: 1 });
  const leafMat = new THREE.MeshStandardMaterial({ color: '#2e7d32', roughness: 1 });
  const leafDark = new THREE.MeshStandardMaterial({ color: '#1f5c24', roughness: 1 });
  function addTree(tx, ty, s) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.42, 2.4, 8), trunkMat);
    trunk.position.y = 1.2;
    trunk.castShadow = true;
    tree.add(trunk);
    const c1 = new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.2, 8), leafMat);
    c1.position.y = 3.6;
    c1.castShadow = true;
    const c2 = new THREE.Mesh(new THREE.ConeGeometry(1.3, 2.4, 8), leafDark);
    c2.position.y = 5.2;
    c2.castShadow = true;
    tree.add(c1, c2);
    tree.position.set(toX(tx), 0, toZ(ty));
    tree.scale.setScalar(s);
    scene.add(tree);
  }
  let trees = 0;
  let guard = 0;
  while (trees < 14 && guard < 400) {
    guard += 1;
    const tx = 40 + random() * 1200;
    const ty = 20 + random() * 440;
    if (nearStartStraight(tx, ty)) continue;
    const near = track.nearestFull(tx, ty);
    if (near.distance < near.half + 28 || near.distance > near.half + 48) continue;
    addTree(tx, ty, 0.85 + random() * 0.5);
    trees += 1;
  }
  const skinMats = ['#e8b88a', '#c98d5f', '#8a5a3b'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 }));
  const clothMats = ['#e5484d', '#2f7fe0', '#f2b705', '#e8e4da', '#b07fe8'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9 }),
  );
  let people = 0;
  guard = 0;
  while (people < 30 && guard < 400) {
    guard += 1;
    const px = 40 + random() * 1200;
    const py = 20 + random() * 440;
    const near = track.nearestFull(px, py);
    if (near.distance < near.half + 28 || near.distance > near.half + 40) continue;
    const person = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.3, 0.8, 4, 8), clothMats[Math.floor(random() * clothMats.length)]);
    body.position.y = 0.95;
    body.castShadow = true;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), skinMats[Math.floor(random() * skinMats.length)]);
    head.position.y = 1.75;
    head.castShadow = true;
    person.add(body, head);
    person.position.set(toX(px), 0, toZ(py));
    person.rotation.y = random() * Math.PI * 2;
    scene.add(person);
    people += 1;
  }

  // Outer city: fill the bare ground beyond the playfield with real city blocks, so no
  // shot looks out over an empty tiled plain (the red-circled area in shot 1). A
  // separate seeded stream, so the existing layout — and the race — never changes when
  // this fills in. Heights grow with distance from the road; far blocks skip parapet
  // and roof props and only carry a silhouette.
  const outerRandom = createRandom(20261204);
  const grassMat = new THREE.MeshStandardMaterial({ color: PALETTE.grass, roughness: 1 });
  for (let gy = -380; gy <= 860; gy += 120) {
    for (let gx = -500; gx <= 1780; gx += 130) {
      if (gx > -40 && gx < 1320 && gy > -40 && gy < 520) continue; // inner city: already built
      const bx = gx + (outerRandom() - 0.5) * 50;
      const by = gy + (outerRandom() - 0.5) * 46;
      if (nearStart(bx, by)) continue;
      const near = track.nearestFull(bx, by);
      if (near.distance < near.half + 45) continue;
      const roll = outerRandom();
      if (roll < 0.16) {
        // A pocket park: lawn + trees, breaking up the block grid.
        const lawn = new THREE.Mesh(new THREE.BoxGeometry(70 * SCALE, 0.15, 55 * SCALE), grassMat);
        lawn.position.set(toX(bx), 0.02, toZ(by));
        lawn.receiveShadow = true;
        scene.add(lawn);
        addTree(bx - 18, by - 12, 1.1);
        addTree(bx + 20, by + 10, 0.9);
        addTree(bx + 4, by - 18, 1.0);
        continue;
      }
      if (roll < 0.28) continue; // streets and plazas: leave the gap open
      const dist = near.distance - near.half;
      let h;
      if (dist < 120) h = 8 + outerRandom() * 8;
      else if (dist < 260) h = 12 + outerRandom() * 14;
      else h = 16 + outerRandom() * 20;
      const typeRoll = outerRandom();
      const type = typeRoll < 0.45 ? 'office' : (typeRoll < 0.75 ? 'apartment' : 'shophouse');
      addBuilding(bx, by, 60 + outerRandom() * 40, 50 + outerRandom() * 30, h, (outerRandom() - 0.5) * 0.3, type, dist < 260);
    }
  }

  // The four vans.
  const vans = world.state.cars.map((car) => {
    const built = makeVan(car, car.isPlayer);
    scene.add(built.group);
    return built;
  });

  // Boost crates: floating, spinning, lightning-marked, riding the road's elevation.
  const crateMat = new THREE.MeshStandardMaterial({ map: crateTexture(), roughness: 0.5, emissive: '#ff8c1a', emissiveIntensity: 0.25 });
  const crateGeo = new THREE.BoxGeometry(1.7, 1.7, 1.7);
  const crateElev = CRATES.map((c) => track.elevationAt(c.at * track.length));
  const crateMeshes = world.state.crates.map((crate, i) => {
    const mesh = new THREE.Mesh(crateGeo, crateMat);
    mesh.position.set(toX(crate.x), crateElev[i] + 1.3, toZ(crate.y));
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  });

  // Puddles: glossy blue discs on the asphalt, following the road's elevation.
  const puddleMat = new THREE.MeshStandardMaterial({ color: '#4d8fd1', roughness: 0.1, metalness: 0.5, transparent: true, opacity: 0.8 });
  for (let i = 0; i < world.state.puddles.length; i += 1) {
    const puddle = world.state.puddles[i];
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1.7, 20), puddleMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.set(toX(puddle.x), track.elevationAt(PUDDLES[i].at * track.length) + 0.09, toZ(puddle.y));
    disc.receiveShadow = true;
    scene.add(disc);
  }

  // Dust and boost-flame particles, driven by the simulation's particle pool.
  const MAXP = world.state.particles.length;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(MAXP * 3);
  const pCol = new Float32Array(MAXP * 3);
  for (let i = 0; i < MAXP; i += 1) pPos[i * 3 + 1] = -50;
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const points = new THREE.Points(
    pGeo,
    new THREE.PointsMaterial({ size: 0.9, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }),
  );
  points.frustumCulled = false;
  scene.add(points);
  const tmpColor = new THREE.Color();

  // Minimap: the whole track on a small 2D canvas in the HUD. Bounds come from the
  // centreline itself, so the map follows whatever shape the track takes.
  const mapBounds = (() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [x, y] of track.points) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    const pad = 12;
    return { minX: minX - pad, maxX: maxX + pad, minY: minY - pad, maxY: maxY + pad };
  })();
  function drawMinimap(canvas2d, state) {
    const ctx = canvas2d.getContext('2d');
    const w = canvas2d.width;
    const h = canvas2d.height;
    ctx.clearRect(0, 0, w, h);
    const sx = (w - 12) / (mapBounds.maxX - mapBounds.minX);
    const sy = (h - 12) / (mapBounds.maxY - mapBounds.minY);
    const s = Math.min(sx, sy);
    const ox = (w - (mapBounds.maxX - mapBounds.minX) * s) / 2;
    const oy = (h - (mapBounds.maxY - mapBounds.minY) * s) / 2;
    const px = (x) => ox + (x - mapBounds.minX) * s;
    const py = (y) => oy + (y - mapBounds.minY) * s;
    ctx.beginPath();
    track.points.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(px(x), py(y));
      else ctx.lineTo(px(x), py(y));
    });
    ctx.closePath();
    ctx.strokeStyle = '#e8e4da';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    const sp = { x: 0, y: 0, heading: 0, index: 0, s: 0, curve: 0 };
    track.pointAt(0, sp);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px(sp.x) - 3, py(sp.y) - 3, 6, 6);
    for (const car of state.cars) {
      ctx.beginPath();
      ctx.arc(px(car.x), py(car.y), car.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
      ctx.fillStyle = car.color;
      ctx.fill();
      if (car.isPlayer) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }

  const camTarget = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  let firstFrame = true;

  function resize() {
    const w = canvas.clientWidth || 1280;
    const h = canvas.clientHeight || 480;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  /**
   * Paint one frame from the simulation state. `snap` pins the camera (screenshot mode);
   * live play eases it behind the van instead.
   */
  function draw(state, screen, ui, dt, snap) {
    resize();
    const player = state.cars[0];
    const px = toX(player.x);
    const pz = toZ(player.y);
    const elevP = track.elevationAt(player.s);
    fwd.set(Math.cos(player.angle), 0, Math.sin(player.angle));
    // The camera rides the terrain: its height and its look-at both follow the road's
    // elevation, so the Skyline Crest reads as a climb on screen, not a flat road.
    camPos.set(px - fwd.x * CAMERA.distance, elevP + CAMERA.height, pz - fwd.z * CAMERA.distance);
    lookTarget.set(
      px + fwd.x * CAMERA.lookAhead,
      track.elevationAt(player.s + CAMERA.lookAhead / SCALE) + 1.2,
      pz + fwd.z * CAMERA.lookAhead,
    );
    if (snap || firstFrame) {
      camera.position.copy(camPos);
      camTarget.copy(lookTarget);
    } else {
      const k = 1 - Math.exp(-5 * dt);
      camera.position.lerp(camPos, k);
      camTarget.lerp(lookTarget, k);
    }
    firstFrame = false;
    camera.lookAt(camTarget);
    sky.position.set(camera.position.x, 0, camera.position.z);
    sun.position.set(px - 45, elevP + 80, pz + 30);
    sun.target.position.set(px, elevP, pz);

    for (let i = 0; i < state.cars.length; i += 1) {
      const car = state.cars[i];
      const built = vans[i];
      // Vans sit on the road surface and pitch with its slope.
      const slope = (track.elevationAt(car.s + 15) - track.elevationAt(car.s - 15)) / (30 * SCALE);
      built.group.position.set(toX(car.x), track.elevationAt(car.s), toZ(car.y));
      built.group.rotation.y = headingRotY(car.angle);
      built.group.rotation.z = Math.atan(slope);
      const spin = (car.speed * SCALE) / 0.62 * dt;
      for (const wheel of built.wheels) wheel.rotation.z -= spin;
      if (built.marker) built.marker.position.y = 4.6 + Math.sin(state.elapsed * 3) * 0.15;
      if (built.flames) {
        built.flames.forEach((flame, fi) => {
          flame.visible = car.boost > 0;
          const flicker = 0.85 + 0.35 * Math.sin(state.elapsed * 42 + fi * 2.1);
          flame.scale.set(flicker, 1, flicker);
        });
      }
    }
    for (let i = 0; i < state.crates.length; i += 1) {
      const crate = state.crates[i];
      const mesh = crateMeshes[i];
      mesh.visible = crate.active;
      mesh.position.y = crateElev[i] + 1.3 + Math.sin(state.elapsed * 2 + i * 1.3) * 0.25;
      mesh.rotation.y = state.elapsed * 0.9 + i;
    }
    for (let i = 0; i < state.particles.length; i += 1) {
      const p = state.particles[i];
      if (p.active) {
        pPos[i * 3] = toX(p.x);
        pPos[i * 3 + 1] = elevP + 0.4 + (1 - p.life / p.max) * 1.1;
        pPos[i * 3 + 2] = toZ(p.y);
        tmpColor.set(p.color);
        pCol[i * 3] = tmpColor.r;
        pCol[i * 3 + 1] = tmpColor.g;
        pCol[i * 3 + 2] = tmpColor.b;
      } else {
        pPos[i * 3 + 1] = -50;
      }
    }
    pGeo.attributes.position.needsUpdate = true;
    pGeo.attributes.color.needsUpdate = true;
    renderer.render(scene, camera);
    if (ui.minimap) drawMinimap(ui.minimap, state);
  }

  return { draw, resize, SCREEN_TITLE, SCREEN_COUNTDOWN, SCREEN_PLAY, SCREEN_PAUSED, SCREEN_OVER };
}
