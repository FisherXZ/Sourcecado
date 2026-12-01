import type {
  AppendMessage,
  RespondToToolApprovalOptions,
} from "@assistant-ui/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  getCurrentRunTelemetry,
  getSession,
  getSessions,
  hasToken,
  openChat,
  type ActivePerson,
  type CommandDelivery,
  type ConnectionStatus,
  type CurrentRunMetrics,
  type SourcecadoSocketEvent,
  type QueueItem,
} from "../api";
import { ApprovalDeliveryProvider } from "../chat/approvalDelivery";
import { ConnectionProvider } from "../chat/ConnectionChip";
import { restoreConversation } from "../chat/restoreConversation";
import { SourcecadoRuntimeProvider } from "../chat/SourcecadoRuntimeProvider";
import {
  createPersistedQueueAdapter,
  createQueueCommandId,
} from "../chat/persistedQueue";
import { SourcecadoChatStore } from "../chat/store";
import { mascotSignalOf } from "../chat/mascotState";
import { runStatusOf } from "../chat/ThreadHeader";
import { ThreadView } from "../chat/ThreadView";
import { pickUsage, type FinalRead } from "../chat/UsageLine";
import { readDraft, writeDraft } from "../chat/draftStorage";
import {
  RecoveryProvider,
  type RecoveryAction,
} from "../chat/recovery";
import type { ConnectionChangeEvent, ToolFailure } from "../chat/protocol";
import { InspectorProvider } from "../chat/Inspector";

/** Extra tries for the run's final telemetry reading, after the first one. */
const FINAL_READ_RETRIES = 2;
const FINAL_READ_RETRY_MS = 400;

/** How long after a reconnect the page waits before it asks which runs are alive. */
const RUN_CHECK_DELAY_MS = 1500;

function appendText(message: AppendMessage): string {
  return message.content
    .filter((part) => part.type === "text")
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
    .trim();
}

export function ChatPage({
  sessionId: requestedSessionId,
  personId,
}: {
  sessionId?: string;
  personId?: string;
}) {
  const initialThreadId = requestedSessionId ?? "";
  const storeRef = useRef(
    new SourcecadoChatStore(
      initialThreadId ? [{ id: initialThreadId, messages: [] }] : [],
      initialThreadId,
    ),
  );
  const activeThreadRef = useRef(initialThreadId);
  const chatRef = useRef<ReturnType<typeof openChat> | null>(null);
  const loadVersionRef = useRef(0);
  const loadedThreadsRef = useRef(new Set<string>());
  const threadTitlesRef = useRef(new Map<string, string | null>());
  const threadPeopleRef = useRef(new Map<string, ActivePerson | null>());
  const threadQueuesRef = useRef(
    new Map<string, { items: readonly QueueItem[]; paused: boolean }>(),
  );
  // Threads whose restore is in flight, and whether a live queue snapshot came
  // in meanwhile. The restore's own queue is older than that snapshot.
  const queueHeardDuringRestoreRef = useRef(new Map<string, boolean>());
  const runningThreadsRef = useRef(new Set<string>());
  const activeRunsRef = useRef(new Map<string, string>());
  const pendingCancelsRef = useRef(new Set<string>());
  const nextLegacyIndexRef = useRef(new Map<string, number>());
  const connectionStatusRef = useRef<ConnectionStatus>("connected");
  const connectionRef = useRef<ConnectionChangeEvent | null>(null);
  const wasDownRef = useRef(false);
  const lastApprovalDeliveryRef = useRef<CommandDelivery | null>(null);
  const [activeThreadId, setActiveThreadId] = useState(initialThreadId);
  const [title, setTitle] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(initialThreadId));
  const [loadError, setLoadError] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [announcement, setAnnouncement] = useState("");
  const [activePerson, setActivePerson] = useState<ActivePerson | null>(null);
  const [runMetrics, setRunMetrics] = useState<CurrentRunMetrics | null>(null);
  // Set when a run ends. Cleared when the run's final telemetry reading is in.
  const [finalReadOf, setFinalRead] = useState<{
    threadId: string;
    state: FinalRead;
  } | null>(null);
  const [runEnds, setRunEnds] = useState(0);
  // The run that ended last, when this page saw it start, so telemetry left over
  // from another run is not shown as its own. A run seen only at its end has no id here.
  const [endedRun, setEndedRun] = useState<{
    threadId: string;
    runId: string | undefined;
  } | null>(null);
  const [, setRevision] = useState(0);

  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  // The count makes the telemetry effect read again even when no render saw
  // the run as active, as with a run that starts and ends in one batch.
  const runEnded = (threadId: string, runId: string | undefined) => {
    setEndedRun({ threadId, runId });
    setFinalRead({ threadId, state: "pending" });
    setRunEnds((count) => count + 1);
  };
  const currentRunIsActive = runningThreadsRef.current.has(activeThreadId);

  // The usage line keeps the last run's numbers once the run ends, so the
  // measurements are cleared only when the thread changes.
  useEffect(() => {
    setRunMetrics(null);
  }, [activeThreadId]);

  useEffect(() => {
    if (!hasToken() || !activeThreadId) return;
    let active = true;
    let retry: number | undefined;
    // Metrics are passive; chat remains usable when measurement is unavailable.
    const read = () =>
      getCurrentRunTelemetry(activeThreadId).then(
        (payload) => {
          if (active) setRunMetrics(payload.current_run);
          return true;
        },
        () => false,
      );
    if (currentRunIsActive) {
      void read();
      const interval = window.setInterval(() => void read(), 1000);
      return () => {
        active = false;
        window.clearInterval(interval);
      };
    }
    // The run is over. Its final numbers are what the usage line keeps, so a
    // failed read is tried again before the line gives up on it.
    const attempt = (retries: number) => {
      void read().then((ok) => {
        if (!active) return;
        if (ok || retries >= FINAL_READ_RETRIES) {
          setFinalRead({ threadId: activeThreadId, state: ok ? "done" : "failed" });
          return;
        }
        retry = window.setTimeout(() => attempt(retries + 1), FINAL_READ_RETRY_MS);
      });
    };
    attempt(0);
    return () => {
      active = false;
      window.clearTimeout(retry);
    };
  }, [activeThreadId, currentRunIsActive, runEnds]);

  // A rename made elsewhere (the sidebar) changes the open thread's title.
  useEffect(() => {
    const onRenamed = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: unknown; title?: unknown }>).detail;
      if (typeof detail?.id !== "string" || typeof detail.title !== "string") return;
      threadTitlesRef.current.set(detail.id, detail.title);
      if (detail.id === activeThreadRef.current) setTitle(detail.title);
    };
    window.addEventListener("sourcecado:session-renamed", onRenamed);
    return () => window.removeEventListener("sourcecado:session-renamed", onRenamed);
  }, []);

  useEffect(() => {
    const loadVersion = ++loadVersionRef.current;
    let active = true;
    setLoadError(false);
    setTitle(null);
    setActivePerson(null);

    async function loadThread() {
      if (!hasToken()) throw new Error("missing launch token");
      const threadId = requestedSessionId || (await getSessions()).open_id || "";
      if (!active || loadVersion !== loadVersionRef.current) return;
      activeThreadRef.current = threadId;
      setActiveThreadId(threadId);
      storeRef.current.selectThread(threadId);
      if (!threadId) {
        setLoading(false);
        refresh();
        return;
      }
      if (loadedThreadsRef.current.has(threadId)) {
        const cachedPerson = threadPeopleRef.current.get(threadId) ?? null;
        if (!personId || cachedPerson?.person_id === personId) {
          setTitle(threadTitlesRef.current.get(threadId) ?? null);
          setActivePerson(cachedPerson);
          setLoading(false);
          refresh();
          return;
        }
      }
      setLoading(true);
      queueHeardDuringRestoreRef.current.set(threadId, false);
      const conversation = personId
        ? await getSession(threadId, personId)
        : await getSession(threadId);
      if (
        !active ||
        loadVersion !== loadVersionRef.current ||
        activeThreadRef.current !== threadId
      ) {
        return;
      }
      const loadedPerson = conversation.active_person ?? null;
      if (personId && loadedPerson?.person_id !== personId) {
        throw new Error("conversation person binding mismatch");
      }
      storeRef.current.replaceThread(threadId, restoreConversation(conversation));
      if (queueHeardDuringRestoreRef.current.get(threadId) !== true) {
        threadQueuesRef.current.set(threadId, {
          items: conversation.queue ?? [],
          paused: conversation.queue_paused ?? false,
        });
      }
      queueHeardDuringRestoreRef.current.delete(threadId);
      storeRef.current.noteQueue(
        threadId,
        threadQueuesRef.current.get(threadId)?.items ?? [],
      );
      loadedThreadsRef.current.add(threadId);
      threadTitlesRef.current.set(threadId, conversation.title);
      threadPeopleRef.current.set(threadId, loadedPerson);
      nextLegacyIndexRef.current.set(threadId, conversation.messages.length);
      setTitle(conversation.title);
      setActivePerson(loadedPerson);
      if (
        !personId &&
        loadedPerson &&
        window.location.hash === `#/chat/${encodeURIComponent(threadId)}`
      ) {
        window.location.hash = `#/chat/${encodeURIComponent(threadId)}/person/${encodeURIComponent(loadedPerson.person_id)}`;
      }
      setLoading(false);
      setLoadError(false);
      refresh();
    }

    void loadThread().catch(() => {
      if (!active || loadVersion !== loadVersionRef.current) return;
      setLoading(false);
      setLoadError(true);
    });
    return () => {
      active = false;
    };
  }, [loadAttempt, personId, refresh, requestedSessionId]);

  useEffect(() => {
    if (!hasToken()) return;
    let settleTimer: number | undefined;
    // A run the backend lost (it restarted) never sends a terminal event, so
    // the thread would keep showing "Thinking" and the Stop button. After the
    // socket returns, ask the backend which runs are alive. The socket's own
    // re-sync has had time to replay a terminal event for a run that ended
    // while it was down. Whatever it settled is skipped here.
    const settleLostRuns = () => {
      for (const threadId of [...runningThreadsRef.current]) {
        // No run id yet: the message has not started a run, so there is
        // nothing to have lost.
        if (!activeRunsRef.current.has(threadId)) continue;
        void getCurrentRunTelemetry(threadId)
          .then((payload) => {
            if (!runningThreadsRef.current.has(threadId)) return;
            if (payload.current_run?.status === "running") return;
            storeRef.current.interruptRunning(threadId);
            runningThreadsRef.current.delete(threadId);
            activeRunsRef.current.delete(threadId);
            if (threadId === activeThreadRef.current) {
              setAnnouncement("Run interrupted. The connection was lost.");
            }
            refresh();
          })
          .catch(() => {
            // Unknown stays as it was. The next reconnect asks again.
          });
      }
    };
    const chat = openChat((event: SourcecadoSocketEvent) => {
      if (event.type === "queue_snapshot") {
        if (queueHeardDuringRestoreRef.current.has(event.session_id)) {
          queueHeardDuringRestoreRef.current.set(event.session_id, true);
        }
        storeRef.current.noteQueue(event.session_id, event.items);
        threadQueuesRef.current.set(event.session_id, {
          items: event.items,
          paused: event.paused,
        });
        if (event.session_id === activeThreadRef.current) refresh();
        return;
      }
      if (
        event.type === "tool_finished" &&
        event.result !== null &&
        typeof event.result === "object" &&
        !Array.isArray(event.result) &&
        (event.result as Record<string, unknown>).board_changed === true
      ) {
        window.dispatchEvent(new CustomEvent("sourcecado:board-changed"));
      }
      const applied = storeRef.current.applyChatEvent(event);
      if (applied.type === "connection_change") {
        connectionStatusRef.current = applied.status;
        connectionRef.current = applied;
        if (applied.status !== "connected") {
          wasDownRef.current = true;
        } else if (wasDownRef.current) {
          wasDownRef.current = false;
          window.clearTimeout(settleTimer);
          settleTimer = window.setTimeout(settleLostRuns, RUN_CHECK_DELAY_MS);
        }
      } else if ("version" in applied) {
        const threadId = applied.session_id;
        if (applied.type === "turn_start") {
          activeRunsRef.current.set(threadId, applied.run_id);
          if (pendingCancelsRef.current.delete(threadId)) {
            // Stop was already clicked while this run had no id yet (see
            // handleCancel). Honor it now instead of resurrecting the
            // "running" UI for a run the operator already stopped.
            chatRef.current?.cancel?.(threadId, applied.run_id);
          } else {
            runningThreadsRef.current.add(threadId);
            if (threadId === activeThreadRef.current) {
              setAnnouncement("Run started.");
            }
          }
        } else if (applied.type === "provider_recovery") {
          if (threadId === activeThreadRef.current) {
            setAnnouncement(applied.message);
          }
        } else if (applied.type === "turn_stopping") {
          if (threadId === activeThreadRef.current) {
            setAnnouncement(applied.message);
          }
        } else if (applied.type === "permission_required") {
          if (threadId === activeThreadRef.current) {
            setAnnouncement("Sourcecado needs your approval to continue.");
          }
        } else if (applied.type === "turn_stopped") {
          runEnded(threadId, activeRunsRef.current.get(threadId));
          runningThreadsRef.current.delete(threadId);
          activeRunsRef.current.delete(threadId);
          if (threadId === activeThreadRef.current) {
            setAnnouncement("Run cancelled.");
          }
        } else if (applied.type === "turn_end") {
          runEnded(threadId, activeRunsRef.current.get(threadId));
          runningThreadsRef.current.delete(threadId);
          activeRunsRef.current.delete(threadId);
          if (threadId === activeThreadRef.current) {
            setAnnouncement(
              applied.state === "complete"
                ? "Run complete."
                : "Run cancelled.",
            );
          }
        } else if (applied.type === "error") {
          runEnded(threadId, activeRunsRef.current.get(threadId));
          runningThreadsRef.current.delete(threadId);
          activeRunsRef.current.delete(threadId);
          if (threadId === activeThreadRef.current) {
            setAnnouncement(
              // "Run failed." would send someone reading by ear straight to a
              // retry for a send that may already have gone out.
              applied.state === "held"
                ? "Run held for review."
                : "Run failed.",
            );
          }
        }
      }
      refresh();
    });
    chatRef.current = chat;
    return () => {
      window.clearTimeout(settleTimer);
      chat.close();
      if (chatRef.current === chat) chatRef.current = null;
    };
  }, [refresh]);

  async function handleNew(message: AppendMessage) {
    const text = appendText(message);
    const threadId = activeThreadRef.current;
    if (!text || !threadId || runningThreadsRef.current.has(threadId)) return;
    const legacyIndex = nextLegacyIndexRef.current.get(threadId) ?? 0;
    nextLegacyIndexRef.current.set(threadId, legacyIndex + 1);
    const messageId = `${threadId}:legacy:${legacyIndex}`;
    const partId = `${messageId}:text:0`;
    storeRef.current.apply({
      type: "message_started",
      threadId,
      messageId,
      role: "user",
    });
    storeRef.current.apply({
      type: "text_delta",
      threadId,
      messageId,
      partId,
      delta: text,
    });
    storeRef.current.apply({
      type: "message_finished",
      threadId,
      messageId,
      state: "complete",
    });
    if (connectionStatusRef.current === "connected") {
      // Only claim a run is active, and only drop the local draft backup,
      // once the message has somewhere to actually go right now. Otherwise
      // it is sitting in the transport's retry buffer, not "sent".
      runningThreadsRef.current.add(threadId);
      // A resend (Retry) does not come from the composer. The draft saved for
      // the composer is not what was sent, so it stays.
      if (message.metadata?.custom?.sourcecadoResend !== true) {
        writeDraft(threadId, "");
      }
      setAnnouncement("Run started.");
    } else {
      setAnnouncement(
        "Waiting for connection. Your message will send when Sourcecado reconnects.",
      );
    }
    refresh();
    chatRef.current?.send(text, threadId);
  }

  function handleApproval(options: RespondToToolApprovalOptions) {
    lastApprovalDeliveryRef.current = chatRef.current?.approve(
      options.approvalId,
      options.approved ? "allow" : "deny",
    ) ?? { state: "dropped", reason: "Sourcecado is not connected." };
  }

  function handleCancel() {
    const threadId = activeThreadRef.current;
    if (!threadId || !runningThreadsRef.current.has(threadId)) return;
    const runId = activeRunsRef.current.get(threadId);
    if (runId) {
      chatRef.current?.cancel?.(threadId, runId);
      return;
    }
    // The composer sent this message but the backend hasn't announced
    // turn_start yet, so there is no run id to cancel. Stop must never be a
    // silent no-op here: end the optimistic "running" state locally now
    // (so the operator isn't stuck if turn_start never arrives at all),
    // and deliver the cancel the moment turn_start supplies a run id, in
    // case the run is already live server-side.
    pendingCancelsRef.current.add(threadId);
    runningThreadsRef.current.delete(threadId);
    setAnnouncement("Run cancelled.");
    refresh();
  }

  function handleQueueRetry(itemId: string) {
    const sessionId = activeThreadRef.current;
    if (!sessionId) return;
    chatRef.current?.queue?.({
      type: "queue_retry",
      session_id: sessionId,
      command_id: createQueueCommandId(),
      item_id: itemId,
    });
  }

  function handleQueueResume() {
    const sessionId = activeThreadRef.current;
    if (!sessionId) return;
    chatRef.current?.queue?.({
      type: "queue_resume",
      session_id: sessionId,
      command_id: createQueueCommandId(),
    });
  }

  function handleQueueMove(
    itemId: string,
    beforeId?: string,
    afterId?: string,
  ) {
    const sessionId = activeThreadRef.current;
    if (!sessionId) return;
    chatRef.current?.queue?.({
      type: "queue_move",
      session_id: sessionId,
      command_id: createQueueCommandId(),
      item_id: itemId,
      ...(beforeId ? { before_id: beforeId } : {}),
      ...(afterId ? { after_id: afterId } : {}),
    });
  }

  function handleQueueEdit(itemId: string, text: string) {
    const sessionId = activeThreadRef.current;
    if (!sessionId) return;
    chatRef.current?.queue?.({
      type: "queue_edit",
      session_id: sessionId,
      command_id: createQueueCommandId(),
      item_id: itemId,
      text,
    });
  }

  function handleQueueRemove(itemId: string) {
    const sessionId = activeThreadRef.current;
    if (!sessionId) return;
    chatRef.current?.queue?.({
      type: "queue_remove",
      session_id: sessionId,
      command_id: createQueueCommandId(),
      item_id: itemId,
    });
  }

  function handleRecovery(action: RecoveryAction, failure: ToolFailure) {
    const type =
      action === "retry"
        ? "retry_failed_step"
        : action === "repair"
          ? "repair_connection"
          : "continue_without_source";
    return chatRef.current?.recover?.({
      type,
      session_id: failure.session_id,
      run_id: failure.run_id,
      call_id: failure.call_id,
      command_id: createQueueCommandId(),
    });
  }

  const messages = storeRef.current.messagesFor(activeThreadId);
  const running = runningThreadsRef.current.has(activeThreadId);
  // No status until the thread has loaded: a restored thread may be waiting
  // for approval, and Idle would be wrong for a moment.
  const runStatus = loading || loadError ? null : runStatusOf(messages, running);
  const elapsedMs =
    runMetrics?.status === "running" ? runMetrics.elapsed_ms : null;
  const usage =
    loading || loadError
      ? null
      : pickUsage(
          messages,
          runMetrics,
          running,
          finalReadOf?.threadId === activeThreadId ? finalReadOf.state : "done",
          endedRun?.threadId === activeThreadId ? endedRun.runId : undefined,
        );

  // The backend names a thread when it saves the first message. No event
  // announces that, so ask for the name once output starts and once more when
  // the run ends, instead of waiting for a reload.
  const untitled = !title;
  const hasMessages = messages.length > 0;
  const outputStarted = messages.some(
    (message) => message.role === "assistant" && message.parts.length > 0,
  );
  useEffect(() => {
    if (!untitled || !hasMessages || loading || !activeThreadId || !hasToken()) {
      return;
    }
    let active = true;
    getSessions()
      .then(({ sessions }) => {
        const named = sessions
          .find((row) => row.session_id === activeThreadId)
          ?.title?.trim();
        if (!active || !named) return;
        threadTitlesRef.current.set(activeThreadId, named);
        setTitle(named);
      })
      .catch(() => {
        // The title is a nicety; the next change of state asks again.
      });
    return () => {
      active = false;
    };
  }, [activeThreadId, untitled, hasMessages, loading, running, outputStarted]);
  const queue = threadQueuesRef.current.get(activeThreadId) ?? {
    items: [],
    paused: false,
  };
  const queueAdapter = useMemo(
    () =>
      createPersistedQueueAdapter({
        sessionId: activeThreadId,
        items: queue.items,
        running,
        send: (command) => chatRef.current?.queue?.(command),
        dispatch: handleNew,
      }),
    [activeThreadId, queue.items, running],
  );

  return (
    <main className="chat-page">
      <ApprovalDeliveryProvider deliveryRef={lastApprovalDeliveryRef}>
      <RecoveryProvider onAction={handleRecovery}>
      <ConnectionProvider value={connectionRef.current}>
      <InspectorProvider threadId={activeThreadId}>
      <SourcecadoRuntimeProvider
        key={activeThreadId || "empty-thread"}
        messages={messages}
        running={running}
        onNew={handleNew}
        onCancel={handleCancel}
        onRespondToToolApproval={handleApproval}
        queue={queueAdapter}
      >
        <ThreadView
          title={title}
          activePerson={activePerson}
          runStatus={runStatus}
          mascot={mascotSignalOf(messages, running)}
          elapsedMs={elapsedMs}
          usage={usage}
          loading={loading}
          loadError={loadError}
          onRetry={() => setLoadAttempt((attempt) => attempt + 1)}
          announcement={announcement}
          initialDraft={readDraft(activeThreadId)}
          onDraftChange={(draft) => writeDraft(activeThreadId, draft)}
          queueItems={queue.items}
          queuePaused={queue.paused}
          onQueueRetry={handleQueueRetry}
          onQueueResume={handleQueueResume}
          onQueueMove={handleQueueMove}
          onQueueEdit={handleQueueEdit}
          onQueueRemove={handleQueueRemove}
        />
      </SourcecadoRuntimeProvider>
      </InspectorProvider>
      </ConnectionProvider>
      </RecoveryProvider>
      </ApprovalDeliveryProvider>
    </main>
  );
}
