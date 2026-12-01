import { readFileSync } from "node:fs";

import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Mascot } from "../src/chat/Mascot";
import {
  MASCOT_HEIGHT,
  MASCOT_WIDTH,
  drawMascot,
  stillFrame,
  type MascotCanvas,
  type MascotState,
} from "../src/chat/mascotSprite";
import { MASCOT_SOUND_KEY, readMascotSound, writeMascotSound } from "../src/chat/mascotSound";
import {
  MASCOT_HOLD_MS,
  MASCOT_NAP_AFTER_MS,
  MASCOT_PLAY_MS,
  MASCOT_RAPID_CLICKS,
  mascotActivityOf,
  mascotClickOf,
  mascotOutcomeOf,
  type MascotSignal,
} from "../src/chat/mascotState";
import type { SourcecadoStructuredMessage } from "../src/chat/messageAdapter";

// The component tests watch which sound the owl asks for. The sound tests at
// the end of this file load the real module.
const sound = vi.hoisted(() => ({ play: vi.fn() }));
vi.mock("../src/chat/mascotSound", async (original) => ({
  ...(await original<typeof import("../src/chat/mascotSound")>()),
  playMascotSound: sound.play,
}));

type Part = SourcecadoStructuredMessage["parts"][number];

function assistant(
  state: SourcecadoStructuredMessage["state"],
  parts: readonly Part[] = [],
): SourcecadoStructuredMessage {
  return { id: "a1", role: "assistant", state, parts };
}

const user: SourcecadoStructuredMessage = {
  id: "u1",
  role: "user",
  state: "complete",
  parts: [{ type: "text", id: "u1:text", text: "Find people", state: "complete" }],
};

const notice = assistant("partial", [
  { type: "notice", id: "n1", code: "error", message: "The model failed.", recoverable: false },
]);

function tool(state: "running" | "complete", approval?: "pending"): Part {
  return {
    type: "tool",
    id: "t1",
    name: "apollo_search",
    arguments: {},
    state,
    ...(approval ? { approval: { id: "t1", state: approval } } : {}),
  };
}

function text(state: "running" | "complete"): Part {
  return { type: "text", id: "x1", text: "Here is the list.", state };
}

const reasoning: Part = { type: "reasoning", id: "r1", text: "", state: "running" };

describe("mascotActivityOf", () => {
  it("is idle with no live run", () => {
    expect(mascotActivityOf([], false)).toBe("idle");
    expect(mascotActivityOf([user, assistant("complete", [text("complete")])], false)).toBe("idle");
  });

  it("thinks while the run is live and nothing streams", () => {
    expect(mascotActivityOf([user], true)).toBe("thinking");
    expect(mascotActivityOf([user, assistant("running", [reasoning])], true)).toBe("thinking");
  });

  it("searches while a tool call is in flight", () => {
    expect(
      mascotActivityOf([user, assistant("running", [text("running"), tool("running")])], true),
    ).toBe("searching");
  });

  it("writes while the answer text is the newest part", () => {
    expect(
      mascotActivityOf([user, assistant("running", [tool("complete"), text("running")])], true),
    ).toBe("writing");
  });

  it("thinks again when the model reasons after a lead-in text", () => {
    expect(
      mascotActivityOf(
        [user, assistant("running", [text("running"), tool("complete"), reasoning])],
        true,
      ),
    ).toBe("thinking");
  });

  it("keeps the approval and the tool state when a notice arrives in the run", () => {
    const recovering = assistant("partial", [
      { type: "notice", id: "n2", code: "retry", message: "Trying again.", recoverable: true },
    ]);
    expect(
      mascotActivityOf(
        [user, assistant("waiting-approval", [tool("running", "pending")]), recovering],
        true,
      ),
    ).toBe("approval");
    expect(
      mascotActivityOf([user, assistant("running", [tool("running")]), recovering], true),
    ).toBe("searching");
  });

  it("asks for approval, also with no live run", () => {
    const parked = [user, assistant("waiting-approval", [tool("running", "pending")])];
    expect(mascotActivityOf(parked, true)).toBe("approval");
    expect(mascotActivityOf(parked, false)).toBe("approval");
  });
});

describe("mascotOutcomeOf", () => {
  it("maps the end of the latest turn to one reaction", () => {
    expect(mascotOutcomeOf([user, assistant("complete")])).toBe("success");
    expect(mascotOutcomeOf([user, assistant("failed")])).toBe("error");
    expect(mascotOutcomeOf([user, assistant("cancelled")])).toBe("stopped");
    expect(mascotOutcomeOf([user, assistant("stopped")])).toBe("stopped");
  });

  it("looks past the failure notice to the turn that failed", () => {
    expect(mascotOutcomeOf([user, assistant("failed"), notice])).toBe("error");
  });

  it("has no reaction for a turn that is not a clear win or failure", () => {
    for (const state of ["partial", "held", "interrupted", "running"] as const) {
      expect(mascotOutcomeOf([user, assistant(state)])).toBeNull();
    }
  });

  it("does not reuse an old turn for a message that has no answer yet", () => {
    expect(mascotOutcomeOf([user, assistant("complete"), { ...user, id: "u2" }])).toBeNull();
  });
});

const STATES: readonly MascotState[] = [
  "breathe",
  "laptop",
  "coffee",
  "music",
  "snack",
  "nap",
  "queued",
  "thinking",
  "searching",
  "writing",
  "approval",
  "success",
  "error",
  "stopped",
  "hop",
  "wave",
  "heart",
  "dizzy",
  "startle",
];

describe("mascotClickOf", () => {
  const idle = { activity: "idle", napping: false, rapid: false, pick: 0 } as const;

  it("picks hop, wave or heart at random while the chat is idle", () => {
    expect(mascotClickOf(idle)).toBe("hop");
    expect(mascotClickOf({ ...idle, pick: 0.5 })).toBe("wave");
    expect(mascotClickOf({ ...idle, pick: 0.999 })).toBe("heart");
  });

  it("only hops during a run, and does nothing during an approval", () => {
    for (const activity of ["thinking", "searching", "writing"] as const) {
      expect(mascotClickOf({ ...idle, activity, pick: 0.9 })).toBe("hop");
    }
    expect(mascotClickOf({ ...idle, activity: "approval", rapid: true })).toBeNull();
  });

  it("wakes with a start, and gets dizzy from fast clicks", () => {
    expect(mascotClickOf({ ...idle, napping: true, rapid: true })).toBe("startle");
    expect(mascotClickOf({ ...idle, rapid: true })).toBe("dizzy");
  });
});

describe("mascot sprite", () => {
  it("draws every frame of every state inside the canvas", () => {
    const outside: string[] = [];
    let painted = 0;
    let current = "";
    const canvas: MascotCanvas = {
      fillStyle: "",
      globalAlpha: 1,
      clearRect: () => {},
      fillRect: (x, y, w, h) => {
        painted += 1;
        if (x < 0 || y < 0 || x + w > MASCOT_WIDTH || y + h > MASCOT_HEIGHT) {
          outside.push(`${current} at ${x},${y} ${w}x${h}`);
        }
      },
    };
    for (const state of STATES) {
      // 120 frames cover the longest loop (48 frames) more than two times.
      for (let frame = 0; frame < 120; frame += 1) {
        current = `${state} frame ${frame}`;
        painted = 0;
        drawMascot(canvas, state, frame);
        expect(painted, current).toBeGreaterThan(100);
        expect(canvas.globalAlpha, current).toBe(1);
      }
      expect(stillFrame(state)).toBeGreaterThanOrEqual(0);
    }
    expect(outside).toEqual([]);
  });
});

describe("Mascot", () => {
  const idle: MascotSignal = { activity: "idle", outcome: null };

  beforeEach(() => {
    vi.useFakeTimers();
    // Rest for the shortest time, then always pick the first idle action.
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function mount(signal: MascotSignal = idle, queued = 0) {
    const view = render(<Mascot signal={signal} queued={queued} />);
    const canvas = view.container.querySelector("canvas")!;
    const hit = view.container.querySelector(".sourcecado-mascot-hit")!;
    return {
      state: () => canvas.dataset.state,
      canvas,
      click: () => fireEvent.pointerDown(hit),
      set: (next: MascotSignal, nextQueued = 0) =>
        view.rerender(<Mascot signal={next} queued={nextQueued} />),
    };
  }
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("draws one still frame and starts no loop when motion is reduced", () => {
    const fillRect = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      globalAlpha: 1,
      clearRect: vi.fn(),
      fillRect,
    } as unknown as CanvasRenderingContext2D);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduce"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    const frames = vi.spyOn(window, "requestAnimationFrame");
    mount({ activity: "thinking", outcome: null });
    expect(fillRect).toHaveBeenCalled();
    expect(frames).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("stops the loop when the operator turns on reduced motion", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      globalAlpha: 1,
      clearRect: vi.fn(),
      fillRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const media = { matches: false, onChange: () => {} };
    vi.stubGlobal("matchMedia", () => ({
      get matches() {
        return media.matches;
      },
      addEventListener: (_type: string, listener: () => void) => {
        media.onChange = listener;
      },
      removeEventListener: vi.fn(),
    }));
    const frames = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(7);
    const cancel = vi.spyOn(window, "cancelAnimationFrame");
    mount({ activity: "thinking", outcome: null });
    expect(frames).toHaveBeenCalledTimes(1);
    media.matches = true;
    act(() => media.onChange());
    expect(cancel).toHaveBeenCalledWith(7);
    expect(frames).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("is decoration for assistive technology", () => {
    const owl = mount();
    expect(owl.canvas).toHaveAttribute("aria-hidden", "true");
    expect(owl.state()).toBe("breathe");
  });

  it("does one idle action between rests", () => {
    const owl = mount();
    pass(4000);
    expect(owl.state()).toBe("laptop");
    pass(MASCOT_PLAY_MS.laptop);
    expect(owl.state()).toBe("breathe");
  });

  it("stops an idle action at once when a run starts", () => {
    const owl = mount();
    pass(4000);
    expect(owl.state()).toBe("laptop");
    owl.set({ activity: "thinking", outcome: null });
    expect(owl.state()).toBe("thinking");
  });

  it("holds a working state so a fast tool does not flicker", () => {
    const owl = mount({ activity: "thinking", outcome: null });
    pass(MASCOT_HOLD_MS);
    // Thinking has shown for the full hold, so the next state shows at once.
    owl.set({ activity: "searching", outcome: null });
    expect(owl.state()).toBe("searching");
    // The tool ends and the next one starts before the hold is over: no change.
    owl.set({ activity: "thinking", outcome: null });
    pass(MASCOT_HOLD_MS / 2);
    expect(owl.state()).toBe("searching");
    owl.set({ activity: "searching", outcome: null });
    pass(MASCOT_HOLD_MS / 4);
    // A state that lasts takes over when the hold ends.
    owl.set({ activity: "writing", outcome: null });
    expect(owl.state()).toBe("searching");
    pass(MASCOT_HOLD_MS / 4);
    expect(owl.state()).toBe("writing");
  });

  it.each([
    ["success", "complete run"],
    ["error", "failed run"],
    ["stopped", "stopped run"],
  ] as const)("plays %s one time after a %s, then rests", (outcome) => {
    const owl = mount({ activity: "writing", outcome: null });
    owl.set({ activity: "idle", outcome });
    expect(owl.state()).toBe(outcome);
    pass(MASCOT_PLAY_MS[outcome] - 1);
    expect(owl.state()).toBe(outcome);
    pass(1);
    expect(owl.state()).toBe("breathe");
  });

  it("does not react to an old turn when the thread opens", () => {
    expect(mount({ activity: "idle", outcome: "error" }).state()).toBe("breathe");
  });

  it("shows approval at once, over a reaction", () => {
    const owl = mount({ activity: "thinking", outcome: null });
    owl.set({ activity: "idle", outcome: "success" });
    owl.set({ activity: "approval", outcome: null });
    expect(owl.state()).toBe("approval");
  });

  it("holds the letter when a message joins the queue during a run", () => {
    const owl = mount({ activity: "thinking", outcome: null });
    owl.set({ activity: "thinking", outcome: null }, 1);
    expect(owl.state()).toBe("queued");
    pass(MASCOT_PLAY_MS.queued);
    expect(owl.state()).toBe("thinking");
  });

  it("does not flash the letter in the gap before a queued message starts", () => {
    const owl = mount({ activity: "writing", outcome: null }, 1);
    owl.set({ activity: "idle", outcome: null }, 1);
    expect(owl.state()).toBe("breathe");
    owl.set({ activity: "thinking", outcome: null }, 0);
    expect(owl.state()).toBe("thinking");
  });

  it("sleeps after a long time with no input and wakes on a key press", () => {
    const owl = mount();
    pass(MASCOT_NAP_AFTER_MS + 12_000);
    expect(owl.state()).toBe("nap");
    pass(600_000);
    expect(owl.state()).toBe("nap");
    fireEvent.keyDown(window, { key: "a" });
    expect(owl.state()).toBe("breathe");
    pass(4000);
    expect(owl.state()).toBe("laptop");
  });

  it("stays awake while the operator types", () => {
    const owl = mount();
    for (let elapsed = 0; elapsed < MASCOT_NAP_AFTER_MS * 2; elapsed += 30_000) {
      pass(30_000);
      fireEvent.keyDown(window, { key: "a" });
    }
    expect(owl.state()).not.toBe("nap");
  });
});

describe("Mascot clicks and sounds", () => {
  const idle: MascotSignal = { activity: "idle", outcome: null };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function mount(signal: MascotSignal = idle) {
    const view = render(<Mascot signal={signal} queued={0} />);
    const canvas = view.container.querySelector("canvas")!;
    const hit = view.container.querySelector(".sourcecado-mascot-hit")!;
    return {
      state: () => canvas.dataset.state,
      click: () => fireEvent.pointerDown(hit),
      set: (next: MascotSignal) => view.rerender(<Mascot signal={next} queued={0} />),
    };
  }
  const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("answers a click with a short move and one note, then rests", () => {
    const owl = mount();
    owl.click();
    expect(owl.state()).toBe("hop");
    expect(sound.play).toHaveBeenCalledExactlyOnceWith("click");
    pass(MASCOT_PLAY_MS.hop);
    expect(owl.state()).toBe("breathe");
  });

  it("hops during a run and goes back to work", () => {
    const owl = mount({ activity: "thinking", outcome: null });
    owl.click();
    expect(owl.state()).toBe("hop");
    pass(MASCOT_PLAY_MS.hop);
    expect(owl.state()).toBe("thinking");
  });

  it("keeps the question sign up when clicked during an approval", () => {
    const owl = mount({ activity: "approval", outcome: null });
    owl.click();
    expect(owl.state()).toBe("approval");
    expect(sound.play).not.toHaveBeenCalled();
  });

  it("gets dizzy from fast clicks and takes no click until it is steady", () => {
    const owl = mount();
    for (let i = 0; i < MASCOT_RAPID_CLICKS; i += 1) owl.click();
    expect(owl.state()).toBe("dizzy");
    expect(sound.play).toHaveBeenCalledTimes(MASCOT_RAPID_CLICKS);
    owl.click();
    expect(owl.state()).toBe("dizzy");
    expect(sound.play).toHaveBeenCalledTimes(MASCOT_RAPID_CLICKS);
    pass(MASCOT_PLAY_MS.dizzy);
    expect(owl.state()).toBe("breathe");
  });

  it("wakes with a start when clicked in its sleep", () => {
    const owl = mount();
    pass(MASCOT_NAP_AFTER_MS + 12_000);
    expect(owl.state()).toBe("nap");
    owl.click();
    expect(owl.state()).toBe("startle");
    pass(MASCOT_PLAY_MS.startle);
    expect(owl.state()).toBe("breathe");
  });

  it("knocks when a run starts to wait for approval", () => {
    const owl = mount({ activity: "thinking", outcome: null });
    expect(sound.play).not.toHaveBeenCalled();
    owl.set({ activity: "approval", outcome: null });
    expect(sound.play).toHaveBeenCalledExactlyOnceWith("approval");
  });

  it("plays the error sound when a run fails, and no sound when it succeeds", () => {
    const owl = mount({ activity: "writing", outcome: null });
    owl.set({ activity: "idle", outcome: "error" });
    expect(sound.play).toHaveBeenCalledExactlyOnceWith("error");
    sound.play.mockClear();
    owl.set({ activity: "writing", outcome: null });
    owl.set({ activity: "idle", outcome: "success" });
    expect(sound.play).not.toHaveBeenCalled();
  });

  it("plays the error sound again when a second run fails during the first reaction", () => {
    const owl = mount({ activity: "writing", outcome: null });
    owl.set({ activity: "idle", outcome: "error" });
    owl.set({ activity: "thinking", outcome: null });
    owl.set({ activity: "idle", outcome: "error" });
    expect(owl.state()).toBe("error");
    expect(sound.play.mock.calls).toEqual([["error"], ["error"]]);
  });

  it("is silent when a thread opens in a state that waits for approval", () => {
    mount({ activity: "approval", outcome: null });
    expect(sound.play).not.toHaveBeenCalled();
  });
});

describe("mascot sound", () => {
  const param = () => ({
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  });
  const node = () => ({
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    type: "",
    buffer: null,
    gain: param(),
    frequency: param(),
    Q: param(),
  });
  class FakeContext {
    static made: FakeContext[] = [];
    state = "running";
    currentTime = 0;
    sampleRate = 8000;
    destination = {};
    oscillators = 0;
    constructor() {
      FakeContext.made.push(this);
    }
    createOscillator() {
      this.oscillators += 1;
      return node();
    }
    createGain = node;
    createBiquadFilter = node;
    createDynamicsCompressor = node;
    createBufferSource = node;
    createBuffer(_channels: number, length: number) {
      return { getChannelData: () => new Float32Array(length) };
    }
    // A closed context opens only when the test says the operator acted.
    waiting: (() => void)[] = [];
    resume = () => new Promise<void>((resolve) => void this.waiting.push(resolve));
    open() {
      this.state = "running";
      for (const resolve of this.waiting.splice(0)) resolve();
    }
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.removeItem(MASCOT_SOUND_KEY);
  });

  it("is on until the operator turns it off", () => {
    expect(readMascotSound()).toBe(true);
    writeMascotSound(false);
    expect(readMascotSound()).toBe(false);
    writeMascotSound(true);
    expect(readMascotSound()).toBe(true);
  });

  it("puts oscillators on the output for each of the three sounds", async () => {
    const real = await vi.importActual<typeof import("../src/chat/mascotSound")>(
      "../src/chat/mascotSound",
    );
    const counts = (["approval", "error", "click"] as const).map((name) => {
      const context = new FakeContext();
      const out = { context, node: node() } as unknown as Parameters<
        typeof real.scheduleMascotSound
      >[0];
      real.scheduleMascotSound(out, name, 0);
      return context.oscillators;
    });
    // Two knocks, one slide, and one marimba note with its harmonic.
    expect(counts).toEqual([2, 1, 2]);
  });

  it("makes no sound when the sounds are off, and plays when they are on", async () => {
    const real = await vi.importActual<typeof import("../src/chat/mascotSound")>(
      "../src/chat/mascotSound",
    );
    FakeContext.made = [];
    vi.stubGlobal("AudioContext", FakeContext);
    writeMascotSound(false);
    real.playMascotSound("click");
    expect(FakeContext.made).toHaveLength(0);
    writeMascotSound(true);
    real.playMascotSound("click");
    real.playMascotSound("error");
    // One audio context serves every sound.
    expect(FakeContext.made).toHaveLength(1);
    expect(FakeContext.made[0].oscillators).toBe(3);
  });

  it("drops a sound asked for while the audio is closed, and plays the first click", async () => {
    vi.resetModules();
    const real = await vi.importActual<typeof import("../src/chat/mascotSound")>(
      "../src/chat/mascotSound",
    );
    vi.useFakeTimers();
    FakeContext.made = [];
    vi.stubGlobal("AudioContext", FakeContext);
    real.playMascotSound("approval");
    const context = FakeContext.made[0];
    context.state = "suspended";
    real.playMascotSound("error");
    // Five seconds later the operator clicks the owl. The audio opens.
    vi.advanceTimersByTime(5000);
    real.playMascotSound("click");
    context.open();
    await vi.advanceTimersByTimeAsync(0);
    vi.useRealTimers();
    // The knock played while the audio was open. The slide waited too long
    // and is dropped. The click's note plays: 2 + 0 + 2 oscillators.
    expect(context.oscillators).toBe(4);
  });

  it("does nothing where the browser has no Web Audio", async () => {
    const real = await vi.importActual<typeof import("../src/chat/mascotSound")>(
      "../src/chat/mascotSound",
    );
    vi.stubGlobal("AudioContext", undefined);
    expect(() => real.playMascotSound("approval")).not.toThrow();
  });
});

describe("mascot styles", () => {
  const css = readFileSync("src/styles/mascot.css", "utf8");

  it("takes a click on the owl's body only", () => {
    expect(css).toMatch(
      /\.sourcecado-mascot-hit\s*\{[^}]*bottom:\s*100%;[^}]*width:\s*40px;[^}]*height:\s*40px;/,
    );
  });

  it("stands on the composer, and its canvas never takes a click", () => {
    expect(css).toMatch(
      /\.sourcecado-mascot\s*\{[^}]*position:\s*absolute;[^}]*bottom:\s*100%;[^}]*pointer-events:\s*none;/,
    );
    expect(css).toMatch(/image-rendering:\s*pixelated;/);
  });

  it("is loaded by the app stylesheet", () => {
    expect(readFileSync("src/styles.css", "utf8")).toContain('@import "./styles/mascot.css";');
  });
});
