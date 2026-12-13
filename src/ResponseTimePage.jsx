import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, CalendarDays, ChevronDown, CircleAlert, CircleHelp, Clock3, Layers, RefreshCw, Search, ShieldCheck, Timer, TriangleAlert, Users } from "lucide-react";
import "./response-time.css";

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function currentDate() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monthStart() {
  return `${currentMonth()}-01`;
}

function isValidMonth(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value || "");
}

function periodLabel(period) {
  if (period.mode === "date") return new Date(`${period.date}T00:00:00`).toLocaleDateString();
  if (period.mode === "range") return `${period.from} – ${period.to}`;
  return new Date(`${period.month}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function formatDuration(milliseconds) {
  if (milliseconds === null || milliseconds === undefined || milliseconds === "" || !Number.isFinite(Number(milliseconds))) return "—";
  const seconds = Math.max(0, Math.round((Number(milliseconds) || 0) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return remainingSeconds ? `${minutes}m ${remainingSeconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

function responseTimeValue(value) {
  if (value === null || value === undefined || value === "" || !Number.isFinite(Number(value))) return null;
  return Number(value);
}

function isOverResponseLimit(value) {
  const milliseconds = responseTimeValue(value);
  return milliseconds !== null && milliseconds > 10 * 60 * 1000;
}

function employeeInitials(name) {
  const initials = String(name || "?")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toLocaleUpperCase();
  return initials || "?";
}

function MultiSelectFilter({ label, options, selected, onChange, icon: Icon }) {
  const allSelected = selected.length === 0;
  const summary = allSelected
    ? `All ${label.toLocaleLowerCase()}`
    : selected.length === 1
      ? selected[0]
      : `${selected.length} ${label.toLocaleLowerCase()} selected`;

  function toggleOption(option) {
    onChange(selected.includes(option)
      ? selected.filter((item) => item !== option)
      : [...selected, option]);
  }

  return (
    <details className="response-time-filter">
      <summary aria-label={`${label} filter: ${summary}`}>
        <Icon size={15} />
        <span className="response-time-filter-label">{label}</span>
        <strong title={summary}>{summary}</strong>
        <ChevronDown size={14} className="response-time-filter-chevron" />
      </summary>
      <div className="response-time-filter-menu">
        <label className="response-time-filter-option">
          <input type="checkbox" checked={allSelected} onChange={() => onChange([])} />
          <span>All {label.toLocaleLowerCase()}</span>
        </label>
        {options.map((option) => (
          <label className="response-time-filter-option" key={option}>
            <input
              type="checkbox"
              checked={selected.includes(option)}
              onChange={() => toggleOption(option)}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

export default function ResponseTimePage() {
  const [periodMode, setPeriodMode] = useState("month");
  const [selectedMonth, setSelectedMonth] = useState(currentMonth());
  const [selectedDate, setSelectedDate] = useState(currentDate());
  const [fromDate, setFromDate] = useState(monthStart());
  const [toDate, setToDate] = useState(currentDate());
  const [activePeriod, setActivePeriod] = useState({ mode: "month", month: currentMonth() });
  const [report, setReport] = useState(null);
  const [generatedAt, setGeneratedAt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedCampaigns, setSelectedCampaigns] = useState([]);
  const [selectedEmployees, setSelectedEmployees] = useState([]);
  const [sortMode, setSortMode] = useState("slowest");
  const loaded = useRef(false);

  const loadReport = useCallback(async (period = { mode: "month", month: currentMonth() }) => {
    let request;
    if (period.mode === "date") {
      if (!isValidDate(period.date)) {
        setError("Choose a valid date.");
        return;
      }
      request = { mode: "date", date: period.date };
    } else if (period.mode === "range") {
      if (!isValidDate(period.from) || !isValidDate(period.to) || period.from > period.to) {
        setError("Choose a valid date range. The start date must be on or before the end date.");
        return;
      }
      request = { mode: "range", from: period.from, to: period.to };
    } else if (period.mode === "month") {
      if (!isValidMonth(period.month)) {
        setError("Choose a valid month.");
        return;
      }
      request = { mode: "month", month: period.month };
    } else {
      setError("Choose a valid report period.");
      return;
    }

    if (loaded.current) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      if (!window.qaDesk?.responseTime?.summary) {
        throw new Error("Response Time is unavailable. Restart the desktop app.");
      }
      const result = await window.qaDesk.responseTime.summary(request);
      if (!result.ok) throw new Error(result.message || "Response Time data could not be loaded.");
      setReport(result.report);
      setGeneratedAt(result.generatedAt);
      setActivePeriod(request);
      loaded.current = true;
    } catch (loadError) {
      setError(loadError.message || "Response Time data could not be loaded.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadReport({ mode: "month", month: currentMonth() });
  }, [loadReport]);

  const totals = report?.totals || {};
  const campaignOptions = useMemo(
    () => [...new Set((report?.campaigns || []).map((campaign) => campaign.name).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [report],
  );
  const employeeOptions = useMemo(
    () => [...new Set((report?.campaigns || []).flatMap((campaign) => (campaign.employees || []).map((employee) => employee.name)).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [report],
  );
  const campaigns = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return (report?.campaigns || []).flatMap((campaign) => {
      if (selectedCampaigns.length && !selectedCampaigns.includes(campaign.name)) return [];
      const campaignMatches = String(campaign.name || "").toLocaleLowerCase().includes(normalizedQuery);
      const employees = (campaign.employees || []).filter((employee) => {
        if (selectedEmployees.length && !selectedEmployees.includes(employee.name)) return false;
        return !normalizedQuery || campaignMatches || String(employee.name || "").toLocaleLowerCase().includes(normalizedQuery);
      });
      if (!employees.length) return [];
      const sortedEmployees = [...employees].sort((left, right) => {
        if (sortMode === "name") return String(left.name || "").localeCompare(String(right.name || ""));
        const leftAverage = responseTimeValue(left.averageResponseMs);
        const rightAverage = responseTimeValue(right.averageResponseMs);
        if (leftAverage === null) return rightAverage === null ? 0 : 1;
        if (rightAverage === null) return -1;
        return sortMode === "fastest" ? leftAverage - rightAverage : rightAverage - leftAverage;
      });
      return [{ ...campaign, visibleEmployees: sortedEmployees }];
    });
  }, [report, query, selectedCampaigns, selectedEmployees, sortMode]);

  const visibleEmployees = campaigns.flatMap((campaign) => campaign.visibleEmployees);
  const employeesOverLimit = new Set(
    visibleEmployees
      .filter((employee) => isOverResponseLimit(employee.averageResponseMs))
      .map((employee) => employee.name),
  ).size;
  const responseRate = Number(totals.totalChats) > 0
    ? Math.min(100, Math.round((Number(totals.respondedChats || 0) / Number(totals.totalChats)) * 100))
    : 0;
  return (
    <section className="response-time-page">
      <header className="rt-hero">
        <div className="rt-hero-copy">
          <span className="rt-eyebrow"><Activity size={14} /> CUSTOMER CONVERSATIONS</span>
          <h1>Response Time</h1>
          <p>Track reply speed, spot delays, and support your team with clear daily performance insights.</p>
        </div>
        <div className="rt-hero-period">
          <span><CalendarDays size={15} /> REPORTING PERIOD</span>
          <strong>{periodLabel(activePeriod)}</strong>
          <small><span className="rt-live-dot" /> Hourly monitoring · 10:00 AM–3:00 AM</small>
        </div>
      </header>

      <form className="rt-period-panel" onSubmit={(event) => {
        event.preventDefault();
        if (periodMode === "date") loadReport({ mode: "date", date: selectedDate });
        else if (periodMode === "range") loadReport({ mode: "range", from: fromDate, to: toDate });
        else loadReport({ mode: "month", month: selectedMonth });
      }}>
        <div className="rt-period-heading">
          <div><span className="rt-section-kicker">REPORT CONTROLS</span><h2>Choose a time period</h2></div>
          <small>Data tracking started Nov 21, 2026</small>
        </div>
        <div className="rt-period-content">
          <div className="rt-period-modes" role="group" aria-label="Report period">
            <button type="button" className={periodMode === "month" ? "active" : ""} onClick={() => setPeriodMode("month")}>Month</button>
            <button type="button" className={periodMode === "date" ? "active" : ""} onClick={() => setPeriodMode("date")}>Single day</button>
            <button type="button" className={periodMode === "range" ? "active" : ""} onClick={() => setPeriodMode("range")}>Date range</button>
          </div>
          <div className="rt-period-fields">
            {periodMode === "month" && (
              <label className="rt-date-field">
                <CalendarDays size={16} />
                <span>Month</span>
                <input type="month" value={selectedMonth} max={currentMonth()} onChange={(event) => setSelectedMonth(event.target.value)} required />
              </label>
            )}
            {periodMode === "date" && (
              <label className="rt-date-field">
                <CalendarDays size={16} />
                <span>Date</span>
                <input type="date" value={selectedDate} max={currentDate()} onChange={(event) => setSelectedDate(event.target.value)} required />
              </label>
            )}
            {periodMode === "range" && (
              <>
                <label className="rt-date-field">
                  <CalendarDays size={16} />
                  <span>From</span>
                  <input type="date" value={fromDate} max={toDate || currentDate()} onChange={(event) => setFromDate(event.target.value)} required />
                </label>
                <label className="rt-date-field">
                  <CalendarDays size={16} />
                  <span>To</span>
                  <input type="date" value={toDate} min={fromDate} max={currentDate()} onChange={(event) => setToDate(event.target.value)} required />
                </label>
              </>
            )}
            <button type="submit" className="rt-refresh-button" disabled={loading || refreshing}>
              <RefreshCw size={16} className={refreshing ? "spinning" : ""} />
              {refreshing ? "Updating report..." : "Update report"}
            </button>
          </div>
        </div>
      </form>

      <aside className="rt-method-panel" role="note">
        <span className="rt-method-icon"><CircleHelp size={20} /></span>
        <div className="rt-method-copy">
          <span className="rt-section-kicker">HOW THE METRIC WORKS</span>
          <h2>Hourly collection, daily average</h2>
          <p>Customers with <b>Processing</b> status are collected every hour from 10:00 AM through 3:00 AM. For each employee, response time starts when the customer is assigned and ends with the first reply. The daily average is calculated from these hourly measurements. Averages over 10 minutes are highlighted in red.</p>
        </div>
        <div className="rt-method-window"><Clock3 size={16} /><span>Collection window</span><strong>10 AM – 3 AM</strong></div>
      </aside>

      {error && <p className="rt-error" role="alert"><CircleAlert size={17} />{error}</p>}

      {loading ? (
        <div className="rt-loading"><span /><p>Preparing your response-time report...</p></div>
      ) : report ? (
        <>
          <div className="rt-metrics">
            <article className="rt-metric-card">
              <span className="rt-metric-icon is-green"><Users size={19} /></span>
              <div><span className="rt-metric-label">Total customers</span><strong>{Number(totals.totalChats || 0).toLocaleString()}</strong><small>In the selected period</small></div>
            </article>
            <article className="rt-metric-card">
              <span className="rt-metric-icon is-blue"><ShieldCheck size={19} /></span>
              <div><span className="rt-metric-label">Customers replied</span><strong>{Number(totals.respondedChats || 0).toLocaleString()}</strong><small>{responseRate}% response rate</small></div>
            </article>
            <article className="rt-metric-card">
              <span className="rt-metric-icon is-amber"><CircleAlert size={19} /></span>
              <div><span className="rt-metric-label">Without a reply</span><strong>{Number(totals.counts?.no_response || 0).toLocaleString()}</strong><small>Needs follow-up</small></div>
            </article>
            <article className="rt-metric-card">
              <span className="rt-metric-icon is-violet"><Timer size={19} /></span>
              <div><span className="rt-metric-label">Average response</span><strong>{formatDuration(totals.averageResponseMs)}</strong><small>Across all campaigns</small></div>
            </article>
            <article className={`rt-metric-card rt-metric-alert ${employeesOverLimit ? "has-alerts" : ""}`}>
              <span className="rt-metric-icon is-red"><TriangleAlert size={19} /></span>
              <div><span className="rt-metric-label">Over 10 minutes</span><strong>{employeesOverLimit.toLocaleString()}</strong><small>Employees in current view</small></div>
            </article>
          </div>

          <section className="rt-results-section">
            <div className="rt-results-heading">
              <div><span className="rt-section-kicker">TEAM BREAKDOWN</span><h2>Campaign performance</h2><p>{visibleEmployees.length.toLocaleString()} employee{visibleEmployees.length === 1 ? "" : "s"} across {campaigns.length.toLocaleString()} campaign{campaigns.length === 1 ? "" : "s"}</p></div>
              {generatedAt && <span className="rt-updated"><RefreshCw size={13} /> Updated {new Date(generatedAt).toLocaleString()}</span>}
            </div>

            <div className="rt-filter-panel">
              <label className="rt-search">
                <Search size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search employees or campaigns" aria-label="Search employees or campaigns" />
              </label>
              <div className="rt-filters">
                <MultiSelectFilter
                  label="Campaigns"
                  options={campaignOptions}
                  selected={selectedCampaigns}
                  onChange={setSelectedCampaigns}
                  icon={Layers}
                />
                <MultiSelectFilter
                  label="Employees"
                  options={employeeOptions}
                  selected={selectedEmployees}
                  onChange={setSelectedEmployees}
                  icon={Users}
                />
              </div>
              <label className="rt-sort">
                <span>Sort by</span>
                <select value={sortMode} onChange={(event) => setSortMode(event.target.value)} aria-label="Sort employees">
                  <option value="slowest">Slowest response</option>
                  <option value="fastest">Fastest response</option>
                  <option value="name">Employee name</option>
                </select>
                <ChevronDown size={14} />
              </label>
            </div>

            <div className="rt-campaign-list">
              {campaigns.length ? campaigns.map((campaign) => (
              <article className="rt-campaign" key={campaign.name}>
                <header className="rt-campaign-header">
                  <div className="rt-campaign-title">
                    <span className="rt-campaign-icon"><Layers size={17} /></span>
                    <div><span className="rt-section-kicker">CAMPAIGN</span><h3>{campaign.name}</h3></div>
                  </div>
                  <div className="rt-campaign-stats">
                    <span><strong>{Number(campaign.totalChats || 0).toLocaleString()}</strong> customers</span>
                    <span><strong>{Number(campaign.respondedChats || 0).toLocaleString()}</strong> replied</span>
                    <span className={isOverResponseLimit(campaign.averageResponseMs) ? "is-over-limit" : ""}><Timer size={15} /><strong>{formatDuration(campaign.averageResponseMs)}</strong> avg.</span>
                  </div>
                </header>
                <div className="rt-table-wrap">
                  <table className="rt-table">
                    <thead><tr><th>Employee</th><th>Total customers</th><th>Replied</th><th>Reply rate</th><th>Average response</th><th>Status</th></tr></thead>
                    <tbody>
                      {campaign.visibleEmployees.map((employee) => {
                        const totalChats = Number(employee.totalChats || 0);
                        const respondedChats = Number(employee.respondedChats || 0);
                        const averageResponse = responseTimeValue(employee.averageResponseMs);
                        const overLimit = isOverResponseLimit(employee.averageResponseMs);
                        const employeeResponseRate = totalChats > 0 ? Math.min(100, Math.round((respondedChats / totalChats) * 100)) : null;
                        const averageLabel = averageResponse === null
                          ? totalChats > 0 && respondedChats === 0 ? "No reply yet" : "—"
                          : formatDuration(averageResponse);
                        const status = overLimit
                          ? <span className="rt-status is-over-limit"><TriangleAlert size={14} /> Over 10 min</span>
                          : averageResponse === null
                            ? <span className="rt-status is-no-data">{totalChats > 0 && respondedChats === 0 ? "No replies yet" : "No response data"}</span>
                            : <span className="rt-status is-on-target"><ShieldCheck size={14} /> Within limit</span>;
                        return (
                          <tr className={overLimit ? "is-over-limit" : ""} key={employee.name}>
                            <td data-label="Employee"><div className="rt-employee"><span className={`rt-avatar ${overLimit ? "is-over-limit" : ""}`}>{employeeInitials(employee.name)}</span><strong>{employee.name}</strong></div></td>
                            <td data-label="Total customers" className="rt-number-cell">{totalChats.toLocaleString()}</td>
                            <td data-label="Replied" className="rt-number-cell">{respondedChats.toLocaleString()}</td>
                            <td data-label="Reply rate"><div className="rt-rate">{employeeResponseRate === null ? <span>—</span> : <><strong>{employeeResponseRate}%</strong><span className="rt-rate-track"><span style={{ width: `${employeeResponseRate}%` }} /></span></>}</div></td>
                            <td data-label="Average response"><span className={`rt-duration ${overLimit ? "is-over-limit" : ""}`}>{averageLabel}</span></td>
                            <td data-label="Status">{status}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </article>
              )) : <div className="rt-empty"><span><Search size={22} /></span><h3>{query || selectedCampaigns.length || selectedEmployees.length ? "No matching results" : "No response-time data"}</h3><p>{query || selectedCampaigns.length || selectedEmployees.length ? "Try changing your search or clearing one of the filters." : "There is no response-time data for the selected period."}</p></div>}
            </div>
          </section>
        </>
      ) : null}
    </section>
  );
}
