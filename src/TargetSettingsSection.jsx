import { useCallback, useEffect, useMemo, useState } from "react";
import { BarChart3, CircleAlert, Plus, RefreshCw, Save, Trash2, Users } from "lucide-react";
import "./target-settings.css";

const KPI_FIELDS = [
  ["evaluatedCalls", "Evaluated calls", true],
  ["talkingTimeHours", "Talking time hours", true],
  ["dailyCalls", "Daily calls", true],
];
const SALES_ZONES = [
  ["red", "Red zone", ["from", "to"]],
  ["yellow", "Yellow zone", ["from", "to"]],
  ["green", "Green zone", ["from"]],
];

function blankSalesProfile() {
  return {
    red: { from: "", to: "" },
    yellow: { from: "", to: "" },
    green: { from: "" },
    redZoneOverride: false,
    greenZoneOverride: false,
  };
}

function blankKpiGroup() {
  return {
    evaluatedCalls: { enabled: true, target: "", weight: "" },
    talkingTimeHours: { enabled: true, target: "", weight: "" },
    dailyCalls: { enabled: true, target: "", weight: "" },
    custom: [],
  };
}

function currentTargetMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function prepareTeamTargets(team) {
  const kpis = team?.kpis || {};
  const performance = team?.performance || {};
  return {
    kpis: Object.fromEntries(["agent", "senior"].map((level) => {
      const source = kpis[level] || {};
      return [level, {
        ...blankKpiGroup(),
        ...source,
        evaluatedCalls: { ...blankKpiGroup().evaluatedCalls, ...source.evaluatedCalls },
        talkingTimeHours: { ...blankKpiGroup().talkingTimeHours, ...source.talkingTimeHours },
        dailyCalls: { ...blankKpiGroup().dailyCalls, ...source.dailyCalls },
        custom: Array.isArray(source.custom) ? source.custom.map((metric) => ({ ...metric })) : [],
      }];
    })),
    chatEvaluationTarget: team?.chatEvaluationTarget ?? "",
    performance: {
      enabled: Boolean(performance.enabled),
      agent: { ...blankSalesProfile(), ...performance.agent },
      senior: { ...blankSalesProfile(), ...performance.senior },
    },
  };
}

function prepareEmployeeTargets(targets = {}) {
  const sales = targets.sales || {};
  return {
    salesMode: targets.salesMode === "custom" ? "custom" : "team",
    sales: {
      ...blankSalesProfile(),
      ...sales,
      red: { ...blankSalesProfile().red, ...sales.red },
      yellow: { ...blankSalesProfile().yellow, ...sales.yellow },
      green: { ...blankSalesProfile().green, ...sales.green },
    },
    talkingTimeMode: targets.talkingTimeMode === "custom" ? "custom" : "team",
    talkingTimeHours: targets.talkingTimeHours ?? "",
  };
}

function TargetNumberField({ label, value, onChange, min = "0", step = "any" }) {
  return <label className="target-settings-field">
    <span>{label}</span>
    <input type="number" min={min} step={step} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
  </label>;
}

function TargetSelectField({ label, value, onChange, children }) {
  return <label className="target-settings-field">
    <span>{label}</span>
    <select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select>
  </label>;
}

function SalesProfileEditor({ profile, onChange, disabled = false, employee = false }) {
  function updateZone(zone, bound, value) {
    onChange({ ...profile, [zone]: { ...profile[zone], [bound]: value } });
  }

  function updateFlag(key, value) {
    onChange({ ...profile, [key]: value });
  }

  return <div className={`target-settings-zones ${disabled ? "is-disabled" : ""}`}>
    {SALES_ZONES.map(([zone, title, bounds]) => <fieldset className="target-settings-zone" key={zone}>
      <legend>{title}</legend>
      {bounds.map((bound) => <TargetNumberField
        key={bound}
        label={bound === "from" ? (zone === "green" ? "Minimum sales" : "From") : "To"}
        value={profile[zone][bound]}
        onChange={(value) => updateZone(zone, bound, value)}
      />)}
    </fieldset>)}
    <label className="target-settings-check"><input type="checkbox" checked={Boolean(profile.redZoneOverride)} onChange={(event) => updateFlag("redZoneOverride", event.target.checked)} /><span>Calculate KPI normally in the Red zone</span></label>
    {employee && <label className="target-settings-check"><input type="checkbox" checked={Boolean(profile.greenZoneOverride)} onChange={(event) => updateFlag("greenZoneOverride", event.target.checked)} /><span>Calculate KPI normally in the Green zone</span></label>}
  </div>;
}

function TeamKpiGroupEditor({ level, group, onChange }) {
  function updateMetric(key, patch) {
    onChange({ ...group, [key]: { ...group[key], ...patch } });
  }

  function updateCustom(id, patch) {
    onChange({ ...group, custom: group.custom.map((metric) => metric.id === id ? { ...metric, ...patch } : metric) });
  }

  const totalWeight = [...KPI_FIELDS.map(([key]) => group[key]), ...group.custom]
    .reduce((sum, metric) => sum + (metric.enabled ? Number(metric.weight) || 0 : 0), 0);

  return <section className="target-settings-level">
    <header><h4>{level} targets</h4><span className={totalWeight > 100 ? "over-limit" : ""}>{totalWeight.toFixed(2).replace(/\.00$/, "")}% weight</span></header>
    {[...KPI_FIELDS.map(([key, label]) => ({ ...group[key], key, label, custom: false })), ...group.custom.map((metric) => ({ ...metric, custom: true }))].map((metric) => <div className={`target-settings-kpi ${metric.enabled ? "" : "is-disabled"}`} key={metric.key || metric.id}>
      {metric.custom
        ? <label className="target-settings-field"><span>KPI name</span><input value={metric.name || ""} maxLength={120} onChange={(event) => updateCustom(metric.id, { name: event.target.value })} /></label>
        : <strong>{metric.label}</strong>}
      {!metric.custom && <label className="target-settings-check"><input type="checkbox" checked={Boolean(metric.enabled)} onChange={(event) => updateMetric(metric.key, { enabled: event.target.checked })} /><span>Enabled</span></label>}
      {metric.custom && <label className="target-settings-check"><input type="checkbox" checked={Boolean(metric.enabled)} onChange={(event) => updateCustom(metric.id, { enabled: event.target.checked })} /><span>Enabled</span></label>}
      {!metric.custom && <TargetNumberField label="Target" value={metric.target} min="0.01" onChange={(value) => updateMetric(metric.key, { target: value })} />}
      <TargetNumberField label="Weight (%)" value={metric.weight} min="0.01" step="0.01" onChange={(value) => metric.custom ? updateCustom(metric.id, { weight: value }) : updateMetric(metric.key, { weight: value })} />
      {metric.custom && <button className="target-settings-delete" type="button" aria-label="Remove KPI" title="Remove KPI" onClick={() => onChange({ ...group, custom: group.custom.filter((item) => item.id !== metric.id) })}><Trash2 size={15} /></button>}
    </div>)}
    {totalWeight > 100 && <p className="target-settings-inline-error"><CircleAlert size={14} />The total KPI weight cannot exceed 100%.</p>}
    <button className="target-settings-add" type="button" onClick={() => onChange({ ...group, custom: [...group.custom, { id: crypto.randomUUID(), name: "", enabled: true, weight: "" }] })}><Plus size={14} />Add KPI</button>
  </section>;
}

export default function TargetSettingsSection({ canManageTargets = false, canManageTeamKpiTargets = false }) {
  const [scope, setScope] = useState("team");
  const [teams, setTeams] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [selectedId, setSelectedId] = useState("");
  const [employeeTeamFilter, setEmployeeTeamFilter] = useState("all");
  const [teamDraft, setTeamDraft] = useState(null);
  const [employeeDraft, setEmployeeDraft] = useState(null);
  const [employeeTargetMonth, setEmployeeTargetMonth] = useState(currentTargetMonth);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!canManageTargets && scope !== "team") setScope("team");
  }, [canManageTargets, scope]);

  const loadTargets = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.settings.targetsList();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setTeams(result.teams);
      setEmployees(result.employees);
      setSelectedId((current) => {
        const collection = scope === "team" ? result.teams : result.employees;
        return collection.some((item) => item.id === current) ? current : collection[0]?.id || "";
      });
    } catch (loadError) {
      setError(loadError.message || "Target settings could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => { void loadTargets(); }, [loadTargets]);

  const selectedTeam = useMemo(() => teams.find((team) => team.id === selectedId) || null, [teams, selectedId]);
  const selectedEmployee = useMemo(() => employees.find((employee) => employee.id === selectedId) || null, [employees, selectedId]);

  useEffect(() => {
    setTeamDraft(selectedTeam ? prepareTeamTargets(selectedTeam) : null);
  }, [selectedTeam]);

  useEffect(() => {
    const monthlyTargets = selectedEmployee?.performanceTargetsByMonth?.[employeeTargetMonth];
    setEmployeeDraft(selectedEmployee ? prepareEmployeeTargets(monthlyTargets || selectedEmployee.performanceTargets) : null);
  }, [selectedEmployee, employeeTargetMonth]);

  const visibleEmployees = useMemo(
    () => employeeTeamFilter === "all" ? employees : employees.filter((employee) => employee.teamId === employeeTeamFilter),
    [employeeTeamFilter, employees],
  );
  function updateEmployeeTeamFilter(teamId) {
    setEmployeeTeamFilter(teamId);
    const filtered = teamId === "all" ? employees : employees.filter((employee) => employee.teamId === teamId);
    setSelectedId(filtered[0]?.id || "");
    setError("");
    setNotice("");
  }

  async function saveTargets(event) {
    event.preventDefault();
    if (!selectedId) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const result = await window.qaDesk.settings.targetsSave({
        scope,
        id: selectedId,
        targets: scope === "team" ? teamDraft : employeeDraft,
        ...(scope === "employee" ? { month: employeeTargetMonth } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (scope === "team") {
        setTeams((current) => current.map((team) => team.id === selectedId ? { ...team, ...result.team } : team));
      } else {
        setEmployees((current) => current.map((employee) => employee.id === selectedId
          ? { ...employee, performanceTargetsByMonth: result.performanceTargetsByMonth }
          : employee));
      }
      setNotice("Target settings saved.");
    } catch (saveError) {
      setError(saveError.message || "Target settings could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  function updateTeamKpis(level, value) {
    setTeamDraft((current) => ({ ...current, kpis: { ...current.kpis, [level]: value } }));
  }

  function updateTeamPerformance(level, value) {
    setTeamDraft((current) => ({ ...current, performance: { ...current.performance, [level]: value } }));
  }

  return <section className="settings-targets">
    {/* <header className="settings-panel settings-targets-intro">
      <span className="settings-panel-icon is-blue"><BarChart3 size={18} /></span>
      <div><h3>Target settings</h3><p>Manage team KPI and sales targets, and individual employee sales and talking-time targets.</p></div>
      <button type="button" className="settings-secondary-button" onClick={() => void loadTargets()} disabled={loading}><RefreshCw size={15} className={loading ? "is-spinning" : ""} />Refresh</button>
    </header> */}
    {(error || notice) && <div className={`settings-feedback ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>{error ? <CircleAlert size={16} /> : <BarChart3 size={16} />}{error || notice}</div>}
    <div className="settings-panel settings-targets-panel">
      <div className="target-settings-scope" role="tablist" aria-label="Target type">
        <button type="button" role="tab" aria-selected={scope === "team"} className={scope === "team" ? "active" : ""} onClick={() => { setScope("team"); setNotice(""); setError(""); setSelectedId(teams[0]?.id || ""); }}><Users size={15} />Teams</button>
        {canManageTargets && <button type="button" role="tab" aria-selected={scope === "employee"} className={scope === "employee" ? "active" : ""} onClick={() => { setScope("employee"); setEmployeeTeamFilter("all"); setNotice(""); setError(""); setSelectedId(employees[0]?.id || ""); }}><Users size={15} />Employees</button>}
      </div>
      {loading ? <div className="target-settings-empty"><RefreshCw size={20} className="is-spinning" />Loading targets...</div> : scope === "team" && !teams.length ? <div className="target-settings-empty">No teams are available in your assigned teams.</div> : scope === "employee" && !employees.length ? <div className="target-settings-empty">No employees are available in your assigned teams.</div> : <>
        {scope === "team"
          ? <TargetSelectField label="Choose a team" value={selectedId} onChange={(value) => { setSelectedId(value); setError(""); setNotice(""); }}>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.teamName}</option>)}
          </TargetSelectField>
          : <>
            <label className="target-settings-field target-settings-month-field">
              <span>Target month</span>
              <input type="month" value={employeeTargetMonth} onChange={(event) => setEmployeeTargetMonth(event.target.value)} />
              <small className="target-settings-inherited">Targets are saved separately for each employee and month.</small>
            </label>
            <div className="target-settings-employee-selectors">
            <TargetSelectField label="Filter employees by team" value={employeeTeamFilter} onChange={updateEmployeeTeamFilter}>
              <option value="all">All teams</option>
              {teams.map((team) => <option key={team.id} value={team.id}>{team.teamName}</option>)}
            </TargetSelectField>
            {visibleEmployees.length > 0 && <TargetSelectField label="Choose an employee" value={selectedId} onChange={(value) => { setSelectedId(value); setError(""); setNotice(""); }}>
              {visibleEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.fullName} · {employee.teamName}</option>)}
            </TargetSelectField>}
            </div>
          </>}
        {scope === "employee" && !visibleEmployees.length && <div className="target-settings-empty">No employees are assigned to this team.</div>}
        {scope === "team" && selectedTeam && teamDraft && <form className="target-settings-form" onSubmit={saveTargets}>
          <div className="target-settings-entity"><strong>{selectedTeam.teamName}</strong><span>{canManageTeamKpiTargets ? "Configure Agent and Senior target sets separately." : "Team KPI targets are disabled for this account."}</span></div>
          <div className="target-settings-level-grid">
            {canManageTeamKpiTargets
              ? <>
                <TeamKpiGroupEditor level="agent" group={teamDraft.kpis.agent} onChange={(value) => updateTeamKpis("agent", value)} />
                <TeamKpiGroupEditor level="senior" group={teamDraft.kpis.senior} onChange={(value) => updateTeamKpis("senior", value)} />
              </>
              : <p className="target-settings-access-note">Agent and Senior KPI targets are disabled for this account.</p>}
          </div>
          {canManageTargets && <section className="target-settings-sales">
            <header><div><h4>Chat evaluation target per employee</h4><p>Set the monthly chat evaluation target for each active employee, excluding trainees.</p></div></header>
            <TargetNumberField label="Monthly chat target" value={teamDraft.chatEvaluationTarget} min="0" step="1" onChange={(value) => setTeamDraft((current) => ({ ...current, chatEvaluationTarget: value }))} />
          </section>}
          {canManageTargets && <section className="target-settings-sales">
            <header><div><h4>Team sales targets</h4><p>Set sales thresholds independently for Agents and Seniors.</p></div><label className="target-settings-check"><input type="checkbox" checked={teamDraft.performance.enabled} onChange={(event) => setTeamDraft((current) => ({ ...current, performance: { ...current.performance, enabled: event.target.checked } }))} /><span>Enabled</span></label></header>
            <div className="target-settings-sales-levels">{["agent", "senior"].map((level) => <section key={level}><h5>{level} sales zones</h5><SalesProfileEditor profile={teamDraft.performance[level]} onChange={(value) => updateTeamPerformance(level, value)} disabled={!teamDraft.performance.enabled} /></section>)}</div>
          </section>}
          <footer className="target-settings-footer"><button className="settings-primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : <><Save size={15} />Save team targets</>}</button></footer>
        </form>}
        {canManageTargets && scope === "employee" && visibleEmployees.length > 0 && selectedEmployee && employeeDraft && <form className="target-settings-form" onSubmit={saveTargets}>
          <div className="target-settings-entity"><strong>{selectedEmployee.fullName}</strong><span>{selectedEmployee.teamName} · {selectedEmployee.employeeType}{selectedEmployee.employmentStatus === "Resigned" ? " · Resigned" : ""}</span></div>
          <section className="target-settings-sales">
            <header><div><h4>Sales targets</h4><p>Use the assigned team's targets or define custom zones for this employee.</p></div></header>
            <TargetSelectField label="Sales target source" value={employeeDraft.salesMode} onChange={(value) => setEmployeeDraft((current) => ({ ...current, salesMode: value }))}>
              <option value="team">Use team targets</option><option value="custom">Custom employee targets</option>
            </TargetSelectField>
            {employeeDraft.salesMode === "team"
              ? <p className="target-settings-inherited">{selectedEmployee.teamName} sales targets are inherited from the assigned team.</p>
              : <SalesProfileEditor profile={employeeDraft.sales} onChange={(value) => setEmployeeDraft((current) => ({ ...current, sales: value }))} employee />}
          </section>
          <section className="target-settings-sales">
            <header><div><h4>Talking-time target</h4><p>Use the team's level target or set a custom monthly target in hours.</p></div></header>
            <TargetSelectField label="Talking-time target source" value={employeeDraft.talkingTimeMode} onChange={(value) => setEmployeeDraft((current) => ({ ...current, talkingTimeMode: value }))}>
              <option value="team">Use team target</option><option value="custom">Custom employee target</option>
            </TargetSelectField>
            {employeeDraft.talkingTimeMode === "team"
              ? <p className="target-settings-inherited">Talking-time target is inherited from the assigned team's {selectedEmployee.employeeType.toLowerCase()} KPI settings.</p>
              : <TargetNumberField label="Monthly target (hours)" value={employeeDraft.talkingTimeHours} min="0.01" onChange={(value) => setEmployeeDraft((current) => ({ ...current, talkingTimeHours: value }))} />}
          </section>
          <footer className="target-settings-footer"><button className="settings-primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : <><Save size={15} />Save employee targets</>}</button></footer>
        </form>}
      </>}
    </div>
  </section>;
}
