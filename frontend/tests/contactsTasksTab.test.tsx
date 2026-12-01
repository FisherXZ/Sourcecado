import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BoardPerson, CrmProposal } from "../src/api";
import { BoardView } from "../src/Board";
import { GlobalSuggestions } from "../src/crm/GlobalSuggestions";
import { TaskList } from "../src/Tasks";

const api = vi.hoisted(() => ({ getBoard: vi.fn(), startCrmRefresh: vi.fn(), getConnectors: vi.fn() }));
vi.mock("../src/api", async (original) => ({
  ...await original<typeof import("../src/api")>(),
  ...(await import("./taskApi")).taskApiMock(), ...api,
}));
const { getCrmProposals } = vi.mocked(await import("../src/api"));

const maya: BoardPerson = { person_id: "per_maya", first_name: "Maya", last_name: "Patel", title: "Director", company: "Lumen",
  sequence_state: "open", version: 1, attention_rank: 0, attention_reasons: [{ code: "manual", label: "Call after meeting" }] };

function proposal(): CrmProposal {
  return { person_id: "per_maya", person: { first_name: "Maya", last_name: "Patel", company: "Lumen", sequence_state: "open" },
    proposal_id: "prop_1", kind: "task_create", value: { title: "Send examples" }, reason: "She asked for examples.", source_refs: [] };
}

describe("Contacts Tasks tab", () => {
  beforeEach(() => {
    window.localStorage.clear();
    api.getBoard.mockResolvedValue({ backlog: [], open: [maya], in_conversation: [], done: [] });
    api.startCrmRefresh.mockResolvedValue({ status: "pending" });
    api.getConnectors.mockResolvedValue({ connectors: [] });
  });

  it("explains an empty task list with one Add task button", async () => {
    render(<TaskList people={[maya]} heading="Open tasks" />);
    const list = await screen.findByRole("region", { name: "Open tasks" });
    await within(list).findByText("No tasks yet");
    expect(within(list).getByText(/ask the assistant in chat/)).toBeInTheDocument();
    expect(within(list).getAllByRole("button", { name: "Add task" })).toHaveLength(1);
  });

  it("says no suggestions yet until a filter is the reason the list is empty", async () => {
    const { rerender } = render(<GlobalSuggestions query="" status="all" onOpen={() => {}} />);
    await screen.findByText("No suggestions yet");

    getCrmProposals.mockResolvedValue({ proposals: [proposal()], truncated: false });
    rerender(<GlobalSuggestions key="filtered" query="" status="done" onOpen={() => {}} />);
    await screen.findByText("No suggestions match these filters");
    expect(screen.queryByText("No suggestions yet")).toBeNull();
  });

  it("offers Connect Gmail instead of a failure when Gmail was never connected", async () => {
    api.getConnectors.mockResolvedValue({ connectors: [{ id: "gmail", status: "available" }] });
    api.getBoard.mockResolvedValue({ backlog: [], open: [maya], in_conversation: [], done: [],
      mail_sync: { status: "failed", last_success_at: null, last_attempt_at: "2026-11-02T10:00:00Z", warning: null } });
    render(<BoardView />);
    const connect = await screen.findByRole("link", { name: "Connect Gmail" });
    expect(connect).toHaveAttribute("href", "#/connections/gmail");
    expect(screen.queryByText("Gmail check failed")).toBeNull();
    expect(screen.queryByRole("button", { name: "Refresh Gmail" })).toBeNull();
  });

  it("hides zero counts on People and every people count on Tasks", async () => {
    render(<BoardView />);
    await screen.findByText("Maya Patel");
    const status = screen.getByRole("group", { name: "Filter contacts by sequence status" });
    expect(within(status).getByRole("button", { name: "Open 1" })).toBeInTheDocument();
    expect(within(status).getByRole("button", { name: "Done" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Needs attention 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reset view" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tasks", exact: true }));
    expect(within(status).getByRole("button", { name: "Open" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Needs attention" })).toBeInTheDocument();
  });
});
