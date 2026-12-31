// A player with decent aim, as `hunt` in game_tests.blood: heads for the nearest virus and dashes
// on the beat when close, or at once if not `patient`.
import { readFileSync } from "node:fs";
import { connect, readView, steady } from "../site/rush.js";

export function loadRush(path = "site/rush.wasm") {
  return connect(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path))));
}

/** Plays a run to its end, or for `mostTicks`, and returns the last view with the `inputs` played. */
export function playRun(rush, seed, { endless = false, patient = true, mostTicks = Infinity } = {}) {
  const game = rush.start(seed, endless);
  let view = readView(game.numbers());
  const inputs = [];
  while (view.outcome === "playing" && view.tick < mostTicks) {
    let best = Infinity;
    let aim = { x: 0, y: 0 };
    for (const virus of view.viruses) {
      const gap = { x: virus.x - view.x, y: virus.y - view.y };
      const square = gap.x ** 2 + gap.y ** 2;
      if (square < best) [best, aim] = [square, gap];
    }
    const ready = !patient || view.onBeat;
    const retreat = best < 196 && !ready;
    const input = steady({ x: retreat ? -aim.x : aim.x, y: retreat ? -aim.y : aim.y, dash: best < 625 && ready });
    inputs.push(input);
    game.step(input);
    view = readView(game.numbers());
  }
  game.end();
  return { ...view, inputs };
}
