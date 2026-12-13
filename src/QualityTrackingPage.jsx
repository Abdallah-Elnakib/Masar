import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CalendarDays,
  Check,
  CircleAlert,
  Filter,
  Headphones,
  Mail,
  MoreVertical,
  RefreshCw,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
  X,
  Zap,
  Award,
  Target,
  AlertTriangle,
  FileText,
  Calendar,
} from "lucide-react";
import "./quality-tracking.css";

function currentMonth() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function numberLabel(value) {
  return Number(value || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function dateLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

function monthChoices() {
  const choices = [];
  const now = new Date();
  for (let offset = 0; offset < 12; offset += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    const value = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    choices.push({
      value,
      label: date.toLocaleDateString("en-US", { month: "long", year: "numeric" }),
    });
  }
  return choices;
}

function getQualityScoreColor(score) {
  if (score == null) return "neutral";
  if (score >= 90) return "excellent";
  if (score >= 80) return "good";
  if (score >= 70) return "fair";
  return "poor";
}

function getProgressColor(percentage) {
  if (percentage >= 100) return "success";
  if (percentage >= 80) return "good";
  if (percentage >= 60) return "warning";
  return "danger";
}

export default function QualityTrackingPage({ user }) {
  const [month, setMonth] = useState(currentMonth());
  const [viewMode, setViewMode] = useState("employees"); // "employees", "teams", or "quality-owners"
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [teamFilter, setTeamFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [qualityFilter, setQualityFilter] = useState("all");
  const [qualityOwnerFilter, setQualityOwnerFilter] = useState("all");
  const [showFilters, setShowFilters] = useState(false);
  const [sortField, setSortField] = useState("teamName");
  const [sortDirection, setSortDirection] = useState("asc");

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

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.qualityTracking.summary({ month });
      if (!result.ok) {
        setError(result.message || "Quality tracking data could not be loaded.");
        return;
      }
      if (
        !result.summary ||
        !Array.isArray(result.employees) ||
        !Array.isArray(result.teams) ||
        !Array.isArray(result.qualityOwners)
      ) {
        throw new Error("Quality tracking data was incomplete. Please refresh or contact your administrator.");
      }
      setData(result);
    } catch (loadError) {
      setError(loadError instanceof Error
        ? loadError.message
        : "Quality tracking data could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { void loadData(); }, [loadData]);

  const filteredEmployees = useMemo(() => {
    if (!data?.employees) return [];
    return data.employees.filter((employee) => {
      if (teamFilter !== "all" && String(employee.teamName || "") !== teamFilter) return false;
      if (typeFilter !== "all" && String(employee.employeeType || "") !== typeFilter) return false;
      if (qualityOwnerFilter !== "all" && String(employee.qualityOwner || "") !== qualityOwnerFilter) return false;
      if (qualityFilter !== "all") {
        const score = employee.qualityScore;
        if (qualityFilter === "excellent" && (score == null || score < 90)) return false;
        if (qualityFilter === "good" && (score == null || score < 80 || score >= 90)) return false;
        if (qualityFilter === "fair" && (score == null || score < 70 || score >= 80)) return false;
        if (qualityFilter === "poor" && (score == null || score >= 70)) return false;
        if (qualityFilter === "none" && score != null) return false;
      }
      const needle = query.trim().toLocaleLowerCase();
      if (needle && ![
        employee.fullName,
        employee.teamName,
        employee.email,
        employee.code3cx,
        employee.awfarCode,
      ].some((value) => String(value || "").toLocaleLowerCase().includes(needle))) return false;
      return true;
    });
  }, [data?.employees, teamFilter, typeFilter, qualityOwnerFilter, qualityFilter, query]);

  const sortedEmployees = useMemo(() => {
    const sorted = [...filteredEmployees];
    sorted.sort((a, b) => {
      let comparison = 0;
      if (sortField === "teamName") {
        comparison = a.teamName.localeCompare(b.teamName);
      } else if (sortField === "fullName") {
        comparison = a.fullName.localeCompare(b.fullName);
      } else if (sortField === "qualityScore") {
        comparison = (a.qualityScore ?? -1) - (b.qualityScore ?? -1);
      } else if (sortField === "evaluatedCalls") {
        comparison = (a.evaluatedCalls ?? 0) - (b.evaluatedCalls ?? 0);
      } else if (sortField === "sales") {
        comparison = (a.sales ?? 0) - (b.sales ?? 0);
      } else if (sortField === "coachingCount") {
        comparison = a.coachingCount - b.coachingCount;
      } else if (sortField === "qualityOwner") {
        comparison = a.qualityOwner.localeCompare(b.qualityOwner);
      }
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return sorted;
  }, [filteredEmployees, sortField, sortDirection]);

  const sortedTeams = useMemo(() => {
    const sorted = [...(data?.teams || [])];
    sorted.sort((a, b) => {
      let comparison = 0;
      if (sortField === "teamName") {
        comparison = a.name.localeCompare(b.name);
      } else if (sortField === "averageQualityScore") {
        comparison = (a.averageQualityScore ?? -1) - (b.averageQualityScore ?? -1);
      } else if (sortField === "totalEvaluatedCalls") {
        comparison = a.totalEvaluatedCalls - b.totalEvaluatedCalls;
      } else if (sortField === "totalSales") {
        comparison = a.totalSales - b.totalSales;
      } else if (sortField === "totalCoaching") {
        comparison = a.totalCoaching - b.totalCoaching;
      }
      return sortDirection === "asc" ? comparison : -comparison;
    });
    return sorted;
  }, [data?.teams, sortField, sortDirection]);

  const uniqueTeams = useMemo(() => {
    if (!data?.employees) return [];
    return [...new Set(data.employees.map((employee) => employee.teamName).filter(Boolean))].sort();
  }, [data?.employees]);

  const uniqueQualityOwners = useMemo(() => {
    if (!data?.employees) return [];
    return [...new Set(data.employees.map((employee) => employee.qualityOwner).filter(Boolean))].sort();
  }, [data?.employees]);

  function handleSort(field) {
    if (sortField === field) {
      setSortDirection(sortDirection === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  }

  if (loading) {
    return <div className="quality-tracking-page">
      <div className="quality-tracking-header">
        <div className="header-content">
          <span className="badge badge-primary"><BarChart3 size={14} /> Quality Tracking</span>
          <h1>Quality Tracking Dashboard</h1>
          <p>Comprehensive quality metrics and performance tracking</p>
        </div>
      </div>
      <div className="quality-tracking-loading">
        <span className="quality-spinner" />
        <p>Loading quality tracking data...</p>
      </div>
    </div>;
  }

  if (error) {
    return <div className="quality-tracking-page">
      <div className="quality-tracking-header">
        <div className="header-content">
          <span className="badge badge-primary"><BarChart3 size={14} /> Quality Tracking</span>
          <h1>Quality Tracking Dashboard</h1>
          <p>Comprehensive quality metrics and performance tracking</p>
        </div>
      </div>
      <div className="quality-tracking-error">
        <CircleAlert size={24} />
        <p>{error}</p>
        <button type="button" className="quality-tracking-retry" onClick={async () => {
          const cacheResult = await window.qaDesk.pageCache.refreshPage();
          if (!cacheResult?.ok) {
            setError(cacheResult?.message || "Quality tracking cache could not be refreshed.");
            return;
          }
          await loadData();
        }}>
          <RefreshCw size={16} /> Retry
        </button>
      </div>
    </div>;
  }

  return <div className="quality-tracking-page">
    <div className="quality-tracking-header">
      <div className="header-content">
        <span className="badge badge-primary"><BarChart3 size={14} /> Quality Tracking</span>
        <h1>Quality Tracking Dashboard</h1>
        <p>Comprehensive quality metrics and performance tracking</p>
      </div>
      <div className="header-controls">
        <label className="month-select">
          <CalendarDays size={16} />
          <select value={month} onChange={(event) => setMonth(event.target.value)} aria-label="Select month">
            {months.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <button type="button" className="icon-button" onClick={async () => {
          const cacheResult = await window.qaDesk.pageCache.refreshPage();
          if (!cacheResult?.ok) {
            setError(cacheResult?.message || "Quality tracking cache could not be refreshed.");
            return;
          }
          await loadData();
        }} title="Refresh data">
          <RefreshCw size={18} />
        </button>
      </div>
    </div>

    {/* Summary Cards */}
    <div className="quality-tracking-summary">
      <article className="summary-card">
        <div className="summary-icon"><Users size={24} /></div>
        <div className="summary-content">
          <span>Total Employees</span>
          <strong>{numberLabel(data.summary.totalEmployees)}</strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><ShieldCheck size={24} /></div>
        <div className="summary-content">
          <span>Avg Quality Score</span>
          <strong className={getQualityScoreColor(data.summary.averageQualityScore)}>
            {data.summary.averageQualityScore != null ? `${numberLabel(data.summary.averageQualityScore)}%` : "—"}
          </strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><Headphones size={24} /></div>
        <div className="summary-content">
          <span>Total Evaluated Calls</span>
          <strong>{numberLabel(data.summary.totalEvaluatedCalls)}</strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><TrendingUp size={24} /></div>
        <div className="summary-content">
          <span>Total Sales</span>
          <strong>{numberLabel(data.summary.totalSales)}</strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><FileText size={24} /></div>
        <div className="summary-content">
          <span>Total Coaching</span>
          <strong>{numberLabel(data.summary.totalCoaching)}</strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><AlertTriangle size={24} /></div>
        <div className="summary-content">
          <span>Total Alerts</span>
          <strong>{data.summary.totalAlerts == null ? "—" : numberLabel(data.summary.totalAlerts)}</strong>
        </div>
      </article>
      <article className="summary-card">
        <div className="summary-icon"><Target size={24} /></div>
        <div className="summary-content">
          <span>Total Teams</span>
          <strong>{numberLabel(data.summary.totalTeams)}</strong>
        </div>
      </article>
    </div>

    {/* View Toggle and Filters */}
    <div className="quality-tracking-controls">
      <div className="view-toggle">
        <button
          type="button"
          className={viewMode === "employees" ? "active" : ""}
          onClick={() => setViewMode("employees")}
        >
          <Users size={16} /> Employees
        </button>
        <button
          type="button"
          className={viewMode === "teams" ? "active" : ""}
          onClick={() => setViewMode("teams")}
        >
          <BarChart3 size={16} /> Teams
        </button>
        <button
          type="button"
          className={viewMode === "quality-owners" ? "active" : ""}
          onClick={() => setViewMode("quality-owners")}
        >
          <ShieldCheck size={16} /> Quality Owners
        </button>
      </div>
      <div className="filter-controls">
        {viewMode === "employees" && (
          <>
            <button
              type="button"
              className="filter-toggle"
              onClick={() => setShowFilters(!showFilters)}
            >
              <Filter size={16} /> Filters {showFilters ? <X size={16} /> : null}
            </button>
            <label className="search-input">
              <Search size={16} />
              <input
                type="text"
                placeholder="Search employees..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </>
        )}
      </div>
    </div>

    {showFilters && (
      <div className="quality-tracking-filters">
        <label className="filter-group">
          <span>Team</span>
          <select value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}>
            <option value="all">All Teams</option>
            {uniqueTeams.map((team) => <option key={team} value={team}>{team}</option>)}
          </select>
        </label>
        <label className="filter-group">
          <span>Employee Type</span>
          <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
            <option value="all">All Types</option>
            <option value="Agent">Agent</option>
            <option value="Senior">Senior</option>
          </select>
        </label>
        <label className="filter-group">
          <span>Quality Owner</span>
          <select value={qualityOwnerFilter} onChange={(event) => setQualityOwnerFilter(event.target.value)}>
            <option value="all">All Quality Owners</option>
            {uniqueQualityOwners.map((owner) => <option key={owner} value={owner}>{owner}</option>)}
          </select>
        </label>
        <label className="filter-group">
          <span>Quality Score</span>
          <select value={qualityFilter} onChange={(event) => setQualityFilter(event.target.value)}>
            <option value="all">All Scores</option>
            <option value="excellent">Excellent (90%+)</option>
            <option value="good">Good (80-89%)</option>
            <option value="fair">Fair (70-79%)</option>
            <option value="poor">Poor (&lt;70%)</option>
            <option value="none">Not Evaluated</option>
          </select>
        </label>
      </div>
    )}

    {viewMode === "employees" ? (
      <div className="quality-tracking-table-container">
        <table className="quality-tracking-table">
          <thead>
            <tr>
              <th onClick={() => handleSort("teamName")}>
                Team {sortField === "teamName" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("fullName")}>
                Employee {sortField === "fullName" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("qualityScore")}>
                Quality Score {sortField === "qualityScore" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("evaluatedCalls")}>
                Evaluated Calls {sortField === "evaluatedCalls" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("sales")}>
                Sales {sortField === "sales" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("coachingCount")}>
                Coaching {sortField === "coachingCount" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th>Quality Owner</th>
              <th>Alerts</th>
            </tr>
          </thead>
          <tbody>
            {sortedEmployees.map((employee) => (
              <tr key={employee.id}>
                <td>{employee.teamName}</td>
                <td>
                  <div className="employee-cell">
                    <span className="employee-name">{employee.fullName}</span>
                    <span className="employee-type">{employee.employeeType}</span>
                  </div>
                </td>
                <td>
                  <span className={`quality-score ${getQualityScoreColor(employee.qualityScore)}`}>
                    {employee.qualityScore != null ? `${numberLabel(employee.qualityScore)}%` : "—"}
                  </span>
                </td>
                <td>
                  <div className="metric-cell">
                    <strong>{numberLabel(employee.evaluatedCalls)}</strong>
                    {employee.kpiTarget && (
                      <span className={`target-progress ${getProgressColor((employee.evaluatedCalls / employee.kpiTarget) * 100)}`}>
                        / {numberLabel(employee.kpiTarget)} ({Math.round((employee.evaluatedCalls / employee.kpiTarget) * 100)}%)
                      </span>
                    )}
                  </div>
                </td>
                <td>{employee.sales != null ? numberLabel(employee.sales) : "—"}</td>
                <td>{employee.coachingCount}</td>
                <td>
                  <span className="quality-owner-tag">{employee.qualityOwner}</span>
                </td>
                <td className={employee.alertsCount > 0 ? "alert-cell" : ""}>
                  {employee.alertsCount == null ? "—" : numberLabel(employee.alertsCount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {sortedEmployees.length === 0 && (
          <div className="quality-tracking-empty">
            <p>No employees match the current filters.</p>
          </div>
        )}
      </div>
    ) : viewMode === "teams" ? (
      <div className="quality-tracking-table-container">
        <table className="quality-tracking-table">
          <thead>
            <tr>
              <th onClick={() => handleSort("teamName")}>
                Team Name {sortField === "teamName" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th>Employees</th>
              <th onClick={() => handleSort("averageQualityScore")}>
                Avg Quality Score {sortField === "averageQualityScore" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("totalEvaluatedCalls")}>
                Total Evaluated Calls {sortField === "totalEvaluatedCalls" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("totalSales")}>
                Total Sales {sortField === "totalSales" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th onClick={() => handleSort("totalCoaching")}>
                Total Coaching {sortField === "totalCoaching" && (sortDirection === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}
              </th>
              <th>Total Alerts</th>
            </tr>
          </thead>
          <tbody>
            {sortedTeams.map((team) => (
              <tr key={team.id}>
                <td>{team.name}</td>
                <td>{team.employeeCount}</td>
                <td>
                  <span className={`quality-score ${getQualityScoreColor(team.averageQualityScore)}`}>
                    {team.averageQualityScore != null ? `${numberLabel(team.averageQualityScore)}%` : "—"}
                  </span>
                </td>
                <td>{numberLabel(team.totalEvaluatedCalls)}</td>
                <td>{numberLabel(team.totalSales)}</td>
                <td>{team.totalCoaching}</td>
                <td className={team.totalAlerts == null ? "" : team.totalAlerts > 0 ? "alert-cell" : ""}>
                  {team.totalAlerts == null ? "—" : numberLabel(team.totalAlerts)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {sortedTeams.length === 0 && (
          <div className="quality-tracking-empty">
            <p>No teams found.</p>
          </div>
        )}
      </div>
    ) : (
      <div className="quality-owners-section">
        {data?.qualityOwners?.map((qa) => (
          <div key={qa.id || "unassigned"} className="quality-owner-card">
            <div className="quality-owner-header">
              <h3>{qa.name}</h3>
              <div className="quality-owner-summary">
                <div className="summary-item">
                  <span>Total Evaluated Calls</span>
                  <strong>
                    {numberLabel(qa.totalEvaluatedCalls)}
                    {qa.totalEvaluatedCallsTarget > 0 && (
                      <span className="target-progress">
                        / {numberLabel(qa.totalEvaluatedCallsTarget)} ({Math.round((qa.totalEvaluatedCalls / qa.totalEvaluatedCallsTarget) * 100)}%)
                      </span>
                    )}
                  </strong>
                </div>
                <div className="summary-item">
                  <span>Total Sales</span>
                  <strong>{numberLabel(qa.totalSales)}</strong>
                </div>
                <div className="summary-item">
                  <span>Total Coaching</span>
                  <strong>{qa.totalCoaching}</strong>
                </div>
                <div className="summary-item">
                  <span>Total Action Plans</span>
                  <strong>{qa.totalActionPlans || 0}</strong>
                </div>
                <div className="summary-item">
                  <span>Total Alerts</span>
                  <strong className={qa.totalAlerts == null ? "" : qa.totalAlerts > 0 ? "alert-value" : ""}>
                    {qa.totalAlerts == null ? "—" : numberLabel(qa.totalAlerts)}
                  </strong>
                </div>
              </div>
            </div>
            <div className="quality-owner-teams">
              <h4>Teams Breakdown</h4>
              <table className="quality-tracking-table">
                <thead>
                  <tr>
                    <th>Team Name</th>
                    <th>Total Evaluated Calls</th>
                    <th>Total Sales</th>
                    <th>Total Coaching</th>
                    <th>Total Alerts</th>
                  </tr>
                </thead>
                <tbody>
                  {qa.teams.map((team) => (
                    <tr key={team.id}>
                      <td>{team.name}</td>
                      <td>{numberLabel(team.totalEvaluatedCalls)}</td>
                      <td>{numberLabel(team.totalSales)}</td>
                      <td>{team.totalCoaching}</td>
                      <td className={team.totalAlerts == null ? "" : team.totalAlerts > 0 ? "alert-cell" : ""}>
                        {team.totalAlerts == null ? "—" : numberLabel(team.totalAlerts)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
        {(!data?.qualityOwners || data.qualityOwners.length === 0) && (
          <div className="quality-tracking-empty">
            <p>No quality owners found.</p>
          </div>
        )}
      </div>
    )}
  </div>;
}
