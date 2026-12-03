// Every texture is painted on a 2D canvas at load: building facades with lit windows,
// checkerboard, asphalt, pavement, the city ground, corner signs, the boost crate and the
// dawn sky. Nothing is fetched, so the game loads nothing over the network.
import * as THREE from 'three';

function canvasTexture(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

import { createRandom } from './random.js';

/** Fixed-seed speckles: the same seed every load, so two runs paint identical textures. */
const texRandom = createRandom(20261203);

function speckle(ctx, width, height, colors, count, size) {
  for (let i = 0; i < count; i += 1) {
    ctx.fillStyle = colors[i % colors.length];
    ctx.fillRect(texRandom() * width, texRandom() * height, size, size);
  }
}

export function checkerTexture(squares = 8) {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const s = w / squares;
    for (let y = 0; y < squares; y += 1) {
      for (let x = 0; x < squares; x += 1) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#111114' : '#f7f2e6';
        ctx.fillRect(x * s, y * s, s, s);
      }
    }
  });
}

export function asphaltTexture() {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    // Near-black asphalt: the old #3d3a44 read brown under the dawn sun.
    ctx.fillStyle = '#17171b';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, ['#1e1e24', '#101013', '#26262c'], 900, 2);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

export function dashTexture() {
  const texture = canvasTexture(64, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    // One dash per tile: long ALONG the road (u) and narrow across it (v), so the
    // centre line reads as dashes from the chase camera. The old texture drew the
    // bar across the road and never set RepeatWrapping, so past the first tile the
    // line was invisible.
    ctx.fillStyle = '#ffd94d';
    ctx.fillRect(10, h / 2 - 20, 36, 40);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

export function curbTexture() {
  const texture = canvasTexture(128, 32, (ctx, w, h) => {
    for (let i = 0; i < 8; i += 1) {
      ctx.fillStyle = i % 2 === 0 ? '#d8443c' : '#f2ede2';
      ctx.fillRect((i * w) / 8, 0, w / 8 + 1, h);
    }
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

export function grassTexture() {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#6f9a4e';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, ['#7fae5c', '#5d8a42', '#86b364'], 700, 3);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 24);
  return texture;
}

/** Grey concrete pavement for the ground far outside the circuit. */
export function pavementTexture() {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    // Cooler, darker concrete: the old #83838a read as tan dirt under the dawn sun.
    ctx.fillStyle = '#75757c';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, ['#7d7d84', '#6a6a71', '#84848b'], 900, 2);
    // Faint paving joints, so the far ground reads as city blocks, not a flat sheet.
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 4; i += 1) {
      ctx.beginPath();
      ctx.moveTo((i * w) / 4, 0);
      ctx.lineTo((i * w) / 4, h);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, (i * h) / 4);
      ctx.lineTo(w, (i * h) / 4);
      ctx.stroke();
    }
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 24);
  return texture;
}

/**
 * A building facade, one storey per tile (the caller repeats it every ~2.7 m across
 * and ~3.2 m up, so each window is ~1 m wide, not a dot). Windows have real frames,
 * floor bands and varied glass; `kind` picks the type: 'glass' for office towers
 * (tall panes, mullions), 'apartment' (framed windows + painted balcony rails),
 * 'brick' (brick courses behind the windows) or 'concrete' (plain framed windows).
 * The old texture tiled 8x12 tiny windows per 9x7 m and read as a dot grid.
 */
export function windowsTexture(base, kind = 'concrete') {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    if (kind === 'brick') {
      // Brick courses: faint horizontal joints + staggered vertical joints.
      ctx.strokeStyle = 'rgba(0,0,0,0.20)';
      ctx.lineWidth = 1;
      for (let y = 0; y < h; y += 12) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(w, y + 0.5);
        ctx.stroke();
      }
      for (let row = 0; row < h / 12; row += 1) {
        const off = row % 2 === 0 ? 0 : 16;
        for (let x = off; x < w; x += 32) {
          ctx.beginPath();
          ctx.moveTo(x + 0.5, row * 12);
          ctx.lineTo(x + 0.5, row * 12 + 12);
          ctx.stroke();
        }
      }
    }
    const glass = kind === 'glass';
    const cols = 2;
    const cw = w / cols;
    // Floor slab band at the bottom of the storey.
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(0, h - 12, w, 12);
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(0, h - 14, w, 2);
    const litColors = ['#ffd98a', '#ffcf6e', '#ffe9b0'];
    const darkColors = ['#2a3542', '#232d38', '#31404f', '#1f2833'];
    for (let x = 0; x < cols; x += 1) {
      const wx = x * cw + cw * 0.14;
      const wy = glass ? 18 : 44;
      const ww = cw * 0.72;
      const wh = glass ? 204 : 150;
      // Frame.
      ctx.fillStyle = '#23262e';
      ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
      // Pane: some lit warm, most dark glass with varied tint.
      const r = texRandom();
      if (r < 0.36) ctx.fillStyle = litColors[Math.floor(texRandom() * litColors.length)];
      else ctx.fillStyle = darkColors[Math.floor(texRandom() * darkColors.length)];
      ctx.fillRect(wx, wy, ww, wh);
      // Glass towers: a mullion cross over the tall pane.
      if (glass) {
        ctx.fillStyle = 'rgba(32,38,46,0.9)';
        ctx.fillRect(wx + ww / 2 - 1, wy, 2, wh);
        ctx.fillRect(wx, wy + wh / 2 - 1, ww, 2);
      }
      // Apartment balcony: a slab + rail painted under the window.
      if (kind === 'apartment') {
        ctx.fillStyle = 'rgba(0,0,0,0.40)';
        ctx.fillRect(wx - 6, wy + wh + 5, ww + 12, 4);
        ctx.fillStyle = 'rgba(240,238,228,0.45)';
        ctx.fillRect(wx - 6, wy + wh + 5, ww + 12, 1);
        ctx.fillStyle = 'rgba(240,238,228,0.28)';
        ctx.fillRect(wx - 6, wy + wh + 9, ww + 12, 1);
      }
    }
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/**
 * A ground-floor shopfront / glass lobby, one tile = ~2.7 m wide and 3.2 m tall:
 * sign band, striped awning, big glass panes with mullions. Used as a slightly proud
 * base box, so the foot of a building reads as entrances and shops.
 */
export function storefrontTexture(accent = '#d8443c') {
  const texture = canvasTexture(256, 128, (ctx, w, h) => {
    // Sign band with fake lettering bars.
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, 26);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fillRect(12, 10, 56, 6);
    ctx.fillRect(80, 10, 38, 6);
    ctx.fillRect(130, 10, 66, 6);
    // Awning stripe.
    for (let x = 0; x < w; x += 32) {
      ctx.fillStyle = (x / 32) % 2 === 0 ? '#f2ede2' : accent;
      ctx.fillRect(x, 26, 32, 12);
    }
    // Glass shopfront.
    ctx.fillStyle = '#1d2733';
    ctx.fillRect(0, 38, w, h - 38);
    for (let x = 6; x < w - 6; x += 62) {
      ctx.fillStyle = texRandom() < 0.3 ? '#ffd98a' : '#3a5a7a';
      ctx.fillRect(x, 44, 50, h - 52);
    }
    // Mullions.
    ctx.fillStyle = '#20242e';
    for (let x = 0; x <= w; x += 62) ctx.fillRect(x - 2, 38, 4, h - 38);
    ctx.fillRect(0, 38, w, 4);
  });
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A bright billboard face with one short line of ad text. */
export function billboardTexture(text, bg) {
  return canvasTexture(512, 192, (ctx, w, h) => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f7f2e6';
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.fillStyle = '#f7f2e6';
    ctx.font = '800 54px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

/** Zebra crossing stripes, painted across the road. */
export function crosswalkTexture() {
  return canvasTexture(256, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#f2ede2';
    for (let i = 0; i < 6; i += 1) {
      ctx.fillRect(8 + i * 42, 6, 24, h - 12);
    }
  });
}

/**
 * The ground under the track, painted in playfield coordinates: concrete everywhere, the
 * city blocks inside the ring road drawn as darker slabs with sidewalk seams, and one
 * green park patch in the middle. The plane it maps onto spans the whole 1280x480
 * playfield, so the painting lines up with the 3D road ribbon exactly.
 */
export function groundTexture(track) {
  return canvasTexture(1280, 480, (ctx, w, h) => {
    ctx.fillStyle = '#82828a';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, ['#8b8b92', '#78787f'], 2600, 3);
    ctx.beginPath();
    track.points.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.fillStyle = '#87878e';
    ctx.fill();
    // City blocks inside the ring: darker slabs with pale sidewalk seams.
    ctx.fillStyle = '#74747c';
    for (let gy = 130; gy <= 330; gy += 100) {
      for (let gx = 260; gx <= 1020; gx += 130) {
        ctx.fillRect(gx, gy, 100, 70);
      }
    }
    ctx.strokeStyle = 'rgba(240, 238, 228, 0.5)';
    ctx.lineWidth = 3;
    for (let gy = 130; gy <= 330; gy += 100) {
      for (let gx = 260; gx <= 1020; gx += 130) {
        ctx.strokeRect(gx, gy, 100, 70);
      }
    }
    // A small park in the middle, where the plaza is.
    ctx.fillStyle = '#6f9a4e';
    ctx.fillRect(560, 200, 180, 90);
    speckle(ctx, w, h, ['#7fae5c', '#5d8a42'], 300, 3);
  });
}

export function signTexture(text) {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = '#20242e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffb02e';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, w - 12, h - 12);
    ctx.fillStyle = '#ffb02e';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // Shrink the font until the whole text fits: "FINISH • DEPOT GATE" at 52px is
    // wider than the board and loses its first and last letters.
    let size = 52;
    ctx.font = `800 ${size}px system-ui, sans-serif`;
    while (ctx.measureText(text).width > w - 32 && size > 20) {
      size -= 2;
      ctx.font = `800 ${size}px system-ui, sans-serif`;
    }
    ctx.fillText(text, w / 2, h / 2 + 2);
  });
}

export function crateTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ff8c1a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#7a3c00';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#ffe14d';
    ctx.beginPath();
    ctx.moveTo(74, 12);
    ctx.lineTo(44, 70);
    ctx.lineTo(62, 70);
    ctx.lineTo(50, 116);
    ctx.lineTo(86, 56);
    ctx.lineTo(66, 56);
    ctx.closePath();
    ctx.fill();
  });
}

export function skyTexture() {
  const texture = canvasTexture(16, 512, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#4a3f7d');
    grad.addColorStop(0.38, '#b45a7a');
    grad.addColorStop(0.62, '#ff9d5c');
    grad.addColorStop(0.82, '#ffd9a0');
    grad.addColorStop(1, '#ffeec2');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  return texture;
}

/** A floating name plate above a van. */
export function nameSprite(text, color) {
  const texture = canvasTexture(256, 64, (ctx, w, h) => {
    ctx.fillStyle = 'rgba(16, 18, 24, 0.78)';
    ctx.beginPath();
    ctx.roundRect(4, 6, w - 8, h - 12, 14);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = '800 34px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 1);
  });
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(4.4, 1.1, 1);
  return sprite;
}
