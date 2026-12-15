import { useState } from "react";
import { ArrowUpRight, CheckCircle2, ClipboardList, ListTodo, Search } from "lucide-react";
import { dateText } from "./workspace-view-data";
import "./next-steps.css";

export type NextStep = {
  id: string; account: string; date: string; stage: string; nextAction: string;
  owner?: string; recordId?: string; requestRow?: number; title?: string; summary?: string;
};
type Props = {
  steps: NextStep[];
  loading: boolean;
  checked: string;
  accountCheck: string;
  onRequest?: (row?: number) => void;
  onAccount?: (id: string) => void;
};

export default function NextSteps({ steps, loading, checked, accountCheck, onRequest, onAccount }: Props) {
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("All");
  const [status, setStatus] = useState("");
  if (loading) return <div className="panel table-empty" role="status">Checking outstanding work…</div>;
  const requests = steps.filter(step => step.requestRow != null);
  const accounts = steps.filter(step => step.requestRow == null);
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = (step: NextStep) => {
    const text = [step.account, step.requestRow ? step.title : "", step.nextAction, step.requestRow ? step.summary : "", step.owner, step.stage, step.requestRow].join(" ").toLowerCase();
    return (!status || status === step.stage) && terms.every(term => text.includes(term));
  };
  const groups = [
    { label: "Requests", heading: "Requests awaiting verification", icon: ClipboardList, list: requests, stamp: checked },
    { label: "Accounts", heading: "Account follow-ups", icon: ListTodo, list: accounts, stamp: accountCheck },
  ];
  const shown = groups.filter(group => scope === "All" || group.label === scope);
  const stages = [...new Set(shown.flatMap(group => group.list.map(step => step.stage)))];
  const reset = () => { setQuery(""); setStatus(""); setScope("All"); };
  return <div className="steps-workspace">
    <div className="steps-toolbar">
      <div className="steps-switch" role="group" aria-label="Filter next steps">
        {[{label:"All",list:steps}, ...groups].map(({ label, list }) => (
          <button key={label} aria-pressed={scope===label} onClick={() => { setScope(label); setStatus(""); }}>
            {label} <span>{list.length}</span>
          </button>
        ))}
      </div>
      <label><Search size={16}/><input type="search" value={query} placeholder="Search next steps" aria-label="Search next steps" onChange={e => setQuery(e.target.value)}/></label>
      <select aria-label="Next step status" value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">All statuses</option>
        {status && !stages.includes(status) && <option>{status}</option>}
        {stages.map(s => <option key={s}>{s}</option>)}
      </select>
    </div>
    {shown.map(({ label, heading, icon: Icon, list, stamp }) => {
      const visible = list.filter(matches);
      const intake = label === "Requests";
      if (!visible.length && (query || status)) return null;
      return <section className="panel step-group" key={label} aria-label={heading}>
        <header>
          <div><h2><Icon size={18}/>{heading} <span className="count-pill">{visible.length}{visible.length!==list.length && " of " + list.length}</span></h2>
            <p>{intake ? "One check per open form response. Created and superseded requests are excluded." :
              "Demos, sign-in and rollout can still need attention after a tenant is created."}</p>
            <small>{intake ? "Requests checked " : "Account review "}{stamp}</small>
          </div>
          {intake && onRequest && <button className="text-button" onClick={() => onRequest()}>View in Requests <ArrowUpRight size={15}/></button>}
        </header>
        {!visible.length && <div className="step-empty"><CheckCircle2 size={18}/>No open {label.toLowerCase()} in this view.</div>}
        {visible.map(step => {
          const open = intake && onRequest ? () => onRequest(step.requestRow) :
            step.recordId && onAccount ? () => onAccount(step.recordId!) : undefined;
          return <article key={step.id} className="step-row">
            <div className="step-client">
              {open ? <button onClick={open} aria-label={"Open " + step.account + (intake ? " request " + step.requestRow : " update")}>
                {step.account || "Account update"} <ArrowUpRight size={14}/></button> : <strong>{step.account || "Account update"}</strong>}
              <small>{intake ? (step.title || "Request") + " · #" + step.requestRow : step.owner || "Owner unassigned"}</small>
            </div>
            <div className="step-action"><p>{step.nextAction}</p>{intake && <small>{step.summary}</small>}</div>
            <div className="step-state"><span data-status={step.stage}>{step.stage}</span><small>{intake ? "Submitted " : "As of "}{dateText(step.date)}</small></div>
          </article>;
        })}
      </section>;
    })}
    {!shown.some(group => group.list.some(matches)) && (query || status) && <div className="panel table-empty">
      <h3>No matching next steps</h3><button className="text-button" onClick={reset}>Clear filters</button>
    </div>}
  </div>;
}
