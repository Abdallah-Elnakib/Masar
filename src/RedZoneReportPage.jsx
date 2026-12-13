import { useEffect, useMemo, useState } from "react";
import { CalendarDays, Save, Search, AlertTriangle, Loader2, Download, MessageSquareText, Eye, X, ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import "./red-zone-report.css";

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function monthKeys(count = 3, endMonth = currentMonthKey()) {
  const [year, month] = endMonth.split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(year, month - 1 - index, 1);
    return {
      key: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
      label: date.toLocaleDateString("en-US", { month: "short", year: "numeric" }),
      short: date.toLocaleDateString("en-US", { month: "short" }),
    };
  });
}

function formatHireDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
}

function formatSales(value) {
  if (value === undefined || value === null || value === "") return "—";
  const number = Number(value);
  return Number.isNaN(number) ? String(value) : number.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function formatDuration(seconds) {
  const totalMinutes = Math.floor((Number(seconds) || 0) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m`;
}

function formatTimestamp(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function formatMonthLabel(value) {
  const [year, month] = value.split("-").map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export default function RedZoneReportPage({ user, profileOnly = false, initialProfileEmployee, onProfileClose }) {
  const [employees, setEmployees] = useState([]);
  const [teams, setTeams] = useState([]);
  const [notes, setNotes] = useState({});
  const [teamId, setTeamId] = useState("all");
  const [zoneFilter, setZoneFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [message, setMessage] = useState("");
  const [monthCount, setMonthCount] = useState(3);
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey);
  const [noteEditor, setNoteEditor] = useState(null);
  const [profileEmployee, setProfileEmployee] = useState(null);
  const [profileData, setProfileData] = useState(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [profileChartMetric, setProfileChartMetric] = useState("sales");
  const [profileSelectedMonth, setProfileSelectedMonth] = useState("");
  const [profileAllHistory, setProfileAllHistory] = useState(false);
  const [salesSortDirection, setSalesSortDirection] = useState("desc");
  const [notePermissions, setNotePermissions] = useState(() => ({
    canViewQuality: user?.role === "Quality" || user?.role === "Admin",
    canEditQuality: user?.role === "Quality" || user?.role === "Admin",
    canViewLeader: user?.role === "Team Leader" || user?.role === "Admin",
    canEditLeader: user?.role === "Team Leader" || user?.role === "Admin",
  }));
  const months = useMemo(() => monthKeys(monthCount, selectedMonth), [monthCount, selectedMonth]);
  const canEditQuality = notePermissions.canEditQuality;
  const canEditLeader = notePermissions.canEditLeader;
  const canSeeQuality = notePermissions.canViewQuality || canEditQuality;
  const canSeeLeader = notePermissions.canViewLeader || canEditLeader;

  useEffect(() => {
    if (!initialProfileEmployee) return;
    setProfileEmployee(initialProfileEmployee);
    setProfileAllHistory(true);
  }, [initialProfileEmployee]);

  useEffect(() => {
    if (!profileEmployee) {
      setProfileData(null);
      setProfileError("");
      return undefined;
    }
    let active = true;
    const loadProfile = async () => {
      setProfileLoading(true);
      setProfileError("");
      try {
        const result = await window.qaDesk?.redZoneReport?.profile({
          employeeId: profileEmployee.id,
          month: selectedMonth,
          months: monthCount,
          allHistory: profileAllHistory,
        });
        if (!active) return;
        if (!result?.ok) {
          setProfileData(null);
          setProfileError(result?.message || "Employee profile details could not be loaded.");
          return;
        }
        setProfileData(result);
        setProfileSelectedMonth(result.months?.[0]?.monthKey || "");
      } catch {
        if (active) {
          setProfileData(null);
          setProfileError("Employee profile details could not be loaded.");
        }
      } finally {
        if (active) setProfileLoading(false);
      }
    };
    void loadProfile();
    return () => { active = false; };
  }, [profileEmployee, selectedMonth, monthCount, profileAllHistory]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setMessage("");
      try {
        const [report, savedNotes] = await Promise.all([
          profileOnly
            ? Promise.resolve({ ok: true, employees: [], teams: [] })
            : window.qaDesk?.redZoneReport?.list({ month: selectedMonth, months: monthCount, teamId: teamId === "all" ? null : teamId }),
          window.qaDesk?.redZoneReport?.notesList(),
        ]);
        if (!active) return;
        if (profileOnly) {
          setEmployees([]);
          setTeams([]);
        } else if (!report?.ok) {
          setMessage(report?.message || "Agent Profile could not be loaded.");
          setEmployees([]);
        } else {
          setEmployees(report.employees || []);
          setTeams(report.teams || []);
        }
        const byEmployee = {};
        for (const note of savedNotes?.notes || []) {
          const createdAt = note.createdAt ? new Date(note.createdAt) : null;
          const createdMonth = createdAt && !Number.isNaN(createdAt.getTime())
            ? `${createdAt.getFullYear()}-${String(createdAt.getMonth() + 1).padStart(2, "0")}`
            : "";
          const monthKey = note.month || createdMonth || "legacy";
          byEmployee[note.employeeId] = {
            ...byEmployee[note.employeeId],
            [monthKey]: note,
          };
        }
        setNotes(byEmployee);
        if (savedNotes?.ok && savedNotes.permissions) setNotePermissions(savedNotes.permissions);
      } catch {
        if (active) setMessage("Agent Profile could not be loaded. Check the database connection.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => { active = false; };
  }, [teamId, monthCount, selectedMonth, profileOnly]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return employees.filter((employee) => {
      const matchesSearch = !query || [employee.fullName, employee.code3cx, employee.awfarCode, employee.teamName, employee.employeeType]
        .some((value) => String(value || "").toLowerCase().includes(query));
      const matchesZone = zoneFilter === "all" || String(employee.salesZone || "").toLowerCase() === zoneFilter.toLowerCase();
      return matchesSearch && matchesZone;
    });
  }, [employees, search, zoneFilter]);

  const updateNote = (employeeId, monthKey, field, value) => {
    setNotes((current) => ({
      ...current,
      [employeeId]: {
        ...current[employeeId],
        [monthKey]: { ...current[employeeId]?.[monthKey], [field]: value },
      },
    }));
  };

  const saveNotes = async (employeeId, monthKey) => {
    setSavingId(`${employeeId}:${monthKey}`);
    setMessage("");
    try {
      const monthNote = notes[employeeId]?.[monthKey] || {};
      const result = await window.qaDesk?.redZoneReport?.notesSave({ employeeId, month: monthKey, ...monthNote });
      if (!result?.ok) setMessage(result?.message || "Notes could not be saved.");
      else {
        setNotes((current) => ({
          ...current,
          [employeeId]: {
            ...current[employeeId],
            [monthKey]: { ...current[employeeId]?.[monthKey], updatedAt: result.updatedAt || new Date().toISOString() },
          },
        }));
        setMessage("Notes saved successfully.");
      }
    } catch {
      setMessage("Notes could not be saved.");
    } finally {
      setSavingId("");
    }
  };

  const getSales = (employee, index) => {
    const data = employee.performanceData || [];
    const matching = data.find((item) => item.monthKey === months[index].key)
      || data.find((item) => item.month === new Date(`${months[index].key}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }))
      || data[index];
    return matching?.sales;
  };

  const getSelectedMonthSales = (employee) => {
    const sales = getSales(employee, 0);
    return sales === undefined || sales === null || sales === "" ? employee.sales ?? 0 : sales;
  };

  const profileCustomMetrics = useMemo(() => {
    const names = new Set((profileData?.months || []).flatMap((item) => item.metrics?.customKpis?.map((kpi) => kpi.name) || []));
    return [...names].map((name) => ({ key: `custom:${name}`, label: name }));
  }, [profileData]);
  const profileMetricOptions = [
    { key: "sales", label: "Sales", format: formatSales, getValue: (metrics) => metrics?.sales },
    { key: "talkingTime", label: "Talking time", format: formatDuration, getValue: (metrics) => metrics?.talkingTime },
    { key: "answeredCalls", label: "Answered calls", format: formatSales, getValue: (metrics) => metrics?.answeredCalls },
    { key: "kpi", label: "KPI", format: (value) => `${formatSales(value)}%`, getValue: (metrics) => metrics?.kpi },
    { key: "quality", label: "Quality score", format: (value) => value == null ? "—" : `${formatSales(value)}%`, getValue: (metrics) => metrics?.quality },
    ...profileCustomMetrics.map((customMetric) => ({
      ...customMetric,
      format: formatSales,
      getValue: (metrics) => metrics?.customKpis?.find((item) => item.name === customMetric.label)?.actual,
    })),
  ];
  const activeProfileMetric = profileMetricOptions.find((metric) => metric.key === profileChartMetric) || profileMetricOptions[0];
  const profileChartValues = [...(profileData?.months || [])].reverse().map((item) => ({
    monthKey: item.monthKey,
    value: activeProfileMetric.getValue(item.metrics),
  }));
  const profileChartMax = Math.max(1, ...profileChartValues.map((item) => Number(item.value) || 0));
  const chartWidth = 1000;
  const chartHeight = 340;
  const chartPadding = { top: 34, right: 38, bottom: 58, left: 92 };
  const chartPlotWidth = chartWidth - chartPadding.left - chartPadding.right;
  const chartPlotHeight = chartHeight - chartPadding.top - chartPadding.bottom;
  const profileChartPoints = profileChartValues.map((item, index) => ({
    ...item,
    x: chartPadding.left + (profileChartValues.length <= 1 ? chartPlotWidth / 2 : (index / (profileChartValues.length - 1)) * chartPlotWidth),
    y: chartPadding.top + chartPlotHeight - ((Number(item.value) || 0) / profileChartMax) * chartPlotHeight,
  }));
  const profileChartLabelInterval = Math.max(1, Math.ceil(profileChartPoints.length / 12));
  const profileChartLine = profileChartPoints.map((point) => `${point.x},${point.y}`).join(" ");
  const selectedProfileMonth = profileData?.months?.find((item) => item.monthKey === profileSelectedMonth);
  const profileNoteEntries = [
    ...(profileData?.months || []).map((item) => ({
      monthKey: item.monthKey,
      label: formatMonthLabel(item.monthKey),
      note: notes[profileEmployee?.id]?.[item.monthKey] || {},
    })),
    ...(notes[profileEmployee?.id]?.legacy ? [{
      monthKey: "legacy",
      label: notes[profileEmployee.id].legacy.createdAt
        ? formatTimestamp(notes[profileEmployee.id].legacy.createdAt)
        : "Date not recorded",
      note: notes[profileEmployee.id].legacy,
    }] : []),
  ];

  const sortedEmployees = useMemo(() => {
    if (!salesSortDirection) return filtered;
    return [...filtered].sort((a, b) => {
      const difference = Number(getSelectedMonthSales(a) || 0) - Number(getSelectedMonthSales(b) || 0);
      return salesSortDirection === "asc" ? difference : -difference;
    });
  }, [filtered, salesSortDirection, selectedMonth, monthCount]);

  const toggleSalesSort = () => {
    setSalesSortDirection((direction) => direction === "desc" ? "asc" : "desc");
  };

  const profileNoteButton = (monthKey, field, title, allowed) => (
    <button
      type="button"
      className={`rzr-note-button ${notes[profileEmployee.id]?.[monthKey]?.[field] ? "filled" : ""}`}
      disabled={!allowed}
      onClick={() => setNoteEditor({ employeeId: profileEmployee.id, employeeName: profileEmployee.fullName, monthKey, field, title })}
    >
      <MessageSquareText size={15} />
      <span>{notes[profileEmployee.id]?.[monthKey]?.[field] ? "Open note" : "Add note"}</span>
    </button>
  );

  function closeProfile() {
    setProfileEmployee(null);
    if (profileOnly) onProfileClose?.();
  }

  const exportExcel = async () => {
    try {
      const module = await import("xlsx-js-style");
      const XLSX = module.default || module;
      const headers = ["Employee", "Employee Code", "Team", "Hire Date", `Sales - ${months[0].label}`, "Sales Zone", ...months.slice(1).map((month) => `Sales - ${month.label}`), "Quality Comment", "Quality Recommendation", "Leader Comment", "Leader Recommendation"];
      const rows = filtered.map((employee) => {
        const note = notes[employee.id]?.[selectedMonth] || {};
        return [employee.fullName || "", employee.code3cx || employee.awfarCode || "", employee.teamName || "", formatHireDate(employee.hireDate),
          Number(getSelectedMonthSales(employee)), employee.salesZone || "—",
          ...months.slice(1).map((_, index) => Number(getSales(employee, index + 1) || 0)),
          note.qualityComment || "", note.qualityRecommendation || "", note.leaderComment || "", note.leaderRecommendation || ""];
      });
      const sheet = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      sheet["!autofilter"] = { ref: `A1:${XLSX.utils.encode_col(headers.length - 1)}${rows.length + 1}` };
      sheet["!freeze"] = { xSplit: 0, ySplit: 1 };
      sheet["!cols"] = headers.map((header, index) => ({ wch: index === 0 ? 24 : index === 2 ? 18 : [5, 6, 7, 8].includes(index) ? 26 : 16 }));
      sheet["!rows"] = [{ hpt: 30 }, ...rows.map(() => ({ hpt: 34 }))];
      const headerStyle = { fill: { fgColor: { rgb: "173D33" } }, font: { bold: true, color: { rgb: "FFFFFF" }, sz: 11 }, alignment: { horizontal: "center", vertical: "center", wrapText: true }, border: { bottom: { style: "thin", color: { rgb: "FFFFFF" } } } };
      headers.forEach((_, column) => { sheet[XLSX.utils.encode_cell({ r: 0, c: column })].s = headerStyle; });
      rows.forEach((row, rowIndex) => {
        row.forEach((_, column) => {
          const cell = sheet[XLSX.utils.encode_cell({ r: rowIndex + 1, c: column })];
          if (cell) cell.s = { alignment: { horizontal: column === 0 ? "left" : "center", vertical: "center", wrapText: true }, border: { bottom: { style: "hair", color: { rgb: "DDE5E0" } } }, fill: { fgColor: { rgb: rowIndex % 2 ? "F7FAF8" : "FFFFFF" } } };
        });
      });
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, sheet, "Agent Profile");
      XLSX.writeFile(workbook, `Agent_Profile_${months[0].key}.xlsx`, { compression: true });
      setMessage("Excel report exported successfully.");
    } catch (error) {
      console.error(error);
      setMessage("The Excel report could not be exported.");
    }
  };

  return (
    <div className={`rzr-page${profileOnly ? " rzr-profile-only" : ""}`}>
      <div className="rzr-summary-card"><div className="rzr-summary-icon"><AlertTriangle size={20} /></div><div><strong>{filtered.length}</strong><span>Agents matching filters</span></div></div>
      <div className="rzr-toolbar">
        <div className="rzr-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search employee, code or team" /></div>
        <label className="rzr-team-filter"><span>Team</span><select value={teamId} onChange={(event) => setTeamId(event.target.value)}><option value="all">All visible teams</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.teamName}</option>)}</select></label>
        <label className="rzr-team-filter"><span>Zone</span><select value={zoneFilter} onChange={(event) => setZoneFilter(event.target.value)}><option value="all">All zones</option><option value="red">Red</option><option value="yellow">Yellow</option><option value="green">Green</option></select></label>
        <label className="rzr-month-filter"><span>Month</span><input type="month" value={selectedMonth} max={currentMonthKey()} onChange={(event) => setSelectedMonth(event.target.value)} /></label>
        <label className="rzr-sales-month-filter"><span>Sales months</span><select value={monthCount} onChange={(event) => setMonthCount(Number(event.target.value))}>{[1, 2, 3, 4, 5, 6].map((count) => <option key={count} value={count}>{count} month{count > 1 ? "s" : ""}</option>)}</select></label>
        <button className="rzr-export" type="button" onClick={() => void exportExcel()} disabled={loading || filtered.length === 0}><Download size={16} /> Export Excel</button>
        <div className="rzr-period"><CalendarDays size={17} /><span>{months[months.length - 1].label} — {months[0].label}</span></div>
      </div>

      {message && <div className={`rzr-message ${message.includes("successfully") ? "success" : "error"}`}>{message}</div>}

      <section className="rzr-results" aria-live="polite">
        {loading ? <div className="rzr-state"><Loader2 className="rzr-spin" size={24} /><span>Loading report…</span></div>
          : filtered.length === 0 ? <div className="rzr-state"><AlertTriangle size={22} /><span>No agents match the selected filters.</span></div>
            : <div className="rzr-table-wrap">
              <table className="rzr-table">
                <thead>
                  <tr>
                    <th>Agent name</th>
                    <th>Code</th>
                    <th>Team</th>
                    <th>Type</th>
                    <th>Hire date</th>
                    <th aria-sort={salesSortDirection === "asc" ? "ascending" : salesSortDirection === "desc" ? "descending" : "none"}>
                      <button className="rzr-sort-button" type="button" onClick={toggleSalesSort}>
                        {`Sales - ${months[0].label}`}
                        {salesSortDirection === "asc" ? <ArrowUp size={14} /> : salesSortDirection === "desc" ? <ArrowDown size={14} /> : <ArrowUpDown size={14} />}
                      </button>
                    </th>
                    <th>Profile</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedEmployees.map((employee) => <tr key={employee.id}>
                    <td className="rzr-table-name">{employee.fullName || "—"}</td>
                    <td>{employee.code3cx || employee.awfarCode || "—"}</td>
                    <td>{employee.teamName || "—"}</td>
                    <td><span className="rzr-type-badge">{employee.employeeType || "Agent"}</span></td>
                    <td>{formatHireDate(employee.hireDate)}</td>
                    <td className={`rzr-sales-cell ${String(employee.salesZone || "").toLowerCase()}`}>
                      <span className="rzr-sales-value">{formatSales(getSelectedMonthSales(employee))}</span>
                    </td>
                    <td><button className="rzr-profile-button" type="button" onClick={() => setProfileEmployee(employee)}><Eye size={15} />View Profile</button></td>
                  </tr>)}
                </tbody>
              </table>
            </div>}
      </section>
      {profileEmployee && <div className="rzr-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeProfile(); }}>
        <section className="rzr-modal rzr-profile-modal" role="dialog" aria-modal="true" aria-labelledby="rzr-profile-title">
          <header>
            <div><small>Employee profile</small><h3 id="rzr-profile-title">{profileEmployee.fullName}</h3></div>
            <button type="button" onClick={closeProfile} aria-label="Close"><X size={18} /></button>
          </header>
          <div className="rzr-profile-content">
            <div className="rzr-profile-details">
              <span><small>Employee code</small><strong>{profileEmployee.code3cx || profileEmployee.awfarCode || "—"}</strong></span>
              <span><small>Team</small><strong>{profileEmployee.teamName || "—"}</strong></span>
              <span><small>Type</small><strong>{profileEmployee.employeeType || "Agent"}</strong></span>
              <span><small>Hire date</small><strong>{formatHireDate(profileEmployee.hireDate)}</strong></span>
            </div>
            {profileLoading && <div className="rzr-profile-state"><Loader2 className="rzr-spin" size={20} />Loading profile details…</div>}
            {profileError && <div className="rzr-message error">{profileError}</div>}
            {profileData && <>
              <section className="rzr-profile-section">
                <div className="rzr-section-heading">
                  <h4>Interactive performance chart</h4>
                  <div className="rzr-profile-range-controls">
                    <span>{profileData.months.length} months</span>
                    <button type="button" aria-pressed={profileAllHistory} onClick={() => setProfileAllHistory((value) => !value)}>
                      {profileAllHistory ? `Show recent ${monthCount} months` : "Show history since hire"}
                    </button>
                  </div>
                </div>
                <label className="rzr-chart-filter"><span>Metric</span><select value={profileChartMetric} onChange={(event) => setProfileChartMetric(event.target.value)}>
                  {profileMetricOptions.map((metric) => <option key={metric.key} value={metric.key}>{metric.label}</option>)}
                </select></label>
                <div className="rzr-line-chart-wrap">
                  <svg className="rzr-line-chart" viewBox={`0 0 ${chartWidth} ${chartHeight}`} role="group" aria-label={`${activeProfileMetric.label} by month`}>
                    {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                      const y = chartPadding.top + chartPlotHeight * (1 - ratio);
                      const value = profileChartMax * ratio;
                      return <g key={ratio}>
                        <line className="rzr-chart-gridline" x1={chartPadding.left} x2={chartWidth - chartPadding.right} y1={y} y2={y} />
                        <text className="rzr-chart-axis-label" x={chartPadding.left - 12} y={y + 4} textAnchor="end">{activeProfileMetric.format(value)}</text>
                      </g>;
                    })}
                    <polyline className="rzr-chart-line" points={profileChartLine} />
                    {profileChartPoints.map((point, index) => {
                      const selected = profileSelectedMonth === point.monthKey;
                      return <g
                        className={`rzr-line-chart-point ${selected ? "selected" : ""}`}
                        key={point.monthKey}
                        role="button"
                        tabIndex={0}
                        aria-label={`${formatMonthLabel(point.monthKey)}: ${activeProfileMetric.format(point.value)}`}
                        aria-pressed={selected}
                        onClick={() => setProfileSelectedMonth(point.monthKey)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setProfileSelectedMonth(point.monthKey);
                          }
                        }}
                      >
                        <circle className="rzr-chart-point-hitarea" cx={point.x} cy={point.y} r="18" />
                        <circle className="rzr-chart-point" cx={point.x} cy={point.y} r={selected ? 8 : 6} />
                        <text className="rzr-chart-point-label" x={point.x} y={point.y - 16} textAnchor="middle">{activeProfileMetric.format(point.value)}</text>
                        {(index % profileChartLabelInterval === 0 || index === profileChartPoints.length - 1) && <text className="rzr-chart-month-label" x={point.x} y={chartHeight - 22} textAnchor="middle">{formatMonthLabel(point.monthKey)}</text>}
                      </g>;
                    })}
                  </svg>
                </div>
                {selectedProfileMonth?.metrics && <div className="rzr-month-metrics">
                  <div className="rzr-section-heading"><h4>{formatMonthLabel(selectedProfileMonth.monthKey)} details</h4><span>Select another point to switch month</span></div>
                  <div className="rzr-metric-grid">
                    <div><small>Sales · {selectedProfileMonth.metrics.salesZone}</small><strong>{formatSales(selectedProfileMonth.metrics.sales)}</strong></div>
                    <div><small>Talking time</small><strong>{formatDuration(selectedProfileMonth.metrics.talkingTime)}</strong></div>
                    <div><small>Answered calls</small><strong>{formatSales(selectedProfileMonth.metrics.answeredCalls)}</strong></div>
                    <div><small>Missed calls</small><strong>{formatSales(selectedProfileMonth.metrics.missedCalls)}</strong></div>
                    <div><small>KPI</small><strong>{formatSales(selectedProfileMonth.metrics.kpi)}%</strong></div>
                    <div><small>Quality score · {selectedProfileMonth.metrics.evaluatedCalls} calls</small><strong>{selectedProfileMonth.metrics.quality == null ? "—" : `${formatSales(selectedProfileMonth.metrics.quality)}%`}</strong></div>
                    {selectedProfileMonth.metrics.customKpis.map((kpi) => <div key={kpi.name}><small>{kpi.name} · {formatSales(kpi.percent)}%</small><strong>{formatSales(kpi.actual)} / {formatSales(kpi.target)}</strong></div>)}
                  </div>
                </div>}
              </section>
              <section className="rzr-profile-section">
                <div className="rzr-section-heading"><h4>Call evaluations</h4><span>{profileData.callEvaluations.length} evaluations in selected period</span></div>
                {profileData.months.map((month) => {
                  const evaluations = profileData.callEvaluations.filter((evaluation) => evaluation.monthKey === month.monthKey);
                  return <div className="rzr-call-month" key={month.monthKey}>
                    <h5>{formatMonthLabel(month.monthKey)} <span>{month.metrics?.quality == null ? "No quality score" : `Quality ${formatSales(month.metrics.quality)}%`}</span></h5>
                    {evaluations.length ? <div className="rzr-call-list">
                      {evaluations.map((evaluation) => <article key={evaluation.id}>
                        <strong>Call {evaluation.callIndex || "—"} · {formatSales(evaluation.score)}%</strong>
                        <span>{evaluation.formName}{evaluation.callReference ? ` · ${evaluation.callReference}` : ""}</span>
                        <small>{formatTimestamp(evaluation.updatedAt)}</small>
                      </article>)}
                    </div> : <p className="rzr-empty-detail">No individual call evaluations for this month.</p>}
                  </div>;
                })}
              </section>
              <section className="rzr-profile-section">
                <div className="rzr-section-heading"><h4>Coaching history</h4><span>{profileData.coaching.length} sessions in selected period</span></div>
                {profileData.coaching.length ? <div className="rzr-coaching-list">
                  {profileData.coaching.map((coaching) => <article key={coaching.id}>
                    <header><strong>{formatTimestamp(coaching.createdAt)}</strong><span>{coaching.authorName || "Coach"}</span></header>
                    <div><small>Coaching</small><p>{coaching.coachingDone || "—"}</p></div>
                    <div><small>Next steps</small><p>{coaching.nextSteps || "—"}</p></div>
                  </article>)}
                </div> : <p className="rzr-empty-detail">No coaching sessions for this period.</p>}
              </section>
            </>}
            {(canSeeQuality || canSeeLeader) && <section className="rzr-profile-section">
              <div className="rzr-section-heading"><h4>Comments & recommendations</h4><span>Organized by month</span></div>
              <div className="rzr-monthly-notes">
                {profileNoteEntries.map(({ monthKey, label, note }) => <article className="rzr-monthly-note" key={monthKey}>
                  <header>
                    <h5>{label}</h5>
                    <div>
                      {monthKey !== "legacy" && note.createdAt && <span>Added {formatTimestamp(note.createdAt)}</span>}
                      {monthKey !== "legacy" && (canEditQuality || canEditLeader) && <button className="rzr-save" disabled={savingId === `${profileEmployee.id}:${monthKey}`} onClick={() => void saveNotes(profileEmployee.id, monthKey)}>
                        <Save size={14} />{savingId === `${profileEmployee.id}:${monthKey}` ? "Saving…" : "Save month"}
                      </button>}
                    </div>
                  </header>
                  <div className="rzr-note-groups">
                    {canSeeQuality && <div className="rzr-note-group">
                      <h5>Quality</h5>
                      <div className="rzr-note-actions">
                        <div><span>Comment</span>{monthKey === "legacy" ? <p className="rzr-legacy-note">{note.qualityComment || "—"}</p> : profileNoteButton(monthKey, "qualityComment", "Quality Comment", canEditQuality)}</div>
                        <div><span>Recommendation</span>{monthKey === "legacy" ? <p className="rzr-legacy-note">{note.qualityRecommendation || "—"}</p> : profileNoteButton(monthKey, "qualityRecommendation", "Quality Recommendation", canEditQuality)}</div>
                      </div>
                    </div>}
                    {canSeeLeader && <div className="rzr-note-group">
                      <h5>Team Leader</h5>
                      <div className="rzr-note-actions">
                        <div><span>Comment</span>{monthKey === "legacy" ? <p className="rzr-legacy-note">{note.leaderComment || "—"}</p> : profileNoteButton(monthKey, "leaderComment", "Leader Comment", canEditLeader)}</div>
                        <div><span>Recommendation</span>{monthKey === "legacy" ? <p className="rzr-legacy-note">{note.leaderRecommendation || "—"}</p> : profileNoteButton(monthKey, "leaderRecommendation", "Leader Recommendation", canEditLeader)}</div>
                      </div>
                    </div>}
                  </div>
                </article>)}
              </div>
            </section>}
          </div>
        </section>
      </div>}
      {noteEditor && <div className="rzr-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setNoteEditor(null); }}>
        <section className="rzr-modal" role="dialog" aria-modal="true" aria-labelledby="rzr-editor-title">
          <header><div><small>{noteEditor.employeeName} · {formatMonthLabel(noteEditor.monthKey)}</small><h3 id="rzr-editor-title">{noteEditor.title}</h3></div><button type="button" onClick={() => setNoteEditor(null)} aria-label="Close"><X size={18} /></button></header>
          <textarea autoFocus value={notes[noteEditor.employeeId]?.[noteEditor.monthKey]?.[noteEditor.field] || ""} onChange={(event) => updateNote(noteEditor.employeeId, noteEditor.monthKey, noteEditor.field, event.target.value)} placeholder={`Enter ${noteEditor.title.toLowerCase()}…`} />
          <footer><button type="button" className="rzr-modal-cancel" onClick={() => setNoteEditor(null)}>Cancel</button><button type="button" className="rzr-modal-save" disabled={savingId === `${noteEditor.employeeId}:${noteEditor.monthKey}`} onClick={async () => { await saveNotes(noteEditor.employeeId, noteEditor.monthKey); setNoteEditor(null); }}><Save size={16} />Save</button></footer>
        </section>
      </div>}
    </div>
  );
}
