import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CalendarDays,
  CircleAlert,
  Clock3,
  Pencil,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";

function createMetric() {
  return { enabled: false, target: "", weight: "" };
}

function createKpiGroup() {
  return {
    evaluatedCalls: createMetric(),
    talkingTimeHours: createMetric(),
    dailyCalls: createMetric(),
    custom: [],
  };
}

function createSalesProfile() {
  return {
    red: { from: "", to: "" },
    yellow: { from: "", to: "" },
    green: { from: "" },
    greenZoneOverride: false,
    redZoneOverride: false,
  };
}

function createBlankTeam() {
  return {
    teamName: "",
    teamLeader: { name: "", email: "" },
    qualityOwnerId: "",
    kpis: { agent: createKpiGroup(), senior: createKpiGroup() },
    performance: { enabled: false, agent: createSalesProfile(), senior: createSalesProfile() },
  };
}

function prepareTeam(team) {
  const blank = createBlankTeam();
  return {
    ...blank,
    ...team,
    teamLeader: { ...blank.teamLeader, ...team.teamLeader },
    qualityOwnerId: team.qualityOwnerId || "",
    kpis: {
      agent: { ...blank.kpis.agent, ...team.kpis?.agent },
      senior: { ...blank.kpis.senior, ...team.kpis?.senior },
    },
    performance: {
      ...blank.performance,
      ...team.performance,
      agent: { ...blank.performance.agent, ...team.performance?.agent },
      senior: { ...blank.performance.senior, ...team.performance?.senior },
    },
  };
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function TeamEditor({ team, qualityAccounts, loading, error, onCancel, onSave }) {
  const [draft, setDraft] = useState(() => prepareTeam(team || createBlankTeam()));

  function updateField(key, value) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateLeader(key, value) {
    setDraft((current) => ({ ...current, teamLeader: { ...current.teamLeader, [key]: value } }));
  }

  return <form className="team-editor" onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
    <div className="team-editor-heading">
      <button className="team-back-button" type="button" onClick={onCancel}><ArrowLeft size={16} /> Back to teams</button>
      <div className="team-editor-title"><span className="team-editor-icon"><Users size={20} /></span><div><span className="team-section-kicker">TEAM SETUP</span><h2>{team ? "Edit team" : "Create a new team"}</h2><p>Set up ownership and quality assignment. Configure targets in Settings.</p></div></div>
    </div>
    {error && <div className="team-form-error" role="alert"><CircleAlert size={16} />{error}</div>}

    <section className="team-form-section">
      <header className="team-section-heading"><span className="team-section-number">01</span><div><span className="team-section-kicker">TEAM DETAILS</span><h3>Ownership & assignment</h3><p>Give this team a name and set its day-to-day contacts.</p></div></header>
      <div className="team-form-grid">
        <label className="team-field"><span>Team name <b>*</b></span><input className="team-text-input" value={draft.teamName} onChange={(event) => updateField("teamName", event.target.value)} maxLength={100} autoFocus required placeholder="e.g. Cairo North" /></label>
        <label className="team-field"><span>Team leader name <b>*</b></span><input className="team-text-input" value={draft.teamLeader.name} onChange={(event) => updateLeader("name", event.target.value)} maxLength={120} required placeholder="Full name" /></label>
        <label className="team-field"><span>Team leader email <b>*</b></span><input className="team-text-input" type="email" value={draft.teamLeader.email} onChange={(event) => updateLeader("email", event.target.value)} maxLength={254} required placeholder="leader@company.com" /></label>
        <label className="team-field"><span>Assigned Quality account</span><select className="team-text-input" value={draft.qualityOwnerId} onChange={(event) => updateField("qualityOwnerId", event.target.value)}><option value="">No assignment</option>{qualityAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}{account.email ? ` · ${account.email}` : ""}</option>)}</select>{qualityAccounts.length === 0 && <small className="team-field-hint">No active Quality accounts available yet.</small>}</label>
      </div>
    </section>

    <div className="team-form-actions"><button className="team-cancel-button" type="button" onClick={onCancel}>Cancel</button><button className="team-save-button" type="submit" disabled={loading}>{loading ? <span className="team-spinner" /> : <Save size={16} />}{loading ? "Saving..." : team ? "Save changes" : "Save team"}</button></div>
  </form>;
}

export default function TeamsPage({ canManage = true, user }) {
  const [teams, setTeams] = useState([]);
  const [qualityAccounts, setQualityAccounts] = useState([]);
  const [mode, setMode] = useState("list");
  const [editingTeam, setEditingTeam] = useState(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingMinimumTalkTimes, setSavingMinimumTalkTimes] = useState(false);
  const [busyTeam, setBusyTeam] = useState("");
  const [error, setError] = useState("");
  const [minimumTalkTimeDialogOpen, setMinimumTalkTimeDialogOpen] = useState(false);
  const [minimumTalkTimeDraft, setMinimumTalkTimeDraft] = useState({});
  const [minimumTalkTimeError, setMinimumTalkTimeError] = useState("");
  
  // Manager cannot manage teams
  const canManageTeams = canManage && user?.role !== "Manager";
  const canManageEvaluationThreshold = user?.role === "Admin";

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.teams.list();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setTeams(result.teams);
      setQualityAccounts(result.qualityAccounts);
    } catch {
      setError("Teams could not be loaded. Check the database connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadData(); }, [loadData]);

  const filteredTeams = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    if (!normalizedQuery) return teams;
    return teams.filter((team) => [team.teamName, team.teamLeader?.name, team.teamLeader?.email, team.qualityOwnerName]
      .some((value) => String(value || "").toLocaleLowerCase().includes(normalizedQuery)));
  }, [query, teams]);

  const employeeCount = teams.reduce((total, team) => total + team.employeeCount, 0);
  const activeCount = teams.filter((team) => team.isActive).length;
  const averageTeamSize = teams.length ? (employeeCount / teams.length).toFixed(1) : "0.0";

  function openCreate() {
    setEditingTeam(null);
    setError("");
    setMode("form");
  }

  function openEdit(team) {
    setEditingTeam(team);
    setError("");
    setMode("form");
  }

  function openMinimumTalkTimeDialog() {
    setMinimumTalkTimeDraft(Object.fromEntries(teams.map((team) => [
      team.id,
      {
        evaluation: String(Number(team.minimumEvaluatableTalkTimeSeconds || 0) / 60),
        listening: String(Number(team.minimumListeningTalkTimeSeconds || 0) / 60),
      },
    ])));
    setMinimumTalkTimeError("");
    setMinimumTalkTimeDialogOpen(true);
  }

  async function saveMinimumTalkTimes() {
    const hasInvalidValue = teams.some((team) => {
      const values = minimumTalkTimeDraft[team.id] || {};
      return ["evaluation", "listening"].some((key) => {
        const value = String(values[key] ?? "").trim();
        const minutes = Number(value);
        return !value || !Number.isSafeInteger(minutes) || minutes < 0;
      });
    });
    if (hasInvalidValue) {
      setMinimumTalkTimeError("Enter a non-negative whole number of minutes for every team.");
      return;
    }

    const updates = teams.map((team) => ({
      teamId: team.id,
      minimumEvaluatableTalkTimeMinutes: Number(minimumTalkTimeDraft[team.id].evaluation),
      minimumListeningTalkTimeMinutes: Number(minimumTalkTimeDraft[team.id].listening),
    }));

    setSavingMinimumTalkTimes(true);
    setMinimumTalkTimeError("");
    try {
      const result = await window.qaDesk.teams.saveMinimumTalkTimes(updates);
      if (!result.ok) {
        setMinimumTalkTimeError(result.message || "Minimum talk times could not be saved.");
        return;
      }
      setMinimumTalkTimeDialogOpen(false);
      await loadData();
    } catch (saveError) {
      setMinimumTalkTimeError(saveError.message || "Minimum talk times could not be saved.");
    } finally {
      setSavingMinimumTalkTimes(false);
    }
  }

  async function saveTeam(draft) {
    setSaving(true);
    setError("");
    try {
      const result = await window.qaDesk.teams.save(draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setMode("list");
      setEditingTeam(null);
      await loadData();
    } catch {
      setError("Team could not be saved. Check the database connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteTeam(team) {
    if (team.employeeCount > 0) return;
    if (!window.confirm(`Delete "${team.teamName}"? This action cannot be undone.`)) return;

    setBusyTeam(team.id);
    setError("");
    try {
      const result = await window.qaDesk.teams.delete(team.id);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("Team could not be deleted. Check the database connection and try again.");
    } finally {
      setBusyTeam("");
    }
  }

  function cancelEditor() {
    setError("");
    setMode("list");
    setEditingTeam(null);
  }

  if (mode === "form" && canManageTeams) {
    return <TeamEditor team={editingTeam} qualityAccounts={qualityAccounts} loading={saving} error={error} onCancel={cancelEditor} onSave={saveTeam} />;
  }

  return <div className="teams-workspace">
    <section className="teams-summary-grid" aria-label="Team statistics">
      <article className="teams-summary-card"><span className="teams-summary-icon forest"><Users size={17} /></span><div><span>Total teams</span><strong>{teams.length}</strong></div><small>Configured in workspace</small></article>
      <article className="teams-summary-card"><span className="teams-summary-icon mint"><Activity size={17} /></span><div><span>Active teams</span><strong>{activeCount}</strong></div><small>With assigned employees</small></article>
      <article className="teams-summary-card"><span className="teams-summary-icon blue"><UserRound size={17} /></span><div><span>Team employees</span><strong>{employeeCount}</strong></div><small>Across all teams</small></article>
      <article className="teams-summary-card"><span className="teams-summary-icon gold"><BarChart3 size={17} /></span><div><span>Average team size</span><strong>{averageTeamSize}</strong></div><small>Employees per team</small></article>
    </section>

    <section className="team-list-panel">
      <header className="team-list-toolbar"><div><span className="team-section-kicker">WORKSPACE DIRECTORY</span><h2>Teams <span>{teams.length}</span></h2></div><div className="team-list-actions"><label className="team-search"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search teams..." aria-label="Search teams" /></label>{canManageEvaluationThreshold && <button className="team-create-button team-minimum-talk-time-button" type="button" onClick={openMinimumTalkTimeDialog} disabled={teams.length === 0}><Clock3 size={16} /> Call duration limits</button>}{canManageTeams && <button className="team-create-button" type="button" onClick={openCreate}><Plus size={16} /> Add team</button>}</div></header>
      {error && <div className="team-list-error" role="alert"><CircleAlert size={15} />{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss"><X size={15} /></button></div>}
      {loading ? <div className="team-loading"><span className="team-spinner" /> Loading teams...</div> : teams.length === 0 ? <div className="teams-empty-state"><span className="teams-empty-icon"><Users size={23} /></span><h3>No teams yet</h3><p>{canManageTeams ? "Create the first team to define its leadership, quality ownership and targets." : "There are no teams to display."}</p>{canManageTeams && <button className="team-create-button" type="button" onClick={openCreate}><Plus size={16} /> Add your first team</button>}</div> : filteredTeams.length === 0 ? <div className="teams-empty-state compact"><Search size={21} /><p>No teams match this search.</p></div> : <>
        <div className="team-table-scroll"><table className="teams-table"><thead><tr><th>TEAM</th><th>TEAM LEADER</th><th>QUALITY OWNER</th><th>EMPLOYEES</th><th>STATUS</th><th>CREATED</th><th aria-label="Actions" /></tr></thead><tbody>{filteredTeams.map((team) => <tr key={team.id}>
          <td><strong className="team-name-cell">{team.teamName}</strong></td>
          <td><span className="team-person-cell"><b>{team.teamLeader.name}</b><small>{team.teamLeader.email}</small></span></td>
          <td>{team.qualityOwnerName ? <span className="team-quality-cell"><ShieldCheck size={14} />{team.qualityOwnerName}</span> : <span className="team-unassigned">Unassigned</span>}</td>
          <td><span className="team-employee-count"><Users size={14} />{team.employeeCount}</span></td>
          <td><span className={`team-status ${team.isActive ? "active" : "inactive"}`}><i />{team.isActive ? "Active" : "No employees"}</span></td>
          <td><span className="team-date-cell"><CalendarDays size={14} />{formatDate(team.createdAt)}</span></td>
          <td>{canManageTeams && <div className="team-row-actions"><button className="team-icon-button" type="button" onClick={() => openEdit(team)} title="Edit team" aria-label={`Edit ${team.teamName}`}><Pencil size={15} /></button><button className="team-icon-button destructive" type="button" onClick={() => void deleteTeam(team)} disabled={team.employeeCount > 0 || busyTeam === team.id} title={team.employeeCount > 0 ? "Reassign employees before deleting" : "Delete team"} aria-label={`Delete ${team.teamName}`}><Trash2 size={15} /></button></div>}</td>
        </tr>)}</tbody></table></div>
        <footer className="team-table-footer"><span>Showing {filteredTeams.length} of {teams.length} teams</span><span>Activity is based on current employee assignments</span></footer>
      </>}
    </section>
    {minimumTalkTimeDialogOpen && <div className="team-minimum-talk-time-backdrop">
      <section className="team-minimum-talk-time-dialog" role="dialog" aria-modal="true" aria-labelledby="team-minimum-talk-time-title">
        <header className="team-minimum-talk-time-heading">
          <div><span className="team-section-kicker">QUALITY CALL THRESHOLDS</span><h2 id="team-minimum-talk-time-title">Minimum call duration by team</h2><p>Set separate minimum talking times for call evaluations and daily listening. Ringing time is not included.</p></div>
          <button className="team-icon-button" type="button" onClick={() => setMinimumTalkTimeDialogOpen(false)} disabled={savingMinimumTalkTimes} aria-label="Close minimum talk time settings"><X size={17} /></button>
        </header>
        {minimumTalkTimeError && <div className="team-list-error team-minimum-talk-time-error" role="alert"><CircleAlert size={15} />{minimumTalkTimeError}</div>}
        <div className="team-minimum-talk-time-table-scroll">
          <table className="teams-table team-minimum-talk-time-table">
            <thead><tr><th>TEAM</th><th>EVALUATION MINIMUM (MINUTES)</th><th>DAILY LISTENING MINIMUM (MINUTES)</th></tr></thead>
            <tbody>{teams.map((team) => <tr key={team.id}>
              <td><strong className="team-name-cell">{team.teamName}</strong></td>
              <td><label className="team-minimum-talk-time-input"><input type="number" min="0" step="1" required value={minimumTalkTimeDraft[team.id]?.evaluation ?? "0"} onChange={(event) => setMinimumTalkTimeDraft((current) => ({ ...current, [team.id]: { ...current[team.id], evaluation: event.target.value } }))} aria-label={`Minimum evaluation talk time for ${team.teamName} in minutes`} /><span>minutes</span></label></td>
              <td><label className="team-minimum-talk-time-input"><input type="number" min="0" step="1" required value={minimumTalkTimeDraft[team.id]?.listening ?? "0"} onChange={(event) => setMinimumTalkTimeDraft((current) => ({ ...current, [team.id]: { ...current[team.id], listening: event.target.value } }))} aria-label={`Minimum daily listening time for ${team.teamName} in minutes`} /><span>minutes</span></label></td>
            </tr>)}</tbody>
          </table>
        </div>
        <p className="team-minimum-talk-time-hint">Enter 0 to allow calls of any duration. Calls under the daily listening minimum remain visible but cannot be played or counted.</p>
        <footer className="team-minimum-talk-time-actions">
          <button className="team-cancel-button" type="button" onClick={() => setMinimumTalkTimeDialogOpen(false)} disabled={savingMinimumTalkTimes}>Cancel</button>
          <button className="team-save-button" type="button" onClick={() => void saveMinimumTalkTimes()} disabled={savingMinimumTalkTimes}>{savingMinimumTalkTimes ? <span className="team-spinner" /> : <Save size={16} />}{savingMinimumTalkTimes ? "Saving..." : "Save all teams"}</button>
        </footer>
      </section>
    </div>}
  </div>;
}
