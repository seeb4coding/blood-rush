// Draws the vein with WebGL2: the scene in layers, then bloom, then the beat ring over it all.
import { PULSE_REACH } from "./rush.js";
import { SHADERS, VIRUS_FRAMES } from "./shaders.js";

const PLAYER_RADIUS = 3;
/** The least of the vein in view: the area of play, 160 by 100, and some wall around it. */
const LEAST_WIDTH = 185.6;
const LEAST_HEIGHT = 116;
const WALL = 8;
const MOST_PIXELS_WIDE = 1920;
/** Phones have sharp screens but small graphics chips, so they start with far fewer pixels. */
const HANDHELD = matchMedia("(pointer: coarse)").matches;
const MOST_PIXELS = HANDHELD ? 800_000 : 2_500_000;
const FEWEST_PIXELS = 260_000;
const BLOOM_STEPS = 5;
const TILE = HANDHELD ? 160 : 320;
/** Blood's red cells are shared out by depth. Few are near, as those pass over the play. */
const FAR = { from: 0, count: 180, zoom: 0.95, spread: 1, blur: 0.3, dim: 0.30, opacity: 0.85 };
const LEVEL = { from: 180, count: 101, zoom: 1.2, spread: 1, blur: 0, dim: 0.72, opacity: 1 };
const NEAR = { from: 281, count: 9, zoom: 3.2, spread: 1.35, blur: 0.55, dim: 0.35, opacity: 0.45 };
/** Ticks for a new virus to grow to full size, and for a dead one to burst. */
const GROWING = 18;
const BURSTING = 7;
/** The number of the place where cells take up oxygen. */
const LUNGS = 2;
const KINDS = { common: 0, armoured: 1, hunter: 2, boss: 3 };
/** How much bigger the boss is than the rest. */
const BOSS_SIZE = 3.2;

/**
 * The menu's scene, in depth order. Places are shares of the way from the middle to the edges, so
 * that it fits any window; sizes are in vein units. Cells: across, down, size, tilt.
 */
const MENU = {
  far: [[-0.74, -0.86, 1.5, 0.9], [-0.42, -0.43, 1.1, 2.2], [-0.55, -0.24, 1.3, 4.1], [-0.78, 0.36, 1.3, 1.2], [0.5, 0.36, 1.2, 2.8], [0.36, -0.72, 1, 5.2], [0.72, 0.02, 1.4, 3.6], [0.62, 0.62, 1.6, 0.4], [0.22, -0.95, 1.3, 1.9], [-0.2, 0.93, 1.5, 3.1], [-0.95, 0.12, 1.5, 5.9]],
  level: [[-0.64, -0.52, 2.3, 1.05], [-0.86, -0.08, 2.9, 0.45], [-1, -0.46, 2.1, 2.5], [-0.53, 0.58, 3.3, 5.6], [-0.44, -0.3, 1.3, 0.8], [0.97, 0.14, 2.7, 0.85], [0.98, -0.2, 1.7, 2.3], [0.9, 0.86, 2.4, 1.15], [-0.86, 0.6, 1.9, 2.1], [0.62, 0.9, 2.1, 5.9]],
  near: [[-0.86, 1, 6.2, 0.7], [0.78, 1.12, 5, 5.7], [1.08, 0.55, 3.6, 1], [-0.1, -1.18, 3.6, 2.4]],
  /** Across, down, size, kind. */
  viruses: [[0.9, -0.5, 1.75, 3], [0.57, -0.42, 0.72, 1], [-0.76, -0.28, 0.5, 2], [0.7, 0.78, 0.6, 0], [-0.97, 0.36, 0.55, 0]],
  player: [-0.62, 0.1],
};

const clamp = (n) => Math.min(Math.max(n, 0), 1);
/** Eases from 0 at `from` to 1 at `to`. */
const ease = (from, to, n) => {
  const t = clamp((n - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

/**
 * The part of the vein that fills a box of this many pixels, with `bar` of them at the top covered
 * by the status bar. The whole area of play is always in view and clear of the bar. Its position is
 * in vein units on the screen, where an upright vein's x runs up and its y to the right.
 */
function frameView(width, height, bar) {
  const across = Math.min(width / LEAST_WIDTH, height / LEAST_HEIGHT, (height - bar) / (100 + WALL));
  const up = Math.min(width / (100 + WALL), (height - bar) / (160 + 1.5 * WALL));
  if (across >= up) {
    const tall = height / across;
    return { upright: 0, x: 80, y: tall / 2 - Math.max(bar / across, (tall - 100) / 2), width: width / across, height: tall };
  }
  // On a tall screen the vein runs upwards. Most of any room to spare goes below, by the thumbs.
  const tall = height / up;
  const above = bar / up + (tall - bar / up - 160) * 0.3;
  return { upright: 1, x: 50, y: tall / 2 - above - 160, width: width / up, height: tall };
}

/** Throws if this browser can't draw the game. */
export function createPainter(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, powerPreference: "high-performance" });
  if (!gl) throw new Error("WebGL2 is not available");
  const deep = gl.getExtension("EXT_color_buffer_float") ?? gl.getExtension("EXT_color_buffer_half_float");
  const programs = compileAll(gl);
  const cells = instances([4, 1]);
  const viruses = instances([4, 1]);
  const antibodies = instances([4, 1]);
  const drops = instances([4, 3]);
  const nothing = gl.createVertexArray();
  let targets = null;
  let mostPixels = MOST_PIXELS;
  /** 1 with every detail, until this device proves too slow for them. */
  let fine = 1;

  // What the last few ticks left behind on screen.
  const wake = { from: [0, 0], to: [0, 0], strength: 0 };
  let scroll = 0;
  let wave = 0;
  let waveSize = 0;
  const burst = { at: [0, 0], strength: 0, size: 0 };
  let hurt = 0;
  let clock = 0;
  /** How far out the view is, from 0 in play to 1 with the whole syringe in view. */
  let zoom = 1;
  let stretch = 0;
  let snap = 0;
  let dark = 0;
  let leaving = false;
  /** How long each virus has been alive, by its id, and those now bursting. */
  let ages = new Map();
  let bursting = [];
  let bitten = 0;
  let breath = [0, 0];
  let shown = { upright: 0, x: 80, y: 50, width: LEAST_WIDTH, height: LEAST_HEIGHT };
  const sheet = paintSheet(0);
  const cellSheet = paintSheet(1);

  function use(name, values) {
    const { program, uniforms } = programs[name];
    gl.useProgram(program);
    gl.uniform2f(uniforms.viewFrom, shown.x - shown.width / 2, shown.y - shown.height / 2);
    gl.uniform2f(uniforms.viewSize, shown.width, shown.height);
    gl.uniform1f(uniforms.upright, shown.upright);
    gl.uniform1f(uniforms.fine, fine);
    let unit = 0;
    for (const [key, value] of Object.entries(values)) {
      const where = uniforms[key];
      if (value instanceof WebGLTexture) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, value);
        gl.uniform1i(where, unit++);
      } else if (Array.isArray(value)) gl[`uniform${value.length}fv`](where, value);
      else gl.uniform1f(where, value);
    }
  }

  function target(width, height, format = deep ? gl.RGBA16F : gl.SRGB8_ALPHA8, levels = 1) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, width, height);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Can't draw to a texture");
    return { texture, frame, width, height };
  }

  function into(place) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, place?.frame ?? null);
    gl.viewport(0, 0, place?.width ?? canvas.width, place?.height ?? canvas.height);
  }

  function cover(name, values) {
    use(name, values);
    gl.bindVertexArray(nothing);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A buffer of per-sprite numbers, in fields of the given lengths. */
  function instances(fields) {
    const list = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const stride = 4 * fields.reduce((a, b) => a + b);
    return {
      fill(numbers) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, numbers, gl.DYNAMIC_DRAW);
      },
      draw(from, count) {
        gl.bindVertexArray(list);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        let offset = from * stride;
        fields.forEach((length, i) => {
          gl.enableVertexAttribArray(i);
          gl.vertexAttribPointer(i, length, gl.FLOAT, false, stride, offset);
          gl.vertexAttribDivisor(i, 1);
          offset += 4 * length;
        });
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
      },
    };
  }

  /** `studded` is 0 for a virus and 1 for the player's cell. */
  function paintSheet(studded) {
    const made = target(TILE * 8, (TILE * VIRUS_FRAMES) / 8, gl.RGBA8, 5);
    into(made);
    use("virusSheet", { studded });
    gl.bindVertexArray(nothing);
    // One frame at a time, as phones give up on a single long job.
    gl.enable(gl.SCISSOR_TEST);
    for (let i = 0; i < VIRUS_FRAMES; i++) {
      gl.scissor((i % 8) * TILE, Math.floor(i / 8) * TILE, TILE, TILE);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.flush();
    }
    gl.disable(gl.SCISSOR_TEST);
    gl.bindTexture(gl.TEXTURE_2D, made.texture);
    gl.generateMipmap(gl.TEXTURE_2D);
    return made.texture;
  }

  function fit() {
    const sharpest = Math.sqrt(mostPixels / Math.max(1, canvas.clientWidth * canvas.clientHeight));
    const width = Math.max(1, Math.min(MOST_PIXELS_WIDE, Math.round(canvas.clientWidth * Math.min(devicePixelRatio, sharpest))));
    const height = Math.max(1, Math.round((width * canvas.clientHeight) / canvas.clientWidth));
    if (targets && canvas.width === width && canvas.height === height) return;
    Object.assign(canvas, { width, height });
    for (const old of targets ? [targets.scene, targets.drops, ...targets.bloom] : []) {
      gl.deleteTexture(old.texture);
      gl.deleteFramebuffer(old.frame);
    }
    const part = (n) => [Math.max(1, width >> n), Math.max(1, height >> n)];
    targets = {
      scene: target(width, height),
      drops: target(...part(1)),
      bloom: Array.from({ length: BLOOM_STEPS }, (_, i) => target(...part(i + 1))),
    };
  }

  function drawCells({ from, count, ...look }) {
    use("cell", { breath, ...look });
    cells.draw(from, count);
  }

  function drawBloom() {
    const { scene, bloom } = targets;
    gl.disable(gl.BLEND);
    bloom.forEach((smaller, i) => {
      into(smaller);
      cover("shrink", { image: (bloom[i - 1] ?? scene).texture, cutoff: i ? 0 : 0.62 });
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = BLOOM_STEPS - 1; i > 0; i--) {
      into(bloom[i - 1]);
      cover("grow", { image: bloom[i].texture });
    }
    gl.disable(gl.BLEND);
  }

  function follow(old, now) {
    ages = new Map(now.map(({ id }) => [id, ages.has(id) ? ages.get(id) + 1 : 0]));
    for (const virus of old) if (!ages.has(virus.id)) bursting.push({ ...virus, age: 0 });
    for (const dead of bursting) dead.age++;
    bursting = bursting.filter((dead) => dead.age <= BURSTING);
  }

  const sizeOf = ({ kind }) => (kind === "boss" ? BOSS_SIZE : 1);

  /** x, y, size, dead, kind for every virus to draw. `present` is their size as the opening ends. */
  function virusNumbers(view, { dissolved }, present) {
    const numbers = [];
    view.viruses.forEach((virus, i) => {
      const grown = mix(0.45, 1, ease(0, GROWING, ages.get(virus.id)));
      if (i >= dissolved && present > 0) numbers.push(virus.x, virus.y, grown * present * sizeOf(virus), 0, KINDS[virus.kind]);
    });
    for (const dead of bursting) numbers.push(dead.x, dead.y, (1 + 0.05 * dead.age) * sizeOf(dead), 1, KINDS[dead.kind]);
    return new Float32Array(numbers);
  }

  /** The scenery's antibodies, and those that have latched on to a bursting virus. */
  function antibodyNumbers(scenery) {
    const latched = bursting.flatMap(({ x, y, age, kind }) => Array.from({ length: 7 }, (_, i) => {
      const angle = (i / 7) * 2 * Math.PI + x;
      const reach = 3.1 * sizeOf({ kind }) + age * 0.12;
      return [x + Math.cos(angle) * reach, y + Math.sin(angle) * reach, angle + Math.PI / 2 + Math.PI, 1, 0];
    }).flat());
    return new Float32Array([...scenery.antibodies, ...latched]);
  }

  return {
    /** Makes ready for a new run, which fades in if the last one faded out. */
    reset(view) {
      wake.strength = burst.strength = wave = hurt = stretch = snap = bitten = 0;
      ages = new Map(view.viruses.map(({ id }) => [id, GROWING]));
      bursting = [];
      zoom = 1;
      leaving = false;
    },

    /** Fades to black; `isDark` says when it is done. */
    leave() {
      leaving = true;
    },
    isDark: () => dark >= 1,

    /** A picture of the player's cell in this colour, `size` pixels wide. */
    portrait(coat, size) {
      const made = target(size, size, gl.RGBA8);
      into(made);
      gl.disable(gl.BLEND);
      cover("portrait", { sheet: cellSheet, coat });
      const pixels = new Uint8ClampedArray(size * size * 4);
      gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.deleteTexture(made.texture);
      gl.deleteFramebuffer(made.frame);
      const picture = Object.assign(document.createElement("canvas"), { width: size, height: size });
      picture.getContext("2d").putImageData(new ImageData(pixels, size), 0, 0);
      return picture;
    },

    /** Trades beauty for speed, one step at a time: first the finer details, then sharpness. */
    coarsen() {
      if (fine) {
        fine = 0;
        return;
      }
      mostPixels = Math.max(FEWEST_PIXELS, Math.min(mostPixels, canvas.width * canvas.height) * 0.65);
    },

    /** Where in the vein a point on the page is. */
    toVein({ clientX, clientY }) {
      const box = canvas.getBoundingClientRect();
      return this.turn({
        x: shown.x + ((clientX - box.left) / box.width - 0.5) * shown.width,
        y: shown.y + ((clientY - box.top) / box.height - 0.5) * shown.height,
      });
    },

    /** A direction on the screen, as one in the vein. */
    turn: ({ x, y }) => (shown.upright ? { x: -y, y: x } : { x, y }),

    /** Where on the canvas a point in the vein is, in page pixels. */
    toCanvas({ x, y }) {
      const [across, down] = shown.upright ? [y, -x] : [x, y];
      return {
        x: ((across - shown.x) / shown.width + 0.5) * canvas.clientWidth,
        y: ((down - shown.y) / shown.height + 0.5) * canvas.clientHeight,
      };
    },

    /** Call after every tick of the game or the story, with the views before and after it. */
    tick(before, view, { beat, opening }) {
      clock += 1 / 60;
      scroll += 0.08 + 0.6 * (1 - beat) ** 3;
      dark = clamp(dark + (leaving ? 0.06 : -0.03));
      zoom += (1 - ease(0.34, 0.86, opening) - zoom) * 0.14;
      const dashing = view.dashing && view.outcome === "playing";
      if (dashing) {
        if (!before.dashing) {
          Object.assign(wake, { from: [before.x, before.y], strength: 1 });
          // Squeezed for an instant, then springing out long.
          stretch = -0.75;
          snap = 0.1;
        }
        wake.to = [view.x, view.y];
      } else wake.strength *= 0.86;
      snap = (snap + ((dashing ? 1 : 0) - stretch) * 0.22) * 0.74;
      stretch += snap;
      if (view.combo > before.combo) [wave, waveSize] = [1, 4];
      wave *= 0.94;
      waveSize += 1.5;
      if (view.pulses > before.pulses) Object.assign(burst, { at: [view.x, view.y], strength: 1, size: 3 });
      burst.size += (PULSE_REACH - burst.size) * 0.16;
      burst.strength *= 0.93;
      const bite = view.lives < before.lives;
      hurt = bite ? 1 : hurt * 0.95;
      bitten = bite ? 1 : Math.max(bitten - 0.022, 0);
      follow(before.viruses, view.viruses);
    },

    paintMenu({ calm, coat, place: { place, fluid, tissue } }) {
      fit();
      const aspect = canvas.width / canvas.height;
      const height = aspect > 1 ? 30 : 38;
      shown = { upright: 0, x: 80, y: 50, width: height * aspect, height };
      breath = place === LUNGS ? [80 + shown.width * 0.35, 80 - shown.width * 0.35] : [0, 0];
      const time = calm ? 0 : performance.now() / 1000;
      const beat = (time * 1.1) % 1;
      const pulse = calm ? 0.2 : (1 - beat) ** 3;
      /** A place in the scene, drifting a little. */
      const spot = ([across, down], i, sway) => [
        80 + (across * shown.width) / 2 + Math.sin(time * 0.35 + i * 2.1) * sway,
        50 + (down * height) / 2 + Math.cos(time * 0.29 + i * 1.7) * sway,
      ];
      const layers = [MENU.far, MENU.level, MENU.near];
      cells.fill(new Float32Array(layers.flatMap((layer, depth) => layer.flatMap((cell, i) => [...spot(cell, i, 0.5 + depth * 0.3), cell[3] + time * 0.12, cell[2], 0]))));
      const virusList = new Float32Array(MENU.viruses.flatMap((virus, i) => [...spot(virus, i + 5, 0.4), virus[2], 0, virus[3]]));
      viruses.fill(virusList);
      const player = spot(MENU.player, 3, 0.5);

      into(targets.scene);
      gl.disable(gl.BLEND);
      cover("vein", { pulse, scroll: time * 6, rot: 0, clean: 0, dent: [0, 0], cave: 1, place, fluid, tissue });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      let from = 0;
      const drawLayer = (layer, look) => {
        drawCells({ from, count: layer.length, zoom: 1, spread: 1, ...look });
        from += layer.length;
      };
      drawLayer(MENU.far, { blur: 0.3, dim: 0.42, opacity: 0.9 });
      drawLayer(MENU.level, { blur: 0, dim: 1, opacity: 1 });
      use("virus", { sheet, pulse, time: time * 0.35, stray: 0 });
      viruses.draw(0, virusList.length / 5);
      use("player", {
        player,
        coat, sheet: cellSheet,
        gold: 0, dying: 0, time,
        facing: [0.97, -0.24],
        from: [player[0] - 15, player[1] + 3.7],
        to: player,
        trail: 0.9 + 0.2 * pulse,
        stretch: 0,
        body: 1.12,
        bitten: 0, scars: 0, shield: 0,
      });
      gl.bindVertexArray(nothing);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawLayer(MENU.near, { blur: 0.5, dim: 0.42, opacity: 0.94 });
      drawBloom();
      into(null);
      cover("final", {
        image: targets.scene.texture,
        bloom: targets.bloom[0].texture,
        player, time,
        shake: [0, 0], ring: 0, onBeat: 0, ringShown: 0, wave: 0, waveSize: 0, burst: 0, burstAt: [0, 0], burstSize: 0, hurt: 0, fog: 0, rot: 0, dark,
      });
    },

    /**
     * `calm` leaves out shaking, flashing, bending and zooming. `bar` is the status bar's height.
     * `coat` is the colour of the player's cell. `place` is where in the body it is: its number and colours.
     */
    paint(view, scenery, { calm, bar, coat, place: { place, fluid, tissue } }) {
      fit();
      const { opening, ending } = scenery;
      // The blood runs towards the start of the vein.
      breath = place === LUNGS ? [125, 35] : [0, 0];
      const playing = view.outcome === "playing";
      const lost = !playing && view.outcome !== "won";
      const rot = lost ? ending : 0;
      const clean = view.outcome === "won" ? ease(0, 0.7, ending) : 0;

      const plain = frameView(canvas.clientWidth, canvas.clientHeight, bar);
      const out = calm ? 0 : zoom;
      const wide = 1 + 0.75 * out + (calm ? 0 : 0.08 * ease(0, 1, ending));
      const [farX, farY] = plain.upright ? [6, -50] : [50, 6];
      shown = {
        upright: plain.upright,
        x: mix(plain.x, farX, out),
        y: mix(plain.y, farY, out),
        width: plain.width * wide,
        height: plain.height * wide,
      };

      const pulse = (1 - scenery.beat) ** 3 * (calm ? 0.4 : 1) * (1 - clamp(rot * 1.35));
      const player = opening < 1 ? scenery.arrival : [view.x, view.y];
      const gold = view.dashing && view.beatDash && playing ? 1 : 0;
      const dying = lost ? clamp(ending * 1.6) : 0;
      // The wall gives under the needle until it is pierced, and is tugged as it leaves.
      const [tipX, tipY] = scenery.needle;
      const dent = [tipX - (0.35 * tipY) / 0.93675, opening < 1 ? ease(-9, 0, tipY) * (1 - 0.7 * ease(0, 5, tipY)) : 0];
      cells.fill(scenery.cells);
      drops.fill(scenery.drops);
      const virusList = virusNumbers(view, scenery, ease(0.7, 1, opening));
      viruses.fill(virusList);
      const antibodyList = antibodyNumbers(scenery);
      antibodies.fill(antibodyList);

      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      into(targets.drops);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      use("drop", {});
      drops.draw(0, scenery.drops.length / 7);

      into(targets.scene);
      gl.disable(gl.BLEND);
      cover("vein", { pulse, scroll, rot, clean, dent, cave: 0, place, fluid, tissue });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      drawCells(FAR);
      drawCells(LEVEL);
      cover("liquid", { drops: targets.drops.texture });
      use("antibody", {});
      antibodies.draw(0, antibodyList.length / 5);
      use("virus", { sheet, pulse, time: clock, stray: playing ? 0 : 2.5 * ease(0, 0.4, ending) });
      viruses.draw(0, virusList.length / 5);
      use("player", {
        player,
        coat, sheet: cellSheet,
        gold,
        dying,
        time: clock,
        facing: opening < 1 ? [0.35, 0.93675] : [view.facingX, view.facingY],
        from: wake.from,
        to: wake.to,
        trail: wake.strength,
        stretch: opening < 1 ? ease(0.36, 0.46, opening) - ease(0.5, 0.75, opening) : stretch,
        body: 1 - 0.3 * dying,
        bitten: calm ? bitten * 0.4 : bitten,
        scars: playing ? [0, 1, 0.5, 0][view.lives] : 0,
        // It fills out as the dose takes hold, then lasts as long as nothing can hurt you.
        shield: playing ? view.safe * ease(1, 0.85, view.safe) : 0,
      });
      gl.bindVertexArray(nothing);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (opening < 1) cover("syringe", { needle: scenery.needle, plunger: scenery.plunger, time: clock });
      drawCells(NEAR);
      drawBloom();

      into(null);
      const jolt = calm ? 0 : hurt * hurt * 1.4;
      cover("final", {
        image: targets.scene.texture,
        bloom: targets.bloom[0].texture,
        player,
        time: clock,
        shake: [Math.sin(clock * 114) * jolt, Math.cos(clock * 138) * jolt],
        // It closes on the cell as the next beat nears, and turns gold when a dash would be on it.
        ring: PLAYER_RADIUS + 1.2 + 9 * (1 - view.beat),
        onBeat: view.onBeat ? 1 : 0,
        ringShown: playing ? (opening < 1 ? 0 : clamp(view.tick / 20)) : clamp(1 - ending * 12),
        wave: calm ? 0 : wave,
        waveSize,
        burst: burst.strength * (calm ? 0.35 : 1),
        burstAt: burst.at,
        burstSize: burst.size,
        // On the last life the edges throb with the heart.
        hurt: (calm ? hurt * 0.3 : hurt) + (playing && view.lives === 1 ? 0.12 + 0.4 * pulse : 0),
        fog: 1 - out,
        rot,
        dark,
      });
    },
  };
}

function compileAll(gl) {
  const compile = (type, source) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  // Start them all before asking about any, so the browser can compile them side by side.
  const started = Object.entries(SHADERS).map(([name, [corners, pixels]]) => {
    const shaders = [compile(gl.VERTEX_SHADER, corners), compile(gl.FRAGMENT_SHADER, pixels)];
    const program = gl.createProgram();
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    return { name, program, shaders };
  });
  return Object.fromEntries(started.map(({ name, program, shaders }) => {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = [...shaders.map((shader) => gl.getShaderInfoLog(shader)), gl.getProgramInfoLog(program)];
      throw new Error(`Shader "${name}" failed: ${log.join(" ")}`);
    }
    const uniforms = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const { name: uniform } = gl.getActiveUniform(program, i);
      uniforms[uniform] = gl.getUniformLocation(program, uniform);
    }
    return [name, { program, uniforms }];
  }));
}
