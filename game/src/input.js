// Keyboard and on-screen touch controls. The game reads a single control state every frame:
// steer (-1 left, 0, 1 right), throttle (0 or 1), brake (0 or 1), plus edge-triggered actions
// (confirm, pause, restart, mute) the caller consumes once. Touch uses the DOM pedals in
// index.html (bottom-left steering, bottom-right gas/brake), never the canvas itself.
export const ACTION_CONFIRM = 1;
export const ACTION_PAUSE = 2;
export const ACTION_RESTART = 4;
export const ACTION_MUTE = 8;

const KEYMAP = {
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  Space: 'confirm',
  Enter: 'confirm',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'restart',
  KeyM: 'mute',
};

export function createInput() {
  const held = { left: false, right: false, up: false, down: false };
  const touch = { left: false, right: false, up: false, down: false };
  let actions = 0;

  function press(action) {
    actions |= action;
  }

  function onKeyDown(event) {
    const name = KEYMAP[event.code];
    if (name === undefined) return;
    event.preventDefault();
    if (event.repeat) return;
    if (name === 'confirm') press(ACTION_CONFIRM);
    else if (name === 'pause') press(ACTION_PAUSE);
    else if (name === 'restart') press(ACTION_RESTART);
    else if (name === 'mute') press(ACTION_MUTE);
    else held[name] = true;
  }

  function onKeyUp(event) {
    const name = KEYMAP[event.code];
    if (name === undefined) return;
    if (name in held) held[name] = false;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  // DOM pedals: pointer down holds, pointer up/cancel/leave releases. Preventing the
  // default keeps a long press from scrolling or selecting.
  for (const [id, zone] of [['btn-left', 'left'], ['btn-right', 'right'], ['btn-gas', 'up'], ['btn-brake', 'down']]) {
    const el = document.getElementById(id);
    if (!el) continue;
    const down = (event) => {
      event.preventDefault();
      touch[zone] = true;
    };
    const up = (event) => {
      event.preventDefault();
      touch[zone] = false;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
    el.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  function direction() {
    const steer = (held.right || touch.right ? 1 : 0) - (held.left || touch.left ? 1 : 0);
    const throttle = held.up || touch.up ? 1 : 0;
    const brake = held.down || touch.down ? 1 : 0;
    return { steer, throttle, brake };
  }

  function takeActions() {
    const taken = actions;
    actions = 0;
    return taken;
  }

  return { direction, takeActions };
}
