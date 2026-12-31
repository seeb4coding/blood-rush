// Turns mouse, keyboard and touch into a direction and a dash.
const KEYS = {
  KeyW: [0, -1], ArrowUp: [0, -1],
  KeyS: [0, 1], ArrowDown: [0, 1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0],
  KeyD: [1, 0], ArrowRight: [1, 0],
};
/** Closer to the pointer than this, the cell slows down instead of jittering around it. */
const SLOW_WITHIN = 6;
/** The thumb stick: page pixels from its middle to full speed, and how far a thumb may rest from it. */
const STICK_REACH = 44;
const STICK_REST = 7;
/** A touch this short, in milliseconds, that never left the rest area is a dash. */
const TAP = 220;
/** How near a virus must be for a thumb's dash to go for it. */
const AIM_REACH = 36;

/**
 * Where a thumb's dash should go: at the nearest virus it can kill, or along x, y if none is near.
 * The way the thumb points doesn't matter, as it is mostly backing off when a dash is due.
 */
function aim(from, x, y) {
  let nearest = AIM_REACH;
  let to = { x, y };
  for (const virus of from.viruses) {
    const gap = { x: virus.x - from.x, y: virus.y - from.y };
    const distance = Math.hypot(gap.x, gap.y);
    if (!distance || distance >= nearest || (virus.kind === "armoured" && !from.onBeat)) continue;
    nearest = distance;
    to = { x: gap.x / distance, y: gap.y / distance };
  }
  return to;
}

/**
 * `toVein` turns a point on the page into one in the vein, and `turn` does the same for a direction.
 * `dashButton` and `stick` are for fingers: the stick appears under the thumb, wherever it lands.
 */
export function watchControls(canvas, dashButton, stick, { toVein, turn }) {
  const held = new Set();
  let target = null;
  /** The thumb on the stick: its pointer, where the stick's middle is, where the thumb is and when it landed. */
  let thumb = null;
  let dash = false;
  let byThumb = false;

  function showStick() {
    stick.hidden = !thumb;
    if (!thumb) return;
    stick.style.translate = `${thumb.middle.x}px ${thumb.middle.y}px`;
    stick.firstElementChild.style.translate = `${thumb.x - thumb.middle.x}px ${thumb.y - thumb.middle.y}px`;
  }
  function touchDash() {
    dash = true;
    byThumb = true;
  }

  addEventListener("keydown", (event) => {
    // Keys must still press a focused button, pick a mode and type a name.
    if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement) return;
    if (event.code === "Space") {
      event.preventDefault();
      if (!event.repeat) dash = true;
    } else if (KEYS[event.code]) {
      event.preventDefault();
      held.add(event.code);
      target = null;
    }
  });
  addEventListener("keyup", (event) => held.delete(event.code));

  dashButton.addEventListener("pointerdown", (event) => {
    // Leaves the keyboard with the canvas.
    event.preventDefault();
    if (event.pointerType === "mouse") dash = true;
    else touchDash();
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse") {
      if (event.button === 0) dash = true;
    } else if (!thumb) {
      target = null;
      const at = { x: event.clientX, y: event.clientY };
      thumb = { id: event.pointerId, middle: at, ...at, since: event.timeStamp, rested: true };
      showStick();
    } else {
      touchDash();
    }
  });
  canvas.addEventListener("pointermove", (event) => {
    if (event.pointerType === "mouse") target = event;
    if (event.pointerId !== thumb?.id) return;
    thumb.x = event.clientX;
    thumb.y = event.clientY;
    const away = Math.hypot(thumb.x - thumb.middle.x, thumb.y - thumb.middle.y);
    if (away > STICK_REST) thumb.rested = false;
    // The stick is towed along, so turning back answers at once however far the thumb has gone.
    if (away > STICK_REACH) {
      const slack = 1 - STICK_REACH / away;
      thumb.middle = { x: thumb.middle.x + (thumb.x - thumb.middle.x) * slack, y: thumb.middle.y + (thumb.y - thumb.middle.y) * slack };
    }
    showStick();
  });
  const lift = (event) => {
    if (event.pointerId !== thumb?.id) return;
    if (event.type === "pointerup" && thumb.rested && event.timeStamp - thumb.since < TAP) touchDash();
    thumb = null;
    showStick();
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);

  return {
    /** The input for one tick. A dash is reported once per press. */
    take(from) {
      let x = 0;
      let y = 0;
      for (const code of held) {
        x += KEYS[code][0];
        y += KEYS[code][1];
      }
      if (!held.size && thumb && !thumb.rested) {
        x = (thumb.x - thumb.middle.x) / STICK_REACH;
        y = (thumb.y - thumb.middle.y) / STICK_REACH;
      }
      ({ x, y } = turn({ x, y }));
      if (!held.size && target) {
        // Worked out afresh each tick, as the view may have moved under a still pointer.
        const to = toVein(target);
        x = (to.x - from.x) / SLOW_WITHIN;
        y = (to.y - from.y) / SLOW_WITHIN;
      }
      if (dash && byThumb) ({ x, y } = aim(from, x, y));
      const input = { x, y, dash };
      dash = byThumb = false;
      return input;
    },
    forgetDash() {
      dash = byThumb = false;
    },
    release() {
      held.clear();
      thumb = null;
      target = null;
      dash = byThumb = false;
      showStick();
    },
  };
}
