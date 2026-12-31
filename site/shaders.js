// Everything on screen is computed here; there are no image files. Positions are in vein units with
// y pointing down and z towards the viewer. Colours are linear light until the final pass.

export const VIRUS_FRAMES = 32;
const float = (n) => n.toFixed(4);

const HEAD = `#version 300 es
precision highp float;
/** The part of the vein in view. */
uniform vec2 viewFrom, viewSize;
/** 1 when the vein runs up the screen rather than across it. */
uniform float upright;
vec2 toScreen(vec2 p) { return mix(p, vec2(p.y, -p.x), upright); }
vec2 toVein(vec2 p) { return mix(p, vec2(-p.y, p.x), upright); }
/** Light falls from the top left of the screen, whichever way the vein runs. */
const vec3 SCREEN_LIGHT = vec3(-0.41, -0.57, 0.71);
#define LIGHT vec3(toVein(SCREEN_LIGHT.xy), SCREEN_LIGHT.z)
#define GLINT vec3(toVein(vec2(-0.22, -0.31)), 0.925)
const vec3 GOLD = vec3(1.0, 0.62, 0.13);
const vec3 SERUM = vec3(0.16, 0.68, 0.80);
/** 1 for every detail, or 0 to spare a slow graphics chip. */
uniform float fine;
/** Living skin of one colour. Its k is from a sheet: light, tips and gleam. Its shade glows through, deeper in colour. */
vec3 flesh(vec3 paint, vec3 k) {
  vec3 deep = paint * (0.25 + 0.75 * paint / max(max(paint.r, max(paint.g, paint.b)), 0.01));
  return mix(deep * 0.9, paint, smoothstep(0.05, 0.75, k.r)) * k.r + vec3(1.0, 0.97, 0.94) * k.b;
}
`;
const NOISE = `
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  return 0.5 * noise(p) + 0.27 * noise(p * 2.03 + 7.1) + 0.15 * noise(p * 4.1 + 3.7) + 0.08 * noise(p * 8.3);
}
`;

/** One triangle covering the target. */
const COVER = `${HEAD}
out vec2 uv;
out vec2 at;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  at = toVein(viewFrom + vec2(uv.x, 1.0 - uv.y) * viewSize);
  gl_Position = vec4(uv * 2.0 - 1.0, 0, 1);
}`;
const CORNER = `
vec2 corner() { return vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; }
vec4 place(vec2 p) {
  vec2 c = (toScreen(p) - viewFrom) / viewSize * 2.0 - 1.0;
  return vec4(c.x, -c.y, 0, 1);
}
`;

const VEIN = `${HEAD}${NOISE}
in vec2 at;
out vec4 color;
uniform float pulse, scroll, rot, clean;
/** Where the needle presses on the wall, and how hard. */
uniform vec2 dent;
/** 1 for the menu, whose wall runs all around the picture. */
uniform float cave;
/** Where in the body it is: 0 a vein, 1 the heart, 2 the lungs, 3 the brain. The colours of its fluid and its wall. */
uniform float place;
uniform vec3 fluid, tissue;

/** How far a point is inside the vein's wall. The wall always stays outside the area of play. */
float depth(vec2 p) {
  if (cave > 0.5) {
    vec2 v = pow(abs((p - viewFrom) / viewSize * 2.0 - 1.0), vec2(2.6));
    return (pow(v.x + v.y, 0.385) - 1.13) * viewSize.y * 0.42 + 2.6 * noise(p * 0.16) + 0.7 * noise(p * 0.5);
  }
  float side = p.y < 50.0 ? 0.0 : 40.0;
  float gap = 0.4 + 3.4 * noise(vec2(p.x * 0.06, side)) + 1.2 * noise(vec2(p.x * 0.21, side + 9.0)) - 0.4 * pulse;
  float press = (p.x - dent.x) / 8.0;
  if (p.y < 50.0) gap -= dent.y * 7.0 * exp(-press * press);
  return max(-p.y, p.y - 100.0) - gap;
}
/** Distance from the edges of the long flat cells that line a vessel. */
float lining(vec2 p) {
  p *= vec2(0.11, 0.34);
  vec2 i = floor(p);
  float near = 9.0, next = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y);
    float d = length(c + 0.2 + 0.6 * vec2(hash(c), hash(c + 71.0)) - p);
    if (d < near) { next = near; near = d; } else next = min(next, d);
  }
  return next - near;
}
/** Small vessels that branch over the wall: 1 along their middles. */
float veins(vec2 p) {
  p += 5.0 * vec2(noise(p * 0.10 + 40.0), noise(p * 0.10 + 80.0));
  return max(smoothstep(0.055, 0.0, abs(noise(p * 0.13) - 0.5)), 0.7 * smoothstep(0.06, 0.0, abs(noise(p * 0.31 + 17.0) - 0.5)));
}
/** Air sacs behind the wall: 1 at the middle of each, falling to 0 in the gaps, where the blood runs. */
float sacs(vec2 p) {
  p *= 0.125;
  vec2 i = floor(p);
  float near = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 c = i + vec2(x, y);
    // Every other row is half a step along, as round things pack.
    vec2 gap = c + vec2(0.5 * mod(c.y, 2.0) - 0.25, 0.0) + 0.22 + 0.56 * vec2(hash(c), hash(c + 71.0)) - p;
    near = min(near, dot(gap, gap));
  }
  return sqrt(max(1.0 - near * 2.3, 0.0));
}
/** The far side of the vein, seen out of focus. */
float farther(vec2 p) {
  if (cave > 0.5) p = 80.0 + (p - 80.0) * 2.0;
  // Cords of muscle.
  if (place > 0.5 && place < 1.5) return 1.5 * abs(sin(p.y * 0.17 + p.x * 0.07 + 5.0 * noise(p * 0.03))) + 0.5 * noise(p * vec2(0.10, 0.4));
  // Round air sacs.
  if (place > 1.5 && place < 2.5) return 2.6 * sacs(p);
  // Folds.
  if (place > 2.5) return 2.4 * sqrt(abs(noise(p * 0.085 + 2.0 * noise(p * 0.05)) - 0.5) * 2.0) + 0.3 * noise(p * 0.3);
  return noise(p * vec2(0.075, 0.11)) + 0.45 * noise(p * vec2(0.19, 0.26) + 11.0); }
float relief(vec2 p) {
  float d = max(depth(p), 0.0);
  // The menu looks at it from much nearer.
  if (cave > 0.5) p *= 2.4;
  vec2 bent = p + 2.5 * vec2(noise(p * 0.13), noise(p * 0.13 + 30.0));
  return 3.4 * sqrt(min(d, 6.0) / 6.0) + 0.75 * smoothstep(0.0, 0.9, lining(bent)) + 1.7 * noise(bent * vec2(0.16, 0.36)) + 0.12 * noise(p * 0.9) + fine * 0.20 * veins(p);
}
void main() {
  float d = depth(at);
  float middle = 1.0 - pow(abs(at.y - 50.0) / 54.0, 2.0);
  // Plasma, lit from inside, over the blurred far wall.
  float folds = fbm(vec2(at.x * 0.035, at.y * 0.06) + 2.0 * noise(at * 0.02));
  float streaks = noise(vec2((at.x + scroll * 1.3) * 0.035, at.y * 0.32)) * noise(vec2((at.x + scroll * 0.8) * 0.06, at.y * 0.13 + 5.0));
  vec3 plasma = mix(vec3(0.020, 0.0004, 0.002), vec3(0.074, 0.0013, 0.003), max(middle, 0.0));
  plasma *= 0.35 + 1.3 * folds + 0.9 * streaks + 0.22 * pulse;
  float air = 0.0;
  if (fine > 0.5) {
    // Rounded like the inside of a tube, wet and uneven.
    vec2 bowl = cave > 0.5 ? (at - viewFrom) / viewSize * 2.0 - 1.0 : vec2(0, (at.y - 50.0) / 52.0);
    float here = farther(at);
    vec2 slope = vec2(farther(at + vec2(1.6, 0)), farther(at + vec2(0, 1.6))) - here;
    vec3 n = normalize(vec3(-slope * 1.1 - bowl * 0.85, 0.8));
    float lit = max(dot(n, LIGHT), 0.0);
    if (place > 1.5 && place < 2.5) air = here / 2.6 * (0.25 + 0.75 * lit) * (0.35 + 0.65 * max(middle, 0.0));
    plasma *= 0.22 + 0.85 * lit;
    plasma += vec3(0.05, 0.002, 0.002) * pow(max(dot(n, normalize(LIGHT + vec3(0, 0, 1))), 0.0), 26.0) * (0.35 + 0.65 * folds);
    plasma *= 1.0 - 0.22 * smoothstep(0.075, 0.0, abs(noise(at * 0.045 + 60.0) - 0.5));
  }
  plasma += vec3(0.105, 0.005, 0.005) * exp(-dot((at - vec2(118, 44)) * vec2(0.016, 0.034), (at - vec2(118, 44)) * vec2(0.016, 0.034))) * (0.5 + folds);
  plasma *= 0.25 + 0.75 * smoothstep(0.0, 9.0, -d);
  // The wall glows into it.
  plasma += vec3(0.20, 0.004, 0.006) * exp(min(d, 0.0) * 0.30) * (0.45 + 0.9 * folds + 0.35 * pulse);
  // Wet tissue.
  vec3 wall = vec3(0);
  if (d > -0.4) {
    float h = relief(at);
    vec3 n = normalize(vec3(h - relief(at + vec2(0.3, 0)), h - relief(at + vec2(0, 0.3)), 0.36));
    float lit = max(dot(n, normalize(vec3(-0.3, at.y < 50.0 ? 0.75 : -0.75, 0.6))), 0.0);
    wall = mix(vec3(0.14, 0.002, 0.006), vec3(0.46, 0.014, 0.014), fbm(at * 0.25)) * (0.07 + 1.45 * lit * lit);
    wall *= mix(vec3(1.0), vec3(0.72, 0.45, 0.60), fine * veins(cave > 0.5 ? at * 2.4 : at));
    float wet = max(dot(n, normalize(vec3(-0.15, at.y < 50.0 ? 0.55 : -0.55, 0.9))), 0.0);
    wall += vec3(1.2, 0.42, 0.34) * (0.26 * pow(wet, 120.0) + 0.05 * pow(wet, 20.0));
    wall *= (0.8 + 0.4 * pulse) * (1.0 - 0.6 * smoothstep(2.0, 8.0, d)) * (1.0 - 0.85 * smoothstep(8.0, 45.0, d));
  }
  wall += vec3(0.50, 0.016, 0.012) * exp(-abs(d) * 0.9) * (0.55 + 0.45 * pulse) * step(-0.4, d);
  float edge = smoothstep(-0.15, 0.15, d);
  plasma += (plasma * 0.8 + vec3(0.10, 0.012, 0.008) * max(middle, 0.0)) * clean;
  vec3 c = mix(plasma, wall * (1.0 + 0.35 * clean), edge);
  if (place > 0.5) {
    // All above is in reds, so its red is how bright a point is, and any white is a gleam.
    c = mix(fluid, tissue, edge) * c.r + vec3(0.8) * max(c.g - 0.06 * c.r, 0.0);
    // Pale, as there is air inside.
    c += vec3(0.155, 0.085, 0.100) * air * (1.0 - edge);
    if (place > 2.5 && fine > 0.5) {
      // Nerves, with signals running along them.
      float signal = pow(0.5 + 0.5 * sin(at.x * 0.10 + at.y * 0.06 - scroll * 0.55), 8.0);
      c += vec3(0.01, 0.15, 0.20) * veins(at * (cave > 0.5 ? 1.5 : 0.55)) * (0.08 + 0.45 * signal) * (1.0 - edge);
    }
  }
  // Corruption creeps in as patches.
  float patchy = fbm(at * 0.045 + 3.0);
  float gone = smoothstep(patchy - 0.12, patchy + 0.12, rot * 1.25 - 0.12);
  float bright = dot(c, vec3(0.8, 0.5, 0.5));
  c = mix(c, mix(vec3(0.20, 0.27, 0.035), vec3(0.24, 0.25, 0.10), edge) * bright * (0.55 + 0.7 * fbm(at * 0.2)), gone);
  // Outside the body, above the skin.
  float skin = cave > 0.5 ? -9.0 : -at.y - 14.0 - 1.2 * noise(vec2(at.x * 0.05, 2.0));
  if (skin > -2.5) {
    vec3 air = vec3(0.010, 0.004, 0.008) + vec3(0.030, 0.045, 0.055) * exp(-dot((at - vec2(10, -50)) * 0.016, (at - vec2(10, -50)) * 0.016));
    vec3 flesh = vec3(0.42, 0.17, 0.10) * (0.6 + 0.4 * noise(at * 1.3)) * smoothstep(-2.5, -0.5, skin);
    c = mix(mix(c, flesh, smoothstep(-2.5, -1.2, skin)), air, smoothstep(-0.12, 0.12, skin));
  }
  color = vec4(c, 1);
}`;

const CELL_CORNERS = `${HEAD}${CORNER}
layout(location = 0) in vec4 cell;
layout(location = 1) in float sickness;
uniform float zoom, spread, blur, opacity;
/** In the lungs, the places along the vein where cells begin and finish taking up oxygen. Equal elsewhere. */
uniform vec2 breath;
out vec2 q;
flat out float spent;
flat out mat3 turn;
flat out float sick;
void main() {
  sick = sickness;
  spent = breath.x > breath.y ? smoothstep(breath.y, breath.x, cell.x) : 0.0;
  // Room for its shadow, if it is near enough to be sharp.
  q = corner() * (blur > 0.1 || fine < 0.5 ? 1.12 + blur : 1.8);
  float a = cell.z, b = cell.z * 0.37;
  turn = mat3(cos(b), sin(b), 0, -sin(b), cos(b), 0, 0, 0, 1) * mat3(1, 0, 0, 0, cos(a), sin(a), 0, -sin(a), cos(a));
  gl_Position = place(vec2(80, 50) + (cell.xy - vec2(80, 50)) * spread + q * cell.w * zoom);
}`;
/** A red cell: a disc with a thick rim and a dimple on both faces, ray-marched. */
const CELL = `${HEAD}
in vec2 q;
flat in mat3 turn;
flat in float sick;
/** 1 for a cell with no oxygen left, which is a darker red. */
flat in float spent;
out vec4 color;
uniform float blur, dim, opacity;
float shape(vec3 p) {
  vec2 c = vec2(length(p.xy), abs(p.z));
  float rim = length(c - vec2(0.68, 0)) - 0.25;
  float web = max(c.y - 0.11, c.x - 0.68);
  float k = max(0.5 - abs(rim - web), 0.0) / 0.5;
  // Sick cells shrivel into spikes.
  float spikes = sick > 0.0 ? sick * 0.075 * sin(p.x * 9.0) * sin(p.y * 9.0) * cos(p.z * 9.0) : 0.0;
  return min(rim, web) - k * k * 0.125 - spikes;
}
void main() {
  vec3 from = vec3(q, 1.1) * turn, ray = vec3(0, 0, -1) * turn;
  float t = 0.0, nearest = 9.0, best = 0.0;
  float shade = blur > 0.1 ? 0.0 : fine * 0.42 * smoothstep(1.25, 0.3, length(q + LIGHT.xy * 0.78));
  for (int i = 0; i < 18 && dot(q, q) < 1.26 + 3.0 * blur; i++) {
    float d = shape(from + ray * t);
    if (d < nearest) { nearest = d; best = t; }
    if (d < 0.004 || t > 2.2) break;
    t += d * (1.0 - 0.3 * sick);
  }
  float soft = max(blur, fwidth(q.x) * 1.2);
  float cover = 1.0 - smoothstep(0.0, soft, nearest);
  if (cover <= 0.0) {
    if (shade <= 0.0) discard;
    color = vec4(0, 0, 0, shade);
    return;
  }
  vec3 p = from + ray * best;
  vec2 e = vec2(0.02, 0);
  vec3 n = turn * normalize(vec3(shape(p + e.xyy) - shape(p - e.xyy), shape(p + e.yxy) - shape(p - e.yxy), shape(p + e.yyx) - shape(p - e.yyx)));
  // Out of focus, only the overall roundness is left.
  n = normalize(mix(n, vec3(q * 0.6, 0.8), smoothstep(0.35, 0.5, blur)));
  float lit = 0.5 + 0.5 * dot(n, LIGHT);
  float edge = 1.0 - max(n.z, 0.0), sharp = step(blur, 0.1);
  vec3 c = mix(vec3(0.034, 0.0004, 0.002), vec3(0.66, 0.016, 0.014), lit * lit * lit);
  // Light soaks through where it is thin, and the dimple is in shade.
  c += vec3(0.17, 0.006, 0.003) * smoothstep(0.55, 0.0, length(p.xy)) * (1.2 - lit) * sharp;
  c *= 0.55 + 0.55 * smoothstep(0.08, 0.72, blur > 0.4 ? length(q) : length(p.xy));
  c += vec3(0.26, 0.012, 0.010) * pow(edge, 3.0) * (0.35 + 0.65 * lit);
  // Wet: a tight gleam, a broad one, and the vein mirrored at the rim.
  c += vec3(1.0, 0.80, 0.74) * (pow(max(dot(n, GLINT), 0.0), 140.0) * 0.6 + pow(max(dot(n, GLINT), 0.0), 18.0) * 0.07) * sharp;
  c += vec3(0.9, 0.15, 0.12) * pow(edge, 5.0) * 0.05 * sharp;
  c *= mix(vec3(1.0), vec3(0.30, 0.55, 1.5), spent);
  c = mix(c, vec3(0.060, 0.075, 0.016) * (0.15 + 1.9 * lit * lit), sick * 0.92);
  float a = cover * opacity;
  color = vec4(c * dim * a, max(a, shade));
}`;

/** Fills a sheet with one virus, or the player's cell, turning through a fifth of a circle, after which it looks the same. */
const VIRUS_SHEET = `${HEAD}
in vec2 uv;
out vec4 color;
/** 1 for the player's cell: rounder, with short studs. In both, red is light, green the tips and blue the gleam. */
uniform float studded;
const vec3 FIVE = vec3(0.5257, 0, 0.8507), THREE = vec3(0, 0.3568, 0.9342);
/** Folds space so one spike of each kind stands for all 32. */
vec3 fold(vec3 p) {
  const vec3 mirror = vec3(-0.5, -0.80902, 0.30902);
  for (int i = 0; i < 5; i++) {
    p.xy = abs(p.xy);
    p -= 2.0 * min(0.0, dot(p, mirror)) * mirror;
  }
  return p;
}
float spike(vec3 p, vec3 along, float tip, float knob) {
  float stem = length(p - along * clamp(dot(p, along), 1.2, tip)) - 0.085;
  return min(stem, length(p - along * tip) - knob);
}
vec2 shape(vec3 p) {
  vec3 f = fold(p);
  if (studded > 0.5) {
    float ball = length(p) - 2.12 - 0.10 * sin(f.x * 7.0) * sin(f.y * 7.0 + 1.0) - 0.014 * sin(f.x * 23.0) * sin(f.y * 23.0) * sin(f.z * 19.0);
    float studs = min(spike(f, FIVE, 2.62, 0.21), spike(f, THREE, 2.56, 0.19));
    float j = max(0.30 - abs(ball - studs), 0.0) / 0.30;
    return vec2(min(ball, studs) - j * j * 0.075, smoothstep(2.25, 2.7, length(p)));
  }
  float body = length(p) - 1.62 - 0.065 * sin(f.x * 11.0) * sin(f.y * 11.0 + 1.0) - 0.014 * sin(f.x * 27.0) * sin(f.y * 27.0) * sin(f.z * 21.0);
  float spikes = min(spike(f, FIVE, 2.55, 0.33), spike(f, THREE, 2.35, 0.24));
  float k = max(0.22 - abs(body - spikes), 0.0) / 0.22;
  return vec2(min(body, spikes) - k * k * 0.055, smoothstep(1.7, 2.35, length(p)));
}
mat3 about(vec3 a, float angle) {
  float c = cos(angle), s = sin(angle), d = 1.0 - c;
  return mat3(a.x * a.x * d + c, a.x * a.y * d + a.z * s, a.x * a.z * d - a.y * s,
    a.x * a.y * d - a.z * s, a.y * a.y * d + c, a.y * a.z * d + a.x * s,
    a.x * a.z * d + a.y * s, a.y * a.z * d - a.x * s, a.z * a.z * d + c);
}
vec4 look(vec2 q, mat3 turn) {
  vec3 from = turn * vec3(q, 3.2), ray = turn * vec3(0, 0, -1);
  float t = 0.0;
  for (int i = 0; i < 70; i++) {
    float d = shape(from + ray * t).x;
    if (d < 0.004) break;
    t += d * 0.8;
    if (t > 5.0) return vec4(0);
  }
  vec3 p = from + ray * t;
  vec2 e = vec2(0.015, 0);
  vec3 n = normalize(vec3(shape(p + e.xyy).x - shape(p - e.xyy).x, shape(p + e.yxy).x - shape(p - e.yxy).x, shape(p + e.yyx).x - shape(p - e.yyx).x)) * turn;
  // Crevices are darker, and spikes throw soft shadows on the body.
  vec3 out3 = turn * n, sun = turn * SCREEN_LIGHT;
  float open = 1.0, shadow = 1.0;
  for (int i = 1; i <= 5; i++) {
    float reach = 0.09 * float(i);
    open -= max(reach - shape(p + out3 * reach).x, 0.0) * 1.5 / float(i);
  }
  open = clamp(open, 0.0, 1.0);
  t = 0.06;
  for (int i = 0; i < 18; i++) {
    float d = shape(p + out3 * 0.02 + sun * t).x;
    shadow = min(shadow, 9.0 * d / t);
    t += clamp(d, 0.04, 0.25);
    if (shadow < 0.01 || t > 2.4) break;
  }
  shadow = smoothstep(0.0, 1.0, max(shadow, 0.0));
  float facing = dot(n, SCREEN_LIGHT), edge = 1.0 - max(n.z, 0.0);
  vec3 halfway = normalize(SCREEN_LIGHT + vec3(0, 0, 1));
  float light = 0.80 * max(facing, 0.0) * shadow
    + 0.16 * smoothstep(-0.7, 0.8, facing) * open
    + 0.05 * open
    // Red light from the vein behind it, around the far edge.
    + 0.32 * pow(edge, 2.5) * open * (0.35 + 0.65 * max(-facing, 0.0));
  float gleam = pow(max(dot(n, halfway), 0.0), 110.0) * shadow * 0.75
    + pow(max(dot(n, halfway), 0.0), 16.0) * shadow * 0.05
    + pow(edge, 5.0) * open * 0.03;
  return vec4(sqrt(min(vec3(light, shape(p).y, gleam), 2.0) / 2.0), 1);
}
void main() {
  vec2 grid = vec2(8, ${VIRUS_FRAMES / 8}), cell = uv * grid, inside = fract(cell);
  float frame = floor(cell.x) + floor(cell.y) * grid.x;
  mat3 turn = about(FIVE, frame / ${float(VIRUS_FRAMES)} * 1.25664) * about(vec3(1, 0, 0), 0.9);
  color = vec4(0);
  for (int i = 0; i < 4; i++) {
    vec2 q = (inside + (vec2(i & 1, i >> 1) - 0.5) / 256.0 * 0.5) * 2.0 - 1.0;
    color += look(vec2(q.x, q.y) * 3.2, turn) * 0.25;
  }
}`;
const VIRUS_CORNERS = `${HEAD}${CORNER}
/** x, y, size, and 1 for one that has just been killed. */
layout(location = 0) in vec4 virus;
/** 0 common, 1 armoured, 2 hunter, 3 boss. */
layout(location = 1) in float sort;
uniform float pulse, time, stray;
out vec2 q;
flat out float frame, dead, kind;
void main() {
  q = corner() * 6.0;
  dead = virus.w;
  kind = sort;
  vec2 at = virus.xy + stray * vec2(sin(time * 0.9 + virus.y), cos(time * 0.7 + virus.x));
  // Turning with time and place keeps them out of step without having to tell them apart.
  frame = mod(floor(time * 14.0 + virus.x * 0.9 + virus.y * 1.7), ${float(VIRUS_FRAMES)});
  gl_Position = place(at + q * virus.z * (1.0 + 0.07 * pulse));
}`;
const VIRUS = `${HEAD}
in vec2 q;
flat in float frame, dead, kind;
out vec4 color;
uniform sampler2D sheet;
uniform float pulse, time;
void main() {
  // Turned to the screen, so that light always falls on it from the top left.
  vec2 u = toScreen(q);
  vec2 grid = vec2(8, ${VIRUS_FRAMES / 8}), inside = clamp(u / 3.2 * 0.5 + 0.5, 0.002, 0.998);
  vec2 spot = (vec2(mod(frame, grid.x), floor(frame / grid.x)) + inside) / grid;
  vec4 s = textureGrad(sheet, spot, dFdx(u) / 6.4 / grid, dFdy(u) / 6.4 / grid);
  s *= step(max(abs(q.x), abs(q.y)), 3.2);
  vec3 c = s.rgb / max(s.a, 0.001);
  float halo = max(1.0 - length(q) / 6.0, 0.0);
  // Its shadow, on whatever is behind.
  float shade = fine * 0.55 * smoothstep(3.6, 0.6, length(u - vec2(1.5, 2.1))) * (1.0 - s.a);
  if (dead > 0.5) {
    // Pale and unlit, so it can't be taken for a live one.
    color = vec4(vec3(0.16, 0.20, 0.17) * (0.4 + 2.0 * c.r * c.r), 1) * s.a * 0.8;
    return;
  }
  vec3 k = c * c * 2.0, haze = vec3(0.07, 0.28, 0.008);
  float tips = smoothstep(0.25, 0.75, k.g);
  vec3 body = flesh(mix(vec3(0.06, 0.52, 0.03), vec3(0.62, 1.15, 0.05), tips), k);
  if (kind > 2.5) {
    body = flesh(mix(vec3(0.34, 0.03, 0.72), vec3(1.05, 0.035, 0.03), tips), k);
    haze = vec3(0.10, 0.006, 0.16);
    // Its face: slanted eyes and a jagged grin, lit from inside.
    vec2 f = u / 1.62;
    float ax = abs(f.x), px = fwidth(f.x) * 1.5;
    float brow = f.y + 0.10 + 0.55 * (ax - 0.36), lid = 0.13 - 1.6 * (ax - 0.36) * (ax - 0.36) - f.y;
    float eyes = min(brow, lid);
    float teeth = 0.055 - abs(f.y - 0.44 + 0.45 * f.x * f.x - 0.13 * (abs(fract(f.x * 3.2 + 0.25) - 0.5) - 0.25) * 2.0);
    float grin = min(teeth, 0.56 - ax);
    float face = max(eyes, grin);
    body = mix(body, vec3(0.02, 0.0, 0.03), smoothstep(-0.10, 0.0, face) * 0.8);
    body = mix(body, mix(vec3(1.5, 0.16, 0.005), vec3(1.7, 0.75, 0.06), smoothstep(0.0, 0.09, face)) * (0.85 + 0.4 * pulse), smoothstep(-px, px, face));
  } else if (kind > 1.5) {
    body = flesh(mix(vec3(0.38, 0.03, 1.0), vec3(0.95, 0.20, 1.6), tips), k);
    haze = vec3(0.17, 0.015, 0.38);
  } else if (kind > 0.5) {
    body = flesh(mix(vec3(1.0, 0.22, 0.01), vec3(1.55, 0.62, 0.03), tips), k);
    haze = vec3(0.26, 0.07, 0.002);
  }
  color = vec4(body * s.a * (1.2 + 0.4 * pulse) + haze * halo * halo * (0.6 + 0.6 * pulse) * (1.0 - s.a), max(s.a, shade));
  if (kind > 0.5 && kind < 1.5) {
    // Plates of armour, turning slowly around it.
    float r = length(q), px = fwidth(r);
    float ring = smoothstep(2.75 - px, 2.75, r) * (1.0 - smoothstep(3.7, 3.7 + px, r));
    ring *= smoothstep(-0.88, -0.80, cos(atan(q.y, q.x) * 6.0 + time * 1.5));
    // Rounded like a tyre, and polished: it mirrors a bright patch above and the red vein below.
    float across = clamp((r - 3.225) / 0.475, -1.0, 1.0);
    vec3 n = normalize(vec3(u / max(r, 0.01) * across, sqrt(1.02 - across * across)));
    float lit = max(dot(n, SCREEN_LIGHT), 0.0), up = 0.5 - 0.5 * n.y;
    vec3 steel = vec3(0.26, 0.29, 0.34) * (0.10 + 0.75 * lit) * (0.86 + 0.14 * sin(r * 60.0));
    steel += mix(vec3(0.20, 0.012, 0.012), vec3(0.34, 0.37, 0.42), smoothstep(0.35, 0.75, up)) * 0.55;
    steel += vec3(1.0) * pow(max(dot(n, normalize(SCREEN_LIGHT + vec3(0, 0, 1))), 0.0), 60.0);
    color = mix(color, vec4(steel, 1), ring);
  }
}`;

const PLAYER_CORNERS = `${HEAD}${CORNER}
uniform vec2 player;
out vec2 at;
void main() {
  at = player + corner() * 46.0;
  gl_Position = place(at);
}`;
const PLAYER = `${HEAD}${NOISE}
in vec2 at;
out vec4 color;
uniform vec2 player, facing, from, to;
uniform float time, stretch, gold, trail, body, dying;
/** The colour of the cell and its wake. */
uniform vec3 coat;
uniform sampler2D sheet;
/** How freshly bitten, how scarred, and how much of the shield is left, each from 0 to 1. */
uniform float bitten, scars, shield;
vec4 still(vec2 u, float frame) {
  vec2 grid = vec2(8, ${VIRUS_FRAMES / 8}), inside = clamp(u / 3.2 * 0.5 + 0.5, 0.002, 0.998);
  return textureGrad(sheet, (vec2(mod(frame, grid.x), floor(frame / grid.x)) + inside) / grid, dFdx(u) / 6.4 / grid, dFdy(u) / 6.4 / grid);
}
void main() {
  vec3 tint = mix(coat, GOLD, gold);
  // The wake of a dash.
  vec2 path = to - from;
  float along = clamp(dot(at - from, path) / max(dot(path, path), 0.01), 0.0, 1.0);
  float off = length(at - from - path * along) / mix(1.3, 2.9, along);
  float across = dot(at, vec2(-facing.y, facing.x));
  vec3 wake = tint * 1.6 * trail * along * along * exp(-off * off * 1.6) * (0.10 + 0.75 * noise(vec2(across * 2.2, dot(at, facing) * 0.12)));

  vec2 q = (at - player) / body;
  float ahead = dot(q, facing);
  q += facing * ahead * (1.0 / (1.0 + 0.32 * stretch) - 1.0);
  vec2 aside = q - facing * dot(q, facing);
  q += aside * 0.16 * stretch;
  float r = length(q);
  vec2 way = q / max(r, 0.001);
  // Turning slowly, one frame of the sheet melting into the next.
  vec2 u = toScreen(q) * 0.8 * (1.0 + 0.4 * dying * (0.6 + 0.8 * noise(way * 4.0)));
  float turn = mod(time * 5.0, ${float(VIRUS_FRAMES)});
  vec4 s = mix(still(u, floor(turn)), still(u, mod(floor(turn) + 1.0, ${float(VIRUS_FRAMES)})), fract(turn));
  float cover = s.a * step(max(abs(u.x), abs(u.y)), 3.2);
  vec3 c = vec3(0);
  if (cover > 0.0) {
    vec3 k = s.rgb / s.a;
    k *= k * 2.0;
    vec3 paint = mix(coat, GOLD, gold * 0.85);
    c = flesh(mix(paint, vec3(1.0), 0.12 * k.g), k) * 1.15 + vec3(0.06) * k.g * k.r;
    c = mix(c, vec3(0.10, 0.115, 0.03) * (0.2 + 1.6 * k.r), smoothstep(0.05, 0.6, dying));
    float flicker = bitten * (0.55 + 0.45 * sin(time * 44.0));
    c = mix(c, vec3(1.0, 0.05, 0.05) * (0.3 + 1.4 * k.r), flicker * 0.85);
    float tear = abs(noise(q * 1.03 + 11.0) - 0.5);
    c = mix(c, vec3(0.09, 0.16, 0.02), scars * (1.0 - smoothstep(0.02, 0.075, tear)) * 0.9);
  }
  float a = cover * (1.0 - smoothstep(0.55, 1.0, dying));
  float glow = exp(-max(r - 3.0, 0.0) * 0.45) * (1.0 - cover);
  // A pale light close around it, so that no colour gets lost among the red cells.
  vec3 aura = tint * glow * (0.24 + 0.3 * gold) + mix(vec3(0.9), tint, 0.35) * exp(-max(r - 2.6, 0.0) * 1.6) * 0.42;
  float shade = fine * 0.5 * smoothstep(4.6, 0.8, length(toScreen(at - player) - vec2(1.9, 2.6))) * (1.0 - dying);
  color = vec4(c * a + (wake + aura * (1.0 - dying)) * (1.0 - a), max(a, shade));
  if (shield > 0.0) {
    // A bubble of serum that tightens as it runs out.
    float bubble = r / (3.5 + 3.2 * shield) ;
    float shell = smoothstep(1.0, 0.96, bubble) * (0.07 + 0.75 * pow(min(bubble, 1.0), 6.0));
    shell *= 0.75 + 0.5 * noise(way * 3.0 + vec2(time * 1.6, -time));
    vec3 film = SERUM * 1.5 + vec3(0.9) * pow(max(dot(vec3(way * min(bubble, 1.0), sqrt(max(1.0 - bubble * bubble, 0.0))), GLINT), 0.0), 30.0);
    color = vec4(film * shell, shell * 0.55) + color * (1.0 - shell * 0.55);
  }
}`;

const DROP_CORNERS = `${HEAD}${CORNER}
layout(location = 0) in vec4 drop;
layout(location = 1) in vec3 kind;
out vec2 q;
flat out float fluid;
void main() {
  q = corner();
  fluid = kind.z;
  float speed = length(drop.zw), pull = 1.0 + min(speed * 0.55, 0.9);
  vec2 along = speed > 0.001 ? drop.zw / speed : vec2(1, 0);
  float size = kind.y * (0.15 + 0.6 * sqrt(kind.x)) * 1.55;
  gl_Position = place(drop.xy + (along * q.x * pull + vec2(-along.y, along.x) * q.y / sqrt(pull)) * size);
}`;
/** Droplets add up in a buffer of their own, so that near ones run together. */
const DROP = `${HEAD}
in vec2 q;
flat in float fluid;
out vec4 color;
void main() {
  float f = max(1.0 - dot(q, q), 0.0);
  color = vec4(equal(vec4(fluid), vec4(1, 0, 2, 3))) * f * f;
}`;
const LIQUID = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D drops;
float height(vec2 p) {
  return 1.25 * sqrt(clamp(dot(texture(drops, p), vec4(1)) - 0.26, 0.0, 6.0));
}
void main() {
  // Virus fluid, blood, serum and golden serum.
  vec4 d = texture(drops, uv);
  float all = dot(d, vec4(1)), cover = smoothstep(0.26, 0.36, all);
  if (cover <= 0.0) discard;
  vec2 e = 1.5 / vec2(textureSize(drops, 0));
  vec3 n = normalize(vec3(height(uv - vec2(e.x, 0)) - height(uv + vec2(e.x, 0)), height(uv + vec2(0, e.y)) - height(uv - vec2(0, e.y)), 0.42));
  float lit = 0.5 + 0.5 * dot(n, SCREEN_LIGHT);
  vec3 blood = mix(vec3(0.05, 0.0005, 0.003), vec3(0.50, 0.010, 0.012), lit * lit);
  vec3 ichor = mix(vec3(0.006, 0.022, 0.002), vec3(0.10, 0.19, 0.008), lit * lit);
  vec3 c = (ichor * d.r + blood * d.g + SERUM * (0.15 + 0.75 * lit * lit) * d.b + GOLD * (0.25 + 1.1 * lit * lit) * d.a) / all;
  c += c * 1.2 * smoothstep(0.75, 0.2, n.z);
  c += vec3(0.62) * smoothstep(0.972, 0.996, dot(n, normalize(vec3(-0.34, -0.48, 0.81))));
  color = vec4(c, 1) * cover * mix(0.95, 0.78, smoothstep(0.7, 1.0, n.z));
}`;

const ANTIBODY_CORNERS = `${HEAD}${CORNER}
layout(location = 0) in vec4 antibody;
layout(location = 1) in float golden;
out vec2 q;
flat out float gold, life;
void main() {
  q = corner() * 1.3;
  gold = golden;
  life = antibody.w;
  float c = cos(antibody.z), s = sin(antibody.z);
  gl_Position = place(antibody.xy + mat2(c, s, -s, c) * q * 1.55 * (0.6 + 0.4 * life));
}`;
/** A Y of three rounded rods. */
const ANTIBODY = `${HEAD}
in vec2 q;
flat in float gold, life;
out vec4 color;
float rod(vec2 p, vec2 a, vec2 b) {
  p -= a;
  b -= a;
  return length(p - b * clamp(dot(p, b) / dot(b, b), 0.0, 1.0));
}
void main() {
  vec2 p = vec2(abs(q.x), q.y);
  float d = min(rod(p, vec2(0), vec2(0, 0.95)), rod(p, vec2(0.05, 0), vec2(0.62, -0.75))) - 0.17;
  float px = fwidth(q.x), a = (1.0 - smoothstep(-px, px, d)) * min(life * 2.5, 1.0);
  vec3 tint = mix(vec3(0.50, 0.88, 0.95), GOLD * 1.3, gold);
  vec3 glow = tint * 0.10 * exp(-max(d, 0.0) * 5.0) * life * smoothstep(1.3, 0.9, length(q));
  color = vec4(tint * (0.45 + 0.75 * smoothstep(0.0, -0.17, d)) * a + glow, a * 0.95);
}`;

/** The syringe, measured back from the needle's tip and across from its axis. */
const SYRINGE = `${HEAD}
in vec2 at;
out vec4 color;
uniform vec2 needle;
uniform float plunger, time;
const vec2 AXIS = vec2(0.35, 0.93675);
vec4 result = vec4(0);
void lay(vec3 c, float a) { result = vec4(c * a, a) + result * (1.0 - a); }
float px;
float span(float v, float from, float to) { return smoothstep(-px, px, v - from) * smoothstep(-px, px, to - v); }
void main() {
  float back = dot(needle - at, AXIS), side = dot(at - needle, vec2(-AXIS.y, AXIS.x)), off = abs(side);
  px = fwidth(back) + fwidth(side);
  if (back < -2.0 || off > 24.0) discard;
  // Plunger rod, then the barrel with its serum and stopper.
  float press = mix(101.0, 57.0, plunger);
  float round13 = sqrt(max(1.0 - side * side / 169.0, 0.0));
  lay(vec3(0.34, 0.38, 0.42) * (0.35 + 0.65 * smoothstep(3.5, -2.0, side)), span(off, -1.0, 3.2) * span(back, press, press + 70.0));
  lay(vec3(0.34, 0.38, 0.42) * (0.5 + 0.4 * smoothstep(11.0, -11.0, side)), span(off, -1.0, 12.0) * span(back, press + 70.0, press + 73.5));
  float swirl = 0.75 + 0.25 * sin(back * 0.5 + side * 0.3 + sin(side * 0.6 + time * 1.7));
  lay(SERUM * (0.20 + 0.55 * round13) * swirl, 0.55 * span(off, -1.0, 11.8) * span(back, 54.0, press));
  lay(vec3(0.018, 0.020, 0.024) + vec3(0.10) * smoothstep(3.0, 0.0, abs(side + 6.0)), span(off, -1.0, 11.8) * span(back, press, press + 6.0));
  float glass = span(off, -1.0, 13.0) * span(back, 53.0, 118.0);
  lay(vec3(0.60, 0.78, 0.85), glass * (0.05 + 0.55 * pow(off / 13.0, 9.0)));
  lay(vec3(0.95, 1.0, 1.0), glass * 0.42 * smoothstep(1.4, 0.4, abs(side + 7.6)));
  float mark = span(fract(back / 5.0) * 5.0, 0.0, 0.55) * span(back, 58.0, 106.0);
  lay(vec3(0.85, 0.95, 1.0), 0.65 * mark * span(side, mod(floor(back / 5.0), 2.0) < 0.5 ? 4.0 : 6.5, 10.0));
  lay(vec3(0.42, 0.50, 0.55) * (0.5 + 0.5 * smoothstep(18.0, -18.0, side)), 0.9 * span(off, -1.0, 19.0) * span(back, 117.0, 120.0));
  // Hub, then the steel needle with its slanted point.
  float hub = mix(2.4, 6.0, smoothstep(46.0, 52.0, back));
  lay(vec3(0.10, 0.42, 0.50) * (0.35 + 0.9 * smoothstep(hub, -hub * 0.6, side)), span(off, -1.0, hub) * span(back, 45.0, 54.0));
  float slant = -1.5 + 3.0 * clamp(back / 5.5, 0.0, 1.0);
  float steel = span(side, -1.5, min(slant, 1.5)) * span(back, 0.0, 46.0);
  float shine = 0.16 + 0.85 * exp(-pow((side + 0.55) / 0.35, 2.0)) + 0.30 * exp(-pow((side - 0.95) / 0.25, 2.0));
  lay(vec3(0.70, 0.76, 0.82) * shine, steel);
  vec2 hole = vec2((back - 3.4) / 2.0, (side - mix(-0.55, 0.25, clamp(back / 5.5, 0.0, 1.0))) / 0.55);
  lay(vec3(0.03, 0.16, 0.20), steel * smoothstep(1.1, 0.8, length(hole)));
  if (result.a <= 0.0) discard;
  color = result;
}`;

const SHRINK = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D image;
uniform float cutoff;
vec3 take(vec2 p) {
  vec3 c = min(texture(image, p).rgb, 6.0);
  float peak = max(c.r, max(c.g, c.b));
  return c * max(peak - cutoff, 0.0) / max(peak, 0.001);
}
void main() {
  vec2 e = 1.0 / vec2(textureSize(image, 0));
  color = vec4((take(uv) * 4.0 + take(uv + e) + take(uv - e) + take(uv + vec2(e.x, -e.y)) + take(uv + vec2(-e.x, e.y))) / 8.0, 1);
}`;
const GROW = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D image;
void main() {
  vec2 e = 0.75 / vec2(textureSize(image, 0));
  vec3 c = texture(image, uv + vec2(e.x * 2.0, 0)).rgb + texture(image, uv - vec2(e.x * 2.0, 0)).rgb
    + texture(image, uv + vec2(0, e.y * 2.0)).rgb + texture(image, uv - vec2(0, e.y * 2.0)).rgb;
  c += 2.0 * (texture(image, uv + e).rgb + texture(image, uv - e).rgb + texture(image, uv + vec2(e.x, -e.y)).rgb + texture(image, uv + vec2(-e.x, e.y)).rgb);
  color = vec4(c / 12.0, 1);
}`;

const FINAL = `${HEAD}${NOISE}
in vec2 uv;
in vec2 at;
out vec4 color;
uniform sampler2D image, bloom;
uniform vec2 player, shake;
/** An antibody pulse: where it began, how strong it still is and how far it has got. */
uniform vec2 burstAt;
uniform float burst, burstSize;
uniform float ring, onBeat, ringShown, wave, waveSize, hurt, time, fog, rot, dark;
void main() {
  vec2 off = at + shake - player;
  float r = length(off);
  float band = exp(-pow((r - waveSize) / 2.2, 2.0)) * wave;
  vec2 from = uv + toScreen(shake - off / max(r, 0.01) * band * 1.1) / viewSize * vec2(1, -1);
  vec3 c = texture(image, from).rgb + texture(bloom, from).rgb * 0.55;
  c += GOLD * band * 0.06;
  float gap = length(at + shake - burstAt) - burstSize;
  c += GOLD * burst * (exp(-gap * gap * 0.35) * 0.9 + 0.12 * smoothstep(1.0, -1.0, gap));
  vec2 v = (uv - 0.5) * 2.0;
  float corner = dot(v * v, vec2(0.55, 0.45));
  c *= 1.0 - 0.62 * corner * corner;
  c += vec3(0.55, 0.0, 0.01) * hurt * smoothstep(0.25, 1.0, corner);
  // The vein runs on into darkness past both ends of the area of play.
  float beyond = max(-at.x, at.x - 160.0);
  c *= 1.0 - max(0.8 * fog * smoothstep(2.0, 46.0, beyond), smoothstep(20.0, 70.0, beyond) * 0.97);
  c *= 1.0 - 0.35 * rot;
  // As film takes light: deep shadows, and brights that roll off.
  c *= 1.12;
  c = clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  c = pow(c, vec3(1.0 / 2.2));
  // The ring is the beat to play to, so nothing above may blur or bend it.
  float width = mix(0.36, 0.85, onBeat) * 0.5, px = fwidth(r);
  float line = 1.0 - smoothstep(width - px * 0.5, width + px, abs(r - ring));
  c += vec3(1.0, 0.72, 0.25) * onBeat * ringShown * 0.30 * exp(-abs(r - ring) * 1.1);
  c = mix(c, mix(vec3(1.0, 0.95, 0.90), vec3(1.0, 0.84, 0.42), onBeat), line * mix(0.42, 1.0, onBeat) * ringShown);
  c *= 1.0 - dark;
  color = vec4(c + (hash(gl_FragCoord.xy + time) - 0.5) / 200.0, 1);
}`;

/** The player's cell alone, for the menu to pick from. */
const PORTRAIT = `${HEAD}
in vec2 uv;
out vec4 color;
uniform sampler2D sheet;
uniform vec3 coat;
void main() {
  vec4 s = texture(sheet, clamp(uv, 0.004, 0.996) / vec2(8, ${VIRUS_FRAMES / 8}));
  vec3 k = s.rgb / max(s.a, 0.001);
  k *= k * 2.0;
  vec3 c = flesh(mix(coat, vec3(1.0), 0.12 * k.g), k) * 1.6;
  c = clamp(c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14), 0.0, 1.0);
  color = vec4(pow(c, vec3(1.0 / 2.2)), s.a);
}`;

export const SHADERS = {
  portrait: [COVER, PORTRAIT],
  vein: [COVER, VEIN],
  cell: [CELL_CORNERS, CELL],
  virusSheet: [COVER, VIRUS_SHEET],
  virus: [VIRUS_CORNERS, VIRUS],
  player: [PLAYER_CORNERS, PLAYER],
  antibody: [ANTIBODY_CORNERS, ANTIBODY],
  syringe: [COVER, SYRINGE],
  drop: [DROP_CORNERS, DROP],
  liquid: [COVER, LIQUID],
  shrink: [COVER, SHRINK],
  grow: [COVER, GROW],
  final: [COVER, FINAL],
};
