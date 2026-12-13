import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  CalendarDays,
  ChartNoAxesCombined,
  Check,
  Clock3,
  Columns3,
  Download,
  Eye,
  EyeOff,
  Filter,
  Gauge,
  Bookmark,
  Mail,
  PhoneCall,
  PhoneMissed,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Trash2,
  Users,
  X,
} from "lucide-react";
import "./dashboard-page.css";

const BASE_COLUMNS = [
  { key: "fullName", label: "Employee" },
  { key: "code3cx", label: "3CX" },
  { key: "awfarCode", label: "Awfar" },
  { key: "teamName", label: "Team" },
  { key: "hireDate", label: "Hire" },
  { key: "sales", label: "Sales" },
  { key: "expectedSales", label: "Expected Sales" },
  { key: "dailyCalls", label: "Calls" },
  { key: "dailyMissedCalls", label: "Unanswered" },
  { key: "dailyTalkingTime", label: "Talk Time" },
  { key: "monthlyTalkingTime", label: "M. Talk" },
  { key: "monthlyCalls", label: "M. Calls" },
  { key: "monthlyMissedCalls", label: "M. Unanswered" },
  { key: "talkingTimePercent", label: "Talk %" },
  { key: "callsPercent", label: "Calls %" },
  { key: "qualityPercent", label: "Quality %" },
  { key: "manualKpi", label: "Manual KPI" },
  { key: "totalKpi", label: "KPI" },
];

const DEFAULT_VISIBLE = Object.fromEntries(BASE_COLUMNS.map((column) => [column.key, true]));

const DEFAULT_WIDTHS = {
  fullName: 220,
  code3cx: 84,
  awfarCode: 84,
  teamName: 140,
  hireDate: 110,
  sales: 140,
  expectedSales: 180,
  dailyCalls: 88,
  dailyMissedCalls: 88,
  dailyTalkingTime: 110,
  monthlyTalkingTime: 110,
  monthlyCalls: 96,
  monthlyMissedCalls: 96,
  talkingTimePercent: 150,
  callsPercent: 150,
  qualityPercent: 150,
  manualKpi: 120,
  totalKpi: 88,
};

function localStamp(value = new Date()) {
  return {
    month: `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}`,
    date: `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`,
  };
}

function daysInMonth(month) {
  const [year, number] = String(month).split("-").map(Number);
  return new Date(year, number, 0).getDate();
}

function clampDateToMonth(month, date) {
  const maxDay = daysInMonth(month);
  const requested = Number(String(date || "").slice(-2)) || 1;
  return `${month}-${String(Math.min(Math.max(requested, 1), maxDay)).padStart(2, "0")}`;
}

function monthChoices() {
  const choices = [];
  const now = new Date();
  for (let offset = 0; offset < 18; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    choices.push({
      value,
      label: date.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    });
  }
  return choices;
}

function formatTime(seconds) {
  const totalSeconds = Math.max(0, Math.round(Number(seconds) || 0));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDate(dateString) {
  if (!dateString) return "—";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function formatNumber(value, digits = 1) {
  const number = Number(value) || 0;
  return number.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function customColumnKey(name) {
  return `custom:${name}`;
}

function calculateExpectedSales(employee, month, date) {
  const currentSales = Number(employee.sales) || 0;
  const [year, monthNum] = String(month).split("-").map(Number);
  const dayNum = Number(String(date).slice(-2)) || 1;
  const daysInCurrentMonth = new Date(year, monthNum, 0).getDate();

  // Calculate days elapsed (current day is NOT counted as elapsed)
  let daysElapsed = dayNum - 1;
  if (employee.hireDate) {
    const hireDate = new Date(employee.hireDate);
    const hireYear = hireDate.getFullYear();
    const hireMonth = hireDate.getMonth() + 1;
    const hireDay = hireDate.getDate();

    // If hired in the same month and year
    if (hireYear === year && hireMonth === monthNum) {
      daysElapsed = dayNum - hireDay;
    }
  }

  // Days remaining includes current day
  const daysRemaining = daysInCurrentMonth - dayNum + 1;

  const dailyRate = daysElapsed > 0 ? currentSales / daysElapsed : 0;
  const expectedForRemainingDays = dailyRate * daysRemaining;
  const totalExpected = currentSales + expectedForRemainingDays;

  // Calculate expected zone based on expected value
  const zones = employee.salesZones || {};
  let expectedZone = "Below";

  // Check if we have valid zone thresholds
  if (zones && typeof zones === 'object') {
    const greenFrom = Number(zones.green?.from);
    const yellowFrom = Number(zones.yellow?.from);
    const yellowTo = Number(zones.yellow?.to);
    const redFrom = Number(zones.red?.from);
    const redTo = Number(zones.red?.to);

    if (!isNaN(greenFrom) && totalExpected >= greenFrom) {
      expectedZone = "Green";
    } else if (!isNaN(yellowFrom) && !isNaN(yellowTo) && totalExpected >= yellowFrom && totalExpected <= yellowTo) {
      expectedZone = "Yellow";
    } else if (!isNaN(redFrom) && !isNaN(redTo) && totalExpected >= redFrom && totalExpected <= redTo) {
      expectedZone = "Red";
    }
  }

  // Fallback: if no zones data, use the same logic as current zone determination
  if (expectedZone === "Below" && employee.salesZone && employee.salesZone !== "Below") {
    // If employee is currently in a zone but we can't determine expected,
    // keep the current zone as expected
    expectedZone = employee.salesZone;
  }

  return {
    value: totalExpected,
    dailyRate,
    daysElapsed,
    daysRemaining,
    expectedZone,
  };
}

function getCustomKpi(employee, name) {
  return (employee.customKpis || []).find((kpi) => kpi.name === name) || null;
}

function sortValue(employee, field, customName) {
  if (customName) {
    const kpi = getCustomKpi(employee, customName);
    return kpi ? Number(kpi.weightedPercent) || 0 : -1;
  }
  const value = employee[field];
  if (field === "hireDate") return value ? new Date(value).getTime() : 0;
  return value;
}

function weightFill(earned, weight) {
  if (!weight || weight <= 0) return 0;
  return Math.max(0, Math.min(100, (Number(earned) / Number(weight)) * 100));
}

function kpiTone(value) {
  if (value >= 80) return "excellent";
  if (value >= 60) return "good";
  if (value >= 40) return "fair";
  return "poor";
}

function WidthHandle({ onStart }) {
  return (
    <span
      className="dash-col-handle"
      onMouseDown={onStart}
      onClick={(event) => event.stopPropagation()}
      role="separator"
      aria-orientation="vertical"
    />
  );
}

function WeightCell({ earned, weight, title }) {
  const value = Number(earned) || 0;
  const cap = Number(weight) || 0;
  return (
    <div className="dash-weight" title={title}>
      <div className="dash-weight-track" aria-hidden="true">
        <i style={{ width: `${weightFill(value, cap)}%` }} />
      </div>
      <strong>{formatNumber(value)}%</strong>
      <small>{cap ? `/ ${formatNumber(cap)}%` : ""}</small>
    </div>
  );
}

function CustomKpiCell({ kpi }) {
  if (!kpi || (!kpi.target && !kpi.weight)) {
    return <span className="dash-empty">—</span>;
  }
  return (
    <div
      className="dash-custom"
      title={`${kpi.name}: actual ${kpi.actual} / target ${kpi.target} · earned ${formatNumber(kpi.weightedPercent)}% of ${formatNumber(kpi.weight)}% weight`}
    >
      <strong>{formatNumber(kpi.weightedPercent)}%</strong>
      <span>{Number(kpi.actual || 0).toLocaleString()} / {Number(kpi.target || 0).toLocaleString()}</span>
    </div>
  );
}

function QualityReviewPage({ employee, month, months, onMonthChange, onBack, loading, error, data }) {
  const evaluations = Array.isArray(data?.evaluations) ? data.evaluations : [];
  const scores = evaluations
    .map((evaluation) => evaluation.score)
    .filter((score) => score !== null && score !== undefined && score !== "" && Number.isFinite(Number(score)))
    .map(Number);
  const averageScore = scores.length
    ? scores.reduce((total, score) => total + score, 0) / scores.length
    : null;
  const employeeDetails = data?.employee || employee;

  return (
    <div className="dashboard-page dash-quality-reviews">
      <header className="dash-quality-review-header">
        <button type="button" className="dash-quality-back" onClick={onBack}>
          <ArrowLeft size={16} /> Back to Dashboard
        </button>
        <div className="dash-quality-review-title">
          <div>
            <span className="dash-quality-kicker"><BadgeCheck size={14} /> QUALITY REVIEWS</span>
            <h1>{employeeDetails.fullName || employee.fullName}</h1>
            <p>{employeeDetails.teamName || employee.teamName || "Employee"} · Evaluated calls for the selected month</p>
          </div>
          <label className="dash-quality-month">
            <span>Reporting month</span>
            <select value={month} onChange={(event) => onMonthChange(event.target.value)} aria-label="Quality review month">
              {months.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
        </div>
      </header>

      <section className="dash-quality-summary" aria-label="Employee quality summary">
        <article className="dash-quality-summary-card is-primary">
          <span><ChartNoAxesCombined size={16} /> Average quality</span>
          <strong>{averageScore === null ? "—" : `${formatNumber(averageScore)}%`}</strong>
          <small>Average of rated calls this month</small>
        </article>
        <article className="dash-quality-summary-card">
          <span><PhoneCall size={16} /> Evaluated calls</span>
          <strong>{loading ? "—" : evaluations.length}</strong>
          <small>{month}</small>
        </article>
        <article className="dash-quality-summary-card">
          <span><CalendarDays size={16} /> Employee</span>
          <strong>{employeeDetails.teamName || employee.teamName || "—"}</strong>
          <small>{employeeDetails.employeeType || employee.employeeType || "Agent"}</small>
        </article>
      </section>

      {error && <div className="dash-error" role="alert">{error}</div>}

      <section className="dash-quality-call-section" aria-label="Evaluated calls">
        <div className="dash-quality-section-heading">
          <div>
            <span>CALL HISTORY</span>
            <h2>Evaluated calls</h2>
          </div>
          <strong>{loading ? "Loading…" : `${evaluations.length} ${evaluations.length === 1 ? "call" : "calls"}`}</strong>
        </div>

        {loading ? (
          <div className="dash-quality-empty" role="status">Loading evaluated calls…</div>
        ) : !evaluations.length ? (
          <div className="dash-quality-empty">
            <PhoneCall size={22} />
            <strong>No evaluated calls for this month</strong>
            <span>Try another reporting month to review this employee’s evaluations.</span>
          </div>
        ) : (
          <div className="dash-quality-call-list">
            {evaluations.map((evaluation) => {
              const callLabel = evaluation.callNumber || evaluation.callReference || `Call ${evaluation.callIndex}`;
              const updatedAt = evaluation.updatedAt ? new Date(evaluation.updatedAt) : null;
              const validUpdatedAt = updatedAt && !Number.isNaN(updatedAt.getTime());
              return (
                <article className="dash-quality-call-card" key={evaluation.id || `${evaluation.callIndex}-${callLabel}`}>
                  <div className="dash-quality-call-card-header">
                    <span className="dash-quality-call-icon"><PhoneCall size={17} /></span>
                    <div className="dash-quality-call-heading">
                      <span>CALL {String(evaluation.callIndex || "").padStart(2, "0")}</span>
                      <h3>{callLabel}</h3>
                    </div>
                    <strong className="dash-quality-score">                    {evaluation.score !== null && evaluation.score !== undefined && evaluation.score !== "" && Number.isFinite(Number(evaluation.score))
                      ? `${formatNumber(evaluation.score)}%`
                      : "—"}</strong>
                  </div>
                  <div className="dash-quality-call-meta">
                    <span><b>Evaluation form</b>{evaluation.formName || "Direct evaluation"}</span>
                    <span><b>Call reference</b>{evaluation.callReference || "—"}</span>
                    <span><b>Reviewed</b>{validUpdatedAt ? updatedAt.toLocaleString() : "—"}</span>
                    {evaluation.isCritical && <span className="dash-quality-critical">{evaluation.criticalType || evaluation.criticalCategory || "Critical call"}</span>}
                  </div>
                  <div className="dash-quality-feedback">
                    <span>Evaluator feedback</span>
                    <p>{String(evaluation.feedback || "").trim() || "No written feedback was recorded for this evaluation."}</p>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

const MONTHLY_METRIC_CONFIG = {
  monthlyTalkingTime: {
    title: "Monthly talk time",
    dailyLabel: "Talk time",
    dailyKey: "talkingTime",
    icon: Clock3,
    format: formatTime,
  },
  monthlyCalls: {
    title: "Monthly calls",
    dailyLabel: "Calls",
    dailyKey: "calls",
    icon: PhoneCall,
    format: (value) => Number(value || 0).toLocaleString("en-US"),
  },
  monthlyMissedCalls: {
    title: "Monthly unanswered calls",
    dailyLabel: "Unanswered calls",
    dailyKey: "unanswered",
    icon: PhoneMissed,
    format: (value) => Number(value || 0).toLocaleString("en-US"),
  },
};

function MonthlyMetricDialog({ employee, month, metric, loading, error, onClose }) {
  const config = MONTHLY_METRIC_CONFIG[metric];
  const MetricIcon = config.icon;
  const days = Array.isArray(employee.dailyMetrics) ? employee.dailyMetrics : [];
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div className="dash-metric-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="dash-metric-dialog" role="dialog" aria-modal="true" aria-labelledby="dash-metric-title">
        <header className="dash-metric-dialog-header">
          <div className="dash-metric-dialog-heading">
            <span className="dash-metric-dialog-icon"><MetricIcon size={18} /></span>
            <div>
              <span>{monthLabel}</span>
              <h2 id="dash-metric-title">{config.title}</h2>
              <p>{employee.fullName} · {employee.teamName}</p>
            </div>
          </div>
          <button type="button" className="dash-metric-close" onClick={onClose} aria-label="Close monthly details">
            <X size={18} />
          </button>
        </header>
        <div className="dash-metric-days">
          {loading ? (
            <div className="dash-metric-empty" role="status">Loading daily details…</div>
          ) : error ? (
            <div className="dash-metric-empty is-error" role="alert">{error}</div>
          ) : days.length ? (
            <table>
              <thead><tr><th>Day</th><th>{config.dailyLabel}</th></tr></thead>
              <tbody>
                {days.map((day) => {
                  const parsedDate = new Date(`${day.date}T00:00:00`);
                  const dateLabel = Number.isNaN(parsedDate.getTime())
                    ? day.date
                    : parsedDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
                  const dayNumber = Number(String(day.date).slice(-2));
                  return (
                    <tr key={day.date}>
                      <td>
                        <span className="dash-metric-day-label">
                          <strong>Day {Number.isInteger(dayNumber) ? dayNumber : dateLabel}</strong>
                          <small>{dateLabel}</small>
                        </span>
                      </td>
                      <td className={metric === "monthlyMissedCalls" ? "is-unanswered" : ""}>
                        {config.format(day[config.dailyKey])}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="dash-metric-empty">No daily details are available for this employee and month.</div>
          )}
        </div>
      </section>
    </div>
  );
}

function ManualKpiDialog({ employee, month, value, error, saving, onValueChange, onClose, onSave }) {
  const monthLabel = new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === "Escape" && !saving) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  return (
    <div className="dash-metric-overlay" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !saving) onClose();
    }}>
      <section className="dash-manual-kpi-dialog" role="dialog" aria-modal="true" aria-labelledby="dash-manual-kpi-title">
        <header className="dash-metric-dialog-header">
          <div className="dash-metric-dialog-heading">
            <span className="dash-metric-dialog-icon"><Gauge size={18} /></span>
            <div>
              <span>MANUAL KPI · {monthLabel}</span>
              <h2 id="dash-manual-kpi-title">Adjust employee KPI</h2>
              <p>{employee.fullName} · {employee.teamName}</p>
            </div>
          </div>
          <button type="button" className="dash-metric-close" onClick={onClose} disabled={saving} aria-label="Close KPI editor">
            <X size={18} />
          </button>
        </header>
        <form className="dash-manual-kpi-form" onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}>
          <label>
            <span>Manual KPI (%)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="0.1"
              value={value}
              onChange={(event) => onValueChange(event.target.value)}
              disabled={saving}
              autoFocus
            />
          </label>
          <p>Set a value from 0 to 100. Leave blank to clear this month’s manual override.</p>
          {error && <div className="dash-manual-kpi-error" role="alert">{error}</div>}
          <footer>
            <button type="button" className="dash-manual-kpi-cancel" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="dash-manual-kpi-save" disabled={saving}>
              <Save size={15} /> {saving ? "Saving…" : "Save KPI"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function DashboardPage({ user, can, onOpenAgentProfile, onOpenEmployeeEvaluations, onViewEmployeeDetails }) {
  const today = useMemo(() => localStamp(), []);
  const [month, setMonth] = useState(today.month);
  const months = useMemo(() => {
    const choices = monthChoices();
    if (!choices.some((item) => item.value === month)) {
      const [year, monthNumber] = month.split("-").map(Number);
      choices.push({
        value: month,
        label: new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
      });
      choices.sort((a, b) => b.value.localeCompare(a.value));
    }
    return choices;
  }, [month]);
  const [date, setDate] = useState(today.date);
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortField, setSortField] = useState("totalKpi");
  const [sortDirection, setSortDirection] = useState("desc");
  const [selectedTeam, setSelectedTeam] = useState("all");
  const [selectedSalesZone, setSelectedSalesZone] = useState("all");
  const [kpiRange, setKpiRange] = useState({ min: 0, max: 100 });
  const [showFilters, setShowFilters] = useState(false);
  const [showColumnSelector, setShowColumnSelector] = useState(false);
  const [showOverview, setShowOverview] = useState(false);
  const [showSavedViews, setShowSavedViews] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState(DEFAULT_VISIBLE);
  const [columnWidths, setColumnWidths] = useState(DEFAULT_WIDTHS);
  const [rowHeight, setRowHeight] = useState(46);
  const [filterPresets, setFilterPresets] = useState([]);
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [presetName, setPresetName] = useState("");
  const [defaultPresetId, setDefaultPresetId] = useState("");
  const [autoApplyPreset, setAutoApplyPreset] = useState(false);
  const [presetsReady, setPresetsReady] = useState(false);
  const [presetsBusy, setPresetsBusy] = useState(false);
  const [presetsError, setPresetsError] = useState("");
  const [qualityEmployee, setQualityEmployee] = useState(null);
  const [qualityCallData, setQualityCallData] = useState(null);
  const [qualityCallsLoading, setQualityCallsLoading] = useState(false);
  const [qualityCallsError, setQualityCallsError] = useState("");
  const [monthlyMetric, setMonthlyMetric] = useState(null);
  const [employeeContextMenu, setEmployeeContextMenu] = useState(null);
  const [monthlyMetricLoading, setMonthlyMetricLoading] = useState(false);
  const [monthlyMetricError, setMonthlyMetricError] = useState("");
  const [manualKpiEmployee, setManualKpiEmployee] = useState(null);
  const [manualKpiValue, setManualKpiValue] = useState("");
  const [manualKpiSaving, setManualKpiSaving] = useState(false);
  const [manualKpiError, setManualKpiError] = useState("");
  const canEditManualKpi = user?.role === "Admin"
    || user?.role === "Quality"
    || (typeof can === "function" && can("canManageEmployees"));
  const dragRef = useRef(null);
  const employeeContextMenuRef = useRef(null);
  const dataRef = useRef(null);
  dataRef.current = dashboardData;

  useEffect(() => {
    if (!employeeContextMenu) return undefined;
    function dismissOutside(event) {
      if (!employeeContextMenuRef.current?.contains(event.target)) setEmployeeContextMenu(null);
    }
    function dismissOnEscape(event) {
      if (event.key === "Escape") setEmployeeContextMenu(null);
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [employeeContextMenu]);

  function applyFilterPreset(preset) {
    const config = preset?.config;
    if (!config) return;
    setMonth(config.month);
    setDate(config.date);
    setSearchQuery(config.searchQuery || "");
    setSelectedTeam(config.selectedTeam || "all");
    setSelectedSalesZone(config.selectedSalesZone || "all");
    setKpiRange(config.kpiRange || { min: 0, max: 100 });
    setSortField(config.sortField || "totalKpi");
    setSortDirection(config.sortDirection === "asc" ? "asc" : "desc");
    setVisibleColumns({ ...DEFAULT_VISIBLE, ...(config.visibleColumns || {}) });
    setColumnWidths({ ...DEFAULT_WIDTHS, ...(config.columnWidths || {}) });
    setRowHeight(config.rowHeight || 46);
    setShowFilters(config.showFilters === true);
    setShowColumnSelector(config.showColumnSelector === true);
  }

  const loadDashboardData = useCallback(async (nextMonth, nextDate) => {
    const hasData = Boolean(dataRef.current);
    if (hasData) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      if (!window.qaDesk?.dashboard?.summary) {
        setError("Dashboard API is not available. Restart the desktop app.");
        return;
      }
      const dashboardResult = await window.qaDesk.dashboard.summary({
        month: nextMonth,
        date: nextDate,
        includeDailyMetrics: true,
      });
      if (!dashboardResult.ok) {
        setError(dashboardResult.message || "Dashboard data could not be loaded.");
        return;
      }
      setDashboardData(dashboardResult);
    } catch {
      setError("Dashboard data could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadFilterPresets() {
      try {
        if (!window.qaDesk?.dashboard?.filtersGet) {
          throw new Error("Saved dashboard filters are unavailable. Restart the desktop app.");
        }
        const result = await window.qaDesk.dashboard.filtersGet();
        if (!result.ok) throw new Error(result.message || "Saved dashboard filters could not be loaded.");
        if (!active) return;
        const presets = Array.isArray(result.presets) ? result.presets : [];
        const defaultId = presets.some((preset) => preset.id === result.defaultPresetId) ? result.defaultPresetId : "";
        setFilterPresets(presets);
        setDefaultPresetId(defaultId);
        setSelectedPresetId(defaultId);
        setAutoApplyPreset(Boolean(defaultId));
        const defaultPreset = presets.find((preset) => preset.id === defaultId);
        if (defaultPreset) {
          setPresetName(defaultPreset.name || "");
          applyFilterPreset(defaultPreset);
        }
      } catch (loadError) {
        if (active) setPresetsError(loadError.message || "Saved dashboard filters could not be loaded.");
      } finally {
        if (active) setPresetsReady(true);
      }
    }
    setPresetsReady(false);
    void loadFilterPresets();
    return () => { active = false; };
  }, [user?.id]);

  useEffect(() => {
    if (!presetsReady) return;
    void loadDashboardData(month, date);
  }, [month, date, loadDashboardData, presetsReady]);

  useEffect(() => {
    if (!qualityEmployee) return undefined;
    let active = true;
    async function loadQualityCalls() {
      setQualityCallsLoading(true);
      setQualityCallsError("");
      setQualityCallData(null);
      try {
        if (!window.qaDesk?.qualityEvaluation?.callList) {
          throw new Error("Quality review data is unavailable. Restart the desktop app.");
        }
        const result = await window.qaDesk.qualityEvaluation.callList(qualityEmployee.id, month);
        if (!result?.ok) throw new Error(result?.message || "Quality reviews could not be loaded.");
        if (active) setQualityCallData(result);
      } catch (loadError) {
        if (active) setQualityCallsError(loadError.message || "Quality reviews could not be loaded.");
      } finally {
        if (active) setQualityCallsLoading(false);
      }
    }
    void loadQualityCalls();
    return () => { active = false; };
  }, [qualityEmployee?.id, month]);

  useEffect(() => {
    function onMove(event) {
      const drag = dragRef.current;
      if (!drag) return;
      if (drag.type === "column") {
        const width = Math.max(64, drag.startWidth + event.clientX - drag.startX);
        setColumnWidths((current) => ({ ...current, [drag.key]: width }));
      } else if (drag.type === "row") {
        setRowHeight(Math.max(36, Math.min(88, drag.startHeight + event.clientY - drag.startY)));
      }
    }
    function onUp() {
      dragRef.current = null;
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const customKpiColumns = useMemo(() => {
    const names = new Set(dashboardData?.customKpiColumns || []);
    for (const employee of dashboardData?.employees || []) {
      for (const kpi of employee.customKpis || []) {
        if (kpi?.name) names.add(kpi.name);
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b)).map((name) => ({
      key: customColumnKey(name),
      label: name,
      customName: name,
    }));
  }, [dashboardData]);

  useEffect(() => {
    if (!customKpiColumns.length) return;
    setVisibleColumns((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const column of customKpiColumns) {
        if (next[column.key] === undefined) {
          next[column.key] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    setColumnWidths((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const column of customKpiColumns) {
        if (next[column.key] === undefined) {
          next[column.key] = 140;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [customKpiColumns]);

  const columnDefinitions = useMemo(() => [...BASE_COLUMNS, ...customKpiColumns], [customKpiColumns]);
  const visibleDefs = columnDefinitions.filter((column) => visibleColumns[column.key]);
  const tableWidth = visibleDefs.reduce((sum, column) => sum + (columnWidths[column.key] || 120), 0);

  const uniqueTeams = useMemo(() => {
    if (!dashboardData?.employees) return [];
    return [...new Set(dashboardData.employees.map((employee) => employee.teamName).filter(Boolean))].sort();
  }, [dashboardData]);

  const dayOptions = useMemo(() => {
    const count = dashboardData?.daysInMonth || daysInMonth(month);
    return Array.from({ length: count }, (_, index) => {
      const day = String(index + 1).padStart(2, "0");
      return { value: `${month}-${day}`, label: day };
    });
  }, [dashboardData, month]);

  const filteredEmployees = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return (dashboardData?.employees || []).filter((employee) => {
      const matchesSearch = !query || [employee.fullName, employee.code3cx, employee.awfarCode, employee.teamName]
        .some((value) => String(value || "").toLowerCase().includes(query));
      const matchesTeam = selectedTeam === "all" || employee.teamName === selectedTeam;
      const matchesSalesZone = selectedSalesZone === "all" || employee.salesZone === selectedSalesZone;
      const matchesKpi = employee.totalKpi >= kpiRange.min && employee.totalKpi <= kpiRange.max;
      return matchesSearch && matchesTeam && matchesSalesZone && matchesKpi;
    });
  }, [dashboardData, searchQuery, selectedTeam, selectedSalesZone, kpiRange]);

  const sortedEmployees = useMemo(() => {
    const customColumn = customKpiColumns.find((column) => column.key === sortField);
    const next = [...filteredEmployees];
    next.sort((a, b) => {
      const aVal = sortValue(a, sortField, customColumn?.customName);
      const bVal = sortValue(b, sortField, customColumn?.customName);
      const comparison = typeof aVal === "number" && typeof bVal === "number"
        ? aVal - bVal
        : String(aVal ?? "").localeCompare(String(bVal ?? ""));
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return next;
  }, [filteredEmployees, sortField, sortDirection, customKpiColumns]);

  const stats = useMemo(() => {
    const count = sortedEmployees.length;
    const avgKpi = count ? sortedEmployees.reduce((sum, employee) => sum + employee.totalKpi, 0) / count : 0;
    const avgQuality = count ? sortedEmployees.reduce((sum, employee) => sum + employee.qualityPercent, 0) / count : 0;
    const top = count ? sortedEmployees.reduce((best, employee) => employee.totalKpi > best.totalKpi ? employee : best) : null;
    return {
      total: dashboardData?.employees?.length || 0,
      filtered: count,
      avgKpi,
      avgQuality,
      green: sortedEmployees.filter((employee) => employee.salesZone === "Green").length,
      yellow: sortedEmployees.filter((employee) => employee.salesZone === "Yellow").length,
      red: sortedEmployees.filter((employee) => employee.salesZone === "Red").length,
      sales: sortedEmployees.reduce((sum, employee) => sum + (Number(employee.sales) || 0), 0),
      calls: sortedEmployees.reduce((sum, employee) => sum + (Number(employee.dailyCalls) || 0), 0),
      missedCalls: sortedEmployees.reduce((sum, employee) => sum + (Number(employee.dailyMissedCalls) || 0), 0),
      talk: sortedEmployees.reduce((sum, employee) => sum + (Number(employee.dailyTalkingTime) || 0), 0),
      topName: top?.fullName || "—",
      topKpi: top ? Number(top.totalKpi) || 0 : 0,
    };
  }, [sortedEmployees, dashboardData]);

  function handleSort(field) {
    if (sortField === field) {
      setSortDirection((direction) => direction === "asc" ? "desc" : "asc");
      return;
    }
    setSortField(field);
    setSortDirection("desc");
  }

  function startColumnResize(key, event) {
    event.preventDefault();
    event.stopPropagation();
    dragRef.current = {
      type: "column",
      key,
      startX: event.clientX,
      startWidth: columnWidths[key] || 120,
    };
  }

  function startRowResize(event) {
    event.preventDefault();
    dragRef.current = {
      type: "row",
      startY: event.clientY,
      startHeight: rowHeight,
    };
  }

  function changeMonth(nextMonth) {
    setMonthlyMetric(null);
    setMonthlyMetricError("");
    setManualKpiEmployee(null);
    setMonth(nextMonth);
    setDate(clampDateToMonth(nextMonth, date));
  }

  function openManualKpiEditor(employee) {
    setMonthlyMetric(null);
    setManualKpiError("");
    setManualKpiValue(String(Number(employee.manualKpi) || 0));
    setManualKpiEmployee(employee);
  }

  function openEmployeeContextMenu(event, employee) {
    event.preventDefault();
    const menuWidth = 264;
    const menuHeight = 188;
    setEmployeeContextMenu({
      employee,
      month: localStamp().month,
      x: Math.min(event.clientX, Math.max(8, window.innerWidth - menuWidth - 8)),
      y: Math.min(event.clientY, Math.max(8, window.innerHeight - menuHeight - 8)),
    });
  }

  async function openMonthlyMetric(employee, metric) {
    setManualKpiEmployee(null);
    setMonthlyMetric({ employeeId: employee.id, metric });
    setMonthlyMetricError("");

    if (Array.isArray(employee.dailyMetrics) && employee.dailyMetrics.length > 0) {
      setMonthlyMetricLoading(false);
      return;
    }

    setMonthlyMetricLoading(true);
    try {
      const refreshResult = await window.qaDesk?.pageCache?.refreshPage?.();
      if (!refreshResult?.ok) {
        throw new Error(refreshResult?.message || "Dashboard cache could not be refreshed.");
      }

      const result = await window.qaDesk?.dashboard?.summary?.({
        month,
        date,
        includeDailyMetrics: true,
      });
      if (!result?.ok) {
        throw new Error(result?.message || "Daily dashboard details could not be loaded.");
      }

      setDashboardData(result);
      const updatedEmployee = result.employees?.find((item) => item.id === employee.id);
      if (!Array.isArray(updatedEmployee?.dailyMetrics) || updatedEmployee.dailyMetrics.length === 0) {
        throw new Error("Daily details are missing from the running desktop process. Fully close and reopen the app, then try again.");
      }
    } catch (error) {
      setMonthlyMetricError(error instanceof Error ? error.message : String(error));
    } finally {
      setMonthlyMetricLoading(false);
    }
  }

  async function saveManualKpi() {
    if (!manualKpiEmployee) return;
    const rawValue = manualKpiValue.trim();
    const value = Number(rawValue);
    if (rawValue && (!Number.isFinite(value) || value < 0 || value > 100)) {
      setManualKpiError("Enter a Manual KPI from 0 to 100, or leave it blank to clear the override.");
      return;
    }

    setManualKpiSaving(true);
    setManualKpiError("");
    try {
      const updateManualKpi = window.qaDesk?.employees?.updateManualKpi;
      if (!updateManualKpi) {
        throw new Error("Manual KPI editing is unavailable. Restart the desktop app and try again.");
      }
      const result = await updateManualKpi({
        month,
        updates: { [manualKpiEmployee.id]: rawValue ? value : "" },
      });
      if (!result?.ok) {
        throw new Error(result?.message || "Manual KPI could not be saved.");
      }
      setManualKpiEmployee(null);
      await loadDashboardData(month, date);
    } catch (saveError) {
      setManualKpiError(saveError.message || "Manual KPI could not be saved. Check the database connection and try again.");
    } finally {
      setManualKpiSaving(false);
    }
  }

  function currentFilterConfig() {
    return {
      month,
      date,
      searchQuery,
      selectedTeam,
      selectedSalesZone,
      kpiRange,
      sortField,
      sortDirection,
      visibleColumns,
      columnWidths,
      rowHeight,
      showFilters,
      showColumnSelector,
    };
  }

  async function saveFilterPreset() {
    const name = presetName.trim();
    if (!name) {
      setPresetsError("Enter a name for this saved dashboard filter.");
      return;
    }
    setPresetsBusy(true);
    setPresetsError("");
    try {
      const result = await window.qaDesk.dashboard.filtersSave({
        id: selectedPresetId || undefined,
        name,
        config: currentFilterConfig(),
      });
      if (!result.ok) throw new Error(result.message || "Dashboard filter could not be saved.");
      const nextPresets = filterPresets.some((preset) => preset.id === result.preset.id)
        ? filterPresets.map((preset) => preset.id === result.preset.id ? result.preset : preset)
        : [...filterPresets, result.preset];
      setFilterPresets(nextPresets);
      setSelectedPresetId(result.preset.id);
      setPresetName(result.preset.name);
      if (autoApplyPreset) {
        const defaultResult = await window.qaDesk.dashboard.filtersSetDefault(result.preset.id);
        if (!defaultResult.ok) throw new Error(defaultResult.message || "Filter saved, but the default could not be updated.");
        setDefaultPresetId(result.preset.id);
      }
    } catch (saveError) {
      setPresetsError(saveError.message || "Dashboard filter could not be saved.");
    } finally {
      setPresetsBusy(false);
    }
  }

  async function setPresetAsDefault(enabled) {
    if (!selectedPresetId) return;
    setPresetsBusy(true);
    setPresetsError("");
    try {
      const id = enabled ? selectedPresetId : "";
      const result = await window.qaDesk.dashboard.filtersSetDefault(id);
      if (!result.ok) throw new Error(result.message || "Default dashboard filter could not be updated.");
      setDefaultPresetId(id);
      setAutoApplyPreset(Boolean(id));
    } catch (defaultError) {
      setPresetsError(defaultError.message || "Default dashboard filter could not be updated.");
    } finally {
      setPresetsBusy(false);
    }
  }

  async function deleteFilterPreset() {
    if (!selectedPresetId) return;
    setPresetsBusy(true);
    setPresetsError("");
    try {
      const result = await window.qaDesk.dashboard.filtersDelete(selectedPresetId);
      if (!result.ok) throw new Error(result.message || "Saved dashboard filter could not be deleted.");
      setFilterPresets((presets) => presets.filter((preset) => preset.id !== selectedPresetId));
      if (defaultPresetId === selectedPresetId) setDefaultPresetId("");
      setSelectedPresetId("");
      setPresetName("");
      setAutoApplyPreset(false);
    } catch (deleteError) {
      setPresetsError(deleteError.message || "Saved dashboard filter could not be deleted.");
    } finally {
      setPresetsBusy(false);
    }
  }

  function resetFilters() {
    setSearchQuery("");
    setSelectedTeam("all");
    setSelectedSalesZone("all");
    setKpiRange({ min: 0, max: 100 });
  }

  function toggleColumn(column) {
    setVisibleColumns((prev) => ({ ...prev, [column]: !prev[column] }));
  }

  function resetColumns() {
    const next = { ...DEFAULT_VISIBLE };
    customKpiColumns.forEach((column) => {
      next[column.key] = true;
    });
    setVisibleColumns(next);
  }

  function exportToExcel() {
    import("xlsx").then((XLSX) => {
      const headers = visibleDefs.map((column) => column.label);
      const rows = sortedEmployees.map((employee) => {
        const row = {};
        if (visibleColumns.fullName) row.Employee = employee.fullName;
        if (visibleColumns.code3cx) row["3CX"] = employee.code3cx || "—";
        if (visibleColumns.awfarCode) row.Awfar = employee.awfarCode || "—";
        if (visibleColumns.teamName) row.Team = employee.teamName;
        if (visibleColumns.hireDate) row.Hire = formatDate(employee.hireDate);
        if (visibleColumns.sales) row.Sales = `${employee.sales.toLocaleString()} (${employee.salesZone})`;
        if (visibleColumns.expectedSales) {
          const expected = calculateExpectedSales(employee, month, date);
          const expectedZone = expected.expectedZone || "Below";
          const arrow = expectedZone === "Green" ? "↑" : expectedZone === "Red" ? "↓" : "→";
          row["Expected Sales"] = `${expected.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${arrow} (${expectedZone})`;
        }
        if (visibleColumns.dailyCalls) row.Calls = employee.dailyCalls.toLocaleString();
        if (visibleColumns.dailyMissedCalls) row.Unanswered = employee.dailyMissedCalls.toLocaleString();
        if (visibleColumns.dailyTalkingTime) row["Talk Time"] = formatTime(employee.dailyTalkingTime);
        if (visibleColumns.monthlyTalkingTime) row["M. Talk"] = formatTime(employee.monthlyTalkingTime);
        if (visibleColumns.monthlyCalls) row["M. Calls"] = employee.monthlyCalls.toLocaleString();
        if (visibleColumns.monthlyMissedCalls) row["M. Unanswered"] = employee.monthlyMissedCalls.toLocaleString();
        if (visibleColumns.talkingTimePercent) row["Talk %"] = `${formatNumber(employee.talkingTimePercent)}%`;
        if (visibleColumns.callsPercent) row["Calls %"] = `${formatNumber(employee.callsPercent)}%`;
        if (visibleColumns.qualityPercent) row["Quality %"] = `${formatNumber(employee.qualityPercent, 2)}%`;
        if (visibleColumns.manualKpi) row["Manual KPI"] = employee.manualKpi > 0 ? `${formatNumber(employee.manualKpi)}%` : "—";
        if (visibleColumns.totalKpi) row.KPI = `${formatNumber(employee.totalKpi)}%`;
        customKpiColumns.forEach((column) => {
          if (!visibleColumns[column.key]) return;
          const kpi = getCustomKpi(employee, column.customName);
          row[column.label] = kpi
            ? `${formatNumber(kpi.weightedPercent)}% | ${Number(kpi.actual || 0).toLocaleString()} / ${Number(kpi.target || 0).toLocaleString()}`
            : "—";
        });
        return row;
      });
      const wsData = [headers, ...rows.map((row) => headers.map((header) => row[header]))];
      const workbook = XLSX.utils.book_new();
      const worksheet = XLSX.utils.aoa_to_sheet(wsData);
      worksheet["!cols"] = headers.map(() => ({ wch: 18 }));
      XLSX.utils.book_append_sheet(workbook, worksheet, "Dashboard");
      XLSX.writeFile(workbook, `QA_Dashboard_${date}.xlsx`);
    }).catch(() => {
      setError("Excel export is not available.");
    });
  }

  async function sendEmailReport() {
    if (!window.qaDesk?.dashboard?.sendEmail) {
      setError("Email API is not available. Restart the desktop app.");
      return;
    }
    
    if (sortedEmployees.length === 0) {
      setError("No employees to send in the email. Adjust your filters.");
      return;
    }

    setSendingEmail(true);
    setError("");
    
    try {
      const result = await window.qaDesk.dashboard.sendEmail({
        employees: sortedEmployees,
        visibleColumns,
        columnDefinitions,
        date,
        sortField,
        sortDirection,
      });

      if (!result.ok) {
        setError(result.message || "Email could not be sent.");
      } else {
        setError(result.message || "Email sent successfully!");
      }
    } catch (err) {
      setError("Email could not be sent by the central mail service. Check your connection and try again.");
    } finally {
      setSendingEmail(false);
    }
  }

  const sortMark = (field) => sortField === field ? (sortDirection === "asc" ? " ↑" : " ↓") : "";
  const headerCell = (key, label, extraClass = "") => visibleColumns[key] && (
    <th
      key={key}
      className={extraClass}
      style={{ width: columnWidths[key] || 120, minWidth: columnWidths[key] || 120 }}
      onClick={() => handleSort(key)}
    >
      <span>{label}{sortMark(key)}</span>
      <WidthHandle onStart={(event) => startColumnResize(key, event)} />
    </th>
  );

  if (loading && !dashboardData) {
    return <div className="dashboard-page"><div className="dash-loading">Loading performance data…</div></div>;
  }

  if (qualityEmployee) {
    return (
      <QualityReviewPage
        employee={qualityEmployee}
        month={month}
        months={months}
        onMonthChange={(nextMonth) => {
          if (nextMonth === month) return;
          setQualityCallsLoading(true);
          setQualityCallsError("");
          setQualityCallData(null);
          changeMonth(nextMonth);
        }}
        onBack={() => setQualityEmployee(null)}
        loading={qualityCallsLoading}
        error={qualityCallsError}
        data={qualityCallData}
      />
    );
  }

  return (
    <div className="dashboard-page" style={{ "--dash-row-h": `${rowHeight}px` }}>
      <header className="dash-header">
        <div className="dash-hero">
          <div className="dash-hero-copy">
            <span className="dash-kicker">NORTHSTAR · PERFORMANCE</span>
            <h1>Dashboard</h1>
            <p>Track team activity, sales progress, and quality performance for the selected period.</p>
            <span className="dash-date"><CalendarDays size={14} />{formatDate(date)}</span>
          </div>
          <div className="dash-hero-controls">
            <label className="dash-period-label">
              <span>Reporting period</span>
              <div className="dash-period-group" aria-label="Period">
                <select value={month} onChange={(event) => changeMonth(event.target.value)} aria-label="Month">
                  {months.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
                <select value={date} onChange={(event) => setDate(event.target.value)} aria-label="Day">
                  {dayOptions.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </div>
            </label>
            <button type="button" className="dash-refresh" disabled={refreshing} onClick={async () => {
              const cacheResult = await window.qaDesk.pageCache.refreshPage();
              if (!cacheResult?.ok) {
                setError(cacheResult?.message || "Dashboard cache could not be refreshed.");
                return;
              }
              await loadDashboardData(month, date);
            }}>
              <RefreshCw size={15} className={refreshing ? "is-spinning" : ""} />
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
        </div>
        <div className="dash-toolbar">
          <label className="dash-search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Search employees, IDs, or teams"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </label>
          <div className="dash-actions">
            <button type="button" className={showFilters ? "is-on" : ""} onClick={() => setShowFilters((value) => !value)}>
              <Filter size={15} /> Filters
            </button>
            <button type="button" className={showColumnSelector ? "is-on" : ""} onClick={() => setShowColumnSelector((value) => !value)}>
              <Columns3 size={15} /> Columns
            </button>
            {!showOverview && <button type="button" onClick={() => setShowOverview(true)}>
              <Eye size={15} /> Show overview
            </button>}
            {!showSavedViews && <button type="button" onClick={() => setShowSavedViews(true)}>
              <Bookmark size={15} /> Show saved views
            </button>}
            <button type="button" className="dash-export" onClick={exportToExcel}>
              <Download size={15} /> Export Excel
            </button>
            {can("canSendEmails") && <button type="button" className="dash-email" onClick={sendEmailReport} disabled={sendingEmail}>
              <Mail size={15} /> {sendingEmail ? "Sending…" : "Email report"}
            </button>}
          </div>
        </div>
      </header>

      {error && <div className="dash-error" role="alert">{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss"><X size={14} /></button></div>}
      {presetsError && <div className="dash-error" role="alert">{presetsError}<button type="button" onClick={() => setPresetsError("")} aria-label="Dismiss"><X size={14} /></button></div>}

      {showOverview && <section className="dash-overview" aria-label="Performance overview">
        <div className="dash-section-heading">
          <div><span>OVERVIEW</span><h2>Performance at a glance</h2></div>
          <p>Based on {stats.filtered.toLocaleString()} employees in the current view</p>
          <button type="button" className="dash-section-toggle" onClick={() => setShowOverview(false)} aria-label="Hide performance overview">
            <EyeOff size={14} /> Hide
          </button>
        </div>
        <div className="dash-metrics dash-primary-metrics" aria-label="Workforce performance summary">
          <div className="dash-metric"><span className="dash-metric-label"><Users size={16} />Total employees</span><strong>{stats.total.toLocaleString()}</strong><small>Active workforce</small></div>
          <div className="dash-metric"><span className="dash-metric-label"><Eye size={16} />Employees in view</span><strong>{stats.filtered.toLocaleString()}</strong><small>Matching current filters</small></div>
          <div className="dash-metric dash-metric-highlight"><span className="dash-metric-label"><Gauge size={16} />Average KPI</span><strong>{stats.filtered ? `${formatNumber(stats.avgKpi)}%` : "—"}</strong><small>Across employees in view</small></div>
          <div className="dash-metric"><span className="dash-metric-label"><ChartNoAxesCombined size={16} />Total Sales</span><strong>{stats.sales.toLocaleString()}</strong><small>Across employees in the current view</small></div>
          <div className="dash-metric dash-zones">
            <span className="dash-metric-label"><ShieldCheck size={16} />Sales zones</span>
            <strong>
              <b className="is-green">{stats.green}<small>Green</small></b>
              <b className="is-yellow">{stats.yellow}<small>Yellow</small></b>
              <b className="is-red">{stats.red}<small>Red</small></b>
            </strong>
            <small>Current sales distribution</small>
          </div>
        </div>
        <div className="dash-activity-heading"><span>DAILY ACTIVITY</span><span>{formatDate(date)}</span></div>
        <div className="dash-metrics dash-activity-metrics" aria-label="Daily activity summary">
          <div className="dash-metric"><span className="dash-metric-label"><PhoneCall size={16} />Calls today</span><strong>{stats.calls.toLocaleString()}</strong><small>Total calls logged</small></div>
          <div className="dash-metric"><span className="dash-metric-label"><PhoneMissed size={16} />Unanswered</span><strong className="is-warning">{stats.missedCalls.toLocaleString()}</strong><small>Missed calls today</small></div>
          <div className="dash-metric"><span className="dash-metric-label"><Clock3 size={16} />Talk time</span><strong>{formatTime(stats.talk)}</strong><small>Total talking time</small></div>
          <div className="dash-metric"><span className="dash-metric-label"><Star size={16} />Quality score</span><strong>{stats.filtered ? `${formatNumber(stats.avgQuality)}%` : "—"}</strong><small>Weighted average</small></div>
          <div className="dash-metric dash-top-metric"><span className="dash-metric-label"><Gauge size={16} />Top KPI performer</span><strong title={stats.topName}>{stats.topName}</strong><small>{stats.filtered ? `${formatNumber(stats.topKpi)}% KPI score` : "No employees in view"}</small></div>
        </div>
      </section>}

      {showSavedViews && <section className="dash-presets-panel" aria-label="Saved dashboard filters">
        <div className="dash-presets-heading"><span className="dash-tool-icon"><Bookmark size={16} /></span><div><h3>Saved views</h3><p>Save and reapply your preferred dashboard filters.</p></div>
          <button type="button" className="dash-section-toggle" onClick={() => setShowSavedViews(false)} aria-label="Hide saved views">
            <EyeOff size={14} /> Hide
          </button>
        </div>
        <div className="dash-presets" aria-label="Saved dashboard filters">
          <div className="dash-preset-title"><Bookmark size={15} /><strong>Saved filters</strong></div>
          <select
            value={selectedPresetId}
            onChange={(event) => {
              const id = event.target.value;
              const preset = filterPresets.find((item) => item.id === id);
              setSelectedPresetId(id);
              setPresetName(preset?.name || "");
              setAutoApplyPreset(Boolean(id && id === defaultPresetId));
            }}
            disabled={!presetsReady || presetsBusy}
            aria-label="Choose a saved dashboard filter"
          >
            <option value="">New filter</option>
            {filterPresets.map((preset) => <option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select>
          <input
            type="text"
            maxLength={80}
            value={presetName}
            onChange={(event) => setPresetName(event.target.value)}
            placeholder="Filter name"
            aria-label="Saved filter name"
            disabled={!presetsReady || presetsBusy}
          />
          <button type="button" onClick={saveFilterPreset} disabled={!presetsReady || presetsBusy}>
            <Save size={14} /> {presetsBusy ? "Saving…" : "Save current"}
          </button>
          <button
            type="button"
            onClick={() => applyFilterPreset(filterPresets.find((preset) => preset.id === selectedPresetId))}
            disabled={!selectedPresetId || presetsBusy}
          >
            Apply
          </button>
          <button type="button" className="dash-preset-delete" onClick={deleteFilterPreset} disabled={!selectedPresetId || presetsBusy} aria-label="Delete saved filter">
            <Trash2 size={14} />
          </button>
          <label className="dash-preset-default">
            <input
              type="checkbox"
              checked={autoApplyPreset}
              disabled={!selectedPresetId || presetsBusy}
              onChange={(event) => void setPresetAsDefault(event.target.checked)}
            />
            Apply automatically when Dashboard opens
          </label>
        </div>
      </section>}

      {showFilters && (
        <section className="dash-panel">
          <div className="dash-tool-section-heading"><span className="dash-tool-icon"><Filter size={16} /></span><div><h3>Filter employees</h3><p>Refine the results by team, sales zone, or KPI score.</p></div></div>
          <label>
            Team
            <select value={selectedTeam} onChange={(event) => setSelectedTeam(event.target.value)}>
              <option value="all">All teams</option>
              {uniqueTeams.map((team) => <option key={team} value={team}>{team}</option>)}
            </select>
          </label>
          <label>
            Sales zone
            <select value={selectedSalesZone} onChange={(event) => setSelectedSalesZone(event.target.value)}>
              <option value="all">All zones</option>
              <option value="Green">Green</option>
              <option value="Yellow">Yellow</option>
              <option value="Red">Red</option>
              <option value="Below">Below</option>
            </select>
          </label>
          <label>
            KPI from
            <input type="number" min="0" max="100" value={kpiRange.min} onChange={(event) => setKpiRange((range) => ({ ...range, min: Number(event.target.value) }))} />
          </label>
          <label>
            KPI to
            <input type="number" min="0" max="100" value={kpiRange.max} onChange={(event) => setKpiRange((range) => ({ ...range, max: Number(event.target.value) }))} />
          </label>
          <button type="button" className="dash-reset" onClick={resetFilters}><X size={14} /> Reset filters</button>
        </section>
      )}

      {showColumnSelector && (
        <section className="dash-columns">
          <div className="dash-columns-head">
            <div className="dash-tool-section-heading"><span className="dash-tool-icon"><Columns3 size={16} /></span><div><h3>Choose table columns</h3><p>Show only the employee metrics you need.</p></div></div>
            <button type="button" onClick={resetColumns}>Show all</button>
          </div>
          <div className="dash-columns-grid">
            {columnDefinitions.map((column) => (
              <label key={column.key}>
                <input type="checkbox" checked={Boolean(visibleColumns[column.key])} onChange={() => toggleColumn(column.key)} />
                <span>{visibleColumns[column.key] ? <Check size={10} /> : null}</span>
                {column.label}
              </label>
            ))}
          </div>
        </section>
      )}

      <section className="dash-table-panel">
        <header className="dash-table-heading">
          <div><span>EMPLOYEE DETAILS</span><h2>Performance breakdown</h2><p>Sort by a column or resize it to customize your view.</p></div>
          <span className="dash-result-count"><strong>{sortedEmployees.length.toLocaleString()}</strong> employees</span>
        </header>
        <div className="dash-table-wrap">
          <table className="dash-table" style={{ width: Math.max(tableWidth, 960) }}>
          <colgroup>
            {visibleDefs.map((column) => (
              <col key={column.key} style={{ width: columnWidths[column.key] || 120 }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {headerCell("fullName", "Employee", "is-sticky")}
              {headerCell("code3cx", "3CX")}
              {headerCell("awfarCode", "Awfar")}
              {headerCell("teamName", "Team")}
              {headerCell("hireDate", "Hire")}
              {headerCell("sales", "Sales")}
              {headerCell("expectedSales", "Expected Sales")}
              {headerCell("dailyCalls", "Calls")}
              {headerCell("dailyMissedCalls", "Unanswered")}
              {headerCell("dailyTalkingTime", "Talk Time")}
              {headerCell("monthlyTalkingTime", "M. Talk")}
              {headerCell("monthlyCalls", "M. Calls")}
              {headerCell("monthlyMissedCalls", "M. Unanswered")}
              {headerCell("talkingTimePercent", "Talk %")}
              {headerCell("callsPercent", "Calls %")}
              {headerCell("qualityPercent", "Quality %")}
              {headerCell("manualKpi", "Manual KPI")}
              {headerCell("totalKpi", "KPI")}
              {customKpiColumns.map((column) => headerCell(column.key, column.label))}
            </tr>
          </thead>
          <tbody>
            {sortedEmployees.map((employee) => (
              <tr key={`${employee.id}-${date}`} className={employee.salesZone === "Green" ? "is-green" : employee.salesZone === "Yellow" ? "is-yellow" : employee.salesZone === "Red" ? "is-red" : ""}>
                {visibleColumns.fullName && (
                  <td
                    className="is-sticky dash-name"
                    style={{ width: columnWidths.fullName }}
                    onContextMenu={(event) => openEmployeeContextMenu(event, employee)}
                  >
                    {onOpenAgentProfile
                      ? <button type="button" className="dash-employee-link" onClick={() => onOpenAgentProfile(employee)}>{employee.fullName}</button>
                      : <strong>{employee.fullName}</strong>}
                    <small>{employee.employeeType || ""}</small>
                  </td>
                )}
                {visibleColumns.code3cx && <td>{employee.code3cx || "—"}</td>}
                {visibleColumns.awfarCode && <td>{employee.awfarCode || "—"}</td>}
                {visibleColumns.teamName && <td>{employee.teamName}</td>}
                {visibleColumns.hireDate && <td>{formatDate(employee.hireDate)}</td>}
                {visibleColumns.sales && (
                  <td>
                    <span className={`dash-zone is-${String(employee.salesZone || "below").toLowerCase()}`}>
                      {Number(employee.sales || 0).toLocaleString()} · {employee.salesZone}
                    </span>
                  </td>
                )}
                {visibleColumns.expectedSales && (() => {
                  const expected = calculateExpectedSales(employee, month, date);
                  const currentZone = employee.salesZone || "Below";
                  const expectedZone = expected.expectedZone || "Below";
                  const isGreen = expectedZone === "Green";
                  const isYellow = expectedZone === "Yellow";
                  const isRed = expectedZone === "Red";
                  const arrow = isGreen ? "↑" : isRed ? "↓" : "→";
                  const zoneClass = isGreen ? "is-green" : isRed ? "is-red" : isYellow ? "is-yellow" : "is-below";

                  // Check if zone will change
                  const zoneWillChange = currentZone !== expectedZone;
                  const zoneChangeText = zoneWillChange ? ` (${currentZone} → ${expectedZone})` : ` (${expectedZone})`;

                  return (
                    <td>
                      <span className={`dash-zone ${zoneClass}`} title={`Current: ${employee.sales} (${currentZone}) | Expected: ${expected.value.toFixed(2)} (${expectedZone}) | Daily rate: ${expected.dailyRate.toFixed(2)} | Days elapsed: ${expected.daysElapsed} | Days remaining: ${expected.daysRemaining}`}>
                        {expected.value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {arrow}{zoneChangeText}
                      </span>
                    </td>
                  );
                })()}
                {visibleColumns.dailyCalls && <td className="is-num">{Number(employee.dailyCalls || 0).toLocaleString()}</td>}
                {visibleColumns.dailyMissedCalls && <td className="is-num" style={{ color: "#d97706" }}>{Number(employee.dailyMissedCalls || 0).toLocaleString()}</td>}
                {visibleColumns.dailyTalkingTime && <td className="is-num">{formatTime(employee.dailyTalkingTime)}</td>}
                {visibleColumns.monthlyTalkingTime && (
                  <td className="is-num">
                    <button
                      type="button"
                      className="dash-monthly-metric-link"
                      disabled={refreshing || dashboardData?.month !== month}
                      onClick={() => openMonthlyMetric(employee, "monthlyTalkingTime")}
                      aria-haspopup="dialog"
                      aria-label={`View ${month} daily talk time for ${employee.fullName}`}
                      title={`View daily talk time for ${employee.fullName}`}
                    >
                      {formatTime(employee.monthlyTalkingTime)}
                    </button>
                  </td>
                )}
                {visibleColumns.monthlyCalls && (
                  <td className="is-num">
                    <button
                      type="button"
                      className="dash-monthly-metric-link"
                      disabled={refreshing || dashboardData?.month !== month}
                      onClick={() => openMonthlyMetric(employee, "monthlyCalls")}
                      aria-haspopup="dialog"
                      aria-label={`View ${month} daily calls for ${employee.fullName}`}
                      title={`View daily calls for ${employee.fullName}`}
                    >
                      {Number(employee.monthlyCalls || 0).toLocaleString()}
                    </button>
                  </td>
                )}
                {visibleColumns.monthlyMissedCalls && (
                  <td className="is-num">
                    <button
                      type="button"
                      className="dash-monthly-metric-link is-unanswered"
                      disabled={refreshing || dashboardData?.month !== month}
                      onClick={() => openMonthlyMetric(employee, "monthlyMissedCalls")}
                      aria-haspopup="dialog"
                      aria-label={`View ${month} daily unanswered calls for ${employee.fullName}`}
                      title={`View daily unanswered calls for ${employee.fullName}`}
                    >
                      {Number(employee.monthlyMissedCalls || 0).toLocaleString()}
                    </button>
                  </td>
                )}
                {visibleColumns.talkingTimePercent && (
                  <td>
                    <WeightCell
                      earned={employee.talkingTimePercent}
                      weight={employee.talkingTimeWeight}
                      title={`Earned ${formatNumber(employee.talkingTimePercent)}% of ${formatNumber(employee.talkingTimeWeight || 0)}% talk weight`}
                    />
                  </td>
                )}
                {visibleColumns.callsPercent && (
                  <td>
                    <WeightCell
                      earned={employee.callsPercent}
                      weight={employee.callsWeight}
                      title={`Earned ${formatNumber(employee.callsPercent)}% of ${formatNumber(employee.callsWeight || 0)}% calls weight`}
                    />
                  </td>
                )}
                {visibleColumns.qualityPercent && (
                  <td>
                    <button
                      type="button"
                      className="dash-quality-review-link"
                      onClick={() => {
                        setQualityCallsLoading(true);
                        setQualityCallsError("");
                        setQualityCallData(null);
                        setQualityEmployee(employee);
                      }}
                      aria-label={`View quality reviews for ${employee.fullName}, ${formatNumber(employee.qualityPercent, 2)} percent`}
                      title={`View evaluated calls for ${employee.fullName}`}
                    >
                      <WeightCell
                        earned={employee.qualityPercent}
                        weight={employee.qualityWeight}
                        title={`Earned ${formatNumber(employee.qualityPercent, 2)}% of ${formatNumber(employee.qualityWeight || 0)}% quality weight`}
                      />
                    </button>
                  </td>
                )}
                {visibleColumns.manualKpi && (
                  <td>
                    <span className={employee.manualKpi > 0 ? "dash-manual-kpi" : "dash-empty"}>
                      {employee.manualKpi > 0 ? `${formatNumber(employee.manualKpi)}%` : "—"}
                    </span>
                  </td>
                )}
                {visibleColumns.totalKpi && (
                  <td>
                    {canEditManualKpi ? (
                      <button
                        type="button"
                        className="dash-kpi-edit"
                        disabled={refreshing || dashboardData?.month !== month}
                        onClick={() => openManualKpiEditor(employee)}
                        aria-haspopup="dialog"
                        aria-label={`Edit Manual KPI for ${employee.fullName} in ${month}`}
                        title={`Edit monthly Manual KPI for ${employee.fullName}`}
                      >
                        <span className={`dash-kpi is-${kpiTone(employee.totalKpi)}`}>{formatNumber(employee.totalKpi)}%</span>
                      </button>
                    ) : (
                      <span className={`dash-kpi is-${kpiTone(employee.totalKpi)}`}>{formatNumber(employee.totalKpi)}%</span>
                    )}
                  </td>
                )}
                {customKpiColumns.map((column) => visibleColumns[column.key] && (
                  <td key={column.key}>
                    <CustomKpiCell kpi={getCustomKpi(employee, column.customName)} />
                  </td>
                ))}
              </tr>
            ))}
            {!sortedEmployees.length && (
              <tr>
                <td colSpan={Math.max(1, visibleDefs.length)} className="dash-empty-row">
                  No employees match the current filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="dash-row-handle" onMouseDown={startRowResize} title="Drag to change row height" />
      </div>
      </section>

      <footer className="dash-foot">
        <span>{sortedEmployees.length} of {dashboardData?.employees?.length || 0} employees</span>
        <span>{date} · drag column edges to resize · drag the bar under the table to resize rows</span>
      </footer>
      {employeeContextMenu && (() => {
        const monthLabel = new Date(`${employeeContextMenu.month}-01T00:00:00`).toLocaleDateString("en-US", {
          month: "long",
          year: "numeric",
        });
        const employee = employeeContextMenu.employee;
        return (
          <div
            ref={employeeContextMenuRef}
            className="dash-employee-context-menu"
            role="menu"
            aria-label={`Actions for ${employee.fullName}`}
            style={{ left: employeeContextMenu.x, top: employeeContextMenu.y }}
          >
            <div className="dash-employee-context-heading">
              <strong>{employee.fullName}</strong>
              <small>Employee options</small>
            </div>
            <button type="button" role="menuitem" disabled={!onOpenAgentProfile} onClick={() => {
              setEmployeeContextMenu(null);
              onOpenAgentProfile?.(employee);
            }}>
              <Eye size={16} />
              <span>Open profile</span>
            </button>
            <button type="button" role="menuitem" disabled={!onOpenEmployeeEvaluations} onClick={() => {
              setEmployeeContextMenu(null);
              onOpenEmployeeEvaluations?.(employee, employeeContextMenu.month);
            }}>
              <PhoneCall size={16} />
              <span>Call evaluations · {monthLabel}</span>
            </button>
            <button type="button" role="menuitem" disabled={!onViewEmployeeDetails} onClick={() => {
              setEmployeeContextMenu(null);
              onViewEmployeeDetails?.(employee);
            }}>
              <Users size={16} />
              <span>Personal details</span>
            </button>
          </div>
        );
      })()}
      {monthlyMetric && (() => {
        const employee = dashboardData?.employees?.find((item) => item.id === monthlyMetric.employeeId);
        return employee ? (
          <MonthlyMetricDialog
            employee={employee}
            month={month}
            metric={monthlyMetric.metric}
            loading={monthlyMetricLoading}
            error={monthlyMetricError}
            onClose={() => setMonthlyMetric(null)}
          />
        ) : null;
      })()}
      {manualKpiEmployee && (
        <ManualKpiDialog
          employee={manualKpiEmployee}
          month={month}
          value={manualKpiValue}
          error={manualKpiError}
          saving={manualKpiSaving}
          onValueChange={setManualKpiValue}
          onClose={() => {
            if (manualKpiSaving) return;
            setManualKpiEmployee(null);
            setManualKpiError("");
          }}
          onSave={saveManualKpi}
        />
      )}
    </div>
  );
}
