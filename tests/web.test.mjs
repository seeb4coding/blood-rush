// Checks the built module against the runs Blood's own tests pin.
// Usage: node tests/web.test.mjs [module.wasm]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { connect, readScenery, readView } from "../site/rush.js";
import { versioned } from "../tools/version.mjs";

const module = new WebAssembly.Module(readFileSync(process.argv[2] ?? "site/rush.wasm"));
assert.deepEqual(WebAssembly.Module.imports(module), []);
const instance = new WebAssembly.Instance(module);
const rush = connect(instance);

function fold(hash, numbers) {
  for (const bits of new Uint32Array(numbers.buffer)) hash = Math.imul(hash ^ bits, 0x01000193);
  return hash;
}

// web_tests.blood: "scripted run 1 plays out the same everywhere", and so on
function scriptedRun(seed) {
  const game = rush.start(seed);
  let hash = 0x811c9dc5;
  let around = 0x811c9dc5;
  for (let t = 0; t < 1200; t++) {
    assert(game.step({ x: (Math.floor(t / 40) % 3) - 1, y: (Math.floor(t / 25) % 3) - 1, dash: t % 27 === 0 }));
    hash = fold(hash, game.numbers());
    if (t % 20 === 0) around = fold(around, game.scenery());
  }
  game.end();
  return [hash >>> 0, around >>> 0];
}
assert.deepEqual([1, 2, 3].map(scriptedRun), [
  [363503766, 1357776442],
  [2772073253, 3179650849],
  [1623638183, 206985052],
]);

// web_tests.blood: "a whole run plays out the same everywhere"
const whole = rush.start(5);
let story = 0x811c9dc5;
for (let t = 0; t < 1200; t++) {
  const playing = t >= 180 && readView(whole.numbers()).outcome === "playing";
  assert(playing ? whole.step({ x: 0, y: 0, dash: false }) : whole.tell());
  if (t % 20 === 0) story = fold(fold(story, whole.numbers()), whole.scenery());
}
assert.equal(story >>> 0, 1380299303);
assert.equal(readScenery(whole.scenery()).ending, 1);
whole.end();

// Two games at once don't disturb each other, and an ended game is refused.
const [first, second] = [rush.start(5), rush.start(5)];
first.step({ x: 1, y: 0, dash: false });
assert.notDeepEqual(first.numbers(), second.numbers());
assert.equal(readView(second.numbers()).viruses.length, 4);
first.end();
assert.equal(first.step({ x: 0, y: 0, dash: false }), false);
assert.equal(first.numbers().length, 0);
assert.equal(first.scenery().length, 0);
assert.equal(first.tell(), false);

// A buffer too short for the view or the scenery is left alone.
const { rush_new, rush_view, rush_scene, blood_alloc } = instance.exports;
assert.equal(rush_view(rush_new(1, 0), blood_alloc(8, 16) >>> 0, 2), 0);
assert.equal(rush_scene(rush_new(1, 0), blood_alloc(8, 16) >>> 0, 2), 0);

// Many runs one after another must not use up the module's memory.
for (let seed = 0; seed < 3000; seed++) rush.start(seed).end();

// The page names the version of every file it uses.
const page = readFileSync("site/index.html", "utf8");
assert.equal(page, versioned(page), "Run: node tools/version.mjs");

const start = performance.now();
scriptedRun(4);
console.log(`web test passed; a tick takes ${((performance.now() - start) / 1200).toFixed(4)} ms`);
