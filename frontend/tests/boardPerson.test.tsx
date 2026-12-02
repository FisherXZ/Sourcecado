import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BoardView } from "../src/Board";
import { PersonFileView } from "../src/PersonFile";
import { AppShell } from "../src/app/AppShell";
import { claim, livingBrief } from "./livingBrief";

const api = vi.hoisted(() => ({
  attachPersonMeeting: vi.fn(),
  attachPersonDriveEvidence: vi.fn(),
  getBoard: vi.fn(),
  savePersonHandoff: vi.fn(),
  getPerson: vi.fn(),
  openPersonSourcingChat: vi.fn(),
  refreshPersonMeetings: vi.fn(),
  refreshReplies: vi.fn(),
  rejectPersonMeeting: vi.fn(),
  revertPerson: vi.fn(),
  searchPersonDriveEvidence: vi.fn(),
  setPersonSequence: vi.fn(),
}));

vi.mock("../src/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/api")>()),
  ...(await import("./taskApi")).taskApiMock(),
  attachPersonMeeting: api.attachPersonMeeting,
  attachPersonDriveEvidence: api.attachPersonDriveEvidence,
  getBoard: api.getBoard,
  getInbox: async () => ({ items: [] }),
  getMemoryBacklog: async () => ({ needs_review: 0 }),
  getQuarantinedEffects: async () => [],
  getSessions: async () => ({ sessions: [], open_id: null }),
  getSettings: async () => ({ gmail: { email: null }, persona: { name: "Sourcecado" } }),
  getSkills: async () => ({ skills: [] }),
  savePersonHandoff: api.savePersonHandoff,
  getPerson: api.getPerson,
  openPersonSourcingChat: api.openPersonSourcingChat,
  refreshPersonMeetings: api.refreshPersonMeetings,
  refreshReplies: api.refreshReplies,
  rejectPersonMeeting: api.rejectPersonMeeting,
  revertPerson: api.revertPerson,
  searchPersonDriveEvidence: api.searchPersonDriveEvidence,
  setPersonSequence: api.setPersonSequence,
  setLastDestination: async () => {},
}));

describe("Contacts and person-file routes", () => {
  beforeEach(() => {
    window.localStorage.clear();
    api.getBoard.mockResolvedValue({
      open: [
        {
          person_id: "person one",
          first_name: "Alyssa",
          last_name: "Lee",
          title: "Sourcing lead",
          company: "Codeology",
          sequence_state: "open",
        },
      ],
      in_conversation: [],
      done: [],
    });
    api.revertPerson.mockResolvedValue({
      person: { person_id: "person one", sequence_state: "open", version: 3, title: "Founder" },
    });
    api.getPerson.mockResolvedValue({
      person: {
        person_id: "person one",
        sequence_state: "open",
        version: 2,
        sources: [
          {
            id: "source_ref_drive1",
            person_id: "person one",
            type: "source_ref",
            restricted: false,
            fields: {
              provider: "Google Drive",
              title: "Fall sourcing masterdoc",
              extraction_status: "metadata_only",
              sensitivity: "standard",
              out_of_scope: false,
            },
          },
        ],
      },
      brief: livingBrief(),
      timeline: [
        {
          event_id: "event-1",
          source: "Apollo",
          kind: "search",
          summary: "Found in a sourcing search.",
          payload: {},
        },
      ],
      versions: [
        { version: 1, created_at: "2026-08-26T10:00:00Z" },
        { version: 2, created_at: "2026-08-26T11:00:00Z" },
      ],
      sourcing_chat: null,
      meeting_evidence: {
        attached: [
          {
            evidence_id: "meeting-calendar",
            provider: "calendar",
            provider_id: "cal-1",
            title: "Calendar review",
            starts_at: "2026-09-01T10:00:00Z",
            ends_at: "2026-09-01T10:30:00Z",
            participants: [{ name: "Ada", email: "ada@example.test" }],
            source_ref: {
              id: "calendar:cal-1",
              title: "Calendar review",
              url: "https://calendar.test/cal-1",
              provider: "Google Calendar",
            },
            notes: null,
            status: "attached",
            match_reason: "exact_email",
          },
        ],
        proposed: [
          {
            evidence_id: "meeting-granola",
            provider: "granola",
            provider_id: "granola-1",
            title: "Granola review",
            starts_at: "2026-09-02T10:00:00Z",
            ends_at: null,
            participants: [{ name: "Alyssa Lee", email: null }],
            source_ref: {
              id: "granola:granola-1",
              title: "Granola review",
              url: null,
              provider: "Granola",
            },
            notes: "Meeting notes",
            status: "proposed",
            match_reason: "name_only",
          },
        ],
        rejected: [],
      },
    });
    api.attachPersonMeeting.mockResolvedValue({ meeting: { status: "attached" } });
    api.rejectPersonMeeting.mockResolvedValue({ meeting: { status: "rejected" } });
    api.refreshPersonMeetings.mockResolvedValue({
      sources: {
        calendar: { status: "ok", records: 1 },
        granola: { status: "ok", records: 1 },
      },
    });
    api.openPersonSourcingChat.mockResolvedValue({
      created: true,
      session: { id: "thread one", title: "Sourcing · Alyssa Lee", n_msgs: 0 },
      active_person: { person_id: "person one", version: 2, label: "Alyssa Lee" },
    });
    api.setPersonSequence.mockResolvedValue({
      person: { person_id: "person one", sequence_state: "in_conversation" },
    });
    api.searchPersonDriveEvidence.mockResolvedValue({
      files: [
        {
          id: "drive-1",
          name: "Q3 sourcing notes",
          mimeType: "application/vnd.google-apps.document",
          modifiedTime: "2026-08-01T10:00:00Z",
          parents: [],
          webViewLink: "https://drive.google.com/open?id=drive-1",
          status: "metadata_only",
        },
      ],
    });
    api.attachPersonDriveEvidence.mockResolvedValue({
      source: { id: "source_ref_drive2", restricted: false },
      person: { person_id: "person one" },
    });
    api.savePersonHandoff.mockResolvedValue({
      person: { person_id: "person one" },
      brief: livingBrief(),
    });
  });

  it("announces that Contacts is loading", () => {
    api.getBoard.mockReturnValue(new Promise(() => {}));

    render(<BoardView />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading contacts");
  });

  it("recovers from a Contacts load failure without leaking details", async () => {
    api.getBoard
      .mockRejectedValueOnce(new Error("contacts 500 token=private /state/path"))
      .mockResolvedValueOnce({ open: [], in_conversation: [], done: [] });

    const { container } = render(<BoardView />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load contacts");
    expect(container).not.toHaveTextContent("token=private");
    expect(container).not.toHaveTextContent("/state/path");

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(await screen.findByRole("heading", { name: "No saved people yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find people" })).toHaveAttribute("href", "#/chat");
    expect(api.getBoard).toHaveBeenCalledTimes(2);
  });

  it("renders saved people in a Contacts records table", async () => {
    const { container } = render(<BoardView />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Contacts" }),
    ).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "Contacts" });
    expect(within(table).getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Person", "Role", "Company", "Sequence", "Next task", "Attention", "Summary",
    ]);
    // No eyebrow or narrating sentence above the table, and no placeholder copy in cells.
    expect(container.querySelector(".eyebrow")).toBeNull();
    expect(container).not.toHaveTextContent("Keep active people moving");
    expect(container).not.toHaveTextContent("Not summarized yet");
    expect(container).not.toHaveTextContent("No open task");
    expect(screen.getByText("1 person")).toBeInTheDocument();
    expect(within(table).getByRole("link", { name: /Alyssa Lee/ })).toHaveAttribute(
      "href",
      "#/people/person%20one",
    );
    expect(screen.queryByRole("region", { name: "Open" })).not.toBeInTheDocument();
  });

  it("opens the person preview from pointer or keyboard interaction anywhere in a row", async () => {
    window.location.hash = "#/board";
    render(<BoardView />);

    const row = await screen.findByRole("row", { name: "Preview person Alyssa Lee" });
    expect(row).toHaveAttribute("tabindex", "0");

    fireEvent.click(within(row).getByText("Codeology"));
    expect(await screen.findByRole("region", { name: "Person preview" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/board");
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));

    window.location.hash = "#/board";
    row.focus();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(await screen.findByRole("region", { name: "Person preview" })).toBeInTheDocument();
    expect(window.location.hash).toBe("#/board");
  });

  it("filters Contacts by sequence state, including people not started", async () => {
    api.getBoard.mockResolvedValue({
      backlog: [
        {
          person_id: "person-backlog",
          first_name: "Kept",
          last_name: "Backlog",
          sequence_state: null,
        },
      ],
      open: [
        {
          person_id: "person-open",
          first_name: "Olive",
          last_name: "Open",
          title: "Founder",
          company: "Open Labs",
          sequence_state: "open",
        },
      ],
      in_conversation: [
        {
          person_id: "person-talking",
          first_name: "Connie",
          last_name: "Conversation",
          title: "VP Engineering",
          company: "Talking Systems",
          sequence_state: "in_conversation",
        },
      ],
      done: [
        {
          person_id: "person-done",
          first_name: "Dana",
          last_name: "Done",
          title: "Product Lead",
          company: "Done Works",
          sequence_state: "done",
        },
      ],
    });

    render(<BoardView />);

    const filters = await screen.findByRole("group", {
      name: "Filter contacts by sequence status",
    });
    expect(within(filters).getByRole("button", { name: "All 4" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(filters).getByRole("button", { name: "Open 1" })).toBeInTheDocument();
    expect(
      within(filters).getByRole("button", { name: "In conversation 1" }),
    ).toBeInTheDocument();
    expect(within(filters).getByRole("button", { name: "Done 1" })).toBeInTheDocument();
    expect(within(filters).getByRole("button", { name: "Not started 1" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Kept Backlog/ })).toBeInTheDocument();

    fireEvent.click(within(filters).getByRole("button", { name: "In conversation 1" }));

    expect(screen.getByRole("link", { name: /Connie Conversation/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Olive Open/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Dana Done/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Kept Backlog/ })).not.toBeInTheDocument();

    fireEvent.click(within(filters).getByRole("button", { name: "Not started 1" }));

    expect(screen.getByRole("link", { name: /Kept Backlog/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Connie Conversation/ })).not.toBeInTheDocument();
  });

  it("searches Contacts by identity, role, and company", async () => {
    api.getBoard.mockResolvedValue({
      backlog: [],
      open: [
        {
          person_id: "person-maya",
          first_name: "Maya",
          last_name: "Chen",
          title: "VP Product Engineering",
          company: "Northstar Labs",
          sequence_state: "open",
        },
        {
          person_id: "person-jordan",
          first_name: "Jordan",
          last_name: "Patel",
          title: "Founder",
          company: "Applied Bio Systems",
          sequence_state: "open",
        },
      ],
      in_conversation: [],
      done: [],
    });

    render(<BoardView />);

    const search = await screen.findByRole("searchbox", { name: "Search contacts" });
    fireEvent.change(search, { target: { value: "northstar" } });

    expect(screen.getByRole("link", { name: /Maya Chen/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Jordan Patel/ })).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "no such contact" } });

    expect(screen.getByRole("status")).toHaveTextContent("No contacts match");
  });

  it("labels an Apollo-hidden surname honestly on Board and person file", async () => {
    api.getBoard.mockResolvedValue({
      open: [
        {
          person_id: "person one",
          first_name: "Hudson",
          last_name: null,
          last_name_status: "hidden_by_apollo",
          title: "CEO",
          company: "The Hog",
          sequence_state: "open",
        },
      ],
      in_conversation: [],
      done: [],
    });
    api.getPerson.mockResolvedValue({
      ...(await api.getPerson()),
      person: {
        person_id: "person one",
        first_name: "Hudson",
        last_name: null,
        last_name_status: "hidden_by_apollo",
        sequence_state: "open",
        version: 2,
        sources: [],
      },
      brief: livingBrief({
        who: "Hudson, CEO at The Hog",
        why: "YC F25 target",
        learned: [],
        missing: [],
        sources: [],
      }),
    });

    const board = render(<BoardView />);
    expect(await screen.findByText("Surname hidden by Apollo")).toBeInTheDocument();
    expect(board.container).not.toHaveTextContent("***");
    board.unmount();

    const person = render(<PersonFileView personId="person one" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Hudson" })).toBeInTheDocument();
    expect(screen.getByText("Surname hidden by Apollo")).toHaveAttribute(
      "title",
      "Enrich to verify the full name.",
    );
    expect(person.container).not.toHaveTextContent("***");
  });

  it("shows people saved before outreach as Not started", async () => {
    api.getBoard.mockResolvedValue({
      backlog: [
        {
          person_id: "person-kept",
          first_name: "Hudson",
          last_name: "Liao",
          title: "CEO",
          company: "The Hog",
          sequence_state: null,
          board_lane: "backlog",
        },
      ],
      open: [],
      in_conversation: [],
      done: [],
    });

    render(<BoardView />);

    const row = await screen.findByRole("row", { name: "Preview person Hudson Liao" });
    expect(row).toHaveTextContent("Not started");
    expect(row).toHaveTextContent("The Hog");
    expect(screen.queryByRole("heading", { name: "No saved people yet" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("row")).toHaveLength(2);
  });

  it("updates a person sequence through the labeled sequence menu", async () => {
    const { container } = render(<PersonFileView personId="person one" />);

    expect(await screen.findByRole("heading", { level: 1, name: "Alyssa Lee" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sequence state: Open" }));
    fireEvent.click(screen.getByRole("option", { name: "In conversation" }));

    await waitFor(() =>
      expect(api.setPersonSequence).toHaveBeenCalledWith(
        "person one",
        "in_conversation",
      ),
    );
    expect(screen.getByText("Found in a sourcing search.")).toBeInTheDocument();
    expect(container.querySelector(".tool-card")).not.toBeInTheDocument();
  });

  it("refreshes Contacts after a person-file write", async () => {
    render(<BoardView />);
    await screen.findByRole("link", { name: /Alyssa Lee/ });
    window.dispatchEvent(new CustomEvent("sourcecado:board-changed"));
    await waitFor(() => expect(api.getBoard).toHaveBeenCalledTimes(2));
  });

  it("shows the new status in Contacts after changing it in the Person File and navigating back", async () => {
    const alyssa = {
      person_id: "person one",
      first_name: "Alyssa",
      last_name: "Lee",
      title: "Sourcing lead",
      company: "Codeology",
    };
    // The server moves Alyssa from Open to In conversation once the write lands.
    let moved = false;
    api.getBoard.mockImplementation(async () =>
      moved
        ? { open: [], in_conversation: [{ ...alyssa, sequence_state: "in_conversation" }], done: [] }
        : { open: [{ ...alyssa, sequence_state: "open" }], in_conversation: [], done: [] },
    );
    api.setPersonSequence.mockImplementation(async () => {
      moved = true;
      return { person: { person_id: "person one", sequence_state: "in_conversation" } };
    });

    window.history.replaceState(null, "", "#/board");
    const { container } = render(<AppShell />);

    // Start on Contacts: Alyssa is Open.
    const openFilters = await screen.findByRole("group", {
      name: "Filter contacts by sequence status",
    });
    expect(within(openFilters).getByRole("button", { name: "Open 1" })).toBeInTheDocument();
    expect(
      within(openFilters).getByRole("button", { name: "In conversation 0" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByRole("searchbox", { name: "Search contacts" }), { target: { value: "Alyssa" } });
    fireEvent.click(screen.getByRole("button", { name: "Preview Alyssa Lee" }));
    const shell = container.querySelector<HTMLElement>(".shell-content")!;
    shell.scrollTop = 620;
    container.querySelector<HTMLElement>(".contacts-table-scroll")!.scrollLeft = 180;
    fireEvent.click(await screen.findByRole("link", { name: "Open person file" }));
    await screen.findByRole("heading", { level: 1, name: "Alyssa Lee" });
    shell.scrollTop = 0;

    // Change the status in the Person File.
    fireEvent.click(screen.getByRole("button", { name: "Sequence state: Open" }));
    fireEvent.click(screen.getByRole("option", { name: "In conversation" }));
    await waitFor(() =>
      expect(api.setPersonSequence).toHaveBeenCalledWith("person one", "in_conversation"),
    );

    fireEvent.click(screen.getByRole("link", { name: "Back to Contacts" }));

    const updatedFilters = await screen.findByRole("group", {
      name: "Filter contacts by sequence status",
    });
    await waitFor(() =>
      expect(
        within(updatedFilters).getByRole("button", { name: "In conversation 1" }),
      ).toBeInTheDocument(),
    );
    expect(within(updatedFilters).getByRole("button", { name: "Open 0" })).toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Search contacts" })).toHaveValue("Alyssa");
    expect(screen.getByRole("row", { name: "Preview person Alyssa Lee" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: "Person preview" })).toBeInTheDocument();
    expect(shell.scrollTop).toBe(620);
    expect(container.querySelector<HTMLElement>(".contacts-table-scroll")!.scrollLeft).toBe(180);
  });

  it("restores the Contacts table after closing a returned preview on a narrow screen", async () => {
    window.history.replaceState(null, "", "#/board");
    // jsdom cannot evaluate viewport media queries; apply the narrow layout rule directly.
    const style = document.createElement("style");
    style.textContent = ".board-page.has-preview > .contacts-workspace { display: none; }";
    document.head.append(style);
    try {
      const { container } = render(<AppShell />);
      const shell = container.querySelector<HTMLElement>(".shell-content")!;
      const row = await screen.findByRole("button", { name: "Preview Alyssa Lee" });
      shell.scrollTop = 460;
      container.querySelector<HTMLElement>(".contacts-table-scroll")!.scrollLeft = 120;
      fireEvent.click(row);
      shell.scrollTop = 0;
      container.querySelector<HTMLElement>(".contacts-table-scroll")!.scrollLeft = 0;
      fireEvent.click(screen.getByRole("link", { name: "Open person file" }));
      await screen.findByRole("heading", { level: 1, name: "Alyssa Lee" });

      window.history.back();
      const close = await screen.findByRole("button", { name: "Close preview" });
      expect(shell.scrollTop).toBe(0);
      fireEvent.click(close);
      expect(await screen.findByRole("button", { name: "Preview Alyssa Lee" })).toHaveFocus();
      expect(shell.scrollTop).toBe(460);
      expect(container.querySelector<HTMLElement>(".contacts-table-scroll")!.scrollLeft).toBe(120);
    } finally {
      style.remove();
    }
  });

  it.each(["People", "Tasks"])("remembers the last preview after leaving Contacts on %s", async (view) => {
    api.getBoard.mockResolvedValue({
      open: [
        { person_id: "person one", first_name: "Alyssa", last_name: "Lee", sequence_state: "open" },
        { person_id: "person two", first_name: "Jordan", last_name: "Reyes", sequence_state: "open" },
      ],
      in_conversation: [],
      done: [],
    });
    window.history.replaceState(null, "", "#/board");
    const { container } = render(<AppShell />);

    const alyssa = await screen.findByRole("button", { name: "Preview Alyssa Lee" });
    expect(screen.queryByRole("region", { name: "Person preview" })).not.toBeInTheDocument();
    fireEvent.click(alyssa);
    fireEvent.click(screen.getByRole("button", { name: "Next person" }));
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    const shell = container.querySelector<HTMLElement>(".shell-content")!;
    shell.scrollTop = 540;
    if (view === "Tasks") {
      fireEvent.click(screen.getByRole("button", { name: "Tasks", exact: true }));
    }

    fireEvent.click(screen.getByRole("link", { name: "Skills", exact: true }));
    await screen.findByRole("heading", { name: "Skills", level: 1 });
    shell.scrollTop = 0;
    fireEvent.click(screen.getByRole("link", { name: "Contacts", exact: true }));
    if (view === "Tasks") {
      await screen.findByRole("heading", { name: "Open tasks" });
      fireEvent.click(screen.getByRole("button", { name: "People", exact: true }));
    }

    expect(await screen.findByRole("row", { name: "Preview person Jordan Reyes" })).toHaveAttribute("aria-current", "true");
    expect(screen.getByRole("region", { name: "Person preview" })).toBeInTheDocument();
    expect(api.getPerson).toHaveBeenLastCalledWith("person two");
    expect(shell.scrollTop).toBe(540);
  });

  it("can inspect and revert a prior person-file version", async () => {
    render(<PersonFileView personId="person one" />);
    expect(await screen.findByRole("heading", { name: "Version history" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Revert to version 1" }));
    await waitFor(() =>
      expect(api.revertPerson).toHaveBeenCalledWith("person one", {
        toVersion: 1,
        expectedVersion: 2,
        rationaleSummary: "Restore version 1 from person history.",
      }),
    );
  });

  it("creates the person's sourcing chat and navigates with both identities", async () => {
    window.location.hash = "#/people/person%20one";
    render(<PersonFileView personId="person one" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start chat" }),
    );

    await waitFor(() =>
      expect(api.openPersonSourcingChat).toHaveBeenCalledWith("person one", 2),
    );
    await waitFor(() =>
      expect(window.location.hash).toBe(
        "#/chat/thread%20one/person/person%20one",
      ),
    );
  });

  it("opens the sourcing chat from Draft email and switches the header to Open chat", async () => {
    const unbound = await api.getPerson();
    const withEmail = { ...unbound, person: { ...unbound.person, email: "alyssa@example.test" } };
    let bound = false;
    api.getPerson.mockImplementation(async () =>
      bound ? { ...withEmail, sourcing_chat: { session_id: "thread one", person_id: "person one" } } : withEmail,
    );
    api.openPersonSourcingChat.mockImplementation(async () => {
      bound = true;
      return {
        created: true,
        session: { id: "thread one", title: "Sourcing · Alyssa Lee", n_msgs: 0 },
        active_person: { person_id: "person one", version: 2, label: "Alyssa Lee" },
      };
    });
    window.location.hash = "#/people/person%20one";
    render(<PersonFileView personId="person one" />);

    expect(await screen.findByRole("button", { name: "Start chat" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Draft email" }));

    await waitFor(() => expect(api.openPersonSourcingChat).toHaveBeenCalledWith("person one", 2));
    expect(await screen.findByLabelText("Subject")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Open chat" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start chat" })).not.toBeInTheDocument();
    // Drafting stays on the person file; only Start chat navigates.
    expect(window.location.hash).toBe("#/people/person%20one");
  });

  it("offers the same single action as Open when the person is already bound", async () => {
    api.getPerson.mockResolvedValueOnce({
      ...(await api.getPerson()),
      sourcing_chat: { session_id: "thread one", person_id: "person one" },
    });
    render(<PersonFileView personId="person one" />);

    expect(
      await screen.findByRole("button", { name: "Open chat" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Start chat" }),
    ).not.toBeInTheDocument();
  });

  it("keeps a stale person-chat failure visible without navigating", async () => {
    window.location.hash = "#/people/person%20one";
    api.openPersonSourcingChat.mockRejectedValueOnce(new Error("stale version"));
    render(<PersonFileView personId="person one" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Start chat" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Refresh the person file",
    );
    expect(window.location.hash).toBe("#/people/person%20one");
  });

  it("shows missing person recovery without offering a chat action", async () => {
    api.getPerson.mockRejectedValueOnce(new Error("not found"));
    render(<PersonFileView personId="missing-person" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn’t load this person file",
    );
    expect(
      screen.queryByRole("button", { name: /chat/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Contacts" })).toHaveAttribute(
      "href",
      "#/board",
    );
  });

  it("renders attached meetings and explicit review actions for uncertain matches", async () => {
    render(<PersonFileView personId="person one" />);

    expect(await screen.findByRole("heading", { name: "Meeting evidence" })).toBeInTheDocument();
    expect(screen.getByText("Calendar review")).toBeInTheDocument();
    expect(screen.getByText("Granola review")).toBeInTheDocument();
    expect(screen.getByText("Name-only match — review required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Attach Granola review" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reject Granola review" })).toBeInTheDocument();
  });

  it("refreshes, attaches, and rejects meeting evidence from the person view", async () => {
    render(<PersonFileView personId="person one" />);
    await screen.findByRole("heading", { name: "Meeting evidence" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh meeting evidence" }));
    await waitFor(() => expect(api.refreshPersonMeetings).toHaveBeenCalledWith("person one"));
    expect(await screen.findByText("Calendar and Granola refreshed.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Attach Granola review" }));
    await waitFor(() =>
      expect(api.attachPersonMeeting).toHaveBeenCalledWith(
        "person one",
        "meeting-granola",
      ),
    );

    fireEvent.click(screen.getByRole("button", { name: "Reject Granola review" }));
    await waitFor(() =>
      expect(api.rejectPersonMeeting).toHaveBeenCalledWith(
        "person one",
        "meeting-granola",
      ),
    );
  });

  it("shows independent partial-source refresh status", async () => {
    api.refreshPersonMeetings.mockResolvedValueOnce({
      sources: {
        calendar: { status: "failed", error: "unavailable" },
        granola: { status: "ok", records: 1 },
      },
    });
    render(<PersonFileView personId="person one" />);
    await screen.findByRole("heading", { name: "Meeting evidence" });

    fireEvent.click(screen.getByRole("button", { name: "Refresh meeting evidence" }));

    expect(
      await screen.findByText("Granola refreshed; Calendar is unavailable."),
    ).toBeInTheDocument();
  });

  it("shows meeting evidence and Drive evidence as sibling sections on one person file", async () => {
    render(<PersonFileView personId="person one" />);

    const meetings = await screen.findByRole("region", { name: "Meeting evidence" });
    const drive = screen.getByRole("region", { name: "Drive evidence" });

    expect(within(meetings).getByText("Calendar review")).toBeInTheDocument();
    expect(within(meetings).getByText("Granola review")).toBeInTheDocument();
    expect(
      within(meetings).getByRole("button", { name: "Refresh meeting evidence" }),
    ).toBeInTheDocument();
    expect(within(meetings).queryByText("Fall sourcing masterdoc")).not.toBeInTheDocument();
    expect(within(meetings).queryByLabelText("Search Drive")).not.toBeInTheDocument();

    expect(within(drive).getByText("Fall sourcing masterdoc")).toBeInTheDocument();
    expect(within(drive).getByLabelText("Search Drive")).toBeInTheDocument();
    expect(within(drive).queryByText("Calendar review")).not.toBeInTheDocument();
    expect(
      within(drive).queryByRole("button", { name: "Refresh meeting evidence" }),
    ).not.toBeInTheDocument();
  });

  it("renders attached Drive evidence on the person file", async () => {
    render(<PersonFileView personId="person one" />);

    expect(await screen.findByRole("heading", { name: "Drive evidence" })).toBeInTheDocument();
    expect(screen.getByText("Fall sourcing masterdoc")).toBeInTheDocument();
  });

  it("searches Drive and attaches a result with an explicit action", async () => {
    render(<PersonFileView personId="person one" />);
    await screen.findByRole("heading", { name: "Drive evidence" });

    fireEvent.change(screen.getByLabelText("Search Drive"), {
      target: { value: "sourcing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Search Drive" }));

    await waitFor(() =>
      expect(api.searchPersonDriveEvidence).toHaveBeenCalledWith("person one", "sourcing"),
    );
    expect(await screen.findByText("Q3 sourcing notes")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Attach Q3 sourcing notes" }));

    await waitFor(() =>
      expect(api.attachPersonDriveEvidence).toHaveBeenCalledWith("person one", {
        kind: "search_result",
        fileId: "drive-1",
      }),
    );
    expect(
      await screen.findByText("Attached “Q3 sourcing notes” to this person."),
    ).toBeInTheDocument();
  });
});
