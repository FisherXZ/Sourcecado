import type { SourcecadoStructuredMessage } from "./messageAdapter";
import type { MascotState } from "./mascotSprite";
import { runStatusOf } from "./ThreadHeader";

/** What the chat does right now, in the owl's terms. */
export type MascotActivity = "idle" | "thinking" | "searching" | "writing" | "approval";

/** How the last turn ended. The owl reacts to it one time. */
export type MascotOutcome = "success" | "error" | "stopped";

/** The owl's answer to a click on it. */
export type MascotClick = "hop" | "wave" | "heart" | "dizzy" | "startle";

/** A short state that plays one time over the owl's usual state. */
export type MascotReaction = MascotOutcome | "queued" | MascotClick;

export type MascotSignal = {
  readonly activity: MascotActivity;
  readonly outcome: MascotOutcome | null;
};

export type MascotIdleAction = "laptop" | "coffee" | "music" | "snack";

/** The owl picks one of these at random while the chat is idle. */
export const MASCOT_IDLE_ACTIONS: readonly MascotIdleAction[] = [
  "laptop",
  "coffee",
  "music",
  "snack",
];

/** How long a reaction or an idle action plays before the owl goes back. */
export const MASCOT_PLAY_MS: Readonly<Record<MascotReaction | MascotIdleAction, number>> = {
  success: 3000,
  error: 5000,
  stopped: 3000,
  queued: 2500,
  hop: 1000,
  wave: 1500,
  heart: 1500,
  dizzy: 2500,
  startle: 1000,
  laptop: 8000,
  coffee: 5000,
  music: 8000,
  snack: 6000,
};

/** The owl breathes for a random time in this range between idle actions. */
export const MASCOT_REST_MS: readonly [number, number] = [4000, 9000];

/** The owl sleeps after this long with no key press, click or chat activity. */
export const MASCOT_NAP_AFTER_MS = 120_000;

/**
 * Shortest time one working state shows before the next one replaces it. A
 * fast tool turns thinking into searching and back many times each second.
 */
export const MASCOT_HOLD_MS = 1000;

const isNotice = (message: SourcecadoStructuredMessage) =>
  message.parts.some((part) => part.type === "notice");

/**
 * The assistant turn that answers the newest message. A notice is a separate
 * message, so it is skipped. When the newest message is the operator's own,
 * no turn has answered it yet, and an older turn must not stand in for it.
 */
function latestTurn(
  messages: readonly SourcecadoStructuredMessage[],
): SourcecadoStructuredMessage | undefined {
  const newest = [...messages].reverse().find((message) => !isNotice(message));
  return newest?.role === "assistant" ? newest : undefined;
}

/**
 * Splits the header's run status one step more. "Working" is a tool call, so
 * the owl searches. "Thinking" becomes writing while the answer text streams.
 */
export function mascotActivityOf(
  messages: readonly SourcecadoStructuredMessage[],
  running: boolean,
): MascotActivity {
  // runStatusOf reads the newest assistant message. A notice that arrives in
  // the middle of a run is such a message, and it has no tool calls, so the
  // notices are taken out first.
  const status = runStatusOf(
    messages.filter((message) => !isNotice(message)),
    running,
  );
  if (status === "approval" || status === "idle") return status;
  if (status === "working") return "searching";
  const parts = latestTurn(messages)?.parts ?? [];
  const last = parts[parts.length - 1];
  return last?.type === "text" && last.state === "running" ? "writing" : "thinking";
}

/**
 * The reaction for the way the latest turn ended. A partial, held or
 * interrupted turn gets none: it is not a clear win and not a clear failure.
 */
export function mascotOutcomeOf(
  messages: readonly SourcecadoStructuredMessage[],
): MascotOutcome | null {
  switch (latestTurn(messages)?.state) {
    case "complete":
      return "success";
    case "failed":
      return "error";
    case "cancelled":
    case "stopped":
      return "stopped";
    default:
      return null;
  }
}

export function mascotSignalOf(
  messages: readonly SourcecadoStructuredMessage[],
  running: boolean,
): MascotSignal {
  return {
    activity: mascotActivityOf(messages, running),
    outcome: mascotOutcomeOf(messages),
  };
}

/** This many clicks in MASCOT_RAPID_MS make the owl dizzy. */
export const MASCOT_RAPID_CLICKS = 5;
export const MASCOT_RAPID_MS = 2000;

/**
 * What a click on the owl does. During an approval it does nothing, because
 * the question sign must stay. During a run the owl only hops, then goes back
 * to work. `pick` is a random number from 0 to 1.
 */
export function mascotClickOf(input: {
  readonly activity: MascotActivity;
  readonly napping: boolean;
  readonly rapid: boolean;
  readonly pick: number;
}): MascotClick | null {
  if (input.activity === "approval") return null;
  if (input.napping) return "startle";
  if (input.rapid) return "dizzy";
  if (input.activity !== "idle") return "hop";
  return (["hop", "wave", "heart"] as const)[Math.min(2, (input.pick * 3) | 0)];
}

/**
 * The one state to draw. Approval comes first because the operator must act.
 * A reaction plays to its end, also when the next run has started.
 */
export function mascotStateOf(input: {
  readonly activity: MascotActivity;
  readonly reaction: MascotReaction | null;
  readonly idle: MascotState;
}): MascotState {
  if (input.activity === "approval") return "approval";
  if (input.reaction) return input.reaction;
  return input.activity === "idle" ? input.idle : input.activity;
}
