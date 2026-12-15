"use client";

import { apiFetch, appSignInUrl, logout } from "@/lib/api";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Copy, LockKeyhole, Plus, RefreshCw, Search, ShieldCheck, UserRound, Users, X } from "lucide-react";
import "./admin-access.css";

export const MEMBER_VIEWS = ["Overview", "Requests", "Account updates", "Clients", "Calendar", "Next steps", "Portals & demos"] as const;
type MemberView = typeof MEMBER_VIEWS[number];
type MemberRole = "partner" | "owner";
type Member = {
  email: string;
  name: string;
  role: MemberRole;
  views?: string[];
  status: "pending" | "active" | "revoked";
  isAdmin?: boolean;
  protected?: boolean;
  hasPassword: boolean;
  version: number;
};
type AdminData = {
  currentEmail: string;
  primaryAdmin: { email: string; name: string };
  members: Member[];
  audit: { id: string; actor: string; email: string; action: string; role: string; createdAt: string }[];
};
type Draft = Pick<Member, "email" | "name" | "role"> & {
  views: MemberView[];
  expectedVersion: number;
  existing: boolean;
  reinstating: boolean;
};
const PAGE_SIZE = 25;
const timestamp = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Date unavailable" : new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York",
  }).format(date) + " ET";
};
const roleDescription = (role: MemberRole) => role === "owner"
  ? "Account updates allows private evidence, CRM edits and publishing. Requests includes the source sheet link and tenant IDs."
  : "Read-only access to approved information in the selected views.";
const memberViews = (member: Member) => member.protected || member.views == null
  ? [...MEMBER_VIEWS]
  : MEMBER_VIEWS.filter(view => member.views?.includes(view));
const draftFor = (member?: Member): Draft => ({
  email: member?.email ?? "",
  name: member?.name ?? "",
  role: member?.role ?? "partner",
  views: member ? memberViews(member) : [...MEMBER_VIEWS],
  expectedVersion: member?.version ?? 0,
  existing: !!member,
  reinstating: member?.status === "revoked",
});
const accessState = (member: Member) => member.status === "revoked" ? "revoked" : member.hasPassword ? "active" : "pending";
const accountStatus = { active: "Active", pending: "Pending password setup", revoked: "Revoked" };
const canSetPassword = (member: Member) => !member.protected && !member.isAdmin && member.status !== "revoked";

// Read only from the active form. Passwords never enter the account draft,
// retry identifier, user list, or audit history.
function readPassword(form: HTMLFormElement) {
  const first = form.querySelector<HTMLInputElement>("#member-new-password")!;
  const confirm = form.querySelector<HTMLInputElement>("#member-confirm-password")!;
  const length = Array.from(first.value).length;
  const issue = length < 6 || length > 128 ? "Use 6–128 characters." :
    first.value !== confirm.value ? "Passwords do not match." : "";
  return { first, confirm, issue };
}

function PasswordFields({ busy, issue, onEdit }: {
  busy: boolean;
  issue: string;
  onEdit: (form: HTMLFormElement) => void;
}) {
  return <div className="admin-password-fields">
    <div className="admin-form-grid" onInput={event => onEdit(event.currentTarget.closest("form")!)}>
      <label>New password
        <input id="member-new-password" type="password" autoComplete="new-password" required disabled={busy}
          aria-describedby="member-password-help" spellCheck={false}/>
      </label>
      <label>Confirm password
        <input id="member-confirm-password" type="password" autoComplete="new-password" required disabled={busy}
          aria-describedby="member-password-help" spellCheck={false}/>
      </label>
    </div>
    <p id="member-password-help" aria-live="polite" className={issue ? "password-issue" : ""}>
      {issue || "Use 6–128 characters. This password works immediately and does not expire. Share it privately."}
    </p>
  </div>;
}

function ViewPicker({ views, disabled, onChange }: {
  views: MemberView[];
  disabled: boolean;
  onChange: (views: MemberView[]) => void;
}) {
  return <fieldset className="admin-view-picker" disabled={disabled}>
    <legend>Allowed views</legend>
    <div className="admin-view-controls">
      <span aria-live="polite">{views.length ? `${views.length} of ${MEMBER_VIEWS.length} selected` : "Choose at least one view to save."}</span>
      <button type="button" className="text-button" disabled={views.length === MEMBER_VIEWS.length} onClick={() => onChange([...MEMBER_VIEWS])}>Select all</button>
      <button type="button" className="text-button" disabled={!views.length} onClick={() => onChange([])}>Clear all</button>
    </div>
    <div className="admin-view-options">
      {MEMBER_VIEWS.map(view => <label key={view} className={views.includes(view) ? "chosen" : ""}>
        <input type="checkbox" checked={views.includes(view)} onChange={event =>
          onChange(MEMBER_VIEWS.filter(item => item === view ? event.target.checked : views.includes(item)))}/>
        {view}
      </label>)}
    </div>
  </fieldset>;
}

export default function AdminAccess() {
  const [data, setData] = useState<AdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [accessError, setAccessError] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [passwordTarget, setPasswordTarget] = useState<Member | null>(null);
  const [useLink, setUseLink] = useState(false);
  const [passwordIssue, setPasswordIssue] = useState("");
  const [ownerAcknowledged, setOwnerAcknowledged] = useState(false);
  const [revoke, setRevoke] = useState<Member | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");
  const [signInUrl] = useState(appSignInUrl);
  const [setupLink, setSetupLink] = useState<{ email: string; url: string; expiresAt: string } | null>(null);
  const [setupCopied, setSetupCopied] = useState("");
  const [setupTarget, setSetupTarget] = useState<Member | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const requestId = useRef<{ payload: string; id: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const reviewRef = useRef<HTMLElement>(null);
  const loadNumber = useRef(0);

  const denyAccess = useCallback((code: number) => {
    setData(null);
    setAccessError(code);
    setSetupTarget(null);
    setSetupLink(null);
    setDraft(null);
    setPasswordTarget(null);
    setRevoke(null);
    setNotice("");
  }, []);

  const load = useCallback(async (quiet = false) => {
    const version = ++loadNumber.current;
    if (!quiet) setLoading(true);
    try {
      const response = await apiFetch("/api/admin/members", { cache: "no-store" });
      const result = await response.json() as AdminData & { error?: string };
      if (version !== loadNumber.current) return null;
      if (!response.ok) {
        if ([401, 403].includes(response.status)) denyAccess(response.status);
        throw new Error(result.error || "Access settings could not be loaded.");
      }
      if (!Array.isArray(result.members) || !result.primaryAdmin) throw new Error("Access settings returned an unexpected response.");
      setData(result);
      setLoadError("");
      setAccessError(null);
      return result;
    } catch (failure) {
      if (version === loadNumber.current) setLoadError(failure instanceof Error ? failure.message : "Unable to load access settings.");
      return null;
    } finally {
      if (version === loadNumber.current) setLoading(false);
    }
  }, [denyAccess]);
  useEffect(() => {
    void load();
    return () => { loadNumber.current++; };
  }, [load]);
  useEffect(() => {
    if (busy || loading || accessError) return;
    const timer = setInterval(() => void load(true), 60000);
    return () => clearInterval(timer);
  }, [load, busy, loading, accessError]);

  const resetAction = () => {
    setDraft(null);
    setPasswordTarget(null);
    setPasswordIssue("");
    setUseLink(false);
    setOwnerAcknowledged(false);
    setRevoke(null);
    setError("");
    setNotice("");
    setSetupTarget(null);
    setSetupLink(null);
    setSetupCopied("");
    requestId.current = null;
  };
  const start = (member?: Member) => {
    resetAction();
    setDraft(draftFor(member));
  };
  const startPassword = (member: Member) => {
    if (!canSetPassword(member)) return;
    resetAction();
    setPasswordTarget(member);
  };
  const passwordEdited = (form: HTMLFormElement) => {
    const { first, confirm, issue } = readPassword(form);
    setPasswordIssue(confirm.value || Array.from(first.value).length > 128 ? issue : "");
  };
  const editing = draft ? (draft.existing ? draft.email : "new") : null;
  useEffect(() => {
    const panel = formRef.current || reviewRef.current;
    panel?.scrollIntoView({ block: "start" });
    if (formRef.current) formRef.current.querySelector<HTMLInputElement>("input:not([disabled])")?.focus({ preventScroll: true });
    else panel?.focus({ preventScroll: true });
  }, [editing, revoke, setupTarget, setupLink, passwordTarget]);

  const submit = async (action: "upsert" | "revoke" | "set-password", member: Draft, passwordForm?: HTMLFormElement) => {
    if (busy) return;
    if (action === "set-password" && (!passwordTarget || !canSetPassword(passwordTarget) || !passwordForm)) return;
    let password: string | undefined;
    if (passwordForm) {
      const { first, confirm, issue } = readPassword(passwordForm);
      if (issue) {
        setPasswordIssue(issue);
        (Array.from(first.value).length < 6 || Array.from(first.value).length > 128 ? first : confirm).focus();
        return;
      }
      password = first.value;
    }
    const payload = {
      action, email: member.email.trim().toLowerCase(), name: member.name.trim(),
      role: member.role, expectedVersion: member.expectedVersion,
      ...(action === "upsert" ? { views: member.views } : {}),
    };
    const key = JSON.stringify(payload);
    if (passwordForm || requestId.current?.payload !== key) requestId.current = { payload: key, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await apiFetch("/api/admin/members", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId: requestId.current.id, password }),
      });
      const result = await response.json() as { ok?: boolean; error?: string };
      if (response.status === 409) {
        requestId.current = null;
        const latest = await load(true);
        const current = latest?.members.find(m => m.email === payload.email);
        if (!current || current.protected) {
          resetAction();
          throw new Error("This account changed. Reload the list before trying again.");
        }
        if (action === "set-password") {
          resetAction();
          throw new Error("This account changed. Review its current access and start the password change again.");
        } else if (action === "upsert") start(current);
        else setRevoke(current.status === "revoked" ? null : current);
        throw new Error("This account changed. Review the latest access settings before saving again.");
      }
      if (!response.ok || !result.ok) {
        if ([401, 403].includes(response.status)) denyAccess(response.status);
        if (passwordForm) throw new Error("The password could not be saved. Review the account and try again.");
        throw new Error(result.error || "Access could not be saved. Please try again.");
      }
      resetAction();
      const latest = await load(true);
      if (!latest) return;
      const saved = latest.members.find(m => m.email === payload.email);
      if (action === "revoke") {
        if (saved?.status !== "revoked") throw new Error("Revocation could not be verified. Reload the account to check its status.");
        setNotice(`Dashboard access revoked for ${payload.email}.`);
      } else {
        if (!saved || saved.status === "revoked" || saved.role !== member.role || memberViews(saved).join() !== member.views.join()) {
          throw new Error("Saved permissions differ from your selection. Review this account’s access immediately.");
        }
        if (passwordForm) {
          if (!saved.hasPassword || saved.status !== "active") {
            throw new Error("Password setup could not be verified. Reload access and check this account before sharing sign-in details.");
          }
          setNotice(`${action === "set-password" ? "Password saved" : "Account created"} for ${saved.email}. This person can sign in now.`);
        } else {
          setNotice(`Access saved for ${saved.email}. ${saved.hasPassword ? "This person can sign in." : "Choose a password or create a setup link."}`);
          if (!saved.hasPassword) setSetupTarget(saved);
        }
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to save access. Retry to check the same request.");
    } finally {
      setBusy(false);
    }
  };

  const copyLink = async (link: string, inputId: string, update: (value: string) => void) => {
    try {
      await navigator.clipboard.writeText(link);
      update(inputId === "account-setup-link" ? "One-use setup link copied" : "Sign-in link copied");
    } catch {
      const input = document.getElementById(inputId) as HTMLInputElement | null;
      input?.focus();
      input?.select();
      update("Copy the selected link using your device’s Copy command.");
    }
  };
  const generateSetup = async () => {
    if (!setupTarget || busy) return;
    setBusy(true);
    setError("");
    setSetupCopied("");
    try {
      const response = await apiFetch("/api/auth/setup", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: setupTarget.email }),
      });
      const result = await response.json() as { setupToken?: string; expiresAt?: string; email?: string; error?: string };
      if ([401, 403].includes(response.status)) denyAccess(response.status);
      if (!response.ok || !result.setupToken || !result.expiresAt || result.email !== setupTarget.email) {
        throw new Error(result.error || "A setup link could not be created.");
      }
      setSetupLink({ email: result.email, expiresAt: result.expiresAt, url: `${signInUrl}#setup=${encodeURIComponent(result.setupToken)}` });
      setSetupTarget(null);
      setNotice("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to create setup link.");
    } finally {
      setBusy(false);
    }
  };

  const primary: Member | null = data ? { ...data.primaryAdmin, role: "owner", status: "active", version: 0, isAdmin: true, protected: true, hasPassword: true } : null;
  const accounts = data && primary ? [primary, ...data.members.filter(member => member.email !== primary.email)] : [];
  const normalizedEmail = draft?.email.trim().toLowerCase();
  const duplicate = draft && !draft.existing ? accounts.find(member => member.email === normalizedEmail) : undefined;
  const saveBlocked = busy || !!duplicate || !draft?.views.length || (draft.role === "owner" && !ownerAcknowledged);
  const active = accounts.filter(m => accessState(m) === "active").length;
  const waiting = accounts.filter(m => accessState(m) === "pending").length;
  const search = query.trim().toLowerCase();
  const matches = accounts.filter(member => (!status || status === accessState(member)) && (!search ||
    member.email.toLowerCase().includes(search) || member.name?.toLowerCase().includes(search)));
  const currentPage = Math.max(0, Math.min(page, Math.ceil(matches.length / PAGE_SIZE) - 1));
  const offset = currentPage * PAGE_SIZE;
  const visible = matches.slice(offset, offset + PAGE_SIZE);

  return <div className="admin-access">
    <div className="page-heading">
      <div>
        <div className="eyebrow"><span/>WORKSPACE ADMINISTRATION</div>
        <h1>Users and access</h1>
        <p>Add accounts, manage passwords and choose which views each person can open.</p>
      </div>
      <div className="admin-heading-actions">
        <button className="button secondary" onClick={() => load()} disabled={loading || busy}>
          <RefreshCw size={14} className={loading ? "spinning" : ""}/>Reload access
        </button>
        {data && <button className="button primary" onClick={() => start()} disabled={busy || editing === "new"}><Plus size={15}/>Add account</button>}
      </div>
    </div>
    {loadError && <div className="notice error" role="alert">{loadError}</div>}
    {error && <div className="notice error" role="alert">{error}</div>}
    {notice && <div className="admin-success" role="status"><Check size={15}/>{notice}</div>}
    {accessError && <div className="panel admin-denied">
      <LockKeyhole size={28}/><h2>{accessError === 401 ? "Sign in to manage access" : "Administrator access required"}</h2>
      <p>Only designated workspace administrators can view or change the member list.</p>
      <button className="button primary" onClick={() => logout()}>Return to sign in <ArrowUpRight size={14}/></button>
    </div>}
    {loading && !data && !accessError && <div className="panel table-empty"><RefreshCw className="spinning" size={26}/><h3>Loading workspace access</h3></div>}
    {data && <>
      <div className="admin-overview">
        <div className="admin-overview-stat"><Users size={18}/><span><strong>{active}</strong> active account{active === 1 ? "" : "s"}</span></div>
        <div className="admin-overview-stat"><RefreshCw size={17}/><span><strong>{waiting}</strong> awaiting password setup</span></div>
        <div className="admin-sync-note">Set a password directly or create a one-use link. The portal does not send invitation emails.</div>
      </div>
      {passwordTarget && <form key={passwordTarget.email} ref={formRef} className="panel admin-member-form admin-password-form" onSubmit={event => {
        event.preventDefault();
        void submit("set-password", draftFor(passwordTarget), event.currentTarget);
      }}>
        <div className="section-heading">
          <div><h2>{passwordTarget.hasPassword ? "Reset password" : "Set password"}</h2>
            <p>{passwordTarget.name && passwordTarget.name + " · "}<strong>{passwordTarget.email}</strong></p></div>
          <button type="button" className="icon-button" onClick={resetAction} disabled={busy} aria-label="Close password form"><X size={18}/></button>
        </div>
        <div className="admin-form-body">
          <PasswordFields busy={busy} issue={passwordIssue} onEdit={passwordEdited}/>
          <div className="admin-review">
            <LockKeyhole size={16}/>
            <div><strong>{passwordTarget.hasPassword ? "Saving signs this user out of every session." : "Saving activates this account."}</strong>
              <p>Previous setup links will stop working. The user’s role and allowed views stay the same.</p>
            </div>
          </div>
          <div className="admin-form-actions">
            <button type="button" className="button secondary" onClick={resetAction} disabled={busy}>Cancel</button>
            <button type="submit" className="button primary" disabled={busy}>{busy ? "Saving…" : "Save password"}</button>
          </div>
        </div>
      </form>}
      {draft && <form ref={formRef} className="panel admin-member-form" onSubmit={event => {
        event.preventDefault();
        if (!saveBlocked) void submit("upsert", draft, !draft.existing && !useLink ? event.currentTarget : undefined);
      }}>
        <div className="section-heading">
          <div><h2>{draft.reinstating ? "Reinstate account" : draft.existing ? "Edit account access" : "Add an account"}</h2>
            <p>Access belongs to this exact sign-in email address.</p></div>
          <button type="button" className="icon-button" onClick={resetAction} disabled={busy} aria-label="Close access form"><X size={18}/></button>
        </div>
        <div className="admin-form-body">
          <div className="admin-form-grid">
            <label>Email address<input type="email" value={draft.email} required maxLength={254} autoComplete="off" disabled={draft.existing || busy}
              placeholder="name@company.com" onChange={event => setDraft({ ...draft, email: event.target.value })}/></label>
            <label>Name<input value={draft.name} maxLength={160} autoComplete="off" disabled={busy} placeholder="Full name"
              onChange={event => setDraft({ ...draft, name: event.target.value })}/></label>
          </div>
          {duplicate && <p className="admin-duplicate" role="status">
            {duplicate.protected ? "This administrator account is protected." : <>This account already exists. <button type="button" className="text-button" onClick={() => start(duplicate)}>
              {duplicate.status === "revoked" ? "Review reinstatement" : "Edit existing account"}</button>
              {canSetPassword(duplicate) && <> · <button type="button" className="text-button" onClick={() => startPassword(duplicate)}>
                {duplicate.hasPassword ? "Reset password" : "Set password"}</button></>}</>}
          </p>}
          {!draft.existing && <fieldset className="admin-password-options" disabled={busy}>
            <legend>Password setup</legend>
            <div className="admin-password-methods">
              <label><input type="radio" name="password-setup" checked={!useLink}
                onChange={() => { setUseLink(false); setPasswordIssue(""); }}/>Set password now</label>
              <label><input type="radio" name="password-setup" checked={useLink}
                onChange={() => { setUseLink(true); setPasswordIssue(""); }}/>Use a one-use setup link</label>
            </div>
            {!useLink && <PasswordFields busy={busy} issue={passwordIssue} onEdit={passwordEdited}/>}
          </fieldset>}
          <fieldset className="admin-role-options" disabled={busy}>
            <legend>Access level</legend>
            {(["partner", "owner"] as const).map(role => <label key={role} className={`admin-role-card ${draft.role === role ? "chosen" : ""}`}>
              <input type="radio" name="member-role" value={role} checked={draft.role === role}
                onChange={() => { setDraft({ ...draft, role }); setOwnerAcknowledged(false); }}/>
              <span><strong>{role === "partner" ? "Partner" : "Owner"}</strong><small>{roleDescription(role)}</small></span>
              {role === "owner" ? <LockKeyhole size={18}/> : <ShieldCheck size={18}/>}
            </label>)}
          </fieldset>
          <ViewPicker views={draft.views} disabled={busy} onChange={views => {
            setDraft({ ...draft, views });
            setOwnerAcknowledged(false);
          }}/>
          {draft.role === "owner" && <label className="admin-owner-ack">
            <input type="checkbox" checked={ownerAcknowledged} disabled={busy} onChange={event => setOwnerAcknowledged(event.target.checked)}/>
            <span>I approve owner access for the selected views.
              {draft.views.includes("Account updates") && " This includes private email and meeting evidence, CRM edits and publishing partner updates."}
              {draft.views.includes("Requests") && " This includes the source sheet link and tenant IDs."}
            </span>
          </label>}
          <div className="admin-review">
            <ShieldCheck size={16}/>
            <div><strong>{normalizedEmail || "Enter an email address"} · {draft.role === "partner" ? "Partner" : "Owner"}</strong>
              <p>{draft.reinstating ? "Reinstatement restores sign-in immediately if the account has a password." : draft.existing
                ? "The new permissions apply on the next request." : useLink ? "After saving, create a one-use link so this person can set a password."
                : "This person can sign in with the password you set as soon as you add the account."} Only administrators can manage users.</p>
            </div>
          </div>
          <div className="admin-form-actions">
            <button type="button" className="button secondary" onClick={resetAction} disabled={busy}>Cancel</button>
            <button className="button primary" type="submit" disabled={saveBlocked}>
              {busy ? "Saving…" : draft.reinstating ? "Reinstate access" : draft.existing ? "Save access" : "Add account"}
            </button>
          </div>
        </div>
      </form>}
      {revoke && <section className="admin-revoke-review" ref={reviewRef} tabIndex={-1} aria-label="Review access revocation">
        <LockKeyhole size={18}/>
        <div>
          <h3>Revoke access for {revoke.name || revoke.email}?</h3>
          <p>{revoke.email} will lose access to every view immediately. You can reinstate this account later.</p>
        </div>
        <div>
          <button className="button secondary" onClick={resetAction} disabled={busy}>Cancel</button>
          <button className="button danger" onClick={() => submit("revoke", draftFor(revoke))} disabled={busy}>{busy ? "Revoking…" : "Revoke access"}</button>
        </div>
      </section>}
      {setupTarget && <section className="admin-setup-review" ref={reviewRef} tabIndex={-1}>
        <LockKeyhole size={18}/>
        <div>
          <h3>{setupTarget.hasPassword ? "Create password reset link" : "Create password setup link"}</h3>
          <p>Create a one-use link for <strong>{setupTarget.email}</strong>. This replaces any previous link for this account. Share it privately.</p>
        </div>
        <div>
          <button className="button secondary" disabled={busy} onClick={resetAction}>Cancel</button>
          {!setupTarget.hasPassword && <button className="button secondary" disabled={busy} onClick={() => start()}>Add another</button>}
          {!setupTarget.hasPassword && canSetPassword(setupTarget) &&
            <button className="button secondary" disabled={busy} onClick={() => startPassword(setupTarget)}>Set password</button>}
          <button className="button primary" disabled={busy} onClick={generateSetup}>{busy ? "Creating…" : "Create one-use link"}</button>
        </div>
      </section>}
      {setupLink && <section className="panel admin-setup-result" ref={reviewRef} tabIndex={-1}>
        <div className="section-heading">
          <div><h2>One-use setup link is ready</h2><p>{setupLink.email} · Expires {timestamp(setupLink.expiresAt)}</p></div>
          <button className="icon-button" aria-label="Dismiss setup link" onClick={resetAction}><X size={17}/></button>
        </div>
        <div>
          <p>Copy the link before leaving this page or managing another account. Only share it with the intended user.</p>
          <label className="sr-only" htmlFor="account-setup-link">One-use password setup link</label>
          <input id="account-setup-link" readOnly value={setupLink.url} onFocus={event => event.target.select()}/>
          <button className="button primary" onClick={() => copyLink(setupLink.url, "account-setup-link", setSetupCopied)}><Copy size={14}/>Copy setup link</button>
          <button className="button secondary" onClick={() => start()}><Plus size={14}/>Add another</button>
          <span role="status">{setupCopied}</span>
        </div>
      </section>}
      <section className="panel admin-members">
        <div className="section-heading table-title">
          <div>
            <h2>Workspace accounts<span className="count-pill">{accounts.length}</span></h2>
            <p>Edit a person’s access to change their role or views.</p>
          </div>
          <div className="admin-search-tools">
            <label>
              <Search size={14}/>
              <input type="search" aria-label="Find an account by name or email" placeholder="Search name or email" value={query}
                onChange={event => { setQuery(event.target.value); setPage(0); }}/>
            </label>
            <select value={status} aria-label="Account status" onChange={event => { setStatus(event.target.value); setPage(0); }}>
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending setup</option>
              <option value="revoked">Revoked</option>
            </select>
          </div>
        </div>
        {visible.length ? <div className="table-scroll"><table>
          <thead><tr><th>Person</th><th>Role and views</th><th>Access status</th><th>Manage</th></tr></thead>
          <tbody>{visible.map(member => {
            const isPrimary = member === primary;
            const views = memberViews(member);
            const state = accessState(member);
            return <tr key={member.email} className={isPrimary ? "admin-primary-row" : undefined}>
              <td>
                <div className="admin-person">
                  <span className="admin-person-avatar">{member.isAdmin ? <ShieldCheck size={17}/> : <UserRound size={17}/>}</span>
                  <span>
                    <strong>{member.name || (isPrimary ? "Primary administrator" : member.email)}</strong>
                    {(member.name || isPrimary) && <small>{member.email}</small>}
                  </span>
                </div>
              </td>
              <td>
                <span className={`admin-role-badge ${member.isAdmin ? "admin" : member.role}`}>
                  {isPrimary ? "Primary admin" : member.isAdmin ? "Administrator" : member.role === "owner" ? "Owner" : "Partner"}
                </span>
                <small className="admin-status-note">
                  {state === "revoked" ? "No access" : views.length === MEMBER_VIEWS.length ? "All views" : views.join(", ") || "No views"}
                </small>
              </td>
              <td><span className={`admin-access-state ${state}`}><span/>{accountStatus[state]}</span></td>
              <td><div className="admin-row-actions">
                {member.protected ? <span className="admin-protected"><LockKeyhole size={13}/>Protected</span> :
                  <button className="text-button" onClick={() => start(member)} disabled={busy}>{state === "revoked" ? "Reinstate" : "Edit access"}</button>}
                {canSetPassword(member) && <button className="text-button member-password-action" onClick={() => startPassword(member)} disabled={busy}>
                  {member.hasPassword ? "Reset password" : "Set password"}
                </button>}
                {state !== "revoked" && <button className="text-button" onClick={() => { resetAction(); setSetupTarget(member); }} disabled={busy}>
                  {member.hasPassword ? data.currentEmail === member.email ? "Reset my password" : "Create reset link" : "Create setup link"}
                </button>}
                {!member.protected && state !== "revoked" && <button className="admin-revoke-link" onClick={() => { resetAction(); setRevoke(member); }} disabled={busy}>Revoke</button>}
              </div></td>
            </tr>;
          })}</tbody>
        </table></div> : <div className="admin-empty-members">
          <Users size={23}/><p>No accounts match your filters.</p>
          <button className="text-button" onClick={() => { setQuery(""); setStatus(""); setPage(0); }}>Clear filters</button>
        </div>}
        {matches.length > PAGE_SIZE && <div className="admin-pagination">
          <span aria-live="polite">{offset + 1}–{offset + visible.length} of {matches.length} accounts</span>
          <button className="button secondary" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Previous</button>
          <button className="button secondary" disabled={offset + visible.length >= matches.length} onClick={() => setPage(currentPage + 1)}>Next</button>
        </div>}
      </section>
      <div className="admin-bottom-grid">
        <section className="panel admin-sign-in">
          <div className="section-heading"><h2><LockKeyhole size={15}/>Share the sign-in link</h2></div>
          <div>
            <p>Anyone with an active account can use this link to sign in with their email and password.</p>
            <label className="sr-only" htmlFor="partner-sign-in-url">Workspace sign-in URL</label>
            <input id="partner-sign-in-url" readOnly value={signInUrl} onFocus={event => event.target.select()}/>
            <button className="button secondary" onClick={() => copyLink(signInUrl, "partner-sign-in-url", setCopied)}><Copy size={14}/>Copy sign-in link</button>
            <span className="admin-copy-status" role="status">{copied}</span>
          </div>
        </section>
        <section className="panel admin-role-guide">
          <div className="section-heading"><h2>Access at a glance</h2></div>
          <div>
            <p><strong>Partner</strong><span>{roleDescription("partner")}</span></p>
            <p><strong>Owner</strong><span>{roleDescription("owner")}</span></p>
            <p><strong>Administrator</strong><span>All views, owner access and user management.</span></p>
          </div>
        </section>
      </div>
      <section className="panel admin-audit">
        <div className="section-heading table-title"><div><h2>Recent access changes</h2><p>Who changed access, and when.</p></div></div>
        {data.audit.length ? <div className="table-scroll"><table>
          <thead><tr><th>Account</th><th>Change</th><th>Changed by</th><th>Time</th></tr></thead>
          <tbody>{data.audit.map(event => <tr key={event.id}>
            <td>{event.email}</td>
            <td><strong>{event.action === "upsert" ? "Access saved" :
              event.action === "create-with-password" ? "Account created with password" :
              event.action === "set-password" ? "Password set" : event.action.replaceAll("_", " ")}</strong>{event.role && <small>{event.role}</small>}</td>
            <td>{event.actor}</td><td>{timestamp(event.createdAt)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="admin-audit-empty">Access changes will appear here after the first account is added.</p>}
      </section>
    </>}
  </div>;
}
