/**
 * The pixel owl that sits on the chat composer.
 *
 * Code draws every frame on a 40 x 34 grid, so there are no image files. The
 * design board at brand/mascot/avo-owl-states.html draws the same frames.
 * Change the two files together.
 */

export const MASCOT_WIDTH = 40;
export const MASCOT_HEIGHT = 34;
export const MASCOT_FPS = 8;

export type MascotState =
  | "breathe"
  | "laptop"
  | "coffee"
  | "music"
  | "snack"
  | "nap"
  | "queued"
  | "thinking"
  | "searching"
  | "writing"
  | "approval"
  | "success"
  | "error"
  | "stopped"
  | "hop"
  | "wave"
  | "heart"
  | "dizzy"
  | "startle";

/** The part of the 2D canvas context that the sprite uses. */
export type MascotCanvas = Pick<
  CanvasRenderingContext2D,
  "fillStyle" | "globalAlpha" | "fillRect" | "clearRect"
>;

type Wing = "down" | "up" | "out" | "low";
type Pose = {
  readonly dx?: number;
  /** Moves the body down. The feet stay on the composer. */
  readonly dy?: number;
  /** Moves the body and the feet up. */
  readonly lift?: number;
  readonly lx?: number;
  readonly ly?: number;
  readonly eyes?: "open" | "closed" | "happy" | "half" | "wide" | "x";
  readonly wl?: Wing;
  readonly wr?: Wing;
  readonly feet?: "stand" | "tap" | "tuck";
  readonly beak?: boolean;
};

const P: Readonly<Record<string, string>> = {
  o: "#3a2817",
  b: "#8f6a3e",
  d: "#6d4c2b",
  c: "#f4e6c3",
  g: "#9dbd3b",
  G: "#6f8f2c",
  y: "#d6951f",
  k: "#1f150c",
  w: "#ffffff",
  n: "#eda52b",
  f: "#e39a26",
  p: "#7a4f2a",
  a: "#dfe88a",
  r: "#d9573f",
  s: "#9a9388",
  l: "#bfe3ee",
  e: "#7cc4e0",
};

/** Top-left corner of the owl on the grid. The feet end on the last row. */
const OX = 10;
const OY = 14;

const BASE = [
  "...oo..........oo...",
  "..obbo........obbo..",
  "..obbboooooooobbbo..",
  "..obbbbbbbbbbbbbbo..",
  ".obggggbbbbbbggggbo.",
  ".obccccgbbbbgccccbo.",
  ".obcccccbbbbcccccbo.",
  ".obcccccbnnbcccccbo.",
  ".obcccccbnnbcccccbo.",
  ".obbcccbbbbbbcccbbo.",
  "obdbbbbccccccbbbbdbo",
  "obdbbbccccccccbbbdbo",
  "obddbccccccccccbddbo",
  "obddbccccccccccbddbo",
  "obddbccccccccccbddbo",
  ".obdbbccccccccbbdbo.",
  ".obbbbbccccccbbbbbo.",
  "..oobbbbbbbbbbbboo..",
];

/** Left wing points, relative to the owl. The right wing is the mirror. */
const WING: Readonly<Record<Exclude<Wing, "down">, readonly (readonly [number, number])[]>> = {
  up: [
    [0, 8], [0, 9], [0, 10], [-1, 9], [-1, 10], [-1, 11], [-2, 7], [-2, 8], [-2, 9],
    [-2, 10], [-3, 5], [-3, 6], [-3, 7], [-3, 8], [-3, 9], [-4, 4], [-4, 5], [-4, 6],
    [-4, 7],
  ],
  out: [
    [0, 10], [0, 11], [0, 12], [-1, 10], [-1, 11], [-1, 12], [-1, 13], [-2, 10],
    [-2, 11], [-2, 12], [-2, 13], [-3, 11], [-3, 12], [-3, 13], [-4, 11], [-4, 12],
    [-5, 12],
  ],
  low: [
    [0, 12], [0, 13], [-1, 12], [-1, 13], [-1, 14], [-1, 15], [-2, 13], [-2, 14],
    [-2, 15], [-2, 16], [-3, 14], [-3, 15], [-3, 16],
  ],
};

const GLYPH = {
  z: ["ssss", "..s.", ".s..", "ssss"],
  check: ["......G", ".....G.", "G...G..", ".G.G...", "..G...."],
  question: [
    "ooooooo", "ockkkco", "occckco", "occkcco", "occccco", "occkcco", "ooooooo",
    "...o...", "...o...", "...o...",
  ],
  stop: [".rrr.", "rrrrr", "rwwwr", "rrrrr", ".rrr.", "..o..", "..o..", "..o..", "..o.."],
  alert: ["rr", "rr", "rr", "..", "rr"],
  magnifier: [".oo...", "olloo.", "ollo..", ".oo...", "...o..", "....o."],
  avocado: ["..GG..", ".GaaG.", "GaaaaG", "GappaG", "GappaG", ".GaaG.", "..GG.."],
  letter: ["ooooooo", "oowwwoo", "owowowo", "owwwwwo", "ooooooo"],
  spark: [".y.", "yyy", ".y."],
  logo: [".GG.", "GaaG", "GppG", "GppG", ".GG."],
  mug: ["ooooo.", "owwwoo", "owwwoo", ".ooo.."],
  note: [".kk", ".k.", "kk.", "kk."],
  heart: [".r.r.", "rrrrr", "rrrrr", ".rrr.", "..r.."],
} as const;

function rect(c: MascotCanvas, x: number, y: number, w: number, h: number, color: string) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

function px(c: MascotCanvas, x: number, y: number, color: string) {
  rect(c, x, y, 1, 1, color);
}

function glyph(c: MascotCanvas, x: number, y: number, rows: readonly string[], flip = false) {
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i += 1) {
      const ch = row[flip ? row.length - 1 - i : i];
      if (ch !== ".") px(c, x + i, y + j, P[ch]);
    }
  });
}

function wing(c: MascotCanvas, ox: number, oy: number, kind: Wing, right: boolean) {
  if (kind === "down") return;
  const points = WING[kind].map(([x, y]) => [ox + (right ? 19 - x : x), oy + y, x]);
  for (const [x, y] of points) {
    px(c, x - 1, y, P.o);
    px(c, x + 1, y, P.o);
    px(c, x, y - 1, P.o);
    px(c, x, y + 1, P.o);
  }
  const tip = kind === "low" ? -3 : -4;
  for (const [x, y, relative] of points) px(c, x, y, relative <= tip ? P.g : P.d);
}

function foot(c: MascotCanvas, x: number, y: number) {
  rect(c, x, y, 4, 2, P.o);
  rect(c, x + 1, y, 2, 1, P.f);
}

function eye(c: MascotCanvas, ex: number, ey: number, pose: Pose) {
  const eyes = pose.eyes ?? "open";
  if (eyes === "closed") {
    rect(c, ex - 1, ey + 1, 3, 1, P.k);
    return;
  }
  if (eyes === "happy") {
    px(c, ex - 1, ey + 1, P.k);
    px(c, ex, ey, P.k);
    px(c, ex + 1, ey + 1, P.k);
    return;
  }
  if (eyes === "x") {
    for (const [i, j] of [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]]) px(c, ex + i, ey + j, P.k);
    return;
  }
  const x0 = ex - 1 + (pose.lx ?? 0);
  const y0 = ey - 1 + (pose.ly ?? 0);
  rect(c, x0, y0, 3, 3, P.k);
  if (eyes === "wide") {
    px(c, x0 + 1, y0 + 1, P.w);
    return;
  }
  px(c, x0, y0, P.w);
  px(c, x0 + 2, y0 + 2, P.y);
  if (eyes === "half") rect(c, x0, y0, 3, 1, P.b);
}

function owl(c: MascotCanvas, pose: Pose = {}) {
  const ox = OX + (pose.dx ?? 0);
  const fy = OY - (pose.lift ?? 0);
  const oy = fy + (pose.dy ?? 0);
  const wl = pose.wl ?? "down";
  const wr = pose.wr ?? "down";
  if (pose.feet !== "tuck") {
    foot(c, ox + 4, fy + 18);
    foot(c, ox + 12, fy + 18 - (pose.feet === "tap" ? 1 : 0));
  }
  wing(c, ox, oy, wl, false);
  wing(c, ox, oy, wr, true);
  BASE.forEach((row, y) => {
    for (let x = 0; x < row.length; x += 1) {
      let ch = row[x];
      if (ch === ".") continue;
      // An open wing leaves the body, so its folded shape becomes body color.
      if (ch === "d" && (x < 10 ? wl : wr) !== "down") ch = "b";
      px(c, ox + x, oy + y, P[ch]);
    }
  });
  eye(c, ox + 5, oy + 7, pose);
  eye(c, ox + 14, oy + 7, pose);
  if (pose.beak) rect(c, ox + 9, oy + 9, 2, 1, P.r);
}

const blink = (f: number) => (f % 29 === 0 ? "closed" : "open");
const bob = (f: number) => (f % 16 < 8 ? 0 : 1);
const rest = (c: MascotCanvas, f: number) => owl(c, { dy: bob(f), eyes: blink(f) });

type Sprite = {
  /** The frame to show when motion is reduced. */
  readonly still: number;
  readonly draw: (c: MascotCanvas, f: number) => void;
};

const SPRITES: Readonly<Record<MascotState, Sprite>> = {
  breathe: { still: 1, draw: rest },
  laptop: {
    still: 1,
    draw(c, f) {
      owl(c, {
        dy: f % 4 < 2 ? 0 : 1,
        ly: 1,
        lx: [-1, 0, 1, 0][(f >> 2) % 4],
        eyes: blink(f),
      });
      rect(c, OX + 3, OY + 10, 14, 9, P.o);
      rect(c, OX + 4, OY + 11, 12, 7, P.s);
      glyph(c, OX + 8, OY + 12, GLYPH.logo);
      rect(c, OX + 1, OY + 19, 18, 1, P.o);
    },
  },
  coffee: {
    still: 1,
    draw(c, f) {
      const n = f % 40;
      if (n >= 20 && n < 28) {
        owl(c, { eyes: "closed" });
        glyph(c, OX + 9, OY + 7, GLYPH.mug);
        return;
      }
      owl(c, { dy: bob(f), wr: "out", eyes: n >= 28 && n < 36 ? "happy" : blink(f) });
      glyph(c, OX + 21, OY + 6 + bob(f), GLYPH.mug);
      const sway = f % 4 < 2 ? 0 : 1;
      px(c, OX + 22 + sway, OY + 4, P.s);
      px(c, OX + 23 - sway, OY + 2, P.s);
    },
  },
  music: {
    still: 0,
    draw(c, f) {
      const n = f % 32;
      const dy = f % 4 < 2 ? 0 : 1;
      const dx = f % 8 < 4 ? -1 : 1;
      const ox = OX + dx;
      const oy = OY + dy;
      owl(c, { dx, dy, eyes: "happy", beak: n % 8 < 4 });
      rect(c, ox + 1, oy - 2, 18, 1, P.o);
      rect(c, ox, oy - 1, 1, 6, P.o);
      rect(c, ox + 19, oy - 1, 1, 6, P.o);
      rect(c, ox - 1, oy + 5, 2, 4, P.r);
      rect(c, ox + 19, oy + 5, 2, 4, P.r);
      c.globalAlpha = 1 - (n % 16) / 16;
      glyph(c, OX + 24, OY - 2 - ((n % 16) >> 1), GLYPH.note);
      glyph(c, OX - 8, OY + 2 - (((n + 8) % 16) >> 1), GLYPH.note);
      c.globalAlpha = 1;
    },
  },
  snack: {
    still: 10,
    draw(c, f) {
      const n = f % 48;
      if (n < 8 || n > 39) return rest(c, f);
      owl(c, { wr: "out", lx: 1, beak: n % 4 < 2, eyes: n % 8 < 4 ? "happy" : "open" });
      glyph(c, OX + 21, OY + 3, GLYPH.avocado);
    },
  },
  nap: {
    still: 0,
    draw(c, f) {
      const n = f % 24;
      owl(c, { eyes: "closed", dy: n < 12 ? 1 : 2 });
      c.globalAlpha = 1 - n / 24;
      glyph(c, OX + 18, OY - 2 - (n >> 2), GLYPH.z);
      if (n >= 8) glyph(c, OX + 23, OY - 5 - ((n - 8) >> 2), GLYPH.z);
      c.globalAlpha = 1;
    },
  },
  queued: {
    still: 1,
    draw(c, f) {
      owl(c, { dy: bob(f), wr: "out", lx: f % 32 < 16 ? 1 : 0, eyes: blink(f) });
      glyph(c, OX + 21, OY + 5 + bob(f), GLYPH.letter);
    },
  },
  thinking: {
    still: 9,
    draw(c, f) {
      owl(c, { dy: bob(f), ly: -1, lx: 1, feet: f % 8 < 2 ? "tap" : "stand" });
      const lit = ((f / 3) | 0) % 4;
      for (let i = 0; i < 3; i += 1) {
        rect(c, OX + 5 + i * 4, OY - 6, 2, 2, i < lit ? P.o : "#d8ccb6");
      }
    },
  },
  searching: {
    still: 1,
    draw(c, f) {
      const n = f % 32;
      const right = n < 16;
      const dy = n % 8 < 4 ? 0 : 1;
      owl(c, {
        dy,
        lx: right ? 1 : -1,
        wl: right ? "down" : "out",
        wr: right ? "out" : "down",
      });
      glyph(c, right ? OX + 21 : OX - 7, OY + 4 + dy, GLYPH.magnifier, right);
    },
  },
  writing: {
    still: 20,
    draw(c, f) {
      const n = f % 24;
      owl(c, { dy: [0, 1, 2, 1][f % 4], ly: 1, lx: 1, wr: "out" });
      rect(c, OX + 22, OY + 8, 8, 11, P.o);
      rect(c, OX + 23, OY + 9, 6, 9, P.w);
      for (let i = 0; i < 4; i += 1) {
        const length = Math.max(0, Math.min(4, n - i * 5));
        if (length > 0) rect(c, OX + 24, OY + 10 + i * 2, length, 1, P.s);
      }
    },
  },
  approval: {
    still: 1,
    draw(c, f) {
      owl(c, { wr: "out", eyes: blink(f), feet: f % 8 < 2 ? "tap" : "stand" });
      glyph(c, OX + 21, OY + bob(f), GLYPH.question);
    },
  },
  success: {
    still: 16,
    draw(c, f) {
      const n = f % 24;
      const hop = [2, 4, 5, 4, 2, 0];
      const lift = n < 6 ? hop[n] : n >= 8 && n < 14 ? hop[n - 8] : 0;
      const wings = lift > 2 ? "up" : "out";
      owl(c, { lift, wl: wings, wr: wings, eyes: "happy", beak: lift > 0 });
      glyph(c, OX + 7, OY - 7 - lift, GLYPH.check);
      if (f % 4 < 2) {
        glyph(c, OX - 8, OY + 1, GLYPH.spark);
        glyph(c, OX + 25, OY - 3, GLYPH.spark);
      } else {
        px(c, OX - 5, OY - 4, P.y);
        px(c, OX + 27, OY + 6, P.y);
      }
    },
  },
  error: {
    still: 8,
    draw(c, f) {
      const n = f % 40;
      if (n % 8 < 6) glyph(c, OX + 9, OY - 7, GLYPH.alert);
      if (n < 6) {
        owl(c, {
          eyes: "wide",
          wl: "out",
          wr: "out",
          lift: n < 2 ? 2 : 0,
          dx: n % 2 ? 1 : -1,
          beak: true,
        });
        return;
      }
      owl(c, {
        dy: 1,
        ly: 1,
        wl: "low",
        wr: "low",
        eyes: n >= 22 && n < 26 ? "closed" : "open",
      });
      rect(c, OX + 20, OY + 3 + ((n % 8) >> 1), 1, 2, P.e);
    },
  },
  stopped: {
    still: 1,
    draw(c, f) {
      owl(c, { feet: "tuck", dy: 2, eyes: f % 29 === 0 ? "closed" : "half", wr: "out" });
      glyph(c, OX + 21, OY + 4, GLYPH.stop);
    },
  },
  // The five states below are answers to a click on the owl.
  hop: {
    still: 3,
    draw(c, f) {
      if (f === 0 || f === 6) return owl(c, { dy: 1 });
      if (f >= 1 && f <= 5) {
        return owl(c, { lift: [2, 4, 5, 4, 2][f - 1], wl: "out", wr: "out", eyes: "happy" });
      }
      rest(c, f);
    },
  },
  wave: {
    still: 1,
    draw(c, f) {
      owl(c, { dy: bob(f), wr: f % 4 < 2 ? "up" : "out", eyes: "happy", beak: true });
    },
  },
  heart: {
    still: 0,
    draw(c, f) {
      const n = f % 12;
      owl(c, { dy: bob(f), eyes: "happy" });
      c.globalAlpha = 1 - n / 12;
      glyph(c, OX + 8, OY - 6 - (n >> 1), GLYPH.heart);
      c.globalAlpha = 1;
    },
  },
  dizzy: {
    still: 0,
    draw(c, f) {
      owl(c, { dx: [-1, 0, 1, 0][f % 4], dy: 1, eyes: "x", wl: "low", wr: "low" });
      const spots = [[2, -6], [9, -8], [16, -6], [9, -4]];
      for (const offset of [0, 2]) {
        const [x, y] = spots[(f + offset) % 4];
        glyph(c, OX + x, OY + y, GLYPH.spark);
      }
    },
  },
  startle: {
    still: 0,
    draw(c, f) {
      if (f >= 4) return rest(c, f);
      glyph(c, OX + 9, OY - 8, GLYPH.alert);
      owl(c, { eyes: "wide", wl: "out", wr: "out", lift: f < 2 ? 2 : 0, beak: true });
    },
  },
};

/** Draws one frame of a state. Frame 0 is the first frame after the state starts. */
export function drawMascot(c: MascotCanvas, state: MascotState, frame: number): void {
  c.clearRect(0, 0, MASCOT_WIDTH, MASCOT_HEIGHT);
  SPRITES[state].draw(c, frame);
}

/** The one frame that stands for a state when motion is reduced. */
export function stillFrame(state: MascotState): number {
  return SPRITES[state].still;
}
