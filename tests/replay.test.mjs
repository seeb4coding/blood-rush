// Checks that the score server's replay.php plays exactly as the built module does.
// Usage: node tests/replay.test.mjs [runs]
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packInputs, readView, steady } from "../site/rush.js";
import { loadRush, playRun } from "./bot.mjs";

const rush = loadRush();
const count = Number(process.argv[2] ?? 60);

/** Wanders at any speed and dashes at whim, which the bot never does. */
function wander(seed, endless) {
  const game = rush.start(seed, endless);
  const inputs = [];
  let view = readView(game.numbers());
  let noise = seed + 1;
  const draw = () => (noise = (noise * 48271) % 2147483647) / 2147483647;
  let move = { x: 0, y: 0 };
  while (view.outcome === "playing") {
    if (draw() < 0.1) move = { x: draw() * 2.4 - 1.2, y: draw() * 2.4 - 1.2 };
    const input = steady({ ...move, dash: draw() < 0.08 });
    inputs.push(input);
    game.step(input);
    view = readView(game.numbers());
  }
  game.end();
  return { ...view, inputs };
}

const runs = Array.from({ length: count }, (_, i) => {
  // Seeds from all over the 32 bits.
  const seed = Math.imul(i, 0x9e3779b1) >>> 0;
  const endless = i % 3 === 0;
  return { seed, endless, view: i % 4 === 3 ? wander(seed, endless) : playRun(rush, seed, { endless, patient: i % 8 !== 0 }) };
});

const folder = mkdtempSync(join(tmpdir(), "rush-replay-"));
try {
  const file = join(folder, "runs.json");
  writeFileSync(file, JSON.stringify(runs.map(({ seed, endless, view }) => ({ seed, endless, inputs: packInputs(view.inputs) }))));
  const lines = execFileSync("php", [join(import.meta.dirname, "replay.php"), file], { encoding: "utf8" }).trim().split("\n");
  assert.equal(lines.length, count);
  let slowest = [0, 0];
  lines.forEach((line, i) => {
    const [result, ms] = line.split("\t");
    const { view, seed } = runs[i];
    const expected = [true, view.outcome, view.tick, view.score, view.kills, view.bosses, view.bestCombo, view.x, view.y, view.beat];
    assert.deepEqual(JSON.parse(result), expected, `seed ${seed}`);
    if (Number(ms) > slowest[0]) slowest = [Number(ms), view.tick];
  });
  const outcomes = runs.reduce((n, { view }) => ({ ...n, [view.outcome]: (n[view.outcome] ?? 0) + 1 }), {});
  console.log(`replay test passed: ${count} runs, ${JSON.stringify(outcomes)}, ${runs.reduce((n, { view }) => n + view.bosses, 0)} bosses; slowest ${slowest[0].toFixed()} ms for ${(slowest[1] / 60).toFixed()} s of play`);
} finally {
  rmSync(folder, { recursive: true, force: true });
}
