// Sofa Fluff Denial — an editorial cartoon drawn pixel by pixel.
// A golden retriever sits proudly in the wreckage of an exploded sofa
// cushion, halo polished, speech bubble ready: it was like that when
// he got here. Pure Node: a tiny supersampled rasteriser plus a PNG
// encoder, no dependencies, fully deterministic.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";

const W = 1024;
const H = 1024;
const SS = 2; // supersampling factor, box-downsampled at the end
const CW = W * SS;
const CH = H * SS;

type RGB = [number, number, number];

const INK: RGB = [58, 40, 32];
const WALL: RGB = [246, 231, 201];
const WALL_LOW: RGB = [238, 214, 172];
const FLOOR: RGB = [176, 124, 78];
const FLOOR_DARK: RGB = [150, 102, 62];
const RUG: RGB = [44, 122, 120];
const RUG_RING: RGB = [232, 197, 120];
const SOFA: RGB = [52, 110, 138];
const SOFA_DARK: RGB = [38, 84, 108];
const SOFA_LIGHT: RGB = [84, 142, 168];
const CUSHION: RGB = [224, 122, 84];
const CUSHION_DARK: RGB = [190, 94, 62];
const FLUFF: RGB = [255, 250, 238];
const FLUFF_SHADE: RGB = [232, 220, 196];
const GOLD: RGB = [226, 164, 76];
const GOLD_LIGHT: RGB = [244, 196, 112];
const GOLD_DARK: RGB = [196, 132, 52];
const CREAM: RGB = [252, 236, 204];
const NOSE: RGB = [52, 36, 34];
const TONGUE: RGB = [238, 130, 140];
const RED: RGB = [196, 64, 56];
const GREEN: RGB = [86, 148, 84];
const HALO: RGB = [250, 204, 84];

const buf = new Uint8ClampedArray(CW * CH * 3);

function setPx(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= CW || y >= CH) return;
  const i = (y * CW + x) * 3;
  buf[i] = c[0];
  buf[i + 1] = c[1];
  buf[i + 2] = c[2];
}

function blend(c: RGB, a: number): RGB {
  return [
    Math.max(0, Math.min(255, Math.round(c[0] * a))),
    Math.max(0, Math.min(255, Math.round(c[1] * a))),
    Math.max(0, Math.min(255, Math.round(c[2] * a))),
  ];
}

// Deterministic RNG so every run paints the identical picture.
let seed = 0x50fa1234;
function rnd(): number {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function rr(lo: number, hi: number): number {
  return lo + rnd() * (hi - lo);
}

// ---- shape primitives (coordinates in final 1024 space) ----

function rect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.round(x * SS);
  const y0 = Math.round(y * SS);
  const x1 = Math.round((x + w) * SS);
  const y1 = Math.round((y + h) * SS);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) setPx(xx, yy, c);
  }
}

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  rot = 0,
): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const ext = Math.max(rx, ry) + 2;
  const x0 = Math.floor((cx - ext) * SS);
  const x1 = Math.ceil((cx + ext) * SS);
  const y0 = Math.floor((cy - ext) * SS);
  const y1 = Math.ceil((cy + ext) * SS);
  for (let yy = y0; yy <= y1; yy++) {
    for (let xx = x0; xx <= x1; xx++) {
      const dx = xx / SS - cx;
      const dy = yy / SS - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      if (u * u + v * v <= 1) setPx(xx, yy, c);
    }
  }
}

function ellipseOut(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  line = 5,
  rot = 0,
): void {
  ellipse(cx, cy, rx + line, ry + line, INK, rot);
  ellipse(cx, cy, rx, ry, c, rot);
}

function circle(cx: number, cy: number, r: number, c: RGB): void {
  ellipse(cx, cy, r, r, c);
}

function poly(points: Array<[number, number]>, c: RGB): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const y0 = Math.floor(minY * SS);
  const y1 = Math.ceil(maxY * SS);
  for (let yy = y0; yy <= y1; yy++) {
    const y = yy / SS;
    const xs: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[(i + 1) % points.length];
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xa = Math.round(xs[k] * SS);
      const xb = Math.round(xs[k + 1] * SS);
      for (let xx = xa; xx <= xb; xx++) setPx(xx, yy, c);
    }
  }
}

function capsule(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
  c: RGB,
): void {
  const steps = Math.max(2, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 3));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    circle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, r, c);
  }
}

function capsuleOut(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: number,
  c: RGB,
  line = 5,
): void {
  capsule(x1, y1, x2, y2, r + line, INK);
  capsule(x1, y1, x2, y2, r, c);
}

function arc(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  r: number,
  c: RGB,
): void {
  const steps = 90;
  let px = cx + Math.cos(a0) * rx;
  let py = cy + Math.sin(a0) * ry;
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    const x = cx + Math.cos(a) * rx;
    const y = cy + Math.sin(a) * ry;
    capsule(px, py, x, y, r, c);
    px = x;
    py = y;
  }
}

function rrect(
  x: number,
  y: number,
  w: number,
  h: number,
  rad: number,
  c: RGB,
): void {
  rect(x + rad, y, w - rad * 2, h, c);
  rect(x, y + rad, w, h - rad * 2, c);
  circle(x + rad, y + rad, rad, c);
  circle(x + w - rad, y + rad, rad, c);
  circle(x + rad, y + h - rad, rad, c);
  circle(x + w - rad, y + h - rad, rad, c);
}

function rrectOut(
  x: number,
  y: number,
  w: number,
  h: number,
  rad: number,
  c: RGB,
  line = 5,
): void {
  rrect(x - line, y - line, w + line * 2, h + line * 2, rad + line, INK);
  rrect(x, y, w, h, rad, c);
}

// A puff of cushion stuffing: overlapping soft circles, shaded base.
function fluff(cx: number, cy: number, s: number): void {
  const lobes = 7;
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rr(-0.3, 0.3);
    const d = s * rr(0.35, 0.62);
    circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.72, s * rr(0.42, 0.6), FLUFF_SHADE);
  }
  for (let i = 0; i < lobes; i++) {
    const a = (i / lobes) * Math.PI * 2 + rr(-0.3, 0.3);
    const d = s * rr(0.3, 0.55);
    circle(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.7 - s * 0.12, s * rr(0.4, 0.58), FLUFF);
  }
  circle(cx, cy - s * 0.18, s * 0.55, FLUFF);
}

function sparkle(cx: number, cy: number, s: number, c: RGB): void {
  poly(
    [
      [cx, cy - s],
      [cx + s * 0.22, cy - s * 0.22],
      [cx + s, cy],
      [cx + s * 0.22, cy + s * 0.22],
      [cx, cy + s],
      [cx - s * 0.22, cy + s * 0.22],
      [cx - s, cy],
      [cx - s * 0.22, cy - s * 0.22],
    ],
    c,
  );
}

// ---- tiny 5x7 bitmap font for the speech bubble ----
const FONT: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11100", "10010", "10001", "10001", "10001", "10010", "11100"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};

function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}

function drawText(s: string, cx: number, y: number, scale: number, c: RGB): void {
  let x = cx - textWidth(s, scale) / 2;
  for (const ch of s.toUpperCase()) {
    const glyph = FONT[ch] ?? FONT[" "];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (glyph[row][col] === "1") {
          rect(x + col * scale, y + row * scale, scale, scale, c);
        }
      }
    }
    x += 6 * scale;
  }
}

// ---- the room ----
function room(): void {
  rect(0, 0, W, 700, WALL);
  rect(0, 640, W, 70, WALL_LOW);
  rect(0, 700, W, H - 700, FLOOR);
  for (let i = 0; i < 7; i++) rect(0, 716 + i * 46, W, 4, FLOOR_DARK);
  for (let i = 0; i < 26; i++) {
    const x = rr(0, W);
    const y = rr(720, 1000);
    capsule(x, y, x + rr(40, 130), y, 2.5, blend(FLOOR, 0.9));
  }
  rect(0, 686, W, 16, blend(WALL_LOW, 0.88));
  ellipseOut(512, 902, 452, 104, RUG, 5);
  ellipse(512, 902, 398, 82, RUG_RING);
  ellipse(512, 902, 352, 66, RUG);
  ellipse(512, 902, 250, 44, blend(RUG, 1.12));
}

// Crooked family portrait, knocked askew by the blast.
function portrait(): void {
  const cx = 168;
  const cy = 196;
  const rot = -0.14;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const pt = (x: number, y: number): [number, number] => [
    cx + x * cos - y * sin,
    cy + x * sin + y * cos,
  ];
  poly([pt(-96, -78), pt(96, -78), pt(96, 78), pt(-96, 78)], INK);
  poly([pt(-86, -68), pt(86, -68), pt(86, 68), pt(-86, 68)], [140, 96, 58]);
  poly([pt(-74, -56), pt(74, -56), pt(74, 56), pt(-74, 56)], [196, 224, 228]);
  const hill = pt(0, 30);
  ellipse(hill[0] - 30, hill[1] + 16, 62, 30, GREEN, rot);
  ellipse(hill[0] + 38, hill[1] + 20, 56, 26, blend(GREEN, 1.15), rot);
  const sun = pt(48, -34);
  circle(sun[0], sun[1], 17, HALO);
  const dogP = pt(-8, 6);
  ellipse(dogP[0], dogP[1] + 18, 34, 22, GOLD, rot);
  circle(dogP[0] + 30, dogP[1] - 4, 19, GOLD);
  ellipse(dogP[0] + 20, dogP[1] - 8, 8, 15, GOLD_DARK, rot + 0.4);
  circle(dogP[0] + 36, dogP[1] - 8, 3.4, INK);
  const a = pt(-70, -52);
  const b = pt(-6, 4);
  const c2 = pt(52, 44);
  capsule(a[0], a[1], b[0], b[1], 2, [255, 255, 255]);
  capsule(b[0], b[1], c2[0], c2[1], 2, [255, 255, 255]);
  capsule(b[0], b[1], b[0] + 30, b[1] - 34, 2, [255, 255, 255]);
}

// A framed certificate: GOOD BOY, naturally.
function certificate(): void {
  rrectOut(318, 62, 168, 118, 8, [252, 248, 236], 5);
  rect(318, 62, 168, 26, RED);
  drawText("GOOD", 402, 104, 4.6, INK);
  drawText("BOY", 402, 144, 4.6, INK);
  circle(450, 162, 13, HALO);
  circle(450, 162, 8, blend(HALO, 0.85));
}

// ---- the sofa, post-explosion ----
function sofa(): void {
  ellipse(512, 742, 430, 44, blend(FLOOR, 0.78));
  rrectOut(120, 330, 784, 300, 64, SOFA, 6);
  rrect(150, 356, 724, 120, 48, SOFA_LIGHT);
  rrectOut(158, 372, 226, 196, 40, SOFA_LIGHT, 5);
  rrectOut(398, 386, 226, 188, 40, blend(SOFA_LIGHT, 0.94), 5);
  // the crater where the right cushion used to be
  rrectOut(638, 372, 226, 196, 40, SOFA_DARK, 5);
  ellipse(751, 470, 92, 74, blend(SOFA_DARK, 0.72));
  // torn cushion cover flapping from the crater
  poly(
    [
      [668, 402],
      [812, 372],
      [858, 452],
      [790, 470],
      [830, 540],
      [700, 548],
      [646, 470],
    ],
    CUSHION,
  );
  capsule(700, 430, 800, 470, 4, CUSHION_DARK);
  capsule(716, 500, 812, 512, 4, CUSHION_DARK);
  // stuffing erupting from the tear
  fluff(760, 452, 74);
  fluff(700, 500, 56);
  fluff(826, 500, 52);
  fluff(752, 398, 46);
  rrectOut(120, 560, 784, 150, 44, SOFA, 6);
  rrectOut(158, 578, 330, 96, 34, blend(SOFA, 1.14), 5);
  rrectOut(500, 578, 330, 96, 34, blend(SOFA, 1.08), 5);
  rrectOut(84, 452, 118, 258, 52, SOFA_DARK, 6);
  rrectOut(822, 452, 118, 258, 52, SOFA_DARK, 6);
  ellipse(143, 470, 52, 30, SOFA_LIGHT);
  ellipse(881, 470, 52, 30, SOFA_LIGHT);
  // surviving throw pillow, leaning for dear life
  ellipseOut(252, 540, 74, 58, CUSHION, 5, -0.32);
  ellipse(252, 540, 40, 28, blend(CUSHION, 1.16), -0.32);
  for (const bx of [240, 512]) circle(bx, 466, 8, SOFA_DARK);
  rect(168, 706, 26, 40, blend(FLOOR_DARK, 0.8));
  rect(830, 706, 26, 40, blend(FLOOR_DARK, 0.8));
}

// ---- the golden retriever, innocence itself ----
function dog(): void {
  const cx = 470;
  // tail, wagging out to the left
  arc(cx - 120, 800, 150, 92, Math.PI * 0.95, Math.PI * 1.62, 30, INK);
  arc(cx - 120, 800, 150, 92, Math.PI * 0.95, Math.PI * 1.62, 23, GOLD);
  arc(cx - 120, 800, 150, 92, Math.PI * 1.18, Math.PI * 1.6, 13, GOLD_LIGHT);
  // haunches
  ellipseOut(cx - 118, 806, 96, 104, GOLD, 6, 0.24);
  ellipseOut(cx + 118, 806, 96, 104, GOLD, 6, -0.24);
  ellipseOut(cx - 168, 902, 66, 30, GOLD_LIGHT, 5, -0.16);
  ellipseOut(cx + 168, 902, 66, 30, GOLD_LIGHT, 5, 0.16);
  for (const s of [-1, 1]) {
    capsule(cx + s * 150, 890, cx + s * 150, 908, 3.5, GOLD_DARK);
    capsule(cx + s * 182, 888, cx + s * 182, 906, 3.5, GOLD_DARK);
  }
  // proud chest, sitting tall
  ellipseOut(cx, 700, 148, 196, GOLD, 6);
  ellipse(cx, 724, 104, 158, GOLD_LIGHT);
  ellipse(cx, 752, 72, 118, CREAM);
  for (let i = 0; i < 9; i++) {
    const y = 620 + i * 30;
    const w = 58 - Math.abs(i - 4) * 5;
    poly(
      [
        [cx - w, y],
        [cx + w, y],
        [cx, y + 34],
      ],
      i % 2 ? CREAM : GOLD_LIGHT,
    );
  }
  // front legs ramrod straight, paws together like a statue
  capsuleOut(cx - 58, 742, cx - 62, 892, 34, GOLD, 5);
  capsuleOut(cx + 58, 742, cx + 62, 892, 34, GOLD, 5);
  ellipseOut(cx - 64, 908, 48, 26, GOLD_LIGHT, 5);
  ellipseOut(cx + 64, 908, 48, 26, GOLD_LIGHT, 5);
  for (const s of [-1, 1]) {
    capsule(cx + s * 64 - 14, 896, cx + s * 64 - 14, 916, 3.5, GOLD_DARK);
    capsule(cx + s * 64 + 14, 896, cx + s * 64 + 14, 916, 3.5, GOLD_DARK);
  }
  // collar with a very trustworthy tag
  arc(cx, 556, 104, 62, Math.PI * 0.12, Math.PI * 0.88, 17, INK);
  arc(cx, 556, 104, 62, Math.PI * 0.12, Math.PI * 0.88, 11, RED);
  circle(cx, 628, 19, INK);
  circle(cx, 628, 15, HALO);
  sparkle(cx, 628, 9, blend(HALO, 0.78));
  // ears, flopped innocently
  ellipseOut(cx - 128, 404, 46, 104, GOLD_DARK, 6, 0.28);
  ellipseOut(cx + 128, 404, 46, 104, GOLD_DARK, 6, -0.28);
  ellipse(cx - 122, 420, 26, 76, blend(GOLD_DARK, 1.14), 0.28);
  ellipse(cx + 122, 420, 26, 76, blend(GOLD_DARK, 1.14), -0.28);
  // head held high
  ellipseOut(cx, 418, 138, 126, GOLD, 6);
  ellipse(cx, 372, 104, 72, GOLD_LIGHT);
  poly(
    [
      [cx - 44, 306],
      [cx - 12, 262],
      [cx + 6, 300],
      [cx + 34, 258],
      [cx + 48, 308],
      [cx, 330],
    ],
    GOLD_LIGHT,
  );
  ellipse(cx - 88, 478, 48, 42, GOLD_LIGHT);
  ellipse(cx + 88, 478, 48, 42, GOLD_LIGHT);
  // muzzle
  ellipseOut(cx, 500, 76, 56, CREAM, 5);
  ellipse(cx, 478, 52, 34, blend(CREAM, 1.03));
  // nose, with one incriminating speck of fluff on it
  ellipseOut(cx, 468, 34, 24, NOSE, 4);
  ellipse(cx - 11, 459, 12, 7, [120, 96, 92], -0.4);
  fluff(cx + 30, 452, 17);
  // smug little smile, tongue just peeking
  arc(cx - 30, 506, 34, 24, Math.PI * 0.08, Math.PI * 0.62, 5, INK);
  arc(cx + 30, 506, 34, 24, Math.PI * 0.38, Math.PI * 0.92, 5, INK);
  ellipseOut(cx + 16, 540, 20, 26, TONGUE, 4, 0.18);
  capsule(cx + 16, 522, cx + 18, 552, 3, blend(TONGUE, 0.82));
  // eyes glancing sideways at the wreckage — who, me?
  for (const s of [-1, 1]) {
    ellipseOut(cx + s * 58, 410, 27, 31, [255, 255, 255], 4);
    circle(cx + s * 58 + 13, 414, 13, INK);
    circle(cx + s * 58 + 17, 408, 4.6, [255, 255, 255]);
    arc(cx + s * 58, 366, 34, 18, Math.PI * 1.12, Math.PI * 1.88, 6, GOLD_DARK);
  }
  ellipse(cx - 104, 462, 24, 13, [244, 170, 140], -0.2);
  ellipse(cx + 104, 462, 24, 13, [244, 170, 140], 0.2);
  // halo, polished for the occasion
  ellipse(cx, 238, 86, 22, INK);
  ellipse(cx, 238, 80, 17, HALO);
  ellipse(cx, 238, 56, 10, WALL);
  sparkle(cx - 112, 226, 17, HALO);
  sparkle(cx + 116, 252, 13, HALO);
  // a wig of fluff he definitely did not earn
  fluff(cx - 84, 322, 34);
  fluff(cx + 92, 330, 28);
}

// ---- fluff everywhere, the crime scene ----
function crimeScene(): void {
  fluff(150, 918, 66);
  fluff(268, 952, 54);
  fluff(800, 930, 72);
  fluff(912, 884, 52);
  fluff(690, 962, 48);
  fluff(96, 828, 44);
  fluff(936, 788, 46);
  fluff(143, 452, 40);
  fluff(881, 448, 42);
  fluff(300, 606, 36);
  fluff(640, 622, 40);
  const air: Array<[number, number, number]> = [
    [210, 300, 26],
    [330, 208, 20],
    [700, 250, 24],
    [838, 320, 28],
    [912, 210, 19],
    [128, 560, 22],
    [612, 150, 17],
    [760, 130, 21],
    [420, 120, 16],
    [950, 540, 24],
    [66, 380, 18],
    [560, 300, 15],
  ];
  for (const [x, y, s] of air) fluff(x, y, s);
  for (let i = 0; i < 46; i++) fluff(rr(36, 988), rr(600, 986), rr(9, 20));
  for (let i = 0; i < 22; i++) fluff(rr(50, 974), rr(90, 560), rr(7, 14));
  // a chewed cushion corner, dropped mid-denial
  poly(
    [
      [706, 858],
      [796, 828],
      [826, 896],
      [742, 926],
      [700, 900],
    ],
    CUSHION,
  );
  capsule(724, 868, 798, 884, 4, CUSHION_DARK);
  fluff(762, 852, 34);
  arc(751, 452, 210, 170, -0.7, 0.5, 5, blend(SOFA, 0.8));
  arc(751, 452, 262, 214, -0.55, 0.35, 4, blend(SOFA, 0.9));
}

// Tipped plant pot, collateral damage.
function plant(): void {
  poly(
    [
      [66, 902],
      [150, 876],
      [168, 940],
      [92, 962],
    ],
    [196, 104, 66],
  );
  ellipse(112, 918, 52, 20, blend([196, 104, 66], 0.82), 0.5);
  ellipse(196, 946, 66, 18, [92, 64, 44]);
  for (let i = 0; i < 7; i++) {
    const a = -0.4 - i * 0.28;
    const x2 = 150 + Math.cos(a) * rr(70, 120);
    const y2 = 900 + Math.sin(a) * rr(70, 120);
    capsule(150, 900, x2, y2, 7, GREEN);
    ellipse(x2, y2, 22, 11, blend(GREEN, 1.18), a);
  }
}

// The denial itself.
function speech(): void {
  poly(
    [
      [618, 196],
      [566, 300],
      [676, 238],
    ],
    INK,
  );
  poly(
    [
      [622, 204],
      [582, 286],
      [668, 238],
    ],
    [255, 255, 255],
  );
  rrectOut(548, 44, 444, 176, 44, [255, 255, 255], 6);
  drawText("IT WAS LIKE THAT", 770, 82, 4.2, INK);
  drawText("WHEN I GOT HERE.", 770, 140, 4.2, INK);
}

// ---- compose ----
room();
portrait();
certificate();
sofa();
plant();
dog();
crimeScene();
speech();
fluff(560, 700, 26);
fluff(372, 760, 22);
// final sparkle of innocence over the halo
sparkle(470, 196, 15, HALO);
sparkle(392, 262, 10, HALO);

// ---- downsample + PNG encode ----
function downsample(): Uint8Array {
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const i = ((y * SS + dy) * CW + (x * SS + dx)) * 3;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const n = SS * SS;
      const o = (y * W + x) * 3;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
    }
  }
  return out;
}

const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function encodePng(pixels: Uint8Array): Uint8Array {
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    raw.set(pixels.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, W);
  v.setUint32(4, H);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", new Uint8Array(0)),
  ];
  const total = parts.reduce((a, p) => a + p.length, 0);
  const png = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    png.set(p, off);
    off += p.length;
  }
  return png;
}

const png = encodePng(downsample());
try {
  mkdirSync("/output", { recursive: true });
  writeFileSync("/output/entry.png", png);
} catch {
  mkdirSync("output", { recursive: true });
  writeFileSync("output/entry.png", png);
}
console.log(`wrote entry.png ${png.length} bytes`);
