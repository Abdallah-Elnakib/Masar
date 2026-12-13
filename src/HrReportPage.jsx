import { useEffect, useMemo, useState } from "react";
import { CalendarDays, CheckCircle2, CircleAlert, Download, RefreshCw, ShieldCheck, Users } from "lucide-react";
import "./hr-report.css";
import "./hr-report-liquid.css";

function currentMonth() { const today = new Date(); return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`; }
function monthLabel(value) { const [year, month] = value.split("-").map(Number); return new Date(year, month - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" }); }
function monthOptions() { const result = []; const now = new Date(); for (let i = 0; i < 24; i += 1) { const date = new Date(now.getFullYear(), now.getMonth() - i, 1); result.push(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`); } return result; }
function formatDate(value) { if (!value) return "—"; const date = new Date(value); return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }); }
function formatNumber(value) { const number = Number(value); return Number.isFinite(number) ? number.toLocaleString("en-US", { maximumFractionDigits: 2 }) : "—"; }
function zoneName(value) { const zone = String(value || "").trim().toLowerCase(); return zone === "green" || zone === "yellow" || zone === "red" ? zone : "unknown"; }
function numericValue(value) { const number = Number(value); return Number.isFinite(number) ? number : 0; }
function sortedEmployees(employees, sortField, sortDirection) {
  if (sortField === "default") return employees;
  const direction = sortDirection === "asc" ? 1 : -1;
  return [...employees].sort((a, b) => (numericValue(a[sortField]) - numericValue(b[sortField])) * direction || String(a.fullName || a.name || "").localeCompare(String(b.fullName || b.name || "")));
}

export default function HrReportPage() {
  const [month, setMonth] = useState(currentMonth);
  const [employees, setEmployees] = useState([]);
  const [closures, setClosures] = useState([]);
  const [teamMeta, setTeamMeta] = useState([]);
  const [qualityOwnersMeta, setQualityOwnersMeta] = useState([]);
  const [teamFilter, setTeamFilter] = useState("all");
  const [qualityFilter, setQualityFilter] = useState("all");
  const [sortField, setSortField] = useState("default");
  const [sortDirection, setSortDirection] = useState("desc");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true); setError("");
    try {
      const [summary, closureResult] = await Promise.all([window.qaDesk.dashboard.summary({ month, includeMonthResigned: true }), window.qaDesk.hrKpi.listClosures(month)]);
      if (!summary.ok) throw new Error(summary.message || "HR report could not be loaded.");
      if (!closureResult.ok) throw new Error(closureResult.message || "Closure statuses could not be loaded.");
      setEmployees(summary.employees || []);
      setClosures(closureResult.closures || []);
      setTeamMeta(closureResult.teams || []);
      setQualityOwnersMeta(closureResult.qualityOwners || []);
    } catch (loadError) { setError(loadError.message || "HR report could not be loaded."); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [month]);

  const closureByTeam = useMemo(() => new Map(closures.map((item) => [String(item.teamId), item])), [closures]);
  const teams = useMemo(() => {
    const groups = new Map();
    for (const employee of employees) {
      const teamId = String(employee.teamId || employee.team?._id || ""); if (!teamId) continue;
      if (!groups.has(teamId)) groups.set(teamId, { id: teamId, name: employee.teamName || "Unassigned team", employees: [] });
      groups.get(teamId).employees.push(employee);
    }
    for (const team of teamMeta) if (!groups.has(team.id)) groups.set(team.id, { id: team.id, name: team.name, employees: [] });
    const metaById = new Map(teamMeta.map((team) => [team.id, team]));
    return [...groups.values()].map((team) => ({ ...team, ...(metaById.get(team.id) || {}) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [employees, teamMeta]);

  const qualityOwners = useMemo(() => {
    const names = new Map(qualityOwnersMeta.map((owner) => [String(owner.id), owner.name || "Quality"]));
    for (const team of teamMeta) {
      if (team.qualityOwnerId && team.qualityOwnerName && team.qualityOwnerName !== "Unassigned") names.set(String(team.qualityOwnerId), team.qualityOwnerName);
    }
    return [...names.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [qualityOwnersMeta, teamMeta]);
  const filteredTeams = useMemo(() => teams
    .filter((team) => (teamFilter === "all" || team.id === teamFilter) && (qualityFilter === "all" || String(team.qualityOwnerId) === qualityFilter))
    .map((team) => ({ ...team, employees: sortedEmployees(team.employees, sortField, sortDirection) })),
  [teams, teamFilter, qualityFilter, sortField, sortDirection]);
  function changeSortField(field) {
    setSortField(field);
    if (field !== "default" && sortDirection === "default") setSortDirection("desc");
  }
  function toggleColumnSort(field) {
    if (sortField === field) setSortDirection((current) => current === "desc" ? "asc" : "desc");
    else { setSortField(field); setSortDirection("desc"); }
  }

  async function exportExcel() {
    setExporting(true); setError("");
    try {
      const module = await import("xlsx"); const XLSX = module.default || module;
      const rows = [["Team", "Quality owner", "Employee", "Hire date", "Resignation date", "Status", "Sales", "Zone", "Calls evaluated", "Calls target", "KPI", "KPI status"]];
      for (const team of filteredTeams) {
        const closure = closureByTeam.get(team.id); const hasSales = team.employees.some((employee) => employee.salesEnabled !== false);
        if (!team.employees.length) rows.push([team.name, team.qualityOwnerName || "Unassigned", "", "", "", "", "", "", "", "", "", closure?.closed ? "KPI closed" : "KPI not closed"]);
                        for (const employee of team.employees) rows.push([team.name, team.qualityOwnerName || "Unassigned", employee.fullName || employee.name || "", formatDate(employee.hireDate), employee.employmentStatus === "Resigned" ? formatDate(employee.resignDate) : "", employee.employmentStatus === "Resigned" ? "Resigned" : "Active", hasSales ? employee.sales ?? "" : "N/A", hasSales ? String(employee.salesZone || "").trim() || "—" : "N/A", employee.evaluatedCalls ?? 0, employee.evaluatedCallsTarget ?? 0, employee.totalKpi ?? "", closure?.closed ? "KPI closed" : "KPI not closed"]);
      }
      const sheet = XLSX.utils.aoa_to_sheet(rows); sheet["!cols"] = [{ wch: 22 }, { wch: 22 }, { wch: 24 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 12 }, { wch: 18 }, { wch: 14 }, { wch: 12 }, { wch: 18 }]; sheet["!autofilter"] = { ref: `A1:L${rows.length}` };
      const headerStyle = { fill: { fgColor: { rgb: "1E2923" } }, font: { bold: true, color: { rgb: "FFFFFF" } }, alignment: { horizontal: "center", vertical: "center" } };
      for (let column = 0; column < rows[0].length; column += 1) sheet[XLSX.utils.encode_cell({ r: 0, c: column })].s = headerStyle;
      sheet["!freeze"] = { xSplit: 0, ySplit: 1 }; const workbook = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(workbook, sheet, "HR Report"); XLSX.writeFile(workbook, `HR_Report_${month}.xlsx`, { compression: true });
    } catch (exportError) { setError("The Excel report could not be exported."); }
    finally { setExporting(false); }
  }

  return <main className="hr-report-page">
    <header className="hr-report-toolbar">
      <div><span className="hr-report-eyebrow">HR REPORT</span><h2>Monthly team performance</h2><p>{monthLabel(month)}</p></div>
      <div className="hr-report-actions">
        <label><CalendarDays size={16} /><span>Month</span><select value={month} onChange={(event) => setMonth(event.target.value)}>{monthOptions().map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}</select></label>
        <button type="button" onClick={exportExcel} disabled={loading || exporting}><Download size={16} />{exporting ? "Exporting…" : "Export Excel"}</button>
        <button type="button" onClick={load} disabled={loading}><RefreshCw size={16} className={loading ? "is-spinning" : ""} />Refresh</button>
      </div>
    </header>
    <section className="hr-report-filters" aria-label="HR report filters">
      <label><span>Team</span><select value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)}><option value="all">All teams</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label><span>Quality employee</span><select value={qualityFilter} onChange={(event) => setQualityFilter(event.target.value)}><option value="all">All Quality employees</option>{qualityOwners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}</select></label>
      <label><span>Sort employees by</span><select value={sortField} onChange={(event) => changeSortField(event.target.value)}><option value="default">Default order</option><option value="sales">Sales</option><option value="totalKpi">KPI</option></select></label>
      <label><span>Sort direction</span><select value={sortDirection} disabled={sortField === "default"} onChange={(event) => setSortDirection(event.target.value)}><option value="desc">Highest to lowest</option><option value="asc">Lowest to highest</option></select></label>
    </section>
    {error && <div className="hr-report-alert"><CircleAlert size={18} />{error}</div>}
    {loading ? <div className="hr-report-loading">Loading HR report…</div> : filteredTeams.length === 0 ? <div className="hr-report-empty"><Users size={42} /><h3>No teams match the selected filters</h3></div> : <div className="hr-team-list">
      {filteredTeams.map((team) => {
        const closure = closureByTeam.get(team.id); const closed = closure?.closed !== false && Boolean(closure); const hasSales = team.employees.some((employee) => employee.salesEnabled !== false);
        const lastAction = closure?.lastAction; const modified = lastAction && closure && closure.closed !== lastAction.closed;
        return <section className="hr-team-card" key={team.id}>
          <header className="hr-team-card-header">
            <div><span className="hr-team-kicker"><Users size={15} /> Team</span><h3>{team.name}</h3><span className="hr-quality-owner"><ShieldCheck size={14} />Quality owner: <strong>{team.qualityOwnerName || "Unassigned"}</strong></span></div>
            <span className={`hr-closure-status ${closed ? "closed" : "open"}`}>{closed ? <CheckCircle2 size={16} /> : <ShieldCheck size={16} />}{closed ? "KPI closed" : "KPI not closed"}</span>
          </header>
          <div className="hr-table-wrap"><table className="hr-team-table"><thead><tr><th>Employee</th><th>Hire date</th><th>Resignation date</th>{hasSales && <th><button type="button" className="hr-sort-heading" onClick={() => toggleColumnSort("sales")}>Sales {sortField === "sales" ? (sortDirection === "desc" ? "↓" : "↑") : "↕"}</button></th>}{hasSales && <th>Zone</th>}<th>Calls evaluated</th><th><button type="button" className="hr-sort-heading" onClick={() => toggleColumnSort("totalKpi")}>KPI {sortField === "totalKpi" ? (sortDirection === "desc" ? "↓" : "↑") : "↕"}</button></th></tr></thead><tbody>
            {team.employees.length ? team.employees.map((employee) => <tr key={employee.id}><td><strong>{employee.fullName || employee.name}</strong>{employee.employmentStatus === "Resigned" && <span className="hr-resigned-badge">Resigned</span>}</td><td>{formatDate(employee.hireDate)}</td><td>{employee.employmentStatus === "Resigned" ? formatDate(employee.resignDate) : "—"}</td>{hasSales && <td>{formatNumber(employee.sales)}</td>}{hasSales && <td><span className={`hr-zone-badge ${zoneName(employee.salesZone)}`}>{employee.salesZone || "Unknown"}</span></td>}<td><span className="hr-calls-progress">{formatNumber(employee.evaluatedCalls || 0)} <small>of</small> {formatNumber(employee.evaluatedCallsTarget || 0)}</span></td><td><span className="hr-kpi-value">{formatNumber(employee.totalKpi)}%</span></td></tr>) : <tr><td colSpan={hasSales ? 7 : 5} className="hr-empty-team-row">No employees</td></tr>}
          </tbody></table></div>
          {closure && <footer className="hr-closure-note">{closed ? `Closed on ${formatDate(closure.closedAt)} by ${closure.closedByName || "Quality"}` : "Not closed"}{lastAction && <span className="hr-modified-note">Latest change: {lastAction.closed ? "Closed" : "Opened"} by {lastAction.byName || "Quality"} on {formatDate(lastAction.at)}</span>}{modified && <span className="hr-modified-badge">Status modified</span>}</footer>}
        </section>;
      })}
    </div>}
  </main>;
}
