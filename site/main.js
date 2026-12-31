import { watchControls } from "./controls.js";
import { createPainter } from "./draw.js";
import { BOSS_HEALTH, connect, DASH_REST_TICKS, INFECTION_LIMIT, readScenery, readView, RUN_SECONDS, steady, TICKS_PER_SECOND } from "./rush.js";
import { FIRST_LOOK, LOOKS, MEDALS, medalFor, PLACES, recall, remember, startRun, submitRun, topScores } from "./scores.js";
import { pauseSound, play, toggleMute, wakeSound } from "./sound.js";

const TICK_MS = 1000 / TICKS_PER_SECOND;
/** After a long stall, slow the game down rather than racing to catch up. */
const MOST_TICKS_PER_FRAME = 5;
/** Slower than this on average, in milliseconds a frame, and the picture is made coarser. */
const SLOW_FRAME = 22;
/** The opening is told this many times faster after the first run. */
const REPLAY_SPEED = 2;
/** An ending can't be skipped before this share of it, as the player may still be dashing. */
const SKIP_ENDING_FROM = 0.25;
const ENDINGS = {
  won: ["You survived", "The blood is clean. You outlasted the infection."],
  wounded: ["Game over", "The infection overran you. Dash through viruses; touching them any other time hurts."],
  infected: ["Game over", "Too many viruses. Kill them before they split."],
};
const MODES = ["classic", "daily", "endless"];

const $ = (selector) => document.querySelector(selector);
const canvas = $("canvas");
const panel = $("#panel");
const button = $("#go");
const note = $("#note");
const controls = watchControls(canvas, $("#dash"), $("#stick"), {
  toVein: (point) => painter.toVein(point),
  turn: (direction) => painter.turn(direction),
});

let rush;
let painter;
let game = null;
let view = null;
let scenery = null;
let calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
/** title, opening, playing, ending, over (the ending goes on behind the panel) or leaving. */
let stage = "title";
let storySpeed = 1;
/** Whether the menu's own scene is on screen, rather than the vein. */
let inMenu = true;
const touches = matchMedia("(pointer: coarse)").matches;
let running = false;
/** The tick the last dash ended on, and how much of the picture's top the status bar covers. */
let dashEnded = -DASH_REST_TICKS;
let bar = 0;
let last = 0;
let owed = 0;
let usualGap = TICK_MS;
/** The mode picked for the next run, and that of the run in play. */
let mode = recall("mode", "classic");
let runMode = "classic";
/** The server's `{ run, seed }` for the run in play, until its score is saved. Null if unranked. */
let ticket = null;
/** Every tick's input in the run in play, for the server to play again. */
let inputs = [];
/** The next run's ticket, once the server has answered. */
let next = null;
let starting = false;
let saving = false;
let boards = null;
/** The best score in each mode; the daily one counts only on its `day`. */
const bests = recall("bests", {});
let look = LOOKS.find(({ name }) => name === recall("look", "")) ?? FIRST_LOOK;
let placeNow = Math.max(PLACES.findIndex(({ name }) => name === recall("place", "")), 0);

function enter(name) {
  stage = name;
  document.body.dataset.stage = name;
}

/** `sort` is menu, over (a menu with the last run's result) or plain. */
function showPanel(title, text, action, sort = "plain") {
  panel.dataset.view = sort;
  $("#title").textContent = title;
  $("#text").textContent = text;
  $("#go span").textContent = action;
  button.hidden = !action;
  panel.hidden = false;
  // The result comes first, even where the button is further down.
  panel.scrollTo({ top: 0, behavior: "instant" });
  if (action) button.focus({ preventScroll: true });
}

const today = () => new Date().toISOString().slice(0, 10);
const bestOf = (name) => (name === "daily" && bests.day !== today() ? 0 : bests[name] ?? 0);
const mostEver = () => bests.ever ?? 0;

function showMode() {
  for (const radio of document.querySelectorAll("[name=mode]")) radio.checked = radio.value === mode;
  const best = bestOf(mode);
  $("#about").textContent = best ? `Your best: ${best}` : "";
  showBoard();
}

function showBoard() {
  $("#board-mode").textContent = `${mode[0].toUpperCase()}${mode.slice(1)} mode`;
  const rows = boards?.[mode] ?? [];
  const me = $("#name").value.trim().toLowerCase();
  // Names come from other players, so they only ever go in as text.
  $("#top").replaceChildren(...rows.map(({ name, score }) => {
    const row = document.createElement("li");
    row.classList.toggle("me", name.toLowerCase() === me);
    const who = document.createElement("span");
    who.textContent = name;
    const points = document.createElement("b");
    points.textContent = score;
    const medal = medalFor(score);
    if (medal) {
      points.style.setProperty("--medal", medal.css);
      points.title = `${medal.name} medal`;
    }
    row.append(who, points);
    return row;
  }), ...Array.from({ length: boards ? 10 - rows.length : 0 }, () => {
    const row = document.createElement("li");
    row.className = "open";
    row.ariaHidden = "true";
    return row;
  }));
  $("#board-note").textContent = boards ? (rows.length ? "" : "No scores yet. Play now and take first place.") : "The Top 10 can't be reached. You can still play.";
}

async function refreshBoards() {
  try {
    boards = await topScores();
  } catch {
    boards = null;
  }
  showBoard();
}

function showLooks() {
  $("#looks div").replaceChildren(...LOOKS.map((choice) => {
    const locked = mostEver() < choice.from;
    const label = document.createElement("label");
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: "look", checked: choice === look, disabled: locked });
    radio.setAttribute("aria-label", locked ? `${choice.name}: score ${choice.from} to unlock` : choice.name);
    label.title = radio.getAttribute("aria-label");
    label.style.setProperty("--coat", choice.css);
    radio.addEventListener("change", () => {
      look = choice;
      remember("look", look.name);
      if (!running && calm) paint();
    });
    const swatch = document.createElement("i");
    if (painter) swatch.append(painter.portrait(choice.coat, 128));
    else swatch.innerHTML = '<svg viewBox="0 0 40 40" aria-hidden="true"><use href="#i-cell"/></svg>';
    label.append(radio, swatch);
    return label;
  }));
  const locked = LOOKS.find(({ from }) => from > mostEver());
  $("#look-note").textContent = locked ? `Score ${locked.from} in one run to unlock ${locked.name.toLowerCase()}.` : "Every colour unlocked.";
}

function showPlaces() {
  $("#places div").replaceChildren(...PLACES.map(({ name, css }, i) => {
    const label = document.createElement("label");
    const radio = Object.assign(document.createElement("input"), { type: "radio", name: "place", checked: i === placeNow });
    const words = Object.assign(document.createElement("span"), { textContent: name });
    words.style.setProperty("--place", css);
    radio.addEventListener("change", () => {
      placeNow = i;
      remember("place", name);
      if (!running && calm) paint();
    });
    label.append(radio, words);
    return label;
  }));
}

/** Works out what the finished run earned: medals, new looks and a best score. */
function reward() {
  const medal = medalFor(view.score);
  const isBest = view.score > bestOf(runMode);
  const unlocked = LOOKS.filter(({ from }) => from > mostEver() && from <= view.score);
  if (isBest) {
    bests[runMode] = view.score;
    if (runMode === "daily") bests.day = today();
  }
  bests.ever = Math.max(mostEver(), view.score);
  remember("bests", bests);

  const words = [medal ? `${medal.name} medal.` : `Score ${MEDALS[0].from} to earn a Bronze medal.`];
  if (isBest && view.score) words.unshift("New best!");
  if (unlocked.length) words.push(`${unlocked.map(({ name }) => name).join(" and ")} colour unlocked.`);
  $("#medal").textContent = words.join(" ");
  $("#medal").classList.toggle("won", Boolean(medal));
  $("#medal").style.setProperty("--medal", medal?.css ?? "");
  const share = view.dashes ? Math.round((100 * view.beatDashes) / view.dashes) : 0;
  const tally = { "Your score": view.score, "Best score": bestOf(runMode), Kills: view.kills, Combo: view.bestCombo, "On beat": `${share}%`, Pulses: view.pulses, Bosses: view.bosses };
  $("#tally").replaceChildren(...Object.entries(tally).map(([term, value]) => {
    const pair = document.createElement("div");
    pair.append(Object.assign(document.createElement("dt"), { textContent: term }), Object.assign(document.createElement("dd"), { textContent: typeof value === "number" ? value.toLocaleString("en") : value }));
    return pair;
  }));
}

/** Hands in the finished run under the name given. */
async function save() {
  const name = $("#name").value.trim();
  if (!ticket || saving || stage !== "over") return;
  if (!name) {
    $("#saved").textContent = "Enter a name to join the Top 10.";
    return;
  }
  saving = true;
  $("#save").disabled = true;
  $("#saved").textContent = "Saving…";
  const mine = ticket;
  try {
    const { rank, best } = await submitRun(mine.run, name, inputs);
    // Another run may have begun in the meantime.
    if (ticket === mine) {
      ticket = null;
      $("#save").hidden = true;
      $("#saved").textContent = `${rank <= 10 ? "You're in the Top 10!" : "Saved."} You are number ${rank} with ${best}.`;
    }
    await refreshBoards();
  } catch (error) {
    if (ticket === mine) $("#saved").textContent = error.refused ? error.message : "The score couldn't be sent. Try again.";
  } finally {
    saving = false;
    $("#save").disabled = false;
  }
}

function showStatus() {
  [...$("#lives").children].forEach((heart, i) => {
    heart.classList.toggle("lost", i >= view.lives);
    heart.classList.toggle("last", view.lives === 1 && i === 0);
  });
  $("#lives").setAttribute("aria-label", `${view.lives} ${view.lives === 1 ? "life" : "lives"} left`);
  $("#score").textContent = view.score.toLocaleString("en");
  $("#combo").textContent = view.combo ? `×${Math.min(view.combo + 1, 10)}` : "";
  const gone = view.tick / TICKS_PER_SECOND;
  const endless = runMode === "endless";
  $("#clock").setAttribute("aria-label", endless ? "Time survived" : "Time left");
  const seconds = endless ? Math.floor(gone) : Math.ceil(RUN_SECONDS - gone);
  $("#time").textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  $("#hand").style.strokeDashoffset = endless ? 0 : gone / RUN_SECONDS;
  $("#clock").classList.toggle("ending", !endless && RUN_SECONDS - gone <= 10);
  $("#boss").hidden = !view.bossHealth;
  $("#boss").setAttribute("aria-valuemax", BOSS_HEALTH);
  $("#boss").setAttribute("aria-valuenow", view.bossHealth);
  [...$("#boss div").children].forEach((pip, i) => pip.classList.toggle("lost", i >= view.bossHealth));
  const infection = $("#infection");
  infection.dataset.level = view.infection >= 0.75 ? "danger" : view.infection >= 0.45 ? "high" : "low";
  infection.setAttribute("aria-valuemax", INFECTION_LIMIT);
  infection.setAttribute("aria-valuenow", view.viruses.length);
  infection.style.setProperty("--full", view.infection);
  infection.querySelector("b").textContent = `${Math.round(view.infection * 100)}%`;
  const charge = view.dashing ? 0 : Math.min((view.tick - dashEnded) / DASH_REST_TICKS, 1);
  $("#dash").style.setProperty("--charge", charge);
  $("#dash").classList.toggle("gold", view.onBeat && charge === 1);
}

/** Tells what a bite cost, by the cell and on the heart it took. */
function showBite() {
  tellNote(view.lives === 1 ? "Last life!" : `${view.lives} lives left`, view.lives === 1 ? "last" : "");
  shake($("#lives").children[view.lives]);
}

/** Shows a few words by the cell. `sort` is last, gold or nothing. */
function tellNote(text, sort = "") {
  note.textContent = text;
  note.className = sort;
  const { x, y } = painter.toCanvas(view);
  const half = note.offsetWidth / 2 + 8;
  const across = Math.min(Math.max(x, half), canvas.clientWidth - half);
  // Clear of the beat ring: above it, or below where there is no room above.
  const beside = painter.toCanvas({ x: view.x + 15, y: view.y });
  const clear = Math.hypot(beside.x - x, beside.y - y);
  const down = y - clear - 60 > $("header").offsetHeight ? y - clear - 26 : y + clear + 10;
  const place = (rise, size) => `translate(${across}px, ${down - rise}px) translateX(-50%) scale(${size})`;
  note.animate([
    { opacity: 0, transform: place(0, calm ? 1 : 0.5) },
    { opacity: 1, transform: place(6, calm ? 1 : 1.15), offset: 0.12 },
    { opacity: 1, transform: place(14, 1), offset: 0.75 },
    { opacity: 0, transform: place(30, 1) },
  ], { duration: 1900, easing: "ease-out" });
}

function shake(element) {
  if (calm) return;
  const at = (x, turn, size) => ({ transform: `translateX(${x}px) rotate(${turn}deg) scale(${size})` });
  element.animate([at(0, 0, 1), at(-3, -14, 1.35), at(3, 12, 1.35), at(-2, -8, 1.2), at(0, 0, 1)], 420);
}

function newGame() {
  game?.end();
  ticket = next?.ticket ?? null;
  runMode = next?.mode ?? "classic";
  next = null;
  inputs = [];
  game = rush.start(ticket?.seed ?? crypto.getRandomValues(new Uint32Array(1))[0], runMode === "endless");
  view = readView(game.numbers());
  scenery = readScenery(game.scenery());
  painter.reset(view);
  dashEnded = -DASH_REST_TICKS;
}

function paint() {
  const place = { place: placeNow, ...PLACES[placeNow] };
  if (inMenu) {
    painter.paintMenu({ calm, coat: look.coat, place });
    return;
  }
  // Behind the result it stays as it was in play, so that the picture doesn't jump.
  if (stage !== "over") bar = $("header").offsetHeight;
  painter.paint(view, scenery, { calm, bar, coat: look.coat, place });
}

/** Keeps the menu's scene moving until the game starts, or holds it still for calm effects. */
function animateMenu(now) {
  if (stage !== "title") return;
  paint();
  if (calm) return;
  noteSpeed(now);
  requestAnimationFrame(animateMenu);
}

/** Makes the picture coarser if frames are slow to come. */
function noteSpeed(now) {
  usualGap += (Math.min(now - last, 100) - usualGap) * 0.03;
  last = now;
  if (usualGap > SLOW_FRAME) {
    painter.coarsen();
    usualGap = TICK_MS;
  }
}

function label(control, text, on) {
  control.setAttribute("aria-label", text);
  control.title = text;
  control.classList.toggle("off", !on);
}


/** Moves the game or its story on by one tick, and plays what happened. */
function advance() {
  const [before, sceneryBefore] = [view, scenery];
  let kept;
  if (stage === "playing") {
    const input = steady(controls.take(before));
    inputs.push(input);
    kept = game.step(input);
  } else kept = game.tell();
  if (!kept) throw new Error("The game was lost from memory");
  view = readView(game.numbers());
  scenery = readScenery(game.scenery());
  painter.tick(before, view, scenery);

  if (scenery.beat < sceneryBefore.beat) soundHeart();
  if (view.dashing && !before.dashing) play.dash(view.beatDash);
  if (before.dashing && !view.dashing) dashEnded = view.tick;
  if (view.score > before.score) play.kill(view.combo);
  if (view.combo > before.combo && !calm) $("#combo").animate([{ scale: 1.7 }, { scale: 1 }], { duration: 260, easing: "ease-out" });
  if (view.pulses > before.pulses) {
    play.pulse();
    buzz(30);
    tellNote("Antibody pulse!", "gold");
  }
  if (view.glances > before.glances) {
    play.glance();
    tellNote("Armoured! Dash on gold");
  }
  if (view.bossHealth && !before.bossHealth) {
    play.bossArrives();
    tellNote("The boss is here!", "last");
  } else if (view.bossHealth < before.bossHealth) play.bossStruck();
  if (view.lives < before.lives) {
    play.hurt();
    buzz(90);
    if (view.lives) showBite();
  }
}

function soundHeart() {
  if (stage === "playing") play.beat(view.combo, 60 / (70 + 70 * view.infection), 1);
  else if (stage === "opening") play.beat(0, 1 / storySpeed, 0.25 + 0.75 * scenery.opening);
  else if (stage === "ending") play.beat(0, 1, 0.9 - 0.5 * scenery.ending);
}

function tick() {
  if (stage === "leaving" && painter.isDark() && next) {
    newGame();
    if (!inMenu) storySpeed = REPLAY_SPEED;
    inMenu = false;
    open();
  }
  for (let i = 0; i < (stage === "opening" ? storySpeed : 1); i++) advance();
  if (stage === "opening" && scenery.opening === 1) startPlaying();
  if (stage === "playing" && view.outcome !== "playing") {
    enter("ending");
    if (view.outcome === "won") play.win();
    else play.lose();
  }
  if (stage === "ending" && scenery.ending === 1) finish();
}

function open() {
  enter("opening");
  play.inject(3 / storySpeed);
}

/** A buzz in the hand, on phones that can. */
function buzz(milliseconds) {
  if (!calm && touches) navigator.vibrate?.(milliseconds);
}

function startPlaying() {
  if (touches && !recall("coached", false)) {
    $("#coach").hidden = false;
    remember("coached", true);
    setTimeout(() => ($("#coach").hidden = true), 7000);
  }
  controls.forgetDash();
  enter("playing");
}

function finish() {
  enter("over");
  const [title, text] = ENDINGS[view.outcome];
  reward();
  showLooks();
  showMode();
  $("#saved").textContent = ticket ? "" : "This run was played offline, so it isn't ranked.";
  if (ticket && !view.score) {
    ticket = null;
    $("#saved").textContent = "Kill a virus to join the Top 10.";
  }
  $("#save").hidden = !ticket;
  showPanel(title, text, "Play again", "over");
  if (!ticket) return;
  if ($("#name").value.trim()) save();
  else if (matchMedia("(pointer: fine)").matches) $("#name").focus({ preventScroll: true });
}

/** Cuts the story short. */
function skip() {
  if (!running) return;
  if (stage === "opening") startPlaying();
  else if (stage === "ending" && scenery.ending > SKIP_ENDING_FROM) finish();
}

function frame(now) {
  if (!running) return;
  owed = Math.min(owed + now - last, MOST_TICKS_PER_FRAME * TICK_MS);
  noteSpeed(now);
  while (owed >= TICK_MS) {
    owed -= TICK_MS;
    tick();
  }
  paint();
  showStatus();
  requestAnimationFrame(frame);
}

/** Starts a run, or goes on with a paused one unless a `fresh` one is asked for. */
async function go(fresh = false) {
  if (starting) return;
  fresh ||= stage === "title" || stage === "over";
  // Before any wait, or the browser wouldn't count it as the player's doing.
  wakeSound();
  if (fresh) {
    starting = true;
    button.disabled = true;
    const chosen = mode;
    let got = null;
    let trouble = "";
    try {
      got = await startRun(chosen);
    } catch (error) {
      if (error.refused) trouble = error.message;
      else if (chosen === "daily") trouble = "The daily run needs the score server, which can't be reached. Try another mode.";
    }
    starting = false;
    button.disabled = false;
    if (trouble) {
      $("#about").textContent = trouble;
      if (panel.dataset.view === "plain") $("#text").textContent = trouble;
      return;
    }
    next = { ticket: got, mode: chosen };
  }
  controls.release();
  panel.hidden = true;
  canvas.focus();
  if (fresh) {
    enter("leaving");
    painter.leave();
  }
  if (running) return;
  running = true;
  owed = 0;
  last = performance.now();
  requestAnimationFrame(frame);
}

function showTop() {
  $("#board").scrollIntoView({ block: "center" });
}

function pause() {
  if (!running || stage === "over" || stage === "leaving") return;
  running = false;
  pauseSound();
  controls.release();
  showPanel("Paused", "Your run is waiting.", "Continue");
}

/** Gives up the run, if there is one, and goes back to the menu. */
function toMenu() {
  if (starting) return;
  running = false;
  next = null;
  newGame();
  inMenu = true;
  storySpeed = REPLAY_SPEED;
  enter("title");
  showLooks();
  showMode();
  showPanel("", "", "Play", "menu");
  animateMenu(performance.now());
}

button.addEventListener("click", () => go());
$("#restart").addEventListener("click", () => go(true));
$("#menu").addEventListener("click", toMenu);
$("#leaders").addEventListener("click", showTop);
$("#pause").addEventListener("click", pause);
function changeSound() {
  const muted = toggleMute();
  label($("#mute"), muted ? "Sound off" : "Sound on", !muted);
  $("#sound").checked = !muted;
}
$("#mute").addEventListener("click", () => {
  changeSound();
  if (running && panel.hidden) canvas.focus();
});
$("#sound").addEventListener("change", changeSound);
$("#open-settings").addEventListener("click", () => {
  pause();
  $("#settings").showModal();
});
$("#effects").checked = !calm;
$("#effects").addEventListener("change", () => {
  calm = !$("#effects").checked;
  if (stage === "title") animateMenu(performance.now());
  else if (view && !running) paint();
});
$("#show-top").addEventListener("click", showTop);
$("#help").addEventListener("click", () => {
  $("#guide").scrollIntoView();
  $("#guide").focus({ preventScroll: true });
});
addEventListener("blur", pause);
// Phones switch apps without a blur.
document.addEventListener("visibilitychange", () => document.hidden && pause());
addEventListener("keydown", (event) => {
  if (event.code === "Escape") pause();
  else if (!event.repeat && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLInputElement)) skip();
});
canvas.addEventListener("pointerdown", skip);
addEventListener("resize", () => view && paint());
canvas.addEventListener("webglcontextlost", () => {
  running = false;
  pauseSound();
  showPanel("The picture was lost", "Your graphics card dropped the game. Refresh to start again.", "");
});
for (const radio of document.querySelectorAll("[name=mode]")) {
  radio.addEventListener("change", () => {
    mode = radio.value;
    remember("mode", mode);
    showMode();
  });
}
$("#name").value = recall("name", "");
$("#name").addEventListener("input", () => {
  remember("name", $("#name").value.trim());
  showBoard();
});
$("#player").addEventListener("submit", (event) => {
  event.preventDefault();
  if (ticket && stage === "over") save();
  else button.focus();
});
$("#boss div").append(...Array.from({ length: BOSS_HEALTH }, () => document.createElement("i")));
if (!MODES.includes(mode)) mode = "classic";
showPlaces();
showLooks();
showMode();
$("#board-note").textContent = "Loading…";
refreshBoards();

try {
  const { instance } = await WebAssembly.instantiateStreaming(fetch(import.meta.resolve("./rush.wasm")));
  rush = connect(instance);
  painter = createPainter(canvas);
  showLooks();
  newGame();
  last = performance.now();
  requestAnimationFrame(animateMenu);
  button.hidden = false;
  button.focus({ preventScroll: true });
} catch (error) {
  console.error(error);
  showPanel("The game couldn't load", "Try refreshing, or use a newer browser.", "");
}
