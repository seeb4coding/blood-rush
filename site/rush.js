// Wraps the Blood module: starts games, steps them and reads what to draw.
/** Room for the longest scenery; web_tests.blood checks that it fits. */
const BUFFER_NUMBERS = 4096;
const VIEW_HEADER = 24;
const NUMBERS_PER_VIRUS = 4;
/** How long nothing can hurt you after a bite, in ticks. */
const SAFE_TICKS = 90;
const SCENERY_HEADER = 12;
const NUMBERS_PER_CELL = 5;
const NUMBERS_PER_DROP = 7;
const OUTCOMES = ["playing", "won", "wounded", "infected"];
const KINDS = ["common", "armoured", "hunter", "boss"];

export const VEIN = { width: 160, height: 100 };
export const RUN_SECONDS = 90;
/** This many viruses at once lose the run. */
export const INFECTION_LIMIT = 40;
export const TICKS_PER_SECOND = 60;
export const BOSS_HEALTH = 8;
/** The wait after a dash ends before the next, in ticks. */
export const DASH_REST_TICKS = 14;
/** Every this many combos sets off a pulse, which reaches this far. */
export const PULSE_EVERY = 5;
export const PULSE_REACH = 30;

/** Steps of a move in a recording, from still to full speed. */
const MOVE_STEPS = 127;

/** An input rounded to what a recording can hold. Play this one, so that a replay matches. */
export function steady({ x, y, dash }) {
  const length = Math.max(1, Math.hypot(x, y));
  const round = (n) => Math.round((n / length) * MOVE_STEPS) / MOVE_STEPS;
  return { x: round(x), y: round(y), dash };
}

/** Steady inputs as text, for the score server to play again: replay.php reads it. */
export function packInputs(inputs) {
  const bytes = inputs.flatMap(({ x, y, dash }) => [Math.round(x * MOVE_STEPS) + MOVE_STEPS, Math.round(y * MOVE_STEPS) + MOVE_STEPS, dash ? 1 : 0]);
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.slice(i, i + 8192));
  return btoa(text);
}

export function connect(instance) {
  const blood = instance.exports;
  blood.__wasm_call_ctors?.();
  const buffer = blood.blood_alloc(BUFFER_NUMBERS * 4, 16) >>> 0;
  if (!buffer) throw new Error("The game module is out of memory");

  function read(list, handle) {
    const count = list(handle, buffer, BUFFER_NUMBERS) >>> 0;
    // Memory can move when it grows, so look it up each time.
    return new Float32Array(blood.memory.buffer, buffer, count).slice();
  }

  return {
    start(seed, endless = false) {
      const handle = blood.rush_new(seed, endless ? 1 : 0);
      return {
        step: (input) => blood.rush_step(handle, input.x, input.y, input.dash ? 1 : 0) === 1,
        /** Moves on the story before the game's first step, or after its last. */
        tell: () => blood.rush_story(handle) === 1,
        /** The raw numbers, in the order web.blood writes them. */
        numbers: () => read(blood.rush_view, handle),
        scenery: () => read(blood.rush_scene, handle),
        end: () => blood.rush_free(handle),
      };
    },
  };
}

export function readView(numbers) {
  const viruses = [];
  for (let i = VIEW_HEADER; i < numbers.length; i += NUMBERS_PER_VIRUS) {
    viruses.push({ x: numbers[i], y: numbers[i + 1], kind: KINDS[numbers[i + 2]], id: numbers[i + 3] });
  }
  return {
    outcome: OUTCOMES[numbers[0]],
    tick: numbers[1],
    beat: numbers[2],
    onBeat: numbers[3] === 1,
    infection: numbers[4],
    score: numbers[5],
    combo: numbers[6],
    lives: numbers[7],
    x: numbers[8],
    y: numbers[9],
    facingX: numbers[10],
    facingY: numbers[11],
    dashing: numbers[12] > 0,
    beatDash: numbers[13] === 1,
    /** How much is left of the time when nothing can hurt you, from 1 down to 0. */
    safe: numbers[14] / SAFE_TICKS,
    /** Totals for the run so far. */
    kills: numbers[16],
    bosses: numbers[17],
    bestCombo: numbers[18],
    dashes: numbers[19],
    beatDashes: numbers[20],
    pulses: numbers[21],
    glances: numbers[22],
    /** 0 when there is no boss. */
    bossHealth: numbers[23],
    viruses,
  };
}

/**
 * Red cells are x, y, tumble, size, sickness; droplets are x, y, x speed, y speed, life, size,
 * fluid; antibodies are x, y, angle, life, gold.
 */
export function readScenery(numbers) {
  const drops = SCENERY_HEADER + numbers[0] * NUMBERS_PER_CELL;
  const antibodies = drops + numbers[1] * NUMBERS_PER_DROP;
  return {
    /** How far through the opening and the ending, from 0 to 1. */
    opening: numbers[3],
    ending: numbers[4],
    beat: numbers[5],
    needle: [numbers[6], numbers[7]],
    plunger: numbers[8],
    arrival: [numbers[9], numbers[10]],
    /** How many viruses, from the first, have dissolved after a win. */
    dissolved: numbers[11],
    cells: numbers.subarray(SCENERY_HEADER, drops),
    drops: numbers.subarray(drops, antibodies),
    antibodies: numbers.subarray(antibodies),
  };
}
