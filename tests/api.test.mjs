// Checks the score API on PHP's own server, with a database of its own.
// Usage: node tests/api.test.mjs (needs php with pdo_sqlite, and the built module)
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packInputs } from "../site/rush.js";
import { loadRush, playRun } from "./bot.mjs";

const folder = mkdtempSync(join(tmpdir(), "rush-"));
const RUSH_DB = join(folder, "test.sqlite");
const port = await new Promise((done) => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => done(port));
  });
});
const base = `http://127.0.0.1:${port}/api`;
const server = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", "site"], { env: { ...process.env, RUSH_DB }, stdio: "ignore" });

/** Runs SQL behind the server's back, to move its clock or forget its limits. */
const sql = (text) => execFileSync("php", ["-r", '$d = new PDO("sqlite:" . $argv[1]); $d->exec("PRAGMA busy_timeout=5000"); $d->exec($argv[2]);', "--", RUSH_DB, text]);

async function call(path, body, headers = {}) {
  const response = await fetch(`${base}/${path}`, body === undefined ? { headers } : {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: response.status, ...(await response.json()) };
}
const keyOf = (n) => n.toString(16).padStart(32, "0");
const rush = loadRush();
/** Plays badly for a short, low-scoring run; `patient` plays well. */
const played = (started, options) => playRun(rush, started.seed, { patient: false, ...options });

/** Starts a run that began long enough ago for any score. */
async function begin(mode = "classic") {
  const started = await call("start.php", { mode });
  assert.equal(started.status, 200);
  sql(`UPDATE runs SET started_at = started_at - 3600 WHERE id = '${started.run}'`);
  return started;
}
const submit = ({ run }, name, key, inputs) => call("submit.php", { run, name, key: keyOf(key), inputs });
/** Starts a run, plays it and hands it in. */
async function playAndSubmit(name, key, mode = "classic", options = {}) {
  const started = await begin(mode);
  const view = played(started, { endless: mode === "endless", ...options });
  return { ...(await submit(started, name, key, packInputs(view.inputs))), view };
}

try {
  for (let tries = 0; ; tries++) {
    try {
      await call("top.php");
      break;
    } catch (error) {
      if (tries > 50) throw error;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  assert.deepEqual(await call("top.php"), { status: 200, classic: [], daily: [], endless: [] });

  // Requests that aren't what the page sends.
  assert.equal((await call("start.php")).status, 405);
  assert.equal((await call("start.php", { mode: "cheat" })).status, 422);
  assert.equal((await call("start.php", "{")).status, 400);
  assert.equal((await call("start.php", { mode: "classic", pad: "x".repeat(3000) })).status, 413);
  assert.equal((await call("start.php", { mode: "classic" }, { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await call("start.php", { mode: "classic" }, { Origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await call("start.php", { mode: "classic" }, { "Sec-Fetch-Site": "cross-site" })).status, 403);

  // Seeds: the same for everyone each day, and otherwise fresh.
  const [first, second] = [await call("start.php", { mode: "daily" }), await call("start.php", { mode: "daily" })];
  assert.equal(first.seed, second.seed);
  assert.notEqual(first.run, second.run);
  assert.notEqual((await call("start.php", { mode: "classic" })).seed, (await call("start.php", { mode: "classic" })).seed);

  // A run counts once, can't be invented, and can't be handed in before it could have been played.
  const run = await begin();
  const view = played(run);
  const tape = packInputs(view.inputs);
  assert.deepEqual(await submit(run, "Asha", 1, tape), { status: 200, rank: 1, best: view.score, mode: "classic", score: view.score });
  assert.equal((await submit(run, "Asha", 1, tape)).status, 409);
  assert.equal((await submit({ run: keyOf(7) }, "Asha", 1, tape)).status, 404);
  const quick = await call("start.php", { mode: "classic" });
  assert.equal((await submit(quick, "Asha", 1, packInputs(played(quick).inputs))).status, 422);
  const stale = await begin();
  sql(`UPDATE runs SET started_at = started_at - 86400 WHERE id = '${stale.run}'`);
  assert.equal((await submit(stale, "Asha", 1, packInputs(played(stale).inputs))).status, 404);

  // Two copies at once: only one is saved.
  const twice = await begin();
  const copy = packInputs(played(twice).inputs);
  const statuses = (await Promise.all([submit(twice, "Asha", 1, copy), submit(twice, "Asha", 1, copy)])).map((r) => r.status);
  assert.deepEqual(statuses.sort(), [200, 409]);

  // A score the page claims counts for nothing, and a page from before recordings is told to refresh.
  const old = await begin();
  const claim = { run: old.run, name: "Asha", key: keyOf(1), score: 15000, kills: 150, bosses: 0, best_combo: 40, ticks: 5400, won: true };
  assert.match((await call("submit.php", claim)).error, /Refresh/);
  const truth = played(old);
  assert.equal((await call("submit.php", { ...claim, inputs: packInputs(truth.inputs) })).score, truth.score);

  // Recordings that aren't of a whole run from this seed. Each uses its run up.
  for (const forge of [
    ({ inputs }) => packInputs(inputs.slice(0, -1)),
    ({ inputs }) => packInputs([...inputs, inputs[0]]),
    ({ inputs }) => packInputs(inputs).slice(4) + "AAE=",
    () => packInputs(playRun(rush, 12345).inputs),
    () => packInputs(Array.from({ length: 5400 }, () => ({ x: 0, y: 0, dash: false }))),
    ({ inputs }) => btoa("\xff" + atob(packInputs(inputs)).slice(1)),
  ]) {
    const started = await begin();
    assert.equal((await submit(started, "Asha", 1, forge(played(started)))).status, 422, String(forge));
    assert.equal((await submit(started, "Asha", 1, packInputs(played(started).inputs))).status, 409);
  }
  const honest = await begin();
  for (const junk of ["", "***", 5, ["a"], "A".repeat(220000)]) {
    assert.ok([413, 422].includes((await submit(honest, "Asha", 1, junk)).status));
  }

  // Names: safe to show, and owned by whoever used them first. A refused name doesn't lose the run.
  const good = packInputs(played(honest).inputs);
  for (const name of ["<b>hi</b>", "a", "x".repeat(17), " Asha", "As  ha", "A\u202Esha", "Asha\n", "", null, "' OR 1=1 --"]) {
    assert.equal((await submit(honest, name, 1, good)).status, 422, JSON.stringify(name));
  }
  assert.equal((await submit(honest, "ASHA", 2, good)).status, 409);
  assert.equal((await submit(honest, "அகிலா", 2, good)).status, 200);

  // Whatever the real game gives is accepted, and the top 10 has one row a player, best first.
  sql("DELETE FROM runs");
  const best = {};
  for (let n = 0; n < 14; n++) {
    const player = n % 12;
    const { status, error, score, view: end } = await playAndSubmit(`Player ${player}`, 100 + player, "endless", { patient: n % 4 !== 0 });
    assert.equal(status, 200, error);
    assert.equal(score, end.score);
    best[`Player ${player}`] = Math.max(best[`Player ${player}`] ?? 0, score);
  }
  const { endless, classic, daily } = await call("top.php");
  assert.deepEqual(endless.map((row) => row.score), Object.values(best).sort((a, b) => b - a).slice(0, 10));
  for (const { name, score } of endless) assert.equal(score, best[name]);
  assert.equal(classic.length, 2);
  assert.equal(daily.length, 0);

  // A draw goes to whoever got there first.
  sql("UPDATE scores SET score = 1000000 WHERE player_id IN (SELECT id FROM players WHERE name IN ('Player 3', 'Player 5'))");
  assert.deepEqual((await call("top.php")).endless.slice(0, 2).map((row) => row.name), ["Player 3", "Player 5"]);

  // Yesterday's daily scores make way for today's.
  assert.equal((await playAndSubmit("Asha", 1, "daily")).status, 200);
  assert.equal((await call("top.php")).daily.length, 1);
  sql("UPDATE scores SET day = '2000-01-01' WHERE mode = 'daily'");
  assert.equal((await call("top.php")).daily.length, 0);

  // One address can't start runs without end.
  sql("DELETE FROM runs");
  const starts = [];
  for (let i = 0; i < 61; i++) starts.push((await call("start.php", { mode: "classic" })).status);
  assert.deepEqual([starts.filter((s) => s === 200).length, starts.at(-1)], [60, 429]);
  console.log("api test passed");
} finally {
  const gone = new Promise((done) => server.once("exit", done));
  server.kill();
  await gone;
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
