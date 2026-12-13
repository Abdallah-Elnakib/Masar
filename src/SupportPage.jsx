import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock3,
  FilePlus2,
  LifeBuoy,
  LoaderCircle,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  TicketCheck,
  Timer,
} from "lucide-react";
import "./support-page.css";

const statuses = {
  pending: { label: "Awaiting review", tone: "pending" },
  received: { label: "Received by support", tone: "received" },
  in_progress: { label: "In progress", tone: "progress" },
  resolved: { label: "Resolved", tone: "resolved" },
  unable_to_resolve: { label: "Unable to resolve", tone: "unresolved" },
};

const categories = [
  ["Technical issue", "Technical issue"],
  ["Performance", "Performance"],
  ["Account access", "Account access"],
  ["Data issue", "Data issue"],
  ["Suggestion", "Suggestion"],
  ["Other", "Other"],
];

const statusFilters = [
  ["all", "All tickets"],
  ["pending", "Awaiting review"],
  ["received", "Received"],
  ["in_progress", "In progress"],
  ["resolved", "Resolved"],
  ["unable_to_resolve", "Unable to resolve"],
];

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function TicketCard({ ticket, isAdmin, onUpdate, saving }) {
  const [status, setStatus] = useState(ticket.status);
  const [note, setNote] = useState("");
  const latestNote = ticket.history?.filter((entry) => entry.note).at(-1);
  const statusInfo = statuses[ticket.status] || statuses.pending;

  useEffect(() => setStatus(ticket.status), [ticket.status]);

  return (
    <article className="support-ticket">
      <div className="support-ticket-top">
        <div className="support-ticket-heading">
          <span className="support-category">{ticket.category}</span>
          <h3>{ticket.title}</h3>
          <span className="support-ticket-id">Ticket #{ticket.id.slice(-6).toUpperCase()}</span>
        </div>
        <span className={`support-status support-status-${statusInfo.tone}`}>
          <span className="support-status-dot" />
          {statusInfo.label}
        </span>
      </div>

      {isAdmin && (
        <div className="support-requester">
          <span className="support-requester-avatar">{(ticket.userName || "U").slice(0, 1).toUpperCase()}</span>
          <span><strong>{ticket.userName}</strong><small>{ticket.userRole}</small></span>
        </div>
      )}

      <p className="support-ticket-description">{ticket.description}</p>
      <div className="support-ticket-meta">
        <span><Clock3 size={14} /> Submitted {formatDate(ticket.createdAt)}</span>
        <span>Updated {formatDate(ticket.updatedAt)}</span>
      </div>

      {latestNote && (
        <div className="support-response">
          <span className="support-response-icon"><MessageSquareText size={15} /></span>
          <div><strong>Latest support update</strong><p>{latestNote.note}</p></div>
        </div>
      )}

      {isAdmin ? (
        <form className="support-admin-form" onSubmit={async (event) => {
          event.preventDefault();
          if (await onUpdate(ticket.id, status, note)) setNote("");
        }}>
          <label className="support-field">
            <span>Status</span>
            <select value={status} onChange={(event) => setStatus(event.target.value)}>
              {Object.entries(statuses).map(([value, item]) => (
                <option value={value} key={value}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="support-field support-reply-field">
            <span>Reply to the user <small>Optional</small></span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={2000}
              placeholder="Share an update or explain the next steps..."
              rows={2}
            />
          </label>
          <button type="submit" className="support-button support-button-quiet" disabled={saving}>
            {saving ? <LoaderCircle size={16} className="support-spin" /> : <Check size={16} />}
            Save update
          </button>
        </form>
      ) : (
        <details className="support-history">
          <summary>View status history <span>{Math.max(0, (ticket.history?.length || 1) - 1)}</span></summary>
          {ticket.history?.length > 1 ? (
            <ol>{ticket.history.slice(1).map((entry, index) => (
              <li key={`${entry.createdAt}-${index}`}>
                <span className={`support-status support-status-${statuses[entry.status]?.tone || "pending"}`}>
                  <span className="support-status-dot" />
                  {statuses[entry.status]?.label || entry.status}
                </span>
                <time>{formatDate(entry.createdAt)}</time>
                {entry.note && <p>{entry.note}</p>}
              </li>
            ))}</ol>
          ) : <p className="support-history-empty">Updates from the support team will appear here.</p>}
        </details>
      )}
    </article>
  );
}

export default function SupportPage({ user }) {
  const [tickets, setTickets] = useState([]);
  const [isAdmin, setIsAdmin] = useState(user?.role === "Admin");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [savingTicket, setSavingTicket] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({ title: "", category: categories[0][0], description: "" });

  const loadTickets = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    try {
      const result = await window.qaDesk.support.list();
      if (!result.ok) throw new Error(result.message || "Tickets could not be loaded.");
      setTickets(result.tickets);
      setIsAdmin(result.isAdmin);
      setError("");
    } catch (loadError) {
      setError(loadError.message || "Tickets could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTickets(true);
  }, [loadTickets]);

  const visibleTickets = useMemo(() => {
    const query = search.trim().toLowerCase();
    return tickets.filter((ticket) => {
      const matchesStatus = filter === "all" || ticket.status === filter;
      const matchesSearch = !query || [
        ticket.title,
        ticket.description,
        ticket.userName,
        ticket.category,
        ticket.id,
      ].some((value) => String(value || "").toLowerCase().includes(query));
      return matchesStatus && matchesSearch;
    });
  }, [filter, search, tickets]);

  const counts = useMemo(() => ({
    total: tickets.length,
    open: tickets.filter((ticket) => ["pending", "received", "in_progress"].includes(ticket.status)).length,
    waiting: tickets.filter((ticket) => ticket.status === "pending").length,
    resolved: tickets.filter((ticket) => ticket.status === "resolved").length,
  }), [tickets]);

  async function submitTicket(event) {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const result = await window.qaDesk.support.create(form);
      if (!result.ok) throw new Error(result.message || "Your ticket could not be submitted.");
      setForm({ title: "", category: categories[0][0], description: "" });
      setNotice(result.emailNotifications?.message
        ? `Your ticket has been submitted. ${result.emailNotifications.message}`
        : "Your ticket has been submitted. You can follow its progress below.");
      await loadTickets();
    } catch (submitError) {
      setError(submitError.message || "Your ticket could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  }

  async function updateTicket(ticketId, status, note) {
    setSavingTicket(ticketId);
    setError("");
    setNotice("");
    try {
      const result = await window.qaDesk.support.update({ ticketId, status, note });
      if (!result.ok) throw new Error(result.message || "The ticket could not be updated.");
      await loadTickets();
      setNotice(result.emailNotifications?.message
        ? `Ticket update saved successfully. ${result.emailNotifications.message}`
        : "Ticket update saved successfully.");
      return true;
    } catch (updateError) {
      setError(updateError.message || "The ticket could not be updated.");
      return false;
    } finally {
      setSavingTicket("");
    }
  }

  return (
    <main className={`support-page ${isAdmin ? "support-page-admin" : ""}`}>
      <section className="support-hero">
        <div className="support-hero-copy">
          <span className="support-eyebrow"><LifeBuoy size={14} /> SUPPORT CENTER</span>
          <h2>{isAdmin ? "Support desk" : "How can we help?"}</h2>
          <p>{isAdmin
            ? "Manage incoming requests, keep users informed, and track every issue through to resolution."
            : "Tell us what is going on. Our team will review your request and keep you updated."}</p>
        </div>
        <div className="support-hero-art" aria-hidden="true">
          <span className="support-hero-orbit support-hero-orbit-one" />
          <span className="support-hero-orbit support-hero-orbit-two" />
          <span className="support-hero-symbol"><LifeBuoy size={38} strokeWidth={1.5} /></span>
          <span className="support-hero-spark support-hero-spark-one">✦</span>
          <span className="support-hero-spark support-hero-spark-two">✧</span>
        </div>
      </section>

      {error && <div className="support-alert support-alert-error" role="alert"><AlertCircle size={17} />{error}</div>}
      {notice && <div className="support-alert support-alert-success" role="status"><CheckCircle2 size={17} />{notice}</div>}

      <section className="support-stats" aria-label="Ticket summary">
        <article className="support-stat-card"><span className="support-stat-icon support-stat-icon-total"><TicketCheck size={18} /></span><div><span>Total tickets</span><strong>{counts.total}</strong></div></article>
        <article className="support-stat-card"><span className="support-stat-icon support-stat-icon-open"><Timer size={18} /></span><div><span>Active</span><strong>{counts.open}</strong></div></article>
        <article className="support-stat-card"><span className="support-stat-icon support-stat-icon-waiting"><Clock3 size={18} /></span><div><span>Awaiting review</span><strong>{counts.waiting}</strong></div></article>
        <article className="support-stat-card"><span className="support-stat-icon support-stat-icon-resolved"><CheckCircle2 size={18} /></span><div><span>Resolved</span><strong>{counts.resolved}</strong></div></article>
      </section>

      <div className={`support-workspace ${isAdmin ? "support-workspace-admin" : ""}`}>
        {!isAdmin && (
          <section className="support-panel support-compose">
            <div className="support-panel-heading">
              <span className="support-panel-icon"><FilePlus2 size={19} /></span>
              <div><h3>Submit a request</h3><p>Provide a few details so we can help faster.</p></div>
            </div>
            <form onSubmit={submitTicket}>
              <label className="support-field">
                <span>Subject <b>*</b></span>
                <input
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  minLength={4}
                  maxLength={120}
                  placeholder="Briefly describe the issue"
                  required
                />
              </label>
              <label className="support-field">
                <span>Category <b>*</b></span>
                <select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
                  {categories.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                </select>
              </label>
              <label className="support-field">
                <span>Description <b>*</b></span>
                <textarea
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  minLength={10}
                  maxLength={5000}
                  rows={6}
                  placeholder="What happened? Include any steps that help us understand or reproduce the issue."
                  required
                />
                <small className="support-character-count">{form.description.length} / 5,000 characters</small>
              </label>
              <div className="support-form-footnote"><span><AlertCircle size={14} /> Please do not include passwords or sensitive information.</span></div>
              <button type="submit" className="support-button support-submit-button" disabled={submitting}>
                {submitting ? <LoaderCircle size={17} className="support-spin" /> : <Send size={16} />}
                {submitting ? "Submitting..." : "Submit ticket"}
              </button>
            </form>
          </section>
        )}

        <section className="support-panel support-inbox">
          <div className="support-inbox-heading">
            <div className="support-panel-heading">
              <span className="support-panel-icon"><TicketCheck size={19} /></span>
              <div><h3>{isAdmin ? "All support tickets" : "Your tickets"}</h3><p>{isAdmin ? "Review and respond to requests from your workspace." : "Track the status and updates for your requests."}</p></div>
            </div>
            <button type="button" className="support-refresh" onClick={async () => {
              const cacheResult = await window.qaDesk.pageCache.refreshPage();
              if (!cacheResult?.ok) {
                setError(cacheResult?.message || "Support tickets could not be refreshed.");
                return;
              }
              await loadTickets(true);
            }} disabled={loading} aria-label="Refresh tickets" title="Refresh tickets">
              <RefreshCw size={16} className={loading ? "support-spin" : ""} />
            </button>
          </div>

          <div className="support-ticket-toolbar">
            <div className="support-filter-tabs" role="tablist" aria-label="Filter tickets by status">
              {statusFilters.map(([value, label]) => (
                <button
                  type="button"
                  role="tab"
                  aria-selected={filter === value}
                  className={filter === value ? "is-active" : ""}
                  onClick={() => setFilter(value)}
                  key={value}
                >{label}{value === "all" && <span>{tickets.length}</span>}</button>
              ))}
            </div>
            <label className="support-search"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search tickets" /></label>
          </div>

          {loading ? (
            <div className="support-empty"><LoaderCircle size={24} className="support-spin" /><strong>Loading tickets</strong><span>Your support inbox is on its way.</span></div>
          ) : visibleTickets.length ? (
            <div className="support-ticket-list">
              {visibleTickets.map((ticket) => (
                <TicketCard key={ticket.id} ticket={ticket} isAdmin={isAdmin} onUpdate={updateTicket} saving={savingTicket === ticket.id} />
              ))}
            </div>
          ) : (
            <div className="support-empty">
              <span className="support-empty-icon"><TicketCheck size={24} /></span>
              <strong>{search || filter !== "all" ? "No matching tickets" : isAdmin ? "No support requests yet" : "You have no tickets yet"}</strong>
              <span>{search || filter !== "all"
                ? "Try changing your search or selected status."
                : isAdmin ? "New requests from your users will appear here." : "Submit a request and it will appear here for you to track."}</span>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
