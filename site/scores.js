// Talks to the score API, and remembers this browser's own bests, name and look. The game plays on
// without either.
import { packInputs } from "./rush.js";

const TIMEOUT = 4000;
/** Longer, as the server has a whole run to play. */
const SAVE_TIMEOUT = 20000;

async function call(path, body, timeout = TIMEOUT) {
  const response = await fetch(`api/${path}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const reply = await response.json();
  if (!response.ok) throw Object.assign(new Error(reply.error), { refused: true });
  return reply;
}

/** `{ run, seed }`. Throws if the server can't be reached, or refuses with a reason to show. */
export const startRun = (mode) => call("start", { mode });
/** The top players of every board, best first. */
export const topScores = () => call("top");
/** `{ rank, best }` once the finished run is saved under `name`. The server plays `inputs` again. */
export const submitRun = (run, name, inputs) => call("submit", { run, name, key: playerKey(), inputs: packInputs(inputs) }, SAVE_TIMEOUT);

export function recall(key, otherwise) {
  try {
    return JSON.parse(localStorage.getItem(`blood-rush-${key}`)) ?? otherwise;
  } catch {
    return otherwise;
  }
}

export function remember(key, value) {
  try {
    localStorage.setItem(`blood-rush-${key}`, JSON.stringify(value));
  } catch {
    // Storage is off or full, so it lasts only for this visit.
  }
}

let ownKey = recall("key", null);
/** The secret that proves a name is this player's. */
function playerKey() {
  if (!ownKey) {
    ownKey = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    remember("key", ownKey);
  }
  return ownKey;
}

export const MEDALS = [
  { name: "Bronze", from: 1000, css: "#e8935a" },
  { name: "Silver", from: 4000, css: "#dfe8f5" },
  { name: "Gold", from: 9000, css: "#ffd166" },
  { name: "Platinum", from: 14000, css: "#c9a6ff" },
];
/** The medal a score earns, or undefined. */
export const medalFor = (score) => MEDALS.findLast((medal) => score >= medal.from);

/** Cell colours: two are everyone's, and each medal gives another. `coat` is linear light. */
export const LOOKS = [
  { name: "Red", from: 0, coat: [1.7, 0.02, 0.05], css: "#ff2436" },
  { name: "Blue", from: 0, coat: [0.015, 0.17, 1.15], css: "#2b8cff" },
  { name: "Green", from: 1000, coat: [0.02, 0.75, 0.13], css: "#22cc66" },
  { name: "Gold", from: 4000, coat: [1.1, 0.5, 0.01], css: "#ffb51c" },
  { name: "Purple", from: 9000, coat: [0.42, 0.03, 1.1], css: "#b32cff" },
  { name: "White", from: 14000, coat: [0.75, 0.8, 0.9], css: "#dfe4ee" },
];
/** Where in the body to play. It changes only the scenery. The colours are linear light; `css` is for the menu. */
export const PLACES = [
  { name: "Vein", fluid: [1, 0.02, 0.04], tissue: [1, 0.05, 0.05], css: "#c3122a" },
  { name: "Heart", fluid: [1.15, 0.13, 0.012], tissue: [1.25, 0.20, 0.05], css: "#f0641c" },
  { name: "Lungs", fluid: [0.80, 0.17, 0.27], tissue: [1.15, 0.42, 0.48], css: "#e8839a" },
  { name: "Brain", fluid: [0.05, 0.22, 0.42], tissue: [0.55, 0.30, 0.62], css: "#2f7fae" },
];
export const FIRST_LOOK = LOOKS[1];
