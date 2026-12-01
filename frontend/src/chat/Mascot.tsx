import { useEffect, useRef, useState } from "react";

import {
  MASCOT_FPS,
  MASCOT_HEIGHT,
  MASCOT_WIDTH,
  drawMascot,
  stillFrame,
  type MascotState,
} from "./mascotSprite";
import { playMascotSound } from "./mascotSound";
import {
  MASCOT_HOLD_MS,
  MASCOT_IDLE_ACTIONS,
  MASCOT_NAP_AFTER_MS,
  MASCOT_PLAY_MS,
  MASCOT_RAPID_CLICKS,
  MASCOT_RAPID_MS,
  MASCOT_REST_MS,
  mascotClickOf,
  mascotStateOf,
  type MascotActivity,
  type MascotIdleAction,
  type MascotReaction,
  type MascotSignal,
} from "./mascotState";

type Reaction = { readonly name: MascotReaction; readonly key: number };
type Idle = "breathe" | "nap" | MascotIdleAction;

const isWorking = (activity: MascotActivity) =>
  activity === "thinking" || activity === "searching" || activity === "writing";

/**
 * The activity, kept steady. A fast tool turns thinking into searching and
 * back many times each second, so a working state stays for MASCOT_HOLD_MS
 * before another working state replaces it. Every other change shows at once.
 */
function useSteadyActivity(activity: MascotActivity): MascotActivity {
  const [shown, setShown] = useState(activity);
  const since = useRef(Date.now());
  const waits = isWorking(activity) && isWorking(shown) && activity !== shown;
  useEffect(() => {
    if (shown === activity) return;
    const wait = waits ? Math.max(0, MASCOT_HOLD_MS - (Date.now() - since.current)) : 0;
    const change = () => {
      since.current = Date.now();
      setShown(activity);
    };
    if (wait === 0) {
      change();
      return;
    }
    const timer = window.setTimeout(change, wait);
    return () => window.clearTimeout(timer);
  }, [activity, shown, waits]);
  return waits ? shown : activity;
}

/**
 * The state to draw, from the chat signal, the queue and the owl's own idle
 * life. `click` is for a click on the owl: it is true when the owl answers.
 */
export function useMascotState(
  { activity, outcome }: MascotSignal,
  queued: number,
): { readonly state: MascotState; readonly click: () => boolean } {
  const [reaction, setReaction] = useState<Reaction | null>(null);
  const [idle, setIdle] = useState<Idle>("breathe");
  const [wakes, setWakes] = useState(0);
  const previous = useRef({ activity, queued });
  const lastInput = useRef(Date.now());
  const napping = useRef(false);
  napping.current = idle === "nap";
  const clicks = useRef<number[]>([]);

  // React one time when a run ends, when a message joins the queue, and when
  // an approval starts. The first render never reacts: a restored thread
  // shows an old turn.
  useEffect(() => {
    const before = previous.current;
    previous.current = { activity, queued };
    const name =
      before.activity !== "idle" && activity === "idle" && outcome
        ? outcome
        : queued > before.queued
          ? "queued"
          : null;
    if (name) setReaction((current) => ({ name, key: (current?.key ?? 0) + 1 }));
    // Two events need the operator, so each one makes a sound: a failed run,
    // and the start of a wait for approval.
    if (name === "error") playMascotSound("error");
    if (activity === "approval" && before.activity !== "approval") playMascotSound("approval");
  }, [activity, outcome, queued]);

  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(() => setReaction(null), MASCOT_PLAY_MS[reaction.name]);
    return () => window.clearTimeout(timer);
  }, [reaction]);

  const steady = useSteadyActivity(activity);

  // Idle life: breathe, do one random action, breathe again. Sleep when the
  // operator has done nothing for a long time.
  const resting = activity === "idle" && !reaction;
  useEffect(() => {
    if (!resting) {
      setIdle("breathe");
      return;
    }
    lastInput.current = Date.now();
    let timer = 0;
    const play = (state: Exclude<Idle, "nap">) => {
      setIdle(state);
      const [least, most] = MASCOT_REST_MS;
      const ms =
        state === "breathe" ? least + Math.random() * (most - least) : MASCOT_PLAY_MS[state];
      timer = window.setTimeout(() => {
        if (Date.now() - lastInput.current >= MASCOT_NAP_AFTER_MS) {
          setIdle("nap");
        } else if (state === "breathe") {
          play(MASCOT_IDLE_ACTIONS[(Math.random() * MASCOT_IDLE_ACTIONS.length) | 0]);
        } else {
          play("breathe");
        }
      }, ms);
    };
    play("breathe");
    return () => window.clearTimeout(timer);
  }, [resting, wakes]);

  useEffect(() => {
    const onInput = () => {
      lastInput.current = Date.now();
      if (napping.current) setWakes((count) => count + 1);
    };
    window.addEventListener("keydown", onInput);
    window.addEventListener("pointerdown", onInput);
    return () => {
      window.removeEventListener("keydown", onInput);
      window.removeEventListener("pointerdown", onInput);
    };
  }, []);

  const click = () => {
    // A dizzy owl takes no more clicks until it is steady again.
    if (reaction?.name === "dizzy") return false;
    const now = Date.now();
    clicks.current = [...clicks.current.filter((at) => now - at < MASCOT_RAPID_MS), now];
    const rapid = clicks.current.length >= MASCOT_RAPID_CLICKS;
    if (rapid) clicks.current = [];
    const name = mascotClickOf({
      activity,
      napping: napping.current,
      rapid,
      pick: Math.random(),
    });
    if (!name) return false;
    setReaction((current) => ({ name, key: (current?.key ?? 0) + 1 }));
    return true;
  };

  return {
    state: mascotStateOf({ activity: steady, reaction: reaction?.name ?? null, idle }),
    click,
  };
}

/** Whether the operator asked for less motion. It follows a change of the setting. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * The owl on the top edge of the composer. It is decoration: the header chip
 * and the run announcement carry the status for assistive technology. A click
 * on its body is a toy for the mouse, so it stays out of the keyboard order.
 */
export function Mascot({
  signal,
  queued,
}: {
  readonly signal: MascotSignal;
  readonly queued: number;
}) {
  const { state, click } = useMascotState(signal, queued);
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    if (reduced) {
      drawMascot(context, state, stillFrame(state));
      return;
    }
    const started = performance.now();
    let drawn = -1;
    let request = 0;
    const tick = (now: number) => {
      const frame = Math.max(0, (((now - started) / 1000) * MASCOT_FPS) | 0);
      if (frame !== drawn) {
        drawn = frame;
        drawMascot(context, state, frame);
      }
      request = window.requestAnimationFrame(tick);
    };
    request = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(request);
  }, [state, reduced]);

  return (
    <>
      <canvas
        ref={canvas}
        className="sourcecado-mascot"
        width={MASCOT_WIDTH}
        height={MASCOT_HEIGHT}
        data-state={state}
        aria-hidden="true"
      />
      <div
        className="sourcecado-mascot-hit"
        aria-hidden="true"
        // Pointer down, not click: the sound starts at once, and this runs
        // before the window listener that wakes a sleeping owl.
        onPointerDown={() => {
          if (click()) playMascotSound("click");
        }}
        // Keep the focus and the text selection where they are.
        onMouseDown={(event) => event.preventDefault()}
      />
    </>
  );
}
