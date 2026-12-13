import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  Clock3,
  FileText,
  Mail,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldAlert,
  Target,
  Users,
} from "lucide-react";
import "./team-leader-page.css";

const sections = [
  { id: "performance", label: "Performance", icon: Activity },
  { id: "coaching", label: "Coaching", icon: MessageSquareText },
  { id: "action-plans", label: "Action plans", icon: Target },
];

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function getMonths() {
  const months = [];
  const today = new Date();
  for (let offset = 0; offset < 18; offset += 1) {
    const date = new Date(today.getFullYear(), today.getMonth() - offset, 1);
    months.push({
      value: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      label: date.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    });
  }
  return months;
}

function formatNumber(value) {
  return (Number(value) || 0).toLocaleString("en-US", { maximumFractionDigits: 1 });
}

function getPercentage(value, total) {
  const amount = Math.max(0, Number(value) || 0);
  const denominator = Math.max(0, Number(total) || 0);
  return denominator ? Math.min(100, amount / denominator * 100) : 0;
}

function formatDuration(value) {
  const seconds = Math.max(0, Math.round(Number(value) || 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainder = seconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function TeamLeaderPage() {
  const [month, setMonth] = useState(currentMonth);
  const [leaders, setLeaders] = useState([]);
  const [selectedKey, setSelectedKey] = useState("");
  const [section, setSection] = useState("performance");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [coachingHistory, setCoachingHistory] = useState([]);
  const [actionPlanHistory, setActionPlanHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [coachingDraft, setCoachingDraft] = useState({ coaching: "", nextSteps: "", comment: "" });
  const [actionDraft, setActionDraft] = useState({ title: "", plan: "", comment: "" });
  const [reportComment, setReportComment] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null);

  const leader = useMemo(
    () => leaders.find((item) => item.key === selectedKey) || null,
    [leaders, selectedKey],
  );
  const months = useMemo(() => getMonths(), []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError("");
    window.qaDesk.teamLeader.summary({ month }).then((result) => {
      if (!active) return;
      if (!result?.ok) {
        setLoadError(result?.message || "Team Leader performance data could not be loaded.");
        setLeaders([]);
        return;
      }
      const availableLeaders = Array.isArray(result.leaders) ? result.leaders : [];
      setLeaders(availableLeaders);
      setSelectedKey((current) => availableLeaders.some((item) => item.key === current)
        ? current
        : availableLeaders[0]?.key || "");
    }).catch((error) => {
      if (active) setLoadError(error?.message || "Team Leader performance data could not be loaded.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [month, refreshKey]);

  useEffect(() => {
    if (!selectedKey) {
      setCoachingHistory([]);
      setActionPlanHistory([]);
      setHistoryError("");
      return undefined;
    }
    let active = true;
    setHistoryLoading(true);
    setHistoryError("");
    Promise.all([
      window.qaDesk.teamLeader.coachingList({ leaderKey: selectedKey }),
      window.qaDesk.teamLeader.actionPlansList({ leaderKey: selectedKey }),
    ]).then(([coaching, plans]) => {
      if (!active) return;
      if (!coaching?.ok || !plans?.ok) {
        setHistoryError(coaching?.message || plans?.message || "Team Leader history could not be loaded.");
        return;
      }
      setCoachingHistory(coaching.reports || []);
      setActionPlanHistory(plans.plans || []);
    }).catch((error) => {
      if (active) setHistoryError(error?.message || "Team Leader history could not be loaded.");
    }).finally(() => {
      if (active) setHistoryLoading(false);
    });
    return () => { active = false; };
  }, [selectedKey, refreshKey]);

  async function sendMetrics(event, zone) {
    event.preventDefault();
    if (!leader) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await window.qaDesk.teamLeader.sendMetrics({
        leaderKey: selectedKey,
        month,
        zone,
        comment: reportComment,
      });
      setNotice({ type: result?.ok ? "success" : "error", text: result?.message || "The performance report could not be sent." });
      if (result?.ok) setReportComment("");
    } catch (error) {
      setNotice({ type: "error", text: error?.message || "The performance report could not be sent." });
    } finally {
      setSaving(false);
    }
  }

  async function saveCoaching(event) {
    event.preventDefault();
    if (!leader) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await window.qaDesk.teamLeader.coachingSave({
        leaderKey: selectedKey,
        ...coachingDraft,
      });
      setNotice({ type: result?.emailSent ? "success" : result?.ok ? "warning" : "error", text: result?.message || "Coaching could not be saved." });
      if (result?.ok) {
        setCoachingDraft({ coaching: "", nextSteps: "", comment: "" });
        setRefreshKey((key) => key + 1);
      }
    } catch (error) {
      setNotice({ type: "error", text: error?.message || "Coaching could not be saved." });
    } finally {
      setSaving(false);
    }
  }

  async function saveActionPlan(event) {
    event.preventDefault();
    if (!leader) return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await window.qaDesk.teamLeader.actionPlanSave({
        leaderKey: selectedKey,
        ...actionDraft,
      });
      setNotice({ type: result?.emailSent ? "success" : result?.ok ? "warning" : "error", text: result?.message || "Action plan could not be saved." });
      if (result?.ok) {
        setActionDraft({ title: "", plan: "", comment: "" });
        setRefreshKey((key) => key + 1);
      }
    } catch (error) {
      setNotice({ type: "error", text: error?.message || "Action plan could not be saved." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="team-leader-page">
      <header className="tl-hero">
        <div className="tl-hero-copy">
          <span className="tl-eyebrow"><Users size={14} /> LEADERSHIP WORKSPACE</span>
          <h2>Team Leader performance</h2>
          <p>Monthly team results, structured coaching and clear follow-through in one place.</p>
        </div>
        <div className="tl-hero-icon" aria-hidden="true"><Activity size={34} /></div>
      </header>

      <div className="tl-toolbar">
        <label className="tl-select-wrap">
          <span>Team Leader</span>
          <span className="tl-select-control"><Users size={15} />
            <select value={selectedKey} onChange={(event) => { setSelectedKey(event.target.value); setNotice(null); }} disabled={loading || !leaders.length}>
              {!leaders.length && <option value="">No Team Leaders available</option>}
              {leaders.map((item) => <option value={item.key} key={item.key}>{item.name}{item.email ? ` · ${item.email}` : ""}{item.isActive === false ? " · Inactive" : ""}</option>)}
            </select>
            <ChevronDown size={15} />
          </span>
        </label>
        <label className="tl-select-wrap tl-month-select">
          <span>Reporting month</span>
          <span className="tl-select-control"><CalendarDays size={15} />
            <select value={month} onChange={(event) => setMonth(event.target.value)}>
              {months.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
            </select>
            <ChevronDown size={15} />
          </span>
        </label>
        <button type="button" className="tl-icon-button" onClick={() => setRefreshKey((key) => key + 1)} disabled={loading} aria-label="Refresh Team Leader data" title="Refresh data">
          <RefreshCw size={16} className={loading ? "tl-spin" : ""} />
        </button>
      </div>

      {notice && <div className={`tl-notice tl-notice-${notice.type}`} role={notice.type === "error" ? "alert" : "status"}>
        {notice.type === "success" ? <CheckCircle2 size={17} /> : <ShieldAlert size={17} />}
        <span>{notice.text}</span>
      </div>}
      {loadError && <div className="tl-state tl-state-error" role="alert">{loadError}<button type="button" onClick={() => setRefreshKey((key) => key + 1)}>Try again</button></div>}
      {loading && <div className="tl-state"><RefreshCw size={18} className="tl-spin" /> Loading monthly Team Leader data…</div>}
      {!loading && !loadError && leaders.length === 0 && <div className="tl-state"><Users size={20} /> No Team Leader accounts or assigned leaders were found.</div>}

      {!loading && !loadError && leader && <>
        <div className="tl-leader-summary">
          <div className="tl-leader-identity">
            <div className="tl-avatar">{leader.name.split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase()}</div>
            <div className="tl-leader-copy">
              <span className="tl-leader-role">TEAM LEADER</span>
              <h3>{leader.name}<span className={`tl-account-status ${leader.isActive === false ? "is-inactive" : ""}`}><i />{leader.isActive === false ? "Inactive" : "Active"}</span></h3>
              <span className="tl-leader-email">{leader.email || "No email address configured"}</span>
            </div>
          </div>
          <div className="tl-report-month"><CalendarDays size={15} /> {months.find((item) => item.value === month)?.label || month}</div>
        </div>

        <div className="tl-stat-grid">
          <StatCard icon={Users} label="Teams managed" value={leader.teams.length} tone="blue" />
          <StatCard icon={Target} label="Combined sales" value={formatNumber(leader.totalSales)} tone="green" />
          <StatCard icon={Clock3} label="Avg. talk time / active employee" value={formatDuration(leader.averageTalkingTimeSeconds)} tone="violet" />
          <StatCard icon={Activity} label="Active employees" value={leader.employeeCount} tone="amber" />
        </div>
        <div className="tl-zone-summary" aria-label="Sales zones">
          <div className="tl-zone-summary-head">
            <span className="tl-zone-title">Sales-zone distribution</span>
            <span className="tl-zone-total">{leader.employeeCount} employees</span>
          </div>
          <div className="tl-zone-track" role="img" aria-label={`Sales zones: ${leader.zoneCounts.red} red, ${leader.zoneCounts.yellow} yellow, ${leader.zoneCounts.green} green`}>
            <span className="zone-red" style={{ width: `${getPercentage(leader.zoneCounts.red, leader.employeeCount)}%` }} />
            <span className="zone-yellow" style={{ width: `${getPercentage(leader.zoneCounts.yellow, leader.employeeCount)}%` }} />
            <span className="zone-green" style={{ width: `${getPercentage(leader.zoneCounts.green, leader.employeeCount)}%` }} />
          </div>
          <div className="tl-zone-legend">
            <span className="tl-zone-pill zone-red"><i /> Red <strong>{leader.zoneCounts.red}</strong></span>
            <span className="tl-zone-pill zone-yellow"><i /> Yellow <strong>{leader.zoneCounts.yellow}</strong></span>
            <span className="tl-zone-pill zone-green"><i /> Green <strong>{leader.zoneCounts.green}</strong></span>
          </div>
        </div>

        <nav className="tl-tabs" role="tablist" aria-label="Team Leader sections">
          {sections.map(({ id, label, icon: Icon }) => <button type="button" role="tab" aria-selected={section === id} key={id} className={section === id ? "is-active" : ""} onClick={() => { setSection(id); setNotice(null); }}>
            <Icon size={16} /> {label}
          </button>)}
        </nav>

        {section === "performance" && <PerformanceSection leader={leader} onSendMetrics={sendMetrics} reportComment={reportComment} setReportComment={setReportComment} saving={saving} />}
        {section === "coaching" && <CoachingSection leader={leader} history={coachingHistory} loading={historyLoading} error={historyError} draft={coachingDraft} setDraft={setCoachingDraft} onSubmit={saveCoaching} saving={saving} />}
        {section === "action-plans" && <ActionPlanSection leader={leader} history={actionPlanHistory} loading={historyLoading} error={historyError} draft={actionDraft} setDraft={setActionDraft} onSubmit={saveActionPlan} saving={saving} />}
      </>}
    </section>
  );
}

function StatCard({ icon: Icon, label, value, tone }) {
  return <article className={`tl-stat-card tl-stat-${tone}`}>
    <span className="tl-stat-icon"><Icon size={17} /></span>
    <div><span>{label}</span><strong>{value}</strong></div>
  </article>;
}

function PerformanceSection({ leader, onSendMetrics, reportComment, setReportComment, saving }) {
  const [zoneFilter, setZoneFilter] = useState("all");
  const zoneOptions = [
    { id: "all", label: "All zones", count: leader.employeeCount },
    { id: "red", label: "Red", count: leader.zoneCounts.red },
    { id: "yellow", label: "Yellow", count: leader.zoneCounts.yellow },
    { id: "green", label: "Green", count: leader.zoneCounts.green },
  ];
  const filteredTeams = leader.teams
    .map((team) => ({
      ...team,
      visibleEmployees: zoneFilter === "all"
        ? team.employees
        : team.employees.filter((employee) => employee.salesZone === zoneFilter),
    }))
    .filter((team) => zoneFilter === "all" || team.visibleEmployees.length > 0);
  const visibleEmployeeCount = zoneOptions.find((option) => option.id === zoneFilter)?.count || 0;

  return <>
    <form className="tl-report-form" onSubmit={(event) => onSendMetrics(event, zoneFilter)}>
      <div className="tl-section-heading">
        <div><h3>Team performance</h3><p>Monthly results and employee-level details by team.</p></div>
        <span className="tl-report-count">{filteredTeams.length} {filteredTeams.length === 1 ? "team" : "teams"}</span>
      </div>
      <div className="tl-zone-filter" role="group" aria-label="Filter employees by sales zone">
        <span className="tl-zone-filter-label">Filter by zone</span>
        <div className="tl-zone-filter-options">
          {zoneOptions.map((option) => <button
            type="button"
            key={option.id}
            className={`tl-zone-filter-button ${option.id === "all" ? "" : `zone-${option.id}`} ${zoneFilter === option.id ? "is-active" : ""}`}
            onClick={() => setZoneFilter(option.id)}
            aria-pressed={zoneFilter === option.id}
          >
            {option.id !== "all" && <i />}
            {option.label}
            <strong>{option.count}</strong>
          </button>)}
        </div>
        <span className="tl-zone-filter-result">Showing {visibleEmployeeCount} of {leader.employeeCount} employees</span>
      </div>
      <div className="tl-report-comment">
        <label htmlFor="tl-report-comment">Comment to include in the email <b>*</b></label>
        <textarea id="tl-report-comment" value={reportComment} onChange={(event) => setReportComment(event.target.value)} minLength={3} maxLength={2000} required placeholder="Add context, recognition, or guidance for this report…" />
        <button type="submit" className="tl-primary-button" disabled={saving || !leader.email || leader.isActive === false || visibleEmployeeCount === 0}>
          <Send size={15} /> {saving ? "Sending…" : "Email performance report"}
        </button>
      </div>
      {!leader.email && <p className="tl-inline-warning">Add a valid email address to the Team Leader account to send reports.</p>}
      {leader.isActive === false && <p className="tl-inline-warning">This Team Leader account is inactive or locked. Email actions are unavailable.</p>}
      {visibleEmployeeCount === 0 && <p className="tl-inline-warning">No employees match this zone in the selected month, so there is no report to send.</p>}
      <div className="tl-teams-list">
        {filteredTeams.map((team) => {
          const salesShare = getPercentage(team.totalSales, leader.totalSales);
          return <article className="tl-team-card" key={team.id}>
          <header className="tl-team-header">
            <div><span className="tl-team-eyebrow">TEAM</span><h4>{team.name}</h4></div>
            <div className="tl-team-sales"><span>Monthly sales</span><strong>{formatNumber(team.totalSales)}</strong></div>
          </header>
          <div className="tl-team-metrics">
            <span><Users size={14} /> {team.employeeCount} active</span>
            <span><Clock3 size={14} /> Avg. {formatDuration(team.averageTalkingTimeSeconds)}</span>
            <span className="zone-red"><i /> {team.zoneCounts.red} Red</span>
            <span className="zone-yellow"><i /> {team.zoneCounts.yellow} Yellow</span>
            <span className="zone-green"><i /> {team.zoneCounts.green} Green</span>
          </div>
          <div className="tl-team-contribution">
            <div><span>Share of leader sales</span><strong>{salesShare.toFixed(1)}%</strong></div>
            <div className="tl-team-progress" role="progressbar" aria-label={`${team.name} share of leader sales`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(salesShare)}>
              <span style={{ width: `${salesShare}%` }} />
            </div>
          </div>
          <div className="tl-table-scroll">
            <table className="tl-employee-table">
              <thead><tr><th>Employee</th><th>Monthly sales</th><th>Sales zone</th><th>Talking time</th></tr></thead>
              <tbody>
                {team.visibleEmployees.map((employee) => <tr key={employee.id}>
                  <td><span className="tl-employee-name">{employee.name}</span><small>{team.name}</small></td>
                  <td>{formatNumber(employee.sales)}</td>
                  <td><span className={`tl-zone-label zone-${employee.salesZone}`}><i /> {employee.salesZone}</span></td>
                  <td className="tl-time-value">{formatDuration(employee.talkingTimeSeconds)}</td>
                </tr>)}
                {!team.visibleEmployees.length && <tr><td className="tl-table-empty" colSpan="4">No employees in this sales zone.</td></tr>}
              </tbody>
            </table>
          </div>
        </article>;
        })}
        {!filteredTeams.length && <div className="tl-filter-empty">No employees are currently in the {zoneFilter} zone.</div>}
      </div>
    </form>
  </>;
}

function CoachingSection({ leader, history, loading, error, draft, setDraft, onSubmit, saving }) {
  return <div className="tl-workspace">
    <form className="tl-panel tl-form-panel" onSubmit={onSubmit}>
      <div className="tl-section-heading"><div><h3>Record coaching</h3><p>Capture the conversation and agreed follow-up.</p></div><MessageSquareText size={19} /></div>
      <p className="tl-recipient"><Mail size={14} /> Email recipient: <strong>{leader.email || "No email configured"}</strong></p>
      <Field label="Coaching discussion" required hint="What was discussed and why?" value={draft.coaching} onChange={(value) => setDraft((current) => ({ ...current, coaching: value }))} maxLength={5000} multiline />
      <Field label="Agreed next steps" hint="Optional follow-up actions" value={draft.nextSteps} onChange={(value) => setDraft((current) => ({ ...current, nextSteps: value }))} maxLength={3000} multiline />
      <Field label="Comment for the email" required hint="This comment is included in the email." value={draft.comment} onChange={(value) => setDraft((current) => ({ ...current, comment: value }))} maxLength={2000} multiline />
      <button className="tl-primary-button tl-full-button" type="submit" disabled={saving || !leader.email || leader.isActive === false}>
        <Send size={15} /> {saving ? "Saving and sending…" : "Save coaching & email"}
      </button>
    </form>
    <HistoryPanel title="Coaching history" icon={FileText} items={history} loading={loading} error={error}>
      {(item) => <article className="tl-history-card" key={String(item._id)}>
        <div className="tl-history-meta"><span><CalendarDays size={13} /> {formatDate(item.createdAt)}</span><span>{item.authorName || "Manager"}</span></div>
        <h4>Coaching discussion</h4><p>{item.coaching}</p>
        {item.nextSteps && <><h5>Agreed next steps</h5><p>{item.nextSteps}</p></>}
        <blockquote>{item.comment}</blockquote>
      </article>}
    </HistoryPanel>
  </div>;
}

function ActionPlanSection({ leader, history, loading, error, draft, setDraft, onSubmit, saving }) {
  return <div className="tl-workspace">
    <form className="tl-panel tl-form-panel" onSubmit={onSubmit}>
      <div className="tl-section-heading"><div><h3>Create action plan</h3><p>Define a clear objective and practical steps.</p></div><Target size={19} /></div>
      <p className="tl-recipient"><Mail size={14} /> Email recipient: <strong>{leader.email || "No email configured"}</strong></p>
      <Field label="Plan objective" required value={draft.title} onChange={(value) => setDraft((current) => ({ ...current, title: value }))} maxLength={160} placeholder="e.g. Improve weekly sales consistency" />
      <Field label="Action plan" required hint="Describe actions, expectations and follow-up." value={draft.plan} onChange={(value) => setDraft((current) => ({ ...current, plan: value }))} maxLength={5000} multiline />
      <Field label="Comment for the email" required hint="This comment is included in the email." value={draft.comment} onChange={(value) => setDraft((current) => ({ ...current, comment: value }))} maxLength={2000} multiline />
      <button className="tl-primary-button tl-full-button" type="submit" disabled={saving || !leader.email || leader.isActive === false}>
        <Send size={15} /> {saving ? "Saving and sending…" : "Save action plan & email"}
      </button>
    </form>
    <HistoryPanel title="Action plan history" icon={Target} items={history} loading={loading} error={error}>
      {(item) => <article className="tl-history-card" key={String(item._id)}>
        <div className="tl-history-meta"><span><CalendarDays size={13} /> {formatDate(item.createdAt)}</span><span>{item.authorName || "Manager"}</span></div>
        <h4>{item.title}</h4><p>{item.plan}</p><blockquote>{item.comment}</blockquote>
      </article>}
    </HistoryPanel>
  </div>;
}

function Field({ label, required, hint, value, onChange, maxLength, multiline, placeholder }) {
  const controlProps = {
    value,
    onChange: (event) => onChange(event.target.value),
    maxLength,
    required,
    placeholder: placeholder || "",
  };
  return <label className="tl-field">
    <span>{label}{required && <b> *</b>}</span>
    {multiline ? <textarea {...controlProps} rows={3} minLength={required ? 3 : undefined} /> : <input {...controlProps} />}
    <small>{hint || `${value.length}/${maxLength} characters`}</small>
  </label>;
}

function HistoryPanel({ title, icon: Icon, items, loading, error, children }) {
  return <section className="tl-panel tl-history-panel">
    <div className="tl-section-heading"><div><h3>{title}</h3><p>Latest records for this Team Leader.</p></div><Icon size={19} /></div>
    {loading && <div className="tl-history-state"><RefreshCw size={15} className="tl-spin" /> Loading history…</div>}
    {!loading && error && <div className="tl-history-state tl-history-error">{error}</div>}
    {!loading && !error && !items.length && <div className="tl-history-state"><FileText size={17} /> No records yet.</div>}
    {!loading && !error && items.length > 0 && <div className="tl-history-list">{items.map(children)}</div>}
  </section>;
}

export default TeamLeaderPage;
