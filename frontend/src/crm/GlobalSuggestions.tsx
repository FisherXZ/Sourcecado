import { useEffect, useState } from "react";
import { getCrmProposals, type CrmProposal } from "../api";
import { Glyph } from "../generative/ResultCard";
import { Icon } from "../icons";

export function GlobalSuggestions({ query, status, onOpen }: { query: string; status: string; onOpen: (id: string) => void }) {
  const [result, setResult] = useState<{ proposals: CrmProposal[]; truncated: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    getCrmProposals().then(next => { if (active) { setResult(next); setFailed(false); } }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [attempt]);
  useEffect(() => {
    const reload = () => setAttempt(n => n + 1);
    window.addEventListener("sourcecado:board-changed", reload);
    return () => window.removeEventListener("sourcecado:board-changed", reload);
  }, []);
  const proposals = result?.proposals.filter(p => (status === "all" || (p.person && (p.person.sequence_state ?? "not_started") === status))
    && [p.person?.first_name, p.person?.last_name, p.person?.company, p.value.title, p.value.text].filter(Boolean).join(" ").toLowerCase().includes(query.trim().toLowerCase())) ?? [];
  return <section className="task-list is-secondary suggestions-list" aria-label="Global suggestions to review">
    <div className="task-list-header">
      <h2>Suggestions to review</h2>
    </div>
    {!result && !failed ? <p className="task-quiet" role="status">Loading suggestions…</p> : null}
    {failed ? <div className="crm-alert task-list-error" role="alert"><span>Couldn’t refresh suggestions. Saved work is kept.</span><button type="button" className="crm-btn" onClick={() => setAttempt(n => n + 1)}><Icon name="refresh" />Retry suggestions</button></div> : null}
    {result && result.proposals.length === 0 ? <div className="task-empty-state" role="status">
      <p className="task-empty"><Glyph name="review" />No suggestions yet</p>
      <p className="task-empty-hint">When Sourcecado reads new Gmail replies, it suggests task, status and description updates here for you to review.</p>
    </div> : null}
    {result && result.proposals.length > 0 && !proposals.length ? <p className="task-empty" role="status">
      <Icon name="search" />
      No suggestions match these filters
    </p> : null}
    {proposals.map(p => <article key={p.proposal_id} className="preview-suggestion">
      <strong>{String(p.value.title ?? p.value.text ?? p.value.state ?? "Suggested task update")}</strong>
      <p>{[p.person?.first_name, p.person?.last_name].filter(Boolean).join(" ")} · {p.reason}</p>
      <button type="button" className="crm-btn" onClick={() => onOpen(p.person_id)}>Review person</button>
    </article>)}
    {result?.truncated ? <p className="task-quiet">Showing the first {result.proposals.length} suggestions.</p> : null}
  </section>;
}
