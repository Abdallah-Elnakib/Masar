import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  Check,
  CircleAlert,
  ClipboardList,
  Filter,
  MessageSquareText,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { calculateFormScore, QualityFormsLibrary } from "./QualityEvaluationWorkflows.jsx";
import "./quality-evaluation.css";
import "./chat-evaluation-page.css";

function currentMonth() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function numberLabel(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function scoreColorFor(score) {
  if (score == null) return "neutral";
  if (score >= 90) return "excellent";
  if (score >= 80) return "good";
  if (score >= 70) return "fair";
  return "poor";
}

function ChatQuestionAnswer({ question, value, disabled, onChange }) {
  if (question.type === "single") {
    return <div className="quality-answer-options">{(question.options || []).map((option) => <label className="quality-answer-option" key={option}>
      <input type="radio" name={question.id} checked={value === option} required={question.required !== false} disabled={disabled} onChange={() => onChange(option)} />
      <span>{option}</span>
      {question.scored && <small>{numberLabel(question.optionScores?.[question.options.indexOf(option)] || 0)} pts</small>}
    </label>)}</div>;
  }
  if (question.type === "multi") {
    const selected = Array.isArray(value) ? value : [];
    return <div className="quality-answer-options">{(question.options || []).map((option, index) => <label className="quality-answer-option" key={option}>
      <input type="checkbox" checked={selected.includes(option)} disabled={disabled} onChange={(event) => onChange(event.target.checked ? [...selected, option] : selected.filter((item) => item !== option))} />
      <span>{option}</span>
      {question.scored && <small>{numberLabel(question.optionScores?.[index] || 0)} pts</small>}
    </label>)}</div>;
  }
  if (question.type === "date") {
    return <input className="quality-answer-input" type="date" value={value || ""} required={question.required !== false} disabled={disabled} onChange={(event) => onChange(event.target.value)} />;
  }
  return <textarea className="quality-answer-input quality-answer-text" value={value || ""} maxLength={5000} rows={3} required={question.required !== false} disabled={disabled} onChange={(event) => onChange(event.target.value)} placeholder="Type the answer" />;
}

function ChatEvaluationCard({ employee, saving, message, canEvaluate, canStart, onStart }) {
  const score = employee.chatQualityScore == null ? null : Number(employee.chatQualityScore);
  const chatCount = Number(employee.chatEvaluationsCount) || 0;
  const chatTarget = Math.max(0, Number(employee.teamChatEvaluationTarget) || 0);
  const scoreColor = scoreColorFor(score);
  const initials = String(employee.fullName || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—";
  return <article className="evaluation-card chat-evaluation-employee-card">
    <header className="card-header">
      <div className="employee-info">
        <div className="employee-avatar" aria-hidden="true"><span>{initials}</span></div>
        <div className="employee-details">
          <h3 title={employee.fullName}>{employee.fullName}</h3>
          <div className="employee-meta">
            <span className={`role-badge ${(employee.employeeType || "").toLowerCase()}`}>{employee.employeeType || "Agent"}</span>
            <span className="hire-date"><CalendarDays size={12} /> Joined {dateLabel(employee.hireDate)}</span>
          </div>
        </div>
      </div>
      <div className="card-actions">
        <span className={`quality-score-status ${scoreColor}`}>{score === null ? "Not rated" : score >= 90 ? "Excellent" : score >= 80 ? "On track" : score >= 70 ? "Needs focus" : "At risk"}</span>
      </div>
    </header>

    <section className="card-identifiers" aria-label="Employee system IDs">
      <div className="identifier-item"><span className="identifier-label">AWFAR ID</span><span className="identifier-value">{employee.awfarCode || "—"}</span></div>
      <div className="identifier-item"><span className="identifier-label">3CX EXTENSION</span><span className="identifier-value">{employee.code3cx || "—"}</span></div>
    </section>

    <section className="card-metrics" aria-label="Monthly chat evaluation performance">
      <div className="metric-card calls-metric-card">
        <div className="metric-header">
          <span className="metric-icon calls-icon"><MessageSquareText size={16} /></span>
          <span className="metric-label">Evaluated chats</span>
        </div>
        <div className="metric-value"><strong>{numberLabel(chatCount)}{chatTarget > 0 ? ` / ${numberLabel(chatTarget)}` : ""}</strong><span className="metric-target">{chatTarget > 0 ? "of team target this month" : "No team target configured"}</span></div>
        {chatTarget > 0 && <div
          className="chat-evaluation-employee-progress"
          role="progressbar"
          aria-label={`${chatCount} of ${chatTarget} team chat evaluations this month`}
          aria-valuenow={Math.min(chatCount, chatTarget)}
          aria-valuemin={0}
          aria-valuemax={chatTarget}
        ><span style={{ width: `${Math.min(100, (chatCount / chatTarget) * 100)}%` }} /></div>}
        <div className="metric-details">
          <div className="detail-item"><span>Last evaluation</span><strong>{dateLabel(employee.lastChatEvaluationAt)}</strong></div>
        </div>
      </div>

      <div className="metric-card quality-metric-card">
        <div className="metric-header">
          <span className={`metric-icon quality-icon ${scoreColor}`}><ShieldCheck size={16} /></span>
          <span className="metric-label">Quality score</span>
        </div>
        <div className="metric-value"><strong className={scoreColor}>{score === null ? "—" : `${numberLabel(score)}%`}</strong><span className="metric-target">average</span></div>
        <div className="metric-details">
          <div className="detail-item"><span>Evaluations scored</span><strong>{numberLabel(employee.chatEvaluationsScoredCount)}</strong></div>
        </div>
      </div>
    </section>

    <footer className="card-footer">
      <div className="footer-status" role={message ? "status" : undefined}>
        {message && <span className="status-message">{message}</span>}
        {!message && employee.lastChatEvaluationAt && <span className="last-saved"><Check size={12} /> Last evaluated {new Date(employee.lastChatEvaluationAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      {canEvaluate && <div className="footer-actions">
        <button type="button" className="action-button primary-button" onClick={() => onStart(employee)} disabled={!canStart || saving} title={!canStart ? "No Chat Evaluation quota is currently available." : undefined}>
          {saving ? <RefreshCw size={14} className="spinner" /> : <MessageSquareText size={15} />}
          {saving ? "Saving..." : "Start evaluation"}
        </button>
      </div>}
    </footer>
  </article>;
}

export default function ChatEvaluationPage({ user, canEvaluate }) {
  const [data, setData] = useState(null);
  const [chatReference, setChatReference] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerContact, setCustomerContact] = useState("");
  const [chatDate, setChatDate] = useState("");
  const [campaign, setCampaign] = useState("");
  const [feedback, setFeedback] = useState("");
  const [answers, setAnswers] = useState({});
  const [activeEmployee, setActiveEmployee] = useState(null);
  const [screen, setScreen] = useState("dashboard");
  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [evaluationFilter, setEvaluationFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showForms, setShowForms] = useState(false);
  const [savingEmployee, setSavingEmployee] = useState("");
  const [saveMessages, setSaveMessages] = useState({});
  const [month, setMonth] = useState(currentMonth);
  const searchRef = useRef(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.chatEvaluation.load({ month });
      if (!result.ok) {
        setError(result.message || "Chat Evaluation could not be loaded.");
        return;
      }
      setData(result);
      setSaveMessages({});
    } catch (loadError) {
      setError(loadError.message || "Chat Evaluation could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { void loadData(); }, [loadData]);

  useEffect(() => {
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const timer = window.setTimeout(() => {
      setChatDate("");
      if (month !== currentMonth()) setMonth(currentMonth());
      else void loadData();
    }, midnight.getTime() - now.getTime() + 1000);
    return () => window.clearTimeout(timer);
  }, [data?.date, loadData, month]);

  const employees = data?.employees || [];
  const teams = data?.teams || [];
  const forms = data?.forms || [];
  const totalEvaluated = teams.reduce((sum, team) => sum + (Number(team.evaluatedCount) || 0), 0);
  const totalTarget = teams.reduce((sum, team) => sum + (Number(team.monthlyTarget) || 0), 0);
  const scoredEmployees = employees.filter((employee) => employee.chatQualityScore != null);
  const scoredEvaluations = scoredEmployees.reduce((sum, employee) => sum + (Number(employee.chatEvaluationsScoredCount) || 0), 0);
  const averageQuality = scoredEvaluations
    ? scoredEmployees.reduce((sum, employee) => sum + (Number(employee.chatQualityScore) || 0) * (Number(employee.chatEvaluationsScoredCount) || 0), 0) / scoredEvaluations
    : null;
  const evaluationCompletion = totalTarget > 0 ? Math.min((totalEvaluated / totalTarget) * 100, 100) : 0;
  const hasActiveFilters = Boolean(query.trim()) || teamFilter !== "all" || typeFilter !== "all" || evaluationFilter !== "all";
  const availableTeams = useMemo(() => {
    const teamIds = new Set(employees.map((employee) => employee.teamId));
    return teams.filter((team) => teamIds.has(team.id));
  }, [employees, teams]);

  const filteredEmployees = useMemo(() => employees.filter((employee) => {
    if (teamFilter !== "all" && employee.teamId !== teamFilter) return false;
    if (typeFilter !== "all" && employee.employeeType !== typeFilter) return false;
    const count = Number(employee.chatEvaluationsCount) || 0;
    const score = employee.chatQualityScore == null ? null : Number(employee.chatQualityScore);
    if (evaluationFilter === "pending" && count > 0) return false;
    if (evaluationFilter === "complete" && count === 0) return false;
    if (evaluationFilter === "unrated" && score !== null) return false;
    if (evaluationFilter === "at-risk" && (score === null || score >= 70)) return false;
    const needle = query.trim().toLocaleLowerCase();
    if (needle && ![employee.fullName, employee.teamName, employee.email, employee.awfarCode, employee.code3cx]
      .some((value) => String(value || "").toLocaleLowerCase().includes(needle))) return false;
    return true;
  }), [employees, query, teamFilter, typeFilter, evaluationFilter]);

  const groupedEmployees = useMemo(() => {
    const groups = new Map();
    for (const employee of filteredEmployees) {
      if (!groups.has(employee.teamId)) {
        groups.set(employee.teamId, {
          id: employee.teamId,
          name: employee.teamName,
          employees: [],
          team: teams.find((item) => item.id === employee.teamId),
        });
      }
      groups.get(employee.teamId).employees.push(employee);
    }
    return [...groups.values()];
  }, [filteredEmployees, teams]);

  const activeTeam = activeEmployee
    ? teams.find((team) => team.id === activeEmployee.teamId)
    : null;
  const form = useMemo(() => activeEmployee
    ? forms.find((item) => item.teamIds.includes(activeEmployee.teamId)) || null
    : null, [activeEmployee, forms]);
  const score = form ? calculateFormScore(form, answers) : { score: null };
  const answersComplete = Boolean(form) && form.questions.every((question) => {
    if (question.required === false) return true;
    const answer = answers[question.id];
    return question.type === "multi"
      ? Array.isArray(answer) && answer.length > 0
      : typeof answer === "string" && answer.trim().length > 0;
  });
  const quotaAllowsEvaluation = user?.role === "Admin"
    || !data?.quota
    || (!data.quota.isDayOff && data.quota.availableToday > 0);
  const canSubmit = Boolean(canEvaluate && activeEmployee && form && chatReference.trim() && chatDate && feedback.trim()
    && answersComplete && score.score !== null && !saving && quotaAllowsEvaluation);

  function clearFilters() {
    setQuery("");
    setTeamFilter("all");
    setTypeFilter("all");
    setEvaluationFilter("all");
  }

  function startEvaluation(employee) {
    setActiveEmployee(employee);
    setChatReference("");
    setCustomerName("");
    setCustomerContact("");
    setChatDate(data?.date || "");
    setCampaign("");
    setFeedback("");
    setAnswers({});
    setError("");
    setNotice("");
    setScreen("evaluation");
  }

  function backToEmployees() {
    setScreen("dashboard");
    setActiveEmployee(null);
    setError("");
    setNotice("");
  }

  async function refreshEvaluations() {
    setError("");
    try {
      const cacheResult = await window.qaDesk.pageCache.refreshPage();
      if (!cacheResult?.ok) {
        setError(cacheResult?.message || "Evaluation cache could not be refreshed.");
        return;
      }
      await loadData();
    } catch (refreshError) {
      console.error("Could not refresh chat evaluations:", refreshError);
      setError("Chat evaluation data could not be refreshed. Try again.");
    }
  }

  async function saveEvaluation(event) {
    event.preventDefault();
    if (!canSubmit || !activeEmployee) return;
    setSaving(true);
    setError("");
    setNotice("");
    setSavingEmployee(activeEmployee.id);
    try {
      const result = await window.qaDesk.chatEvaluation.save({
        teamId: activeEmployee.teamId,
        employeeId: activeEmployee.id,
        chatReference,
        customerName,
        customerContact,
        chatDate,
        campaign,
        feedback,
        answers,
      });
      if (!result.ok) {
        setError(result.message || "Chat evaluation could not be saved.");
        setSaveMessages((current) => ({ ...current, [activeEmployee.id]: result.message || "Could not save evaluation." }));
        return;
      }
      setChatReference("");
      setCustomerName("");
      setCustomerContact("");
      setChatDate(data?.date || "");
      setCampaign("");
      setFeedback("");
      setAnswers({});
      setNotice("Chat evaluation saved.");
      setSaveMessages((current) => ({ ...current, [activeEmployee.id]: "Chat evaluation saved" }));
      await loadData();
    } catch (saveError) {
      setError(saveError.message || "Chat evaluation could not be saved.");
    } finally {
      setSaving(false);
      setSavingEmployee("");
    }
  }

  if (showForms) {
    return <QualityFormsLibrary
      evaluationType="chat"
      canManageForms={user?.role === "Admin"}
      onBack={() => { setShowForms(false); void loadData(); }}
    />;
  }

  if (loading && !data) return <div className="quality-workspace">
    <div className="loading-state"><RefreshCw size={32} className="spinner" /><p>Loading Chat Evaluations...</p></div>
  </div>;

  if (screen === "evaluation" && activeEmployee) {
    return <div className="quality-runner chat-evaluation-runner">
      <div className="quality-workflow-topline"><button className="quality-workflow-back" type="button" onClick={backToEmployees}><ArrowLeft size={16} /> Back to employees</button><span className="quality-eyebrow">CHAT EVALUATION FORM</span></div>
      <header className="quality-runner-heading">
        <span className="quality-workflow-title-icon"><MessageSquareText size={21} /></span>
        <div>
          <h2>{activeEmployee.fullName}</h2>
          <p>{activeEmployee.teamName} · {activeEmployee.employeeType} · {monthLabel(data?.month || month)}</p>
          <div className="quality-queue-identifiers"><span><b>AWFAR</b> {activeEmployee.awfarCode || "Not assigned"}</span><span><b>3CX</b> {activeEmployee.code3cx || "Not assigned"}</span></div>
        </div>
      </header>
      {error && <div className="quality-workflow-error" role="alert"><CircleAlert size={16} />{error}</div>}
      {notice && <div className="chat-evaluation-notice" role="status"><BadgeCheck size={16} />{notice}</div>}
      {data?.quota?.isDayOff && <div className="chat-evaluation-form-warning"><CalendarDays size={16} />Today is a scheduled day off. Chat evaluations are unavailable.</div>}
      {!form
        ? <div className="quality-empty-state"><span className="quality-empty-icon"><ClipboardList size={24} /></span><h3>No form assigned</h3><p>No Chat Evaluation form is assigned to {activeEmployee.teamName}. Ask an administrator to configure one.</p><button className="quality-workflow-back" type="button" onClick={backToEmployees}>Back to employees</button></div>
        : <form className="chat-evaluation-form" onSubmit={saveEvaluation}>
          <section className="quality-runner-section">
            <div className="quality-assigned-form"><span>Assigned Chat Evaluation form</span><strong>{form.name}</strong><small>For {activeEmployee.teamName} · Monthly team target {numberLabel(activeTeam?.monthlyTarget)} chats</small></div>
            <div className="chat-evaluation-details-grid">
              <label className="quality-workflow-field"><span>Chat reference or ID</span><input className="quality-answer-input" value={chatReference} maxLength={200} required disabled={!canEvaluate} onChange={(event) => setChatReference(event.target.value)} placeholder="Enter the chat ID or reference" /></label>
              <label className="quality-workflow-field"><span>Chat date</span><input className="quality-answer-input" type="date" value={chatDate || data.date} required disabled={!canEvaluate} onChange={(event) => setChatDate(event.target.value)} /></label>
              <label className="quality-workflow-field"><span>Customer name</span><input className="quality-answer-input" value={customerName} maxLength={160} disabled={!canEvaluate} onChange={(event) => setCustomerName(event.target.value)} /></label>
              <label className="quality-workflow-field"><span>Customer contact or username</span><input className="quality-answer-input" value={customerContact} maxLength={120} disabled={!canEvaluate} onChange={(event) => setCustomerContact(event.target.value)} /></label>
              <label className="quality-workflow-field"><span>Campaign</span><input className="quality-answer-input" value={campaign} maxLength={160} disabled={!canEvaluate} onChange={(event) => setCampaign(event.target.value)} /></label>
            </div>
          </section>

          <section className="quality-runner-section">
            <header className="quality-runner-section-heading"><div><span className="quality-eyebrow">{form.name}</span><h3>Chat questions</h3></div><span>{form.questions.length} questions</span></header>
            <div className="quality-runner-questions">{form.questions.map((question, index) => <article className="quality-runner-question" key={question.id}>
              <label className="quality-runner-question-title">{index + 1}. {question.label}{question.required !== false && <b> *</b>}</label>
              <ChatQuestionAnswer question={question} value={answers[question.id]} disabled={!canEvaluate} onChange={(value) => setAnswers((current) => ({ ...current, [question.id]: value }))} />
            </article>)}</div>
          </section>

          <section className="quality-runner-section quality-final-section">
            <header className="quality-runner-section-heading"><span className="quality-workflow-title-icon"><BadgeCheck size={19} /></span><div><span className="quality-eyebrow">AUTOMATIC FORM ENDING</span><h3>Feedback &amp; score</h3><p>Text and date answers are informational only.</p></div></header>
            <label className="quality-workflow-field"><span>Chat feedback</span><textarea className="quality-answer-input quality-answer-text" value={feedback} maxLength={10000} rows={4} required disabled={!canEvaluate} onChange={(event) => setFeedback(event.target.value)} placeholder="Write clear, constructive feedback for this chat" /></label>
            <div className="quality-calculated-score"><span>Calculated quality score</span><strong>{score.score === null ? "No scored choices configured" : `${numberLabel(score.score)} / 100`}</strong><small>{score.score === null ? "Ask an administrator to configure scoring for this form." : "Calculated automatically from the scored answers."}</small></div>
          </section>

          <footer className="quality-workflow-actions">
            {!canEvaluate && <span className="chat-evaluation-readonly">This account can view Chat Evaluation but cannot submit evaluations.</span>}
            <button className="quality-workflow-cancel" type="button" onClick={backToEmployees}>Cancel</button>
            {canEvaluate && <button className="quality-workflow-save" type="submit" disabled={!canSubmit}><Save size={16} />{saving ? "Saving..." : "Save evaluation"}</button>}
          </footer>
        </form>}
    </div>;
  }

  const targetCompletionLabel = totalTarget ? `${Math.round(evaluationCompletion)}%` : "No target";
  return <div className="quality-workspace chat-evaluation-workspace">
    <div className="workspace-header">
      <div className="quality-hero-copy">
        <span className="quality-hero-kicker"><Sparkles size={14} /> QUALITY OPERATIONS <span>·</span> MONTHLY OVERVIEW</span>
        <h1>Chat Evaluation</h1>
        <p>Track chat evaluation coverage, quality outcomes, and employee progress in one place.</p>
      </div>
      <div className="header-actions">
        <div className="quality-period-control">
          <CalendarDays size={17} />
          <span><small>REPORTING PERIOD</small><span>{monthLabel(data?.month || month)}</span></span>
        </div>
        {user?.role === "Admin" && <button className="action-btn quality-forms-button" type="button" onClick={() => setShowForms(true)}><ClipboardList size={18} /> Form library</button>}
        <button className="action-btn icon-only quality-refresh-button" type="button" onClick={() => void refreshEvaluations()} disabled={loading} aria-label="Refresh evaluations" title="Refresh evaluations"><RefreshCw size={18} className={loading ? "spinner" : ""} /></button>
      </div>
    </div>

    <div className="stats-grid quality-stats-grid">
      <article className="stat-card"><span className="stat-icon users"><Users size={24} /></span><div className="stat-content"><span className="stat-label">Active team members</span><strong className="stat-value">{employees.length}</strong><span className="stat-sub">{availableTeams.length} active teams</span></div></article>
      <article className="stat-card"><span className="stat-icon calls"><MessageSquareText size={23} /></span><div className="stat-content"><span className="stat-label">Chats evaluated</span><strong className="stat-value">{numberLabel(totalEvaluated)}</strong><span className="stat-sub">{numberLabel(Math.max(totalTarget - totalEvaluated, 0))} chats remaining of {numberLabel(totalTarget)}</span><div className="quality-stat-progress" role="progressbar" aria-label="Monthly chat evaluation target completion" aria-valuenow={Math.round(evaluationCompletion)} aria-valuemin={0} aria-valuemax={100}><div className="quality-stat-progress-track"><span style={{ width: `${evaluationCompletion}%` }} /></div><strong>{targetCompletionLabel}</strong></div></div></article>
      <article className="stat-card"><span className="stat-icon quality"><ShieldCheck size={24} /></span><div className="stat-content"><span className="stat-label">Average Quality</span><strong className="stat-value">{averageQuality === null ? "—" : `${numberLabel(averageQuality)}%`}</strong><span className="stat-sub">{numberLabel(scoredEvaluations)} scored evaluations</span></div></article>
      <article className="stat-card"><span className="stat-icon sales"><Activity size={23} /></span><div className="stat-content"><span className="stat-label">Monthly team target</span><strong className="stat-value">{numberLabel(totalTarget)}</strong><span className="stat-sub">{teams.filter((team) => team.monthlyTarget > 0 && team.evaluatedCount >= team.monthlyTarget).length} of {teams.length} team targets met</span></div></article>
    </div>

    <div className="content-section">
      <div className="section-header"><div className="section-title"><h2>Employee Evaluations</h2><span className="period-badge"><CalendarDays size={14} />{monthLabel(data?.month || month)} · {filteredEmployees.length} shown</span></div></div>
      {error && <div className="error-banner"><CircleAlert size={20} /><span>{error}</span><button type="button" onClick={() => setError("")} aria-label="Dismiss error"><X size={18} /></button></div>}
      {notice && <div className="chat-evaluation-notice" role="status"><BadgeCheck size={16} />{notice}</div>}

      <div className="filter-bar">
        <div className="search-wrapper"><Search size={18} /><input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search employees, codes or teams" placeholder="Search employees, codes or teams..." />{query && <button className="quality-search-clear" type="button" onClick={() => setQuery("")} aria-label="Clear search"><X size={15} /></button>}</div>
        <div className="filter-group"><label className="filter-label"><Filter size={14} />Team</label><select aria-label="Filter by team" value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}><option value="all">All teams</option>{availableTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></div>
        <div className="filter-group"><label className="filter-label"><Filter size={14} />Type</label><select aria-label="Filter by employee type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}><option value="all">All types</option><option value="Agent">Agent</option><option value="Senior">Senior</option></select></div>
        <div className="filter-group evaluation-status-filter"><label className="filter-label"><BadgeCheck size={14} />Evaluation status</label><select aria-label="Filter by evaluation status" value={evaluationFilter} onChange={(event) => setEvaluationFilter(event.target.value)}><option value="all">All statuses</option><option value="pending">Not yet evaluated</option><option value="complete">Evaluated</option><option value="unrated">Not yet scored</option><option value="at-risk">At-risk quality score</option></select></div>
      </div>

      <div className="results-info"><span>Showing <strong>{filteredEmployees.length}</strong> of {employees.length} employees</span>{hasActiveFilters && <button type="button" className="quality-clear-filters" onClick={clearFilters}><X size={14} />Clear filters</button>}</div>

      {loading ? <div className="loading-state"><RefreshCw size={32} className="spinner" /><p>Loading chat evaluations...</p></div>
        : employees.length === 0 ? <div className="empty-state"><div className="empty-icon"><Users size={48} /></div><h3>No employees to evaluate</h3><p>Add employees to a team to see chat evaluation cards here.</p></div>
          : filteredEmployees.length === 0 ? <div className="empty-state"><div className="empty-icon"><Search size={48} /></div><h3>No matching employees</h3><p>Try adjusting your filters or search terms.</p></div>
            : <div className="team-grid">{groupedEmployees.map((group) => {
              const team = group.team || {};
              const teamEvaluated = Number(team.evaluatedCount) || 0;
              const teamTarget = Number(team.monthlyTarget) || 0;
              const progress = teamTarget > 0 ? Math.min((teamEvaluated / teamTarget) * 100, 100) : 0;
              return <section className="team-section" key={group.id || group.name}>
                <div className="team-header">
                  <div className="team-info"><div className="team-icon"><Users size={20} /></div><div><h3>{group.name}</h3><span>{group.employees.length} {group.employees.length === 1 ? "employee" : "employees"}</span></div></div>
                  <div className="team-stats"><div className="team-progress" role="progressbar" aria-label={`${group.name} monthly chat target completion`} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><div className="team-progress-copy"><span><Activity size={14} />{numberLabel(teamEvaluated)} / {numberLabel(teamTarget)} chats</span><strong>{teamTarget ? `${Math.round(progress)}%` : "No target"}</strong></div><div className="team-progress-track"><span style={{ width: `${progress}%` }} /></div></div></div>
                </div>
                <div className="cards-grid">{group.employees.map((employee) => <ChatEvaluationCard
                  key={employee.id}
                  employee={employee}
                  saving={savingEmployee === employee.id}
                  message={saveMessages[employee.id]}
                  canEvaluate={canEvaluate}
                  canStart={quotaAllowsEvaluation}
                  onStart={startEvaluation}
                />)}</div>
              </section>;
            })}</div>}
    </div>
  </div>;
}
