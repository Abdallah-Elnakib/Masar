import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import {
  Activity,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  CalendarDays,
  Check,
  CircleAlert,
  ClipboardList,
  Clock3,
  Headphones,
  Search,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Filter,
  MoreVertical,
  RefreshCw,
  Sparkles,
  X,
  Pencil,
  RotateCcw,
  UserMinus,
  Trash2,
} from "lucide-react";
import { EmployeeCallEvaluationFlow, QualityFormsLibrary } from "./QualityEvaluationWorkflows.jsx";
import { EmployeeEditor, EmploymentDateDialog } from "./EmployeesPage.jsx";
import CallSelectionPage from "./CallSelectionPage.jsx";
import "./quality-evaluation.css";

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
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

function numberLabel(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function getSalesZone(employee, salesValue = employee.sales) {
  if (!employee.salesEnabled || !employee.salesZones || salesValue == null || salesValue === "") return null;
  const sales = Number(salesValue);
  if (!Number.isFinite(sales)) return null;
  const { red, yellow, green } = employee.salesZones;
  if (green?.from != null && sales >= Number(green.from)) return "Green";
  if (yellow?.from != null && yellow?.to != null && sales >= Number(yellow.from) && sales <= Number(yellow.to)) return "Yellow";
  if (red?.from != null && red?.to != null && sales >= Number(red.from) && sales <= Number(red.to)) return "Red";
  return "Below range";
}

function EvaluationCard({ employee, month, saving, message, onSave, onStartEvaluation, canEditSales, canEvaluate, canViewEvaluation, canManageEmployees, user, onEdit, onResign, onRestore, onDelete, openMenuId, setOpenMenuId }) {
  const [draft, setDraft] = useState({ sales: employee.sales ?? "" });
  const menuRef = useRef(null);
  const target = Number(employee.kpiTarget) || 0;
  const weight = Number(employee.kpiWeight) || 0;
  const evaluated = Number(employee.evaluatedCalls) || 0;
  const score = employee.qualityScore == null ? null : Number(employee.qualityScore);
  const salesZone = getSalesZone(employee, draft.sales);
  const progress = target > 0 ? Math.min((evaluated / target) * 100, 100) : 0;
  const initials = String(employee.fullName || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "—";
  const weightedScore = score === null || !weight ? null : (score * weight) / 100;
  const isDirty = String(draft.sales) !== String(employee.sales ?? "");
  const menuOpen = openMenuId === employee.id;

  useEffect(() => {
    function handleClickOutside(event) {
      if (menuRef.current && !menuRef.current.contains(event.target)) {
        setOpenMenuId(null);
      }
    }
    if (menuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [menuOpen, setOpenMenuId]);

  function update(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  const getScoreColor = (score) => {
    if (score == null) return "neutral";
    if (score >= 90) return "excellent";
    if (score >= 80) return "good";
    if (score >= 70) return "fair";
    return "poor";
  };

  const scoreColor = getScoreColor(score);

  return <article className="evaluation-card">
    <header className="card-header">
      <div className="employee-info">
        <div className="employee-avatar" aria-hidden="true">
          <span>{initials}</span>
        </div>
        <div className="employee-details">
          <h3 title={employee.fullName}>{employee.fullName}</h3>
          <div className="employee-meta">
            <span className={`role-badge ${(employee.employeeType || "").toLowerCase()}`}>{employee.employeeType}</span>
            <span className="hire-date"><CalendarDays size={12} /> Joined {dateLabel(employee.hireDate)}</span>
          </div>
        </div>
      </div>
      <div className="card-actions">
        <div className="dropdown-container" ref={menuRef}>
          <button className="icon-button" aria-label={`More options for ${employee.fullName}`} aria-expanded={menuOpen} onClick={() => setOpenMenuId(menuOpen ? null : employee.id)} disabled={canViewEvaluation && !canEvaluate}>
            <MoreVertical size={17} />
          </button>
          {menuOpen && (
            <div className="dropdown-menu">
              <button className="dropdown-item" disabled={!canManageEmployees || (canViewEvaluation && !canEvaluate)} onClick={() => { if (canManageEmployees && !(canViewEvaluation && !canEvaluate)) { setOpenMenuId(null); onEdit(employee); } }}>
                <Pencil size={14} />
                Edit
                {(!canManageEmployees || (canViewEvaluation && !canEvaluate)) && <small>{canViewEvaluation && !canEvaluate ? "View only" : "Manage employees required"}</small>}
              </button>
              {employee.employmentStatus === "Resigned" ? (
                <button className="dropdown-item" disabled={!canManageEmployees || (canViewEvaluation && !canEvaluate)} onClick={() => { if (canManageEmployees && !(canViewEvaluation && !canEvaluate)) { setOpenMenuId(null); onRestore(employee); } }}>
                  <RotateCcw size={14} />
                  Restore
                  {(!canManageEmployees || (canViewEvaluation && !canEvaluate)) && <small>{canViewEvaluation && !canEvaluate ? "View only" : "Manage employees required"}</small>}
                </button>
              ) : (
                <button className="dropdown-item" disabled={!canManageEmployees || (canViewEvaluation && !canEvaluate)} onClick={() => { if (canManageEmployees && !(canViewEvaluation && !canEvaluate)) { setOpenMenuId(null); onResign(employee); } }}>
                  <UserMinus size={14} />
                  Resign
                  {(!canManageEmployees || (canViewEvaluation && !canEvaluate)) && <small>{canViewEvaluation && !canEvaluate ? "View only" : "Manage employees required"}</small>}
                </button>
              )}
              <button className="dropdown-item danger" disabled={!canManageEmployees || (canViewEvaluation && !canEvaluate)} onClick={() => { if (canManageEmployees && !(canViewEvaluation && !canEvaluate)) { setOpenMenuId(null); onDelete(employee); } }}>
                <Trash2 size={14} />
                Delete
                {(!canManageEmployees || (canViewEvaluation && !canEvaluate)) && <small>{canViewEvaluation && !canEvaluate ? "View only" : "Manage employees required"}</small>}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>

    <section className="card-identifiers" aria-label="Employee system IDs">
      <div className="identifier-item">
        <span className="identifier-label">AWFAR ID</span>
        <span className="identifier-value">{employee.awfarCode || "—"}</span>
      </div>
      <div className="identifier-item">
        <span className="identifier-label">3CX EXTENSION</span>
        <span className="identifier-value">{employee.code3cx || "—"}</span>
      </div>
      {salesZone && (
        <span className={`zone-badge ${salesZone.toLowerCase().replaceAll(" ", "-")}`}>
          <Sparkles size={10} />
          <> </>
          <> </>
          {salesZone}
        </span>
      )}
    </section>

    <section className="card-metrics" aria-label="Monthly performance">
      <div className="metric-card calls-metric-card">
        <div className="metric-header">
          <span className="metric-icon calls-icon"><Headphones size={16} /></span>
          <span className="metric-label">Evaluated calls</span>
        </div>
        <div className="metric-value">
          <strong>{numberLabel(evaluated)}</strong>
          <span className="metric-target">of {target ? numberLabel(target) : "no target"}</span>
        </div>
        <div className="metric-progress" aria-label={target ? `${Math.round(progress)}% of call target` : "No call target"}>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <span className="progress-text">{target ? `${Math.round(progress)}%` : "—"}</span>
        </div>
      </div>

      <div className="metric-card quality-metric-card">
        <div className="metric-header">
          <span className={`metric-icon quality-icon ${scoreColor}`}><ShieldCheck size={16} /></span>
          <span className="metric-label">Quality score</span>
          <span className={`quality-score-status ${scoreColor}`}>{score === null ? "Not rated" : score >= 90 ? "Excellent" : score >= 80 ? "On track" : score >= 70 ? "Needs focus" : "At risk"}</span>
        </div>
        <div className="metric-value">
          <strong className={scoreColor}>{score === null ? "—" : `${numberLabel(score)}%`}</strong>
          <span className="metric-target">quality</span>
        </div>
        <div className="metric-details">
          <div className="detail-item">
            <span>Weight</span>
            <strong>{weight ? `${numberLabel(weight)}%` : "—"}</strong>
          </div>
          <div className="detail-item">
            <span>Weighted score</span>
            <strong>{weightedScore === null ? "—" : `${numberLabel(weightedScore)}%`}</strong>
          </div>
        </div>
      </div>
    </section>

    {employee.salesEnabled && (
      <div className="card-fields">
        <div className="field-group">
          <label className="field-label" htmlFor={`monthly-sales-${employee.id}`}>
            <TrendingUp size={14} />
            Monthly sales
            {!canEditSales && <span className="sales-readonly">View only</span>}
          </label>
          <div className="sales-input-wrap">
            <input
              id={`monthly-sales-${employee.id}`}
              type="number"
              min="0"
              step="any"
              value={draft.sales}
              onChange={(event) => update("sales", event.target.value)}
              disabled={!canEditSales}
              placeholder={canEditSales ? "Enter monthly sales" : "No sales recorded"}
              className="field-input"
            />
          </div>
        </div>
      </div>
    )}

    <footer className="card-footer">
      <div className="footer-status" role={message ? "status" : undefined}>
        {message && <span className="status-message">{message}</span>}
        {!message && employee.updatedAt && (
          <span className="last-saved">
            <Check size={12} />
            Saved {new Date(employee.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </span>
        )}
      </div>
      <div className="footer-actions">
        {canEvaluate && (
          <button
            type="button"
            className="action-button primary-button"
            onClick={() => onStartEvaluation(employee)}
            disabled={!target}
          >
            <Headphones size={15} />
            Start evaluation
          </button>
        )}
        {canViewEvaluation && !canEvaluate && employee.qualityScore != null && (
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => onStartEvaluation(employee)}
          >
            <Check size={14} />
            View evaluation
          </button>
        )}
        {canEditSales && employee.salesEnabled && (
          <button
            type="button"
            className="action-button secondary-button"
            onClick={() => onSave(employee, draft)}
            disabled={saving || !isDirty || (draft.sales !== "" && Number(draft.sales) < 0)}
          >
            {saving ? <RefreshCw size={14} className="spinner" /> : <Check size={14} />}
            {saving ? "Saving..." : "Save sales"}
          </button>
        )}
      </div>
    </footer>
  </article>;
}

export default function QualityEvaluationPage({ evaluatorId, canEditSales = true, canEvaluate = true, canViewQualityEvaluation = false, canManageEmployees = false, user, initialEmployeeId, initialMonth, onInitialTargetConsumed }) {
  const [month, setMonth] = useState(() => initialMonth || currentMonth());
  const [targetEmployeeId, setTargetEmployeeId] = useState(() => initialEmployeeId ? String(initialEmployeeId) : "");
  const [screen, setScreen] = useState("dashboard");
  const [activeEmployee, setActiveEmployee] = useState(null);
  const [selectedCall, setSelectedCall] = useState(null);
  const [selectedCallIndex, setSelectedCallIndex] = useState(0);
  const [evaluationRefreshKey, setEvaluationRefreshKey] = useState(0);
  const [audioUrl, setAudioUrl] = useState(null);
  const [mode, setMode] = useState("list");
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [dateAction, setDateAction] = useState(null);
  const [busyEmployee, setBusyEmployee] = useState("");
  const [openMenuId, setOpenMenuId] = useState(null);

  // Manager cannot edit
  const canEditSalesActual = canEditSales && user?.role !== "Manager";
  const canEvaluateActual = canEvaluate && user?.role !== "Manager";
  const canViewEvaluationActual = canViewQualityEvaluation || canEvaluateActual;
  const canManageFormsActual = user?.role === "Admin";
  const [employees, setEmployees] = useState([]);
  const [teams, setTeams] = useState([]);
  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [zoneFilter, setZoneFilter] = useState("all");
  const [evaluationFilter, setEvaluationFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [savingEmployee, setSavingEmployee] = useState("");
  const [saveMessages, setSaveMessages] = useState({});
  const [saving, setSaving] = useState(false);
  const [closures, setClosures] = useState([]);
  const [closingTeam, setClosingTeam] = useState("");

  useEffect(() => {
    if (initialEmployeeId) onInitialTargetConsumed?.();
  }, [initialEmployeeId, onInitialTargetConsumed]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [result, closureResult, traineesResult] = await Promise.all([
        window.qaDesk.qualityEvaluation.list(month),
        window.qaDesk.hrKpi.listClosures(month),
        window.qaDesk.training?.listTrainees?.() || Promise.resolve({ ok: true, trainees: [] }),
      ]);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!closureResult.ok) throw new Error(closureResult.message || "Closure statuses could not be loaded.");
      const traineeEmployeeIds = new Set(
        traineesResult?.ok
          ? (traineesResult.trainees || []).map((trainee) => String(trainee.employeeId || "")).filter(Boolean)
          : [],
      );
      setEmployees((result.employees || []).filter((employee) =>
        !traineeEmployeeIds.has(String(employee.id || ""))));
      setTeams(result.teams);
      setClosures(closureResult.closures || []);
      setSaveMessages({});
    } catch {
      setError("Monthly quality data could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { void loadData(); }, [loadData]);

  useEffect(() => {
    if (!targetEmployeeId) return;
    const employee = employees.find((item) => String(item.id) === targetEmployeeId);
    if (employee?.fullName) setQuery(employee.fullName);
  }, [employees, targetEmployeeId]);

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
      console.error("Could not refresh quality evaluations:", refreshError);
      setError("Evaluation data could not be refreshed. Try again.");
    }
  }

  async function toggleTeamClosure(teamId, closed) {
    setClosingTeam(teamId);
    try {
      const result = await window.qaDesk.hrKpi.setClosure({ teamId, month, closed: !closed });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("The KPI closure status could not be saved.");
    } finally {
      setClosingTeam("");
    }
  }

  const closureTeamIds = useMemo(() => new Set(closures.filter((item) => item.closed === true).map((item) => String(item.teamId))), [closures]);

  const filteredEmployees = useMemo(() => employees.filter((employee) => {
    if (targetEmployeeId && String(employee.id) !== targetEmployeeId) return false;
    if (teamFilter !== "all" && employee.teamId !== teamFilter) return false;
    if (typeFilter !== "all" && employee.employeeType !== typeFilter) return false;
    if (zoneFilter !== "all" && getSalesZone(employee) !== zoneFilter) return false;
    const target = Number(employee.kpiTarget) || 0;
    const evaluated = Number(employee.evaluatedCalls) || 0;
    const score = employee.qualityScore == null ? null : Number(employee.qualityScore);
    if (evaluationFilter === "pending" && (target <= 0 || evaluated >= target)) return false;
    if (evaluationFilter === "complete" && (target <= 0 || evaluated < target)) return false;
    if (evaluationFilter === "unrated" && score !== null) return false;
    if (evaluationFilter === "at-risk" && (score === null || score >= 70)) return false;
    const needle = query.trim().toLocaleLowerCase();
    if (needle && ![employee.fullName, employee.teamName, employee.email, employee.awfarCode, employee.code3cx]
      .some((value) => String(value || "").toLocaleLowerCase().includes(needle))) return false;
    return true;
  }), [employees, query, teamFilter, typeFilter, zoneFilter, evaluationFilter, targetEmployeeId]);

  // Filter teams based on available employees
  const availableTeams = useMemo(() => {
    const teamSet = new Set(employees.map((employee) => employee.teamId));
    return teams.filter((team) => teamSet.has(team.id));
  }, [employees, teams]);

  const groupedEmployees = useMemo(() => {
    const groups = new Map();
    for (const employee of filteredEmployees) {
      if (!groups.has(employee.teamId)) groups.set(employee.teamId, { id: employee.teamId, name: employee.teamName, employees: [] });
      groups.get(employee.teamId).employees.push(employee);
    }
    return [...groups.values()];
  }, [filteredEmployees]);

  const totalSales = employees.reduce((total, employee) => total + (Number(employee.sales) || 0), 0);
  const totalEvaluated = employees.reduce((total, employee) => total + (Number(employee.evaluatedCalls) || 0), 0);
  const totalTarget = employees.reduce((total, employee) => total + (Number(employee.kpiTarget) || 0), 0);
  const scoredEmployees = employees.filter((employee) => employee.qualityScore != null);
  const averageQuality = scoredEmployees.length
    ? scoredEmployees.reduce((total, employee) => total + Number(employee.qualityScore), 0) / scoredEmployees.length
    : null;
  const completedTargets = employees.filter((employee) => Number(employee.kpiTarget) > 0 && Number(employee.evaluatedCalls) >= Number(employee.kpiTarget)).length;
  const evaluationCompletion = totalTarget > 0 ? Math.min((totalEvaluated / totalTarget) * 100, 100) : 0;
  const hasActiveFilters = Boolean(query.trim()) || Boolean(targetEmployeeId) || teamFilter !== "all" || typeFilter !== "all" || zoneFilter !== "all" || evaluationFilter !== "all";

  function clearFilters() {
    setQuery("");
    setTargetEmployeeId("");
    setTeamFilter("all");
    setTypeFilter("all");
    setZoneFilter("all");
    setEvaluationFilter("all");
  }

  if (screen === "forms") return <QualityFormsLibrary canManageForms={canManageFormsActual} onBack={() => setScreen("dashboard")} />;
  if (activeEmployee && (screen === "call-selection" || screen === "calls")) {
    return <>
      <div style={{ display: screen === "call-selection" ? "block" : "none" }}>
        <CallSelectionPage
          employee={activeEmployee}
          evaluatorId={evaluatorId}
          month={month}
          evaluationRefreshKey={evaluationRefreshKey}
          isActive={screen === "call-selection"}
          onBack={() => { setScreen("calls"); setSelectedCall(null); setAudioUrl(null); }}
          onCallSelected={(call, audio) => { setSelectedCall(call); setAudioUrl(audio); setScreen("calls"); }}
        />
      </div>
      {screen === "calls" && (canEvaluate || canViewEvaluationActual) && (
        <EmployeeCallEvaluationFlow
          employee={activeEmployee}
          month={month}
          evaluatorId={evaluatorId}
          user={user}
          readOnly={canViewEvaluationActual && !canEvaluate}
          onBack={() => {
            setScreen("dashboard");
            setActiveEmployee(null);
            setSelectedCall(null);
            setAudioUrl(null);
          }}
          onBackToCallSelection={() => {
            setScreen("call-selection");
            setSelectedCall(null);
            setAudioUrl(null);
          }}
          onSelectCallSlot={(callIndex) => {
            setSelectedCallIndex(callIndex);
            setScreen("call-selection");
          }}
          onEvaluationSaved={(update) => {
            setEvaluationRefreshKey((current) => current + 1);
            setEmployees((current) => current.map((item) => item.id === update.employeeId ? {
              ...item,
              evaluatedCalls: update.evaluatedCalls,
              qualityScore: update.qualityScore,
              updatedAt: update.updatedAt,
            } : item));
          }}
          onOpenForms={canManageFormsActual ? () => setScreen("forms") : undefined}
          selectedCall={selectedCall}
          audioUrl={audioUrl}
          callIndex={selectedCallIndex}
        />
      )}
    </>;
  }
  if (mode === "employee-form" && canManageEmployees) {
    return <EmployeeEditor employee={editingEmployee} teams={teams} loading={saving} error={error} onCancel={cancelEditor} onSave={saveEmployee} />;
  }

  async function saveEvaluation(employee, draft) {
    setSavingEmployee(employee.id);
    setSaveMessages((current) => ({ ...current, [employee.id]: "" }));
    setError("");
    try {
      const result = await window.qaDesk.qualityEvaluation.save({ employeeId: employee.id, month, sales: draft.sales });
      if (!result.ok) {
        setSaveMessages((current) => ({ ...current, [employee.id]: result.message }));
        return;
      }
      setEmployees((current) => current.map((item) => item.id === employee.id ? {
        ...item,
        sales: draft.sales === "" ? null : Number(draft.sales),
        updatedAt: result.updatedAt,
      } : item));
      setSaveMessages((current) => ({ ...current, [employee.id]: "Saved for this month" }));
    } catch {
      setSaveMessages((current) => ({ ...current, [employee.id]: "Could not save monthly data." }));
    } finally {
      setSavingEmployee("");
    }
  }

  function openEdit(employee) {
    setEditingEmployee(employee);
    setError("");
    setMode("employee-form");
  }

  async function saveEmployee(draft) {
    setSaving(true);
    setError("");
    try {
      const result = await window.qaDesk.employees.save(draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setMode("list");
      setEditingEmployee(null);
      await loadData();
    } catch {
      setError("Employee could not be saved. Check the database connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  function openResign(employee) {
    setError("");
    setDateAction({ action: "resign", employee });
  }

  function openRestore(employee) {
    setError("");
    setDateAction({ action: "restore", employee });
  }

  async function updateEmploymentDate(date) {
    setSaving(true);
    setError("");
    try {
      const update = dateAction.action === "restore"
        ? await window.qaDesk.employees.restore(dateAction.employee.id, date)
        : await window.qaDesk.employees.resign(dateAction.employee.id, date);
      if (!update.ok) {
        setError(update.message);
        return;
      }
      setDateAction(null);
      await loadData();
    } catch {
      setError("Employment status could not be updated. Check the database connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteEmployee(employee) {
    if (!window.confirm(`Permanently delete ${employee.fullName}? Employment history will also be removed.`)) return;
    setBusyEmployee(employee.id);
    setError("");
    try {
      const result = await window.qaDesk.employees.delete(employee.id);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("Employee could not be deleted. Check the database connection and try again.");
    } finally {
      setBusyEmployee("");
    }
  }

  function cancelEditor() {
    setMode("list");
    setEditingEmployee(null);
    setError("");
  }

  return <div className="quality-workspace">
    <div className="workspace-header">
      <div className="quality-hero-copy">
        <span className="quality-hero-kicker"><Sparkles size={14} /> QUALITY OPERATIONS <span>·</span> MONTHLY OVERVIEW</span>
        <h1>Quality Evaluation</h1>
        <p>Track evaluation coverage, quality outcomes, and team progress in one place.</p>
      </div>
      <div className="header-actions">
        <label className="quality-period-control">
          <CalendarDays size={17} />
          <span>
            <small>REPORTING PERIOD</small>
            <input
              type="month"
              value={month}
              aria-label="Reporting period"
              onChange={(event) => setMonth(event.target.value || currentMonth())}
            />
          </span>
        </label>
        <button className="action-btn quality-forms-button" type="button" onClick={() => setScreen("forms")}>
          <ClipboardList size={18} />
          Form library
        </button>
        <button className="action-btn icon-only quality-refresh-button" type="button" onClick={() => void refreshEvaluations()} disabled={loading} aria-label="Refresh evaluations" title="Refresh evaluations">
          <RefreshCw size={18} className={loading ? "spinner" : ""} />
        </button>
      </div>
    </div>

    <div className="stats-grid quality-stats-grid">
      <div className="stat-card">
        <div className="stat-icon users">
          <Users size={24} />
        </div>
        <div className="stat-content">
          <span className="stat-label">Active team members</span>
          <strong className="stat-value">{employees.length}</strong>
          <span className="stat-sub">{availableTeams.length} active teams</span>
        </div>
      </div>
      <div className="stat-card">
        <div className="stat-icon calls">
          <Headphones size={24} />
        </div>
        <div className="stat-content">
          <span className="stat-label">Calls evaluated</span>
          <strong className="stat-value">{numberLabel(totalEvaluated)}</strong>
          <span className="stat-sub">{numberLabel(Math.max(totalTarget - totalEvaluated, 0))} calls remaining of {numberLabel(totalTarget)}</span>
          <div className="quality-stat-progress" role="progressbar" aria-label="Monthly evaluation target completion" aria-valuenow={Math.round(evaluationCompletion)} aria-valuemin={0} aria-valuemax={100}>
            <div className="quality-stat-progress-track"><span style={{ width: `${evaluationCompletion}%` }} /></div>
            <strong>{totalTarget ? `${Math.round(evaluationCompletion)}%` : "No target"}</strong>
          </div>
        </div>
      </div>
      <div className="stat-card">
        <div className="stat-icon quality">
          <ShieldCheck size={24} />
        </div>
        <div className="stat-content">
          <span className="stat-label">Average Quality</span>
          <strong className="stat-value">{averageQuality === null ? "—" : `${numberLabel(averageQuality)}%`}</strong>
          <span className="stat-sub">{scoredEmployees.length} scored</span>
        </div>
      </div>
      <div className="stat-card">
        <div className="stat-icon sales">
          <TrendingUp size={24} />
        </div>
        <div className="stat-content">
          <span className="stat-label">Monthly Sales</span>
          <strong className="stat-value">{numberLabel(totalSales)}</strong>
          <span className="stat-sub">{completedTargets} of {employees.length} call targets met</span>
        </div>
      </div>
    </div>

    <div className="content-section">
      <div className="section-header">
        <div className="section-title">
          <h2>Employee Evaluations</h2>
          <span className="period-badge">
            <CalendarDays size={14} />
            {monthLabel(month)} · {filteredEmployees.length} shown
          </span>
        </div>
      </div>

      {error && <div className="error-banner">
        <CircleAlert size={20} />
        <span>{error}</span>
        <button onClick={() => setError("")}>
          <X size={18} />
        </button>
      </div>}

      <div className="filter-bar">
        <div className="search-wrapper">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search employees, codes or teams"
            placeholder="Search employees, codes or teams..."
          />
          {query && <button className="quality-search-clear" type="button" onClick={() => setQuery("")} aria-label="Clear search"><X size={15} /></button>}
        </div>
        <div className="filter-group">
          <label className="filter-label">
            <Filter size={14} />
            Team
          </label>
          <select aria-label="Filter by team" value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}>
            <option value="all">All teams</option>
            {availableTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </div>
        <div className="filter-group">
          <label className="filter-label">
            <Filter size={14} />
            Type
          </label>
          <select aria-label="Filter by employee type" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
            <option value="all">All types</option>
            <option value="Agent">Agent</option>
            <option value="Senior">Senior</option>
          </select>
        </div>
        <div className="filter-group">
          <label className="filter-label">
            <Filter size={14} />
            Zone
          </label>
          <select aria-label="Filter by sales zone" value={zoneFilter} onChange={(event) => setZoneFilter(event.target.value)}>
            <option value="all">All zones</option>
            <option value="Green">Green</option>
            <option value="Yellow">Yellow</option>
            <option value="Red">Red</option>
            <option value="Below range">Below range</option>
          </select>
        </div>
        <div className="filter-group evaluation-status-filter">
          <label className="filter-label"><BadgeCheck size={14} />Evaluation status</label>
          <select aria-label="Filter by evaluation status" value={evaluationFilter} onChange={(event) => setEvaluationFilter(event.target.value)}>
            <option value="all">All statuses</option>
            <option value="pending">Calls remaining</option>
            <option value="complete">Target met</option>
            <option value="unrated">Not yet scored</option>
            <option value="at-risk">At-risk quality score</option>
          </select>
        </div>
      </div>

      <div className="results-info">
        <span>Showing <strong>{filteredEmployees.length}</strong> of {employees.length} employees</span>
        {hasActiveFilters && <button type="button" className="quality-clear-filters" onClick={clearFilters}><X size={14} />Clear filters</button>}
      </div>

      {loading ? <div className="loading-state">
        <RefreshCw size={32} className="spinner" />
        <p>Loading evaluations...</p>
      </div> : employees.length === 0 ? <div className="empty-state">
        <div className="empty-icon">
          <Users size={48} />
        </div>
        <h3>No employees to evaluate</h3>
        <p>Add employees to a team to see monthly evaluation cards here.</p>
      </div> : filteredEmployees.length === 0 ? <div className="empty-state">
        <div className="empty-icon">
          <Search size={48} />
        </div>
        <h3>No matching employees</h3>
        <p>Try adjusting your filters or search terms.</p>
      </div> : <div className="team-grid">{groupedEmployees.map((group) => {
        const groupEvaluated = group.employees.reduce((total, employee) => total + (Number(employee.evaluatedCalls) || 0), 0);
        const groupTarget = group.employees.reduce((total, employee) => total + (Number(employee.kpiTarget) || 0), 0);
        const groupProgress = groupTarget > 0 ? Math.min((groupEvaluated / groupTarget) * 100, 100) : 0;
        const groupIsClosed = closureTeamIds.has(String(group.id));
        return <section className="team-section" key={group.id || group.name}>
          <div className="team-header">
            <div className="team-info">
              <div className="team-icon">
                <Users size={20} />
              </div>
              <div>
                <h3>{group.name}</h3>
                <span>{group.employees.length} {group.employees.length === 1 ? "employee" : "employees"}</span>
              </div>
            </div>
            <div className="team-stats">
              <div className="team-progress" role="progressbar" aria-label={`${group.name} monthly target completion`} aria-valuenow={Math.round(groupProgress)} aria-valuemin={0} aria-valuemax={100}>
                <div className="team-progress-copy">
                  <span><Activity size={14} /> {numberLabel(groupEvaluated)} / {numberLabel(groupTarget)} calls</span>
                  <strong>{groupTarget ? `${Math.round(groupProgress)}%` : "No target"}</strong>
                </div>
                <div className="team-progress-track"><span style={{ width: `${groupProgress}%` }} /></div>
              </div>
              {canEvaluateActual && <button type="button" className={`team-kpi-close-button ${groupIsClosed ? "closed" : ""}`} disabled={closingTeam === String(group.id)} onClick={() => toggleTeamClosure(String(group.id), groupIsClosed)}>
                {closingTeam === String(group.id) ? "Saving…" : groupIsClosed ? "KPI closed · reopen" : "Confirm KPI closed"}
              </button>}
            </div>
          </div>
          <div className="cards-grid">{group.employees.map((employee) => <EvaluationCard key={`${employee.id}-${month}-${employee.sales ?? ""}`} employee={employee} month={month} saving={savingEmployee === employee.id} message={saveMessages[employee.id]} onSave={saveEvaluation} canEditSales={canEditSalesActual} canEvaluate={canEvaluateActual} canViewEvaluation={canViewEvaluationActual} canManageEmployees={canManageEmployees} user={user} onStartEvaluation={(item) => { setActiveEmployee(item); setSelectedCall(null); setAudioUrl(null); setSelectedCallIndex(0); setScreen("calls"); }} onEdit={openEdit} onResign={openResign} onRestore={openRestore} onDelete={deleteEmployee} openMenuId={openMenuId} setOpenMenuId={setOpenMenuId} />)}</div>
        </section>;
      })}</div>}
    </div>

    {dateAction && canManageEmployees && <EmploymentDateDialog action={dateAction.action} employee={dateAction.employee} loading={saving} error={error} onCancel={() => { setDateAction(null); setError(""); }} onConfirm={updateEmploymentDate} />}
  </div>;
}
