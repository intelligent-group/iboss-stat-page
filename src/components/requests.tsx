import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Clock3, Database, FileSpreadsheet, Inbox, KeyRound, Plus, Search } from "lucide-react";
import { apiFetch } from "@/lib/api";
import "./requests.css";

type Status = "Tenant created" | "Pending verification" | "Superseded" | "Needs review";
type ClientRequest = {
  key: string;
  row: number;
  timestamp: string;
  company: string;
  dealType: string;
  access: string;
  purpose: string;
  endpoints: string;
  duration: string;
  targetStart: string;
  status: Status;
  tenantName: string;
  tenantId?: string;
  supersededByRow?: number;
  supersedesRow?: number;
};
type Tenant = {
  name: string;
  id?: string;
  createdAt: string | null;
  source: "notice" | "api" | "both";
  requestCount: number;
};
export type Directory = {
  requests: ClientRequest[];
  tenants: Tenant[];
  checkedAt: string | null;
  canManage: boolean;
  formUrl: string;
  sheetUrl?: string;
  api: { connected: boolean; lastCheckedAt: string | null; error: string | null; accounts: number };
};
type Command = { action: "connect"; apiKey: string } | { action: "check" | "disconnect" };
type View = "Requests" | "Tenants";

const sourceNames = { notice: "Provisioning notice", api: "iBoss API", both: "Notice and API" };
const statuses: Status[] = ["Tenant created", "Pending verification", "Needs review", "Superseded"];
function dateText(value: string | null, full = false) {
  if (!value) return "—";
  // Form timestamps are wall-clock values in the spreadsheet's time zone.
  const fromSheet = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2}):(\d{2}))?$/.exec(value);
  const date = fromSheet
    ? new Date(Date.UTC(+fromSheet[3], +fromSheet[1] - 1, +fromSheet[2], +(fromSheet[4] || 0), +(fromSheet[5] || 0)))
    : new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric",
    timeZone: fromSheet || value.length === 10 ? "UTC" : "America/New_York",
    ...(full ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date) + (full ? " ET" : "");
}

function googleLink(value: string | undefined, path: string) {
  return value?.startsWith("https://docs.google.com/" + path + "/") ? value : undefined;
}

function ApiSettings({ api, busy, run }: {
  api: Directory["api"];
  busy: boolean;
  run: (command: Command) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return <details className="rq-api panel" onToggle={event => {
    if (!event.currentTarget.open) {
      if (input.current) input.current.value = "";
      setConfirming(false);
    }
  }}>
    <summary>
      <KeyRound size={17}/> iBoss API
      <span>{api.connected ? "Connected" : "Connect account"}</span>
      <ChevronDown size={16}/>
    </summary>
    <div>
      <p>The daily check uses iBoss provisioning notices. Connect a read-only key to include accounts visible to that key.</p>
      {api.connected && <>
        <p>{api.accounts} {api.accounts === 1 ? "account" : "accounts"} visible via API · Last checked {dateText(api.lastCheckedAt, true)}</p>
        {api.error && <p role="alert">{api.error}</p>}
      </>}
      {confirming ? <div className="rq-actions">
        <span>Remove the saved API key?</span>
        <button className="button secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        <button className="button secondary" disabled={busy} onClick={() => {
          setConfirming(false);
          void run({ action: "disconnect" });
        }}>Remove key</button>
      </div> : api.connected ? <div className="rq-actions">
        <button className="button primary" disabled={busy} onClick={() => void run({ action: "check" })}>Check API now</button>
        <button className="button secondary" disabled={busy} onClick={() => setConfirming(true)}>Disconnect</button>
      </div> : <form className="rq-actions" onSubmit={event => {
        event.preventDefault();
        const key = input.current?.value.trim();
        if (!key || busy) return;
        event.currentTarget.reset();
        void run({ action: "connect", apiKey: key });
      }}>
        <input type="password" ref={input} placeholder="Read-only iBoss API key" aria-label="Read-only iBoss API key" required
          pattern=".*\S.*" disabled={busy} autoComplete="off" spellCheck={false}/>
        <button className="button primary" type="submit" disabled={busy}>Verify and connect</button>
      </form>}
    </div>
  </details>;
}

function RequestRow({ item, ownerView, selected }: { item: ClientRequest; ownerView: boolean; selected: boolean }) {
  const note = item.supersededByRow ? "Replaced by response in row " + item.supersededByRow :
    item.supersedesRow ? "Replaces response in row " + item.supersedesRow : "";
  const endpoints = ownerView || /^[\d, +.]+$/.test(item.endpoints) ? item.endpoints : "Estimate pending";
  return <details className="rq-line" open={selected || undefined}>
    <summary className="rq-grid">
      <span className="rq-name">{item.company}<small>{item.dealType}</small></span>
      <span>{item.purpose}<small>{item.access}</small></span>
      <span className="rq-date">{dateText(item.timestamp)}</span>
      <span className="rq-status" data-status={item.status}>{item.status}</span>
      <ChevronDown size={16}/>
    </summary>
    <dl>
      <div><dt>Submitted</dt><dd>{dateText(item.timestamp, true)}</dd></div>
      <div><dt>Target start</dt><dd>{dateText(item.targetStart)}</dd></div>
      <div><dt>Requested term</dt><dd>{item.duration || "—"}</dd></div>
      <div><dt>Endpoint estimate</dt><dd>{endpoints || "—"}</dd></div>
      {item.tenantName && <div><dt>iBoss tenant</dt><dd>{item.tenantName}{ownerView && item.tenantId && " · " + item.tenantId}</dd></div>}
      {ownerView && <div><dt>Sheet row</dt><dd>{item.row}{note && " · " + note}</dd></div>}
    </dl>
  </details>;
}

function TenantRow({ tenant, ownerView, requests }: { tenant: Tenant; ownerView: boolean; requests: ClientRequest[] }) {
  const linked = requests.filter(item => item.tenantName === tenant.name && item.status !== "Superseded");
  return <details className="rq-line">
    <summary className="rq-grid">
      <span className="rq-name">{tenant.name}{ownerView && tenant.id && <small>Account {tenant.id}</small>}</span>
      <span>{sourceNames[tenant.source]}</span>
      <span className="rq-date">{dateText(tenant.createdAt)}</span>
      <span>{tenant.requestCount ? tenant.requestCount + (tenant.requestCount === 1 ? " request" : " requests") : "No linked request"}</span>
      <ChevronDown size={16}/>
    </summary>
    <div className="rq-linked">
      {linked.length === 0 ? "No current submission is linked to this tenant." : linked.map(item =>
        <p key={item.row}><strong>{item.company}</strong> · {dateText(item.timestamp)} · {item.purpose} · {item.access}</p>)}
    </div>
  </details>;
}

export default function Requests({ ownerView, isAdmin, data, refresh, initialRow, onNextSteps }: {
  ownerView: boolean; isAdmin: boolean; data: Directory;
  refresh: () => Promise<void>; initialRow?: number | "outstanding"; onNextSteps?: () => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [focus, setFocus] = useState(typeof initialRow === "number" ? initialRow : undefined);
  const [view, setView] = useState<View>("Requests");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState(initialRow === "outstanding" ? "outstanding" : "");
  const [purpose, setPurpose] = useState("");
  const current = useRef<AbortController | null>(null);
  const load = useCallback(async (command: Command) => {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setError("");
    setPending(true);
    try {
      const response = await apiFetch(ownerView ? "/api/requests?view=owner" : "/api/requests", {
        signal: controller.signal,
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(command),
      });
      if (response.status === 403) await refresh();
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The request check could not be completed.");
      if (!Array.isArray(result.requests) || !Array.isArray(result.tenants)) throw new Error("Unable to read the request list.");
      if (!controller.signal.aborted) await refresh();
    } catch (failure) {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load requests.");
    } finally {
      if (!controller.signal.aborted) {
        setPending(false);
        current.current = null;
      }
    }
  }, [ownerView, refresh]);
  useEffect(() => {
    return () => {
      current.current?.abort();
      current.current = null;
    };
  }, [load]);

  function show(next: View, status = "") {
    setFocus(undefined);
    setView(next);
    setQuery("");
    setFilter(status);
    setPurpose("");
  }

  const requests = data?.requests ?? [];
  const tenants = data?.tenants ?? [];
  const active = requests.filter(item => item.status !== "Superseded");
  const created = active.filter(item => item.status === "Tenant created").length;
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = (fields: (string | undefined)[]) => {
    const text = fields.join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  };
  const visibleRequests = requests.filter(item =>
    (focus === undefined || item.row === focus) &&
    (!filter || (filter === "outstanding" ? ["Pending verification", "Needs review"].includes(item.status) : item.status === filter)) &&
    (!purpose || item.purpose === purpose) && matches([item.company, item.tenantName, item.access, item.purpose, item.dealType, ownerView ? item.tenantId : ""])
  ).sort((a, b) => b.row - a.row);
  const visibleTenants = tenants.filter(tenant =>
    (!filter || (filter === "linked" ? tenant.requestCount > 0 : tenant.requestCount === 0)) &&
    matches([tenant.name, ownerView ? tenant.id : "", sourceNames[tenant.source]])
  ).sort((a,b) => a.name.localeCompare(b.name));
  const isRequests = view === "Requests";
  const visible = isRequests ? visibleRequests.length : visibleTenants.length;
  const sheet = ownerView && googleLink(data?.sheetUrl, "spreadsheets");
  const form = googleLink(data?.formUrl, "forms");

  return <section className="rq-workspace" aria-label="iBoss intake">
    <div className="page-heading">
      <div><div className="eyebrow"><span/>CLIENT INTAKE</div><h1>Requests &amp; tenants</h1></div>
      <div className="rq-actions">
        {sheet && <a className="button secondary" href={sheet} rel="noreferrer" target="_blank"><FileSpreadsheet size={16}/>Response sheet</a>}
        {form && <a className="button primary" href={form} rel="noreferrer" target="_blank"><Plus size={16}/>New request</a>}
      </div>
    </div>
    <div className="rq-sync">
      <span><Clock3 size={15}/>{data?.checkedAt ? "Sheet and notices checked " + dateText(data.checkedAt, true) + " · Daily at 8 AM ET" : pending ? "Loading requests…" : "Awaiting first check"}</span>
      {onNextSteps && <button onClick={onNextSteps}>Review next steps →</button>}
    </div>
    {data && ownerView && data.canManage && <ApiSettings api={data.api} busy={pending} run={load}/>}
    {isAdmin && !ownerView && <p className="rq-hint">Switch to Private owner view to manage the iBoss API connection.</p>}
    {error && <p role="alert" className="rq-alert">{error} {data && "Showing the last loaded data."}</p>}
    {data && <>
      <div className="rq-stats">
        <button onClick={() => show("Requests")}>
          <span><Inbox size={17}/>Submissions</span><strong>{requests.length}</strong>
          <small>{active.length} current · {requests.length - active.length} superseded</small>
        </button>
        <button onClick={() => show("Requests", "Tenant created")}>
          <span><CheckCircle2 size={17}/>Tenant created</span><strong>{created}</strong><small>Current requests matched</small>
        </button>
        <button onClick={() => show("Requests", "outstanding")}>
          <span><Clock3 size={17}/>Awaiting verification</span><strong>{active.length - created}</strong><small>Current requests to check</small>
        </button>
        <button onClick={() => show("Tenants")}>
          <span><Database size={17}/>Distinct tenants</span><strong>{tenants.length}</strong>
          <small>{ownerView ? tenants.filter(t => !t.requestCount).length + " without a request" : "Linked to requests"}</small>
        </button>
      </div>
      <div className="rq-list panel">
        <div className="rq-toolbar">
          <div className="rq-tabs" role="group" aria-label="Directory">
            {(["Requests", "Tenants"] as const).map(name => <button key={name} onClick={() => show(name)} aria-pressed={name === view}>{name}</button>)}
          </div>
          <label className="rq-search"><Search size={16}/><input type="search" aria-label={"Search " + view.toLowerCase()} placeholder="Search by company" value={query} onChange={e => { setFocus(undefined); setQuery(e.target.value); }}/></label>
          {isRequests && <select aria-label="Purpose" value={purpose} onChange={e => { setFocus(undefined); setPurpose(e.target.value); }}>
            <option value="">All purposes</option>
            {[...new Set(requests.map(item => item.purpose).filter(Boolean))].map(name => <option key={name}>{name}</option>)}
          </select>}
          <select aria-label={isRequests ? "Request status" : "Request link"} value={filter} onChange={e => { setFocus(undefined); setFilter(e.target.value); }}>
            {isRequests ? <>
              <option value="">All statuses</option>
              <option value="outstanding">Awaiting verification</option>
              {statuses.map(status => <option key={status}>{status}</option>)}
            </> : <>
              <option value="">All tenants</option>
              <option value="linked">Linked to a request</option>
              {ownerView && <option value="unlinked">No linked request</option>}
            </>}
          </select>
        </div>
        {focus !== undefined && <div className="rq-focus">Request #{focus} from Next steps
          <button className="text-button" onClick={() => show("Requests")}>Show all requests</button>
        </div>}
        <div className="rq-description">
          <span role="status">{visible} of {isRequests ? requests.length : tenants.length} {view.toLowerCase()}</span>
          <span>Tenant creation confirms the account exists. Access and device enrollment are separate.</span>
        </div>
        {visible ? <>
          <div className="rq-grid rq-head" aria-hidden="true">
            <span>{isRequests ? "Client" : "Tenant"}</span><span>{isRequests ? "Purpose & access" : "Confirmed by"}</span>
            <span>{isRequests ? "Submitted" : "Created"}</span><span>{isRequests ? "Tenant status" : "Current requests"}</span>
          </div>
          {isRequests ? visibleRequests.map(item => <RequestRow key={item.row} item={item} selected={focus===item.row} ownerView={ownerView}/>) :
            visibleTenants.map(tenant => <TenantRow key={tenant.id || tenant.name} tenant={tenant} ownerView={ownerView} requests={requests}/>)}
        </> : <div className="table-empty"><Inbox size={24}/><h3>No {view.toLowerCase()} to show</h3>
          {(query || purpose || filter) && <button className="text-button" onClick={() => show(view)}>Clear filters</button>}
        </div>}
      </div>
    </>}
  </section>;
}
