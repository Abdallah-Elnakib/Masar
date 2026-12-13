import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Check,
  CircleAlert,
  Clock3,
  Download,
  FileArchive,
  FolderOpen,
  Gavel,
  LoaderCircle,
  PencilLine,
  Plus,
  RotateCcw,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import "./hesm-page.css";

const HESM_ELEMENT_LABEL_MAX_LENGTH = 1000;

function calculateScores(settlement) {
  const participants = settlement?.participants || [];
  const criteria = settlement?.criteria || [];
  const totalWeight = criteria.reduce((sum, criterion) => sum + Number(criterion.weight || 0), 0);
  const scores = participants.map((participant) => ({
    ...participant,
    score: criteria.reduce((sum, criterion) => (
      (criterion.supporterIds || []).includes(participant.id)
        ? sum + Number(criterion.weight || 0)
        : sum
    ), 0),
  }));
  const highestScore = scores.reduce((highest, participant) => Math.max(highest, participant.score), 0);
  const leaders = scores.filter((participant) => participant.score === highestScore);

  return {
    scores,
    totalWeight,
    recommended: highestScore > 0 && leaders.length === 1 ? leaders[0] : null,
    tied: highestScore > 0 && leaders.length > 1,
  };
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function formatArchiveSize(value) {
  const size = Number(value);
  if (!Number.isFinite(size) || size <= 0) return "";
  return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
}

function formatLocalDateInput(value) {
  const date = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
  return date.toISOString().slice(0, 10);
}

function getSettlementMonthKey(value) {
  const month = String(value?.settlementMonth || "");
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month;
  const date = new Date(value?.createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function getCurrentSettlementMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLabel(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return "Unknown month";
  return new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long" });
}

function getMonthDateRange(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ""))) return { from: "", to: "" };
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    from: formatLocalDateInput(new Date(year, monthNumber - 1, 1)),
    to: formatLocalDateInput(new Date(year, monthNumber, 0)),
  };
}

function isSettlementMonthOpen(settlement) {
  const month = getSettlementMonthKey(settlement);
  return Boolean(month) && month >= getCurrentSettlementMonth();
}

function createDefaultStatisticsFilters() {
  const today = new Date();
  return {
    from: formatLocalDateInput(new Date(today.getFullYear(), today.getMonth(), 1)),
    to: formatLocalDateInput(today),
    month: getCurrentSettlementMonth(today),
    teamId: "all",
    employeeId: "all",
    status: "all",
    result: "all",
    query: "",
  };
}

function getScopedSettlementResult(settlement, teamId, employeeId) {
  if (settlement.status !== "Finalized" || !settlement.finalDecision) return "pending";
  const winnerId = settlement.finalDecision.participantId;
  if (employeeId !== "all") return winnerId === employeeId ? "won" : "lost";
  if (teamId !== "all") {
    const teamParticipants = (settlement.participants || []).filter((participant) => participant.teamId === teamId);
    const hasWinner = teamParticipants.some((participant) => participant.id === winnerId);
    const hasLoser = teamParticipants.some((participant) => participant.id !== winnerId);
    if (hasWinner && hasLoser) return "mixed";
    return hasWinner ? "won" : "lost";
  }
  return "finalized";
}

function isInReopenedCycle(settlement) {
  let latestClosedIndex = -1;
  let latestReopenedIndex = -1;
  (settlement.history || []).forEach((entry, index) => {
    if (entry.type === "closed") latestClosedIndex = index;
    if (entry.type === "reopened") latestReopenedIndex = index;
  });
  return latestReopenedIndex > latestClosedIndex;
}

function getHistoryEventLabel(entry) {
  if (entry.type === "created") return "Settlement created";
  if (entry.type === "decision_recorded") return `Final decision recorded for ${entry.participantName || "a participant"}`;
  if (entry.type === "quality_confirmed") return `${entry.actorName || "Quality"} confirmed the decision`;
  if (entry.type === "closed") return `Settlement closed${entry.participantName ? ` — ${entry.participantName} selected` : ""}${entry.legacy ? " (time recovered from the previous record)" : ""}`;
  if (entry.type === "reopened") return `Settlement reopened by ${entry.actorName || "Admin"}${entry.previousParticipantName ? ` · previous decision: ${entry.previousParticipantName}` : ""}`;
  return "Settlement updated";
}

function StatisticsTable({ title, entityLabel, rows }) {
  return (
    <section className="hesm-statistics-table-panel">
      <div className="hesm-statistics-table-heading"><div><h3>{title}</h3><span>{entityLabel} settlement outcomes</span></div><strong>{rows.length}</strong></div>
      {rows.length ? <div className="hesm-statistics-table-scroll"><table className="hesm-statistics-table">
        <thead><tr><th>{entityLabel}</th><th>Cases</th><th>Won</th><th>Lost</th><th>Mixed</th><th>Pending</th><th>Win rate</th></tr></thead>
        <tbody>{rows.map((row) => {
          const decided = row.wins + row.losses + row.mixed;
          const winRate = decided ? Math.round((row.wins / decided) * 100) : 0;
          return <tr key={row.id}><th scope="row">{row.name}</th><td>{row.cases}</td><td className="positive">{row.wins}</td><td className="negative">{row.losses}</td><td>{row.mixed}</td><td>{row.pending}</td><td>{decided ? `${winRate}%` : "—"}</td></tr>;
        })}</tbody>
      </table></div> : <div className="hesm-inline-empty">No settlement activity matches these filters.</div>}
    </section>
  );
}

function HesmPage({ user }) {
  const [settlements, setSettlements] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [teams, setTeams] = useState([]);
  const [elementLibrary, setElementLibrary] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [activeView, setActiveView] = useState("cases");
  const [composerOpen, setComposerOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [participantIds, setParticipantIds] = useState([]);
  const [participantTeamFilter, setParticipantTeamFilter] = useState("all");
  const [settlementMonthFilter, setSettlementMonthFilter] = useState("all");
  const [settlementQuery, setSettlementQuery] = useState("");
  const [settlementStatusFilter, setSettlementStatusFilter] = useState("all");
  const [statisticsFilters, setStatisticsFilters] = useState(createDefaultStatisticsFilters);
  const [elementDraft, setElementDraft] = useState({ id: "", label: "", weight: 1 });
  const [decisionParticipantId, setDecisionParticipantId] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [archiveBusyEmployeeId, setArchiveBusyEmployeeId] = useState("");
  const [archiveBusyOperation, setArchiveBusyOperation] = useState("");

  const isAdmin = user?.role === "Admin";
  const isReadOnlySettlementRole = ["Manager", "Team Leader"].includes(user?.role);
  const canViewArchives = ["Admin", "Manager", "Quality", "Back Office", "Back Office Manager"].includes(user?.role);
  const canAssignEvidence = isAdmin || user?.role === "Quality";
  const canCreateSettlement = isAdmin || ["Back Office", "Back Office Manager"].includes(user?.role);
  const canUploadArchives = isAdmin || ["Back Office", "Back Office Manager"].includes(user?.role);
  const canDecide = isAdmin || user?.role === "Quality";
  const participantTeams = useMemo(
    () => [...teams].sort((first, second) => first.name.localeCompare(second.name)),
    [teams],
  );
  const filteredEmployees = participantTeamFilter === "all"
    ? employees
    : employees.filter((employee) => employee.teamId === participantTeamFilter);
  const settlementMonths = useMemo(
    () => [...new Set([getCurrentSettlementMonth(), ...settlements.map(getSettlementMonthKey)].filter(Boolean))].sort().reverse(),
    [settlements],
  );
  const filteredSettlements = useMemo(
    () => {
      const query = settlementQuery.trim().toLocaleLowerCase();
      return settlements.filter((settlement) => {
        if (settlementMonthFilter !== "all" && getSettlementMonthKey(settlement) !== settlementMonthFilter) return false;
        if (settlementStatusFilter === "in-progress" && settlement.status === "Finalized") return false;
        if (settlementStatusFilter !== "all" && settlementStatusFilter !== "in-progress" && settlement.status !== settlementStatusFilter) return false;
        if (query) {
          const searchable = [
            settlement.title,
            settlement.createdByName,
            ...(settlement.participants || []).flatMap((participant) => [participant.name, participant.teamName]),
          ].join(" ").toLocaleLowerCase();
          if (!searchable.includes(query)) return false;
        }
        return true;
      });
    },
    [settlements, settlementMonthFilter, settlementQuery, settlementStatusFilter],
  );
  const statisticsTeams = useMemo(() => {
    const byId = new Map();
    [...teams, ...settlements.flatMap((settlement) => settlement.participants || [])].forEach((teamOrParticipant) => {
      const isParticipant = Boolean(teamOrParticipant.teamId);
      const id = isParticipant ? teamOrParticipant.teamId : teamOrParticipant.id;
      if (id && !byId.has(id)) byId.set(id, { id, name: isParticipant ? teamOrParticipant.teamName || "Unnamed team" : teamOrParticipant.name || "Unnamed team" });
    });
    return [...byId.values()].sort((first, second) => first.name.localeCompare(second.name));
  }, [teams, settlements]);
  const statisticsEmployees = useMemo(() => {
    const byId = new Map();
    [...employees, ...settlements.flatMap((settlement) => settlement.participants || [])].forEach((employee) => {
      if (employee.id && !byId.has(employee.id)) byId.set(employee.id, employee);
    });
    return [...byId.values()].sort((first, second) => first.name.localeCompare(second.name));
  }, [employees, settlements]);
  const filteredStatisticsSettlements = useMemo(() => {
    const query = statisticsFilters.query.trim().toLocaleLowerCase();
    const from = statisticsFilters.from ? new Date(`${statisticsFilters.from}T00:00:00`) : null;
    const to = statisticsFilters.to ? new Date(`${statisticsFilters.to}T23:59:59.999`) : null;
    return settlements.filter((settlement) => {
      const createdAt = new Date(settlement.createdAt);
      if (statisticsFilters.month !== "all" && getSettlementMonthKey(settlement) !== statisticsFilters.month) return false;
      if (from && createdAt < from) return false;
      if (to && createdAt > to) return false;
      if (statisticsFilters.teamId !== "all" && !(settlement.participants || []).some((participant) => participant.teamId === statisticsFilters.teamId)) return false;
      if (statisticsFilters.employeeId !== "all" && !(settlement.participants || []).some((participant) => participant.id === statisticsFilters.employeeId)) return false;
      if (statisticsFilters.status === "Reopened") {
        if (!isInReopenedCycle(settlement)) return false;
      } else if (statisticsFilters.status !== "all" && settlement.status !== statisticsFilters.status) {
        return false;
      }
      if (statisticsFilters.result === "finalized" && settlement.status !== "Finalized") return false;
      if (statisticsFilters.result !== "all" && statisticsFilters.result !== "finalized" && getScopedSettlementResult(settlement, statisticsFilters.teamId, statisticsFilters.employeeId) !== statisticsFilters.result) return false;
      if (query) {
        const searchable = [
          settlement.title,
          settlement.createdByName,
          ...(settlement.participants || []).flatMap((participant) => [participant.name, participant.teamName]),
        ].join(" ").toLocaleLowerCase();
        if (!searchable.includes(query)) return false;
      }
      return true;
    });
  }, [settlements, statisticsFilters]);
  const settlementStatistics = useMemo(() => {
    const teamRows = new Map();
    const employeeRows = new Map();
    const addOutcome = (rows, id, name, outcome) => {
      const row = rows.get(id) || { id, name, cases: 0, wins: 0, losses: 0, mixed: 0, pending: 0 };
      row.cases += 1;
      if (outcome === "won") row.wins += 1;
      else if (outcome === "lost") row.losses += 1;
      else if (outcome === "mixed") row.mixed += 1;
      else row.pending += 1;
      rows.set(id, row);
    };

    filteredStatisticsSettlements.forEach((settlement) => {
      const participants = (settlement.participants || []).filter((participant) => (
        (statisticsFilters.teamId === "all" || participant.teamId === statisticsFilters.teamId)
        && (statisticsFilters.employeeId === "all" || participant.id === statisticsFilters.employeeId)
      ));
      const teamParticipants = new Map();
      participants.forEach((participant) => {
        const teamId = participant.teamId || participant.teamName || "unassigned";
        const group = teamParticipants.get(teamId) || [];
        group.push(participant);
        teamParticipants.set(teamId, group);
        const employeeResult = settlement.status === "Finalized" && settlement.finalDecision
          ? (settlement.finalDecision.participantId === participant.id ? "won" : "lost")
          : "pending";
        addOutcome(employeeRows, participant.id, participant.name, employeeResult);
      });

      teamParticipants.forEach((members, teamId) => {
        const winnerId = settlement.finalDecision?.participantId;
        const hasWinner = settlement.status === "Finalized" && members.some((participant) => participant.id === winnerId);
        const hasLoser = settlement.status === "Finalized" && members.some((participant) => participant.id !== winnerId);
        const teamResult = settlement.status !== "Finalized" || !settlement.finalDecision
          ? "pending"
          : hasWinner && hasLoser
            ? "mixed"
            : hasWinner ? "won" : "lost";
        addOutcome(teamRows, teamId, members[0].teamName || "Unassigned", teamResult);
      });
    });

    const sortRows = (rows) => [...rows.values()].sort((first, second) => first.name.localeCompare(second.name));
    return {
      teams: sortRows(teamRows),
      employees: sortRows(employeeRows),
      finalized: filteredStatisticsSettlements.filter((settlement) => settlement.status === "Finalized").length,
      pending: filteredStatisticsSettlements.filter((settlement) => settlement.status !== "Finalized").length,
      wins: filteredStatisticsSettlements.filter((settlement) => getScopedSettlementResult(
        settlement,
        statisticsFilters.teamId,
        statisticsFilters.employeeId,
      ) === "won").length,
      losses: filteredStatisticsSettlements.filter((settlement) => getScopedSettlementResult(
        settlement,
        statisticsFilters.teamId,
        statisticsFilters.employeeId,
      ) === "lost").length,
    };
  }, [filteredStatisticsSettlements, statisticsFilters.employeeId, statisticsFilters.teamId]);
  const activeSettlement = filteredSettlements.find((settlement) => settlement.id === selectedId) || null;
  const result = useMemo(() => calculateScores(activeSettlement), [activeSettlement]);
  const pendingApprovals = activeSettlement
    ? (activeSettlement.requiredQualityApprovers || []).filter((approver) => !(activeSettlement.approvedQualityIds || []).includes(approver.id))
    : [];
  const isFinalized = activeSettlement?.status === "Finalized";
  const canReopenActiveSettlement = isSettlementMonthOpen(activeSettlement);
  const hasDecision = Boolean(activeSettlement?.finalDecision);
  const currentUserMustApprove = activeSettlement?.requiredQualityApprovers?.some(
    (approver) => approver.id === user?.id && !(activeSettlement.approvedQualityIds || []).includes(approver.id),
  );

  const refreshSettlements = useCallback(async () => {
    const response = await window.qaDesk.hesm.list();
    if (!response?.ok) throw new Error(response?.message || "Settlements could not be loaded.");
    setSettlements(response.settlements || []);
    setSelectedId((current) => (
      response.settlements?.some((settlement) => settlement.id === current)
        ? current
        : response.settlements?.[0]?.id || ""
    ));
  }, []);

  const refreshElementLibrary = useCallback(async () => {
    const response = await window.qaDesk.hesm.elementsList();
    if (!response?.ok) throw new Error(response?.message || "Saved settlement elements could not be loaded.");
    setElementLibrary(response.elements || []);
  }, []);

  const refreshPage = useCallback(async () => {
    const [options, list, library] = await Promise.all([
      window.qaDesk.hesm.options(),
      window.qaDesk.hesm.list(),
      window.qaDesk.hesm.elementsList(),
    ]);
    if (!options?.ok) throw new Error(options?.message || "Employee options could not be loaded.");
    if (!list?.ok) throw new Error(list?.message || "Settlements could not be loaded.");
    if (!library?.ok) throw new Error(library?.message || "Saved settlement elements could not be loaded.");
    setEmployees(options.employees || []);
    setTeams(options.teams || []);
    setElementLibrary(library.elements || []);
    setSettlements(list.settlements || []);
    setSelectedId((current) => (
      list.settlements?.some((settlement) => settlement.id === current)
        ? current
        : list.settlements?.[0]?.id || ""
    ));
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        await refreshPage();
      } catch (loadError) {
        if (active) setError(loadError.message || "The settlements page could not be loaded.");
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const intervalId = window.setInterval(() => {
      void refreshSettlements().catch((loadError) => {
        if (active) setError(loadError.message || "Settlements could not be refreshed.");
      });
    }, 30000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, [refreshPage, refreshSettlements]);

  useEffect(() => {
    setDecisionParticipantId(activeSettlement?.finalDecision?.participantId || result.recommended?.id || "");
    setDecisionNote(activeSettlement?.finalDecision?.note || "");
  }, [activeSettlement?.id, activeSettlement?.finalDecision?.participantId, activeSettlement?.finalDecision?.note, result.recommended?.id]);

  useEffect(() => {
    if (!filteredSettlements.some((settlement) => settlement.id === selectedId)) {
      setSelectedId(filteredSettlements[0]?.id || "");
    }
  }, [filteredSettlements, selectedId]);

  async function runAction(action, successMessage) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await action();
      if (!response?.ok) throw new Error(response?.message || "The action could not be completed.");
      setNotice(successMessage);
      try {
        await refreshSettlements();
      } catch (refreshError) {
        setError(`Saved successfully, but the latest data could not be refreshed: ${refreshError.message || "Refresh failed."}`);
      }
      return response;
    } catch (actionError) {
      setError(actionError.message || "The action could not be completed.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  function resetComposer() {
    setTitle("");
    setParticipantIds([]);
    setParticipantTeamFilter("all");
    setComposerOpen(false);
  }

  async function createSettlement(event) {
    event.preventDefault();
    const created = await runAction(
      () => window.qaDesk.hesm.create({ title, participantIds }),
      "Settlement created.",
    );
    if (created?.settlement?.id) {
      setSelectedId(created.settlement.id);
      setSettlementMonthFilter(getSettlementMonthKey(created.settlement));
    }
    if (created?.notification) {
      if (created.notification.ok) setNotice(created.notification.message);
      else {
        setNotice("");
        setError(created.notification.message);
      }
    }
    if (created?.ok) {
      setActiveView("cases");
      resetComposer();
    }
  }

  async function saveElement(event) {
    event.preventDefault();
    const saved = await runAction(
      () => window.qaDesk.hesm.elementSave(elementDraft),
      elementDraft.id ? "Saved element updated." : "Element saved to the library.",
    );
    if (saved?.ok) {
      try {
        await refreshElementLibrary();
        setElementDraft({ id: "", label: "", weight: 1 });
      } catch (refreshError) {
        setError(`Saved successfully, but the library could not be refreshed: ${refreshError.message || "Refresh failed."}`);
      }
    }
  }

  async function deleteLibraryElement(element) {
    if (!window.confirm(`Delete "${element.label}" from the saved element library? Existing settlements will not be changed.`)) return;
    const deleted = await runAction(
      () => window.qaDesk.hesm.elementDelete(element.id),
      "Saved element deleted.",
    );
    if (deleted?.ok) {
      try {
        await refreshElementLibrary();
      } catch (refreshError) {
        setError(`Deleted successfully, but the library could not be refreshed: ${refreshError.message || "Refresh failed."}`);
      }
    }
  }

  async function toggleSupport(criterion, participant, supported) {
    await runAction(
      () => window.qaDesk.hesm.setSupport({
        settlementId: activeSettlement.id,
        criterionId: criterion.id,
        participantId: participant.id,
        supported,
      }),
      "Evidence updated.",
    );
  }

  async function saveDecision(event) {
    event.preventDefault();
    const saved = await runAction(
      () => window.qaDesk.hesm.setDecision({
        settlementId: activeSettlement.id,
        participantId: decisionParticipantId,
        note: decisionNote,
      }),
      "Final decision recorded.",
    );
    if (saved?.notification) {
      if (saved.notification.ok) setNotice(saved.notification.message);
      else {
        setNotice("");
        setError(saved.notification.message);
      }
    }
  }

  async function confirmDecision() {
    await runAction(
      () => window.qaDesk.hesm.approve(activeSettlement.id),
      "Decision confirmation saved.",
    );
  }

  async function deleteSettlement() {
    if (!window.confirm("Delete this settlement and its history? This cannot be undone.")) return;
    await runAction(
      () => window.qaDesk.hesm.delete(activeSettlement.id),
      "Settlement deleted.",
    );
  }

  async function reopenSettlement() {
    if (!canReopenActiveSettlement) {
      setError("This settlement cannot be reopened because its month has ended.");
      return;
    }
    if (!window.confirm("Reopen this finalized settlement? Its previous decision and confirmations will be cleared, but the complete close/reopen history will be retained.")) return;
    await runAction(
      () => window.qaDesk.hesm.reopen(activeSettlement.id),
      "Settlement reopened. The previous decision remains in the history.",
    );
  }

  async function uploadEmployeeArchive(participant) {
    setArchiveBusyEmployeeId(participant.id);
    setArchiveBusyOperation("upload");
    setError("");
    setNotice("");
    try {
      const response = await window.qaDesk.hesm.archiveUpload(participant.id);
      if (!response?.ok) throw new Error(response?.message || "The employee archive could not be uploaded.");
      if (response.canceled) return;
      setNotice(`Archive uploaded for ${participant.name}.`);
      await refreshSettlements();
    } catch (uploadError) {
      setError(uploadError.message || "The employee archive could not be uploaded.");
    } finally {
      setArchiveBusyEmployeeId("");
      setArchiveBusyOperation("");
    }
  }

  async function downloadEmployeeArchive(participant, open = false) {
    setArchiveBusyEmployeeId(participant.id);
    setArchiveBusyOperation(open ? "open" : "download");
    setError("");
    setNotice("");
    try {
      const response = await window.qaDesk.hesm.archiveDownload({ employeeId: participant.id, open });
      if (!response?.ok) throw new Error(response?.message || "The employee archive could not be downloaded.");
      if (response.canceled) return;
      setNotice(open ? `Archive opened for ${participant.name}.` : `Archive downloaded for ${participant.name}.`);
    } catch (downloadError) {
      setError(downloadError.message || "The employee archive could not be downloaded.");
    } finally {
      setArchiveBusyEmployeeId("");
      setArchiveBusyOperation("");
    }
  }

  function updateStatisticsFilter(field, value) {
    setStatisticsFilters((current) => {
      const next = { ...current, [field]: value };
      if (field === "month") {
        Object.assign(next, value === "all" ? { from: "", to: "" } : getMonthDateRange(value));
      }
      if (field === "teamId" && next.employeeId !== "all") {
        const selectedEmployee = statisticsEmployees.find((employee) => employee.id === next.employeeId);
        if (value !== "all" && selectedEmployee?.teamId !== value) next.employeeId = "all";
      }
      if (["teamId", "employeeId"].includes(field) && next.employeeId === "all" && next.teamId === "all" && ["won", "lost", "mixed"].includes(next.result)) {
        next.result = "all";
      }
      if (field === "employeeId" && value !== "all" && next.result === "mixed") next.result = "all";
      return next;
    });
  }

  function resetStatisticsFilters() {
    setStatisticsFilters(createDefaultStatisticsFilters());
  }

  const activeCount = filteredSettlements.filter((settlement) => settlement.status !== "Finalized").length;
  const finalizedCount = filteredSettlements.length - activeCount;

  return (
    <div className="hesm-page">
      <header className="hesm-header">
        <div>
          <div className="hesm-kicker"><Gavel size={16} /><span>Settlement operations</span></div>
          <h1>Settlements</h1>
          <p>Review evidence, record decisions, and follow each case through final confirmation.</p>
        </div>
        <div className="hesm-header-actions">
          <button type="button" className="hesm-secondary-button" onClick={() => {
            setLoading(true);
            setError("");
            void refreshPage()
              .catch((refreshError) => setError(refreshError.message || "Refresh failed."))
              .finally(() => setLoading(false));
          }} disabled={loading || saving}>
            <RefreshCw size={15} /> Refresh
          </button>
          {isAdmin && <button type="button" className="hesm-secondary-button" onClick={() => setLibraryOpen(true)}>
            <PencilLine size={15} /> Manage elements
          </button>}
          {canCreateSettlement && <button type="button" className="hesm-primary-button" onClick={() => { setParticipantTeamFilter("all"); setComposerOpen(true); }}>
            <Plus size={16} /> New settlement
          </button>}
        </div>
      </header>

      {error && <div className="hesm-message error" role="alert"><CircleAlert size={16} />{error}</div>}
      {notice && <div className="hesm-message success" role="status"><Check size={16} />{notice}<button type="button" onClick={() => setNotice("")} aria-label="Dismiss message"><X size={15} /></button></div>}

      <nav className="hesm-view-tabs" aria-label="Settlement views">
        <button type="button" className={activeView === "cases" ? "active" : ""} onClick={() => setActiveView("cases")}><Gavel size={15} /> Cases</button>
        <button type="button" className={activeView === "statistics" ? "active" : ""} onClick={() => setActiveView("statistics")}><BarChart3 size={15} /> Statistics</button>
      </nav>

      {activeView === "statistics" ? (
        loading ? <div className="hesm-loading" role="status"><LoaderCircle size={20} className="hesm-spinner" /> Loading statistics…</div> : <div className="hesm-statistics-view">
          <section className="hesm-statistics-filters" aria-label="Statistics filters">
            <div className="hesm-statistics-filters-heading"><div><h2>Settlement statistics</h2><p>Filter cases by month, date, team, employee, status, result, or search terms.</p></div><button type="button" className="hesm-secondary-button" onClick={resetStatisticsFilters}>Reset filters</button></div>
            <div className="hesm-statistics-filter-grid">
              <label><span>Month</span><select value={statisticsFilters.month} onChange={(event) => updateStatisticsFilter("month", event.target.value)}><option value="all">All months</option>{settlementMonths.map((month) => <option key={month} value={month}>{formatMonthLabel(month)}</option>)}</select></label>
              <label><span>Created from</span><input type="date" value={statisticsFilters.from} onChange={(event) => updateStatisticsFilter("from", event.target.value)} /></label>
              <label><span>Created to</span><input type="date" value={statisticsFilters.to} onChange={(event) => updateStatisticsFilter("to", event.target.value)} /></label>
              <label><span>Team</span><select value={statisticsFilters.teamId} onChange={(event) => updateStatisticsFilter("teamId", event.target.value)}><option value="all">All teams</option>{statisticsTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
              <label><span>Employee</span><select value={statisticsFilters.employeeId} onChange={(event) => updateStatisticsFilter("employeeId", event.target.value)}><option value="all">All employees</option>{statisticsEmployees.filter((employee) => statisticsFilters.teamId === "all" || employee.teamId === statisticsFilters.teamId).map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.teamName}</option>)}</select></label>
              <label><span>Status</span><select value={statisticsFilters.status} onChange={(event) => updateStatisticsFilter("status", event.target.value)}><option value="all">All statuses</option><option value="Open">Open</option><option value="Reopened">Reopened</option><option value="Awaiting quality confirmation">Awaiting quality confirmation</option><option value="Finalized">Finalized</option></select></label>
              <label><span>Result</span><select value={statisticsFilters.result} onChange={(event) => updateStatisticsFilter("result", event.target.value)}><option value="all">All results</option><option value="finalized">Finalized</option><option value="pending">Pending / reopened</option>{statisticsFilters.employeeId !== "all" && <><option value="won">Employee won</option><option value="lost">Employee lost</option></>}{statisticsFilters.teamId !== "all" && statisticsFilters.employeeId === "all" && <><option value="won">Team won</option><option value="lost">Team lost</option><option value="mixed">Mixed team outcome</option></>}</select></label>
              <label className="hesm-statistics-search"><span>Search</span><input type="search" value={statisticsFilters.query} onChange={(event) => updateStatisticsFilter("query", event.target.value)} placeholder="Title, employee, or team" /></label>
            </div>
          </section>

          <section className="hesm-statistics-summary" aria-label="Filtered settlement summary">
            <div className="hesm-stat-card"><div className="hesm-stat-icon green"><Gavel size={18} /></div><div><span>Matching settlements</span><strong>{filteredStatisticsSettlements.length}</strong></div></div>
            <div className="hesm-stat-card"><div className="hesm-stat-icon blue"><ShieldCheck size={18} /></div><div><span>Finalized</span><strong>{settlementStatistics.finalized}</strong></div></div>
            <div className="hesm-stat-card"><div className="hesm-stat-icon gold"><Clock3 size={18} /></div><div><span>Pending / reopened</span><strong>{settlementStatistics.pending}</strong></div></div>
            <div className="hesm-stat-card"><div className="hesm-stat-icon green"><Check size={18} /></div><div><span>Wins for selected team / employee</span><strong>{statisticsFilters.teamId !== "all" || statisticsFilters.employeeId !== "all" ? settlementStatistics.wins : "—"}</strong></div></div>
            <div className="hesm-stat-card"><div className="hesm-stat-icon red"><AlertTriangle size={18} /></div><div><span>Losses for selected team / employee</span><strong>{statisticsFilters.teamId !== "all" || statisticsFilters.employeeId !== "all" ? settlementStatistics.losses : "—"}</strong></div></div>
          </section>

          <div className="hesm-statistics-tables">
            <StatisticsTable title="By team" entityLabel="Team" rows={settlementStatistics.teams} />
            <StatisticsTable title="By employee" entityLabel="Employee" rows={settlementStatistics.employees} />
          </div>
          <p className="hesm-statistics-note">Cases are counted once per team and once per participating employee. A same-team case with both a winner and a losing participant is marked Mixed. Reopened cases count as pending until finalized again.</p>
        </div>
      ) : (
        <>
      <section className="hesm-summary-grid" aria-label="Settlement summary">
        <div className="hesm-stat-card"><div className="hesm-stat-icon green"><Gavel size={18} /></div><div><span>{settlementMonthFilter === "all" ? "Matching settlements" : `Settlements · ${formatMonthLabel(settlementMonthFilter)}`}</span><strong>{filteredSettlements.length}</strong></div></div>
        <div className="hesm-stat-card"><div className="hesm-stat-icon gold"><Clock3 size={18} /></div><div><span>In progress</span><strong>{activeCount}</strong></div></div>
        <div className="hesm-stat-card"><div className="hesm-stat-icon blue"><ShieldCheck size={18} /></div><div><span>Finalized</span><strong>{finalizedCount}</strong></div></div>
        <div className="hesm-stat-card"><div className="hesm-stat-icon red"><AlertTriangle size={18} /></div><div><span>Awaiting quality confirmation</span><strong>{filteredSettlements.filter((settlement) => settlement.status === "Awaiting quality confirmation").length}</strong></div></div>
      </section>

      {loading ? (
        <div className="hesm-loading" role="status"><LoaderCircle size={20} className="hesm-spinner" /> Loading settlements…</div>
      ) : (
        <div className="hesm-layout">
          <aside className="hesm-sidebar">
            <div className="hesm-sidebar-header"><div><span>CASE EXPLORER</span><strong>Find a settlement</strong></div><b>{filteredSettlements.length}</b></div>
            <div className="hesm-case-filters">
              <label className="hesm-month-filter"><span>Settlement month</span><select value={settlementMonthFilter} onChange={(event) => setSettlementMonthFilter(event.target.value)}><option value="all">All months</option>{settlementMonths.map((month) => <option key={month} value={month}>{formatMonthLabel(month)}</option>)}</select></label>
              <label className="hesm-list-search"><span className="hesm-sr-only">Search settlements</span><Search size={16} /><input type="search" value={settlementQuery} onChange={(event) => setSettlementQuery(event.target.value)} placeholder="Title, employee, or team" /></label>
              <label className="hesm-status-filter"><span>Status</span><select value={settlementStatusFilter} onChange={(event) => setSettlementStatusFilter(event.target.value)}><option value="all">All statuses</option><option value="in-progress">In progress</option><option value="Awaiting quality confirmation">Awaiting quality confirmation</option><option value="Finalized">Finalized</option></select></label>
            </div>
            {filteredSettlements.length ? <div className="hesm-settlement-list">
              {filteredSettlements.map((settlement) => (
                <button key={settlement.id} type="button" className={`hesm-settlement-card ${selectedId === settlement.id ? "active" : ""}`} onClick={() => setSelectedId(settlement.id)}>
                  <div className="settlement-meta">
                    <div><strong>{settlement.title}</strong><small>{formatMonthLabel(getSettlementMonthKey(settlement))} · {formatDate(settlement.createdAt)}</small></div>
                    <span className={`status-pill ${settlement.status === "Finalized" ? "approved" : "pending"}`}>{settlement.status}</span>
                  </div>
                  <div className="settlement-score-row">
                    <span>{settlement.participants.length} participants</span>
                    <span>{settlement.criteria.length} elements</span>
                  </div>
                </button>
              ))}
            </div> : <div className="hesm-empty-list"><Users size={20} /><strong>{settlements.length ? "No matching settlements" : "No settlements yet"}</strong><span>{settlements.length ? "Try changing the month, status, or search terms." : "New cases will appear here when created."}</span></div>}
          </aside>

          {activeSettlement ? (
            <main className="hesm-main-panel">
              <div className="hesm-panel-header">
                <div><div className="hesm-panel-kicker">{formatMonthLabel(getSettlementMonthKey(activeSettlement))} settlement</div><h2>{activeSettlement.title}</h2><p>Created {formatDate(activeSettlement.createdAt)} by {activeSettlement.createdByName}</p></div>
                <div className="hesm-case-actions">
                  <span className={`hesm-status-banner ${isFinalized ? "approved" : "pending"}`}>{activeSettlement.status}</span>
                  {isAdmin && isFinalized && <button type="button" className="hesm-secondary-button hesm-reopen-button" onClick={() => void reopenSettlement()} disabled={saving || !canReopenActiveSettlement} title={canReopenActiveSettlement ? "Reopen this settlement" : "The settlement month has ended; reopening is unavailable."}><RotateCcw size={14} /> Reopen</button>}
                  {isAdmin && <button type="button" className="hesm-danger-icon" aria-label="Delete settlement" title="Delete settlement" onClick={() => void deleteSettlement()} disabled={saving}><Trash2 size={16} /></button>}
                </div>
              </div>

              <div className="hesm-overview">
                <div className="hesm-overview-card"><div className="overview-label">Recommended participant</div><div className="overview-value winner">{result.recommended?.name || (result.tied ? "Tie" : "No evidence")}</div><small>{result.recommended ? `${result.recommended.score} points` : `${result.totalWeight} total element weight`}</small></div>
                <div className="hesm-overview-card"><div className="overview-label">Participants</div><div className="overview-value">{activeSettlement.participants.length}</div><small>{[...new Set(activeSettlement.participants.map((participant) => participant.teamName))].join(" · ")}</small></div>
                <div className="hesm-overview-card"><div className="overview-label">Elements</div><div className="overview-value">{activeSettlement.criteria.length}</div><small>{result.totalWeight} total weight</small></div>
              </div>

              <section className="hesm-score-panel" aria-label="Evidence scores">
                {result.scores.map((participant) => (
                  <article key={participant.id} className={`hesm-balance-card ${result.recommended?.id === participant.id ? "winner" : ""}`}>
                    <div className="balance-head"><div><span>{participant.name}</span><small>{participant.teamName} · {participant.role}</small></div><strong className="score-value">{participant.score}</strong></div>
                    <div className="support-bar"><div style={{ width: `${result.totalWeight > 0 ? Math.min((participant.score / result.totalWeight) * 100, 100) : 0}%` }} /></div>
                    <div className="balance-meta"><span>{result.totalWeight > 0 ? `${Math.round((participant.score / result.totalWeight) * 100)}% of total weight` : "No weighted elements"}</span>{result.recommended?.id === participant.id && <span className="winner-tag">Top score</span>}</div>
                    {canViewArchives && <div className="hesm-archive-tools">
                      <div className="hesm-archive-details">
                        <FileArchive size={15} />
                        {participant.archive ? <span title={participant.archive.name}>
                          <strong>{participant.archive.name}</strong>
                          <small>{[
                            formatArchiveSize(participant.archive.size),
                            participant.archive.expiresAt ? `Expires ${formatDate(participant.archive.expiresAt)}` : "",
                          ].filter(Boolean).join(" · ")}</small>
                        </span> : <span><strong>No employee archive</strong><small>ZIP evidence for this employee</small></span>}
                      </div>
                      <div className="hesm-archive-actions">
                        {participant.archive && <button
                          type="button"
                          className="hesm-archive-button"
                          onClick={() => void downloadEmployeeArchive(participant, true)}
                          disabled={Boolean(archiveBusyEmployeeId)}
                          aria-label={`Open archive for ${participant.name}`}
                        >{archiveBusyEmployeeId === participant.id && archiveBusyOperation === "open" ? <LoaderCircle size={14} className="hesm-spinner" /> : <FolderOpen size={14} />} {archiveBusyEmployeeId === participant.id && archiveBusyOperation === "open" ? "Opening…" : "Open"}</button>}
                        {participant.archive && <button
                          type="button"
                          className="hesm-archive-button"
                          onClick={() => void downloadEmployeeArchive(participant)}
                          disabled={Boolean(archiveBusyEmployeeId)}
                          aria-label={`Download archive for ${participant.name}`}
                        >{archiveBusyEmployeeId === participant.id && archiveBusyOperation === "download" ? <LoaderCircle size={14} className="hesm-spinner" /> : <Download size={14} />} {archiveBusyEmployeeId === participant.id && archiveBusyOperation === "download" ? "Downloading…" : "Download"}</button>}
                        {canUploadArchives && <button
                          type="button"
                          className="hesm-archive-button upload"
                          onClick={() => void uploadEmployeeArchive(participant)}
                          disabled={Boolean(archiveBusyEmployeeId) || saving}
                          aria-label={`${participant.archive ? "Replace" : "Upload"} archive for ${participant.name}`}
                        >{archiveBusyEmployeeId === participant.id && archiveBusyOperation === "upload" ? <LoaderCircle size={14} className="hesm-spinner" /> : <Upload size={14} />} {archiveBusyEmployeeId === participant.id && archiveBusyOperation === "upload" ? "Uploading…" : participant.archive ? "Replace" : "Upload"}</button>}
                      </div>
                    </div>}
                  </article>
                ))}
              </section>

              <section className="hesm-matrix-panel">
                <div className="matrix-header">
                  <div><p>Evidence allocation</p><h3>Element support by participant</h3><span>Review each element separately and mark the participants it supports.</span></div>
                </div>
                {activeSettlement.criteria.length ? <div className="hesm-evidence-grid">
                  {activeSettlement.criteria.map((criterion, index) => {
                    const supporterIds = criterion.supporterIds || [];
                    return <article className="hesm-element-card" key={criterion.id}>
                      <div className="hesm-element-heading">
                        <span className="hesm-element-index">Element {String(index + 1).padStart(2, "0")}</span>
                        <span className="hesm-element-weight">{criterion.weight} pts</span>
                      </div>
                      <h4 className="hesm-element-title" dir="auto">{criterion.label}</h4>
                      <div className="hesm-element-summary"><span>Participant support</span><strong>{supporterIds.length} of {activeSettlement.participants.length}</strong></div>
                      <div className="hesm-element-people">
                        {activeSettlement.participants.map((participant) => {
                          const supported = supporterIds.includes(participant.id);
                          const assignmentClass = supporterIds.length > 0 ? "has-support-selection" : "";
                          return <div className="hesm-evidence-person" key={`${participant.id}-${criterion.id}`}>
                            <div className="hesm-person-identity" dir="auto">
                              <span className="hesm-person-avatar" aria-hidden="true">{participant.name.trim().charAt(0)}</span>
                              <span className="hesm-person-copy"><strong>{participant.name}</strong><small>{participant.teamName}</small></span>
                            </div>
                            {isReadOnlySettlementRole ? (
                              <span className={`support-toggle read-only ${assignmentClass} ${supported ? "active" : ""}`}>
                                {supported && <Check size={13} />}
                                {!supported && <X size={13} />}
                                {supported ? `${criterion.weight} pt${Number(criterion.weight) === 1 ? "" : "s"} assigned` : "No point"}
                              </span>
                            ) : (
                              <button
                                type="button"
                                className={`support-toggle ${assignmentClass} ${supported ? "active" : ""}`}
                                onClick={() => void toggleSupport(criterion, participant, !supported)}
                                disabled={!canAssignEvidence || isFinalized || saving}
                                aria-pressed={supported}
                                aria-label={`${supported ? "Remove" : "Assign"} ${criterion.weight} points for ${participant.name} on ${criterion.label}`}
                              >
                                {supported && <Check size={13} />}
                                {!supported && <X size={13} />}
                                {supported ? `${criterion.weight} pt${Number(criterion.weight) === 1 ? "" : "s"} assigned` : "Assign point"}
                              </button>
                            )}
                          </div>;
                        })}
                      </div>
                    </article>;
                  })}
                </div> : <div className="hesm-inline-empty">No elements have been added to this settlement.</div>}
                {hasDecision && !isFinalized && <p className="hesm-helper-text">Updating evidence clears existing Quality confirmations. The decision remains editable and must be confirmed again.</p>}
                {!canAssignEvidence && <p className="hesm-helper-text">Evidence allocation is available to Admin and Quality accounts.</p>}
              </section>

              <div className="hesm-bottom-grid">
              <section className="hesm-decision-panel">
                <div className="decision-card">
                  <div className="decision-head"><div><p>Final decision</p><h3>{activeSettlement.finalDecision?.participantName || "Decision not recorded"}</h3></div><span className={`decision-badge ${isFinalized ? "complete" : ""}`}>{isFinalized ? "Finalized" : hasDecision ? "Awaiting confirmation" : "Pending review"}</span></div>
                  {activeSettlement.finalDecision && <div className="hesm-decision-record"><span>Recorded by {activeSettlement.finalDecision.decidedByName} · {formatDate(activeSettlement.finalDecision.decidedAt)}</span><p>{activeSettlement.finalDecision.note || "No decision notes provided."}</p></div>}
                  {canDecide && !isFinalized && <form className="hesm-decision-form" onSubmit={saveDecision}>
                    <label><span>Final participant</span><select value={decisionParticipantId} onChange={(event) => setDecisionParticipantId(event.target.value)} required><option value="" disabled>Select a participant</option>{activeSettlement.participants.map((participant) => <option key={participant.id} value={participant.id}>{participant.name} — {participant.teamName}</option>)}</select></label>
                    <label><span>Decision notes</span><textarea rows="3" maxLength="1000" value={decisionNote} onChange={(event) => setDecisionNote(event.target.value)} placeholder="Explain the final decision (optional)" /></label>
                    <button className="hesm-primary-button" type="submit" disabled={saving || !decisionParticipantId}>{saving ? "Saving…" : hasDecision ? "Update final decision" : "Record final decision"}</button>
                  </form>}
                  <div className="hesm-approvals">
                    <div className="hesm-approvals-heading"><div><strong>Quality confirmations</strong><small>All assigned Quality partners must confirm before the decision is finalized.</small></div><span>{Math.max((activeSettlement.requiredQualityApprovers || []).length - pendingApprovals.length, 0)}/{(activeSettlement.requiredQualityApprovers || []).length}</span></div>
                    {(activeSettlement.requiredQualityApprovers || []).length ? activeSettlement.requiredQualityApprovers.map((approver) => {
                      const approved = (activeSettlement.approvedQualityIds || []).includes(approver.id);
                      return <div key={approver.id} className={`hesm-approval-row ${approved ? "confirmed" : ""}`}><span className="approval-icon">{approved ? <Check size={15} /> : <Clock3 size={15} />}</span><span>{approver.name}</span><strong>{approved ? "Confirmed" : "Pending"}</strong></div>;
                    }) : <p className="hesm-helper-text">No active Quality account is assigned to the participating teams. An Admin can finalize the decision.</p>}
                    {hasDecision && !isFinalized && (isAdmin || currentUserMustApprove) && <button type="button" className="hesm-primary-button" onClick={() => void confirmDecision()} disabled={saving}>{saving ? "Saving…" : isAdmin ? "Confirm for all Quality partners" : "Confirm decision"}</button>}
                    {hasDecision && !isFinalized && !isAdmin && !currentUserMustApprove && <p className="hesm-helper-text">Waiting for the other Quality partner(s) to confirm.</p>}
                  </div>
                </div>
              </section>

              <section className="hesm-history-panel" aria-label="Settlement history">
                <div className="hesm-history-heading"><div><p>Audit trail</p><h3>Case history</h3></div><strong>{(activeSettlement.history || []).length}</strong></div>
                {(activeSettlement.history || []).length ? <ol className="hesm-history-list">
                  {activeSettlement.history.map((entry, index) => <li key={`${entry.type}-${entry.at}-${index}`}>
                    <span className={`hesm-history-marker ${entry.type}`} />
                    <div className="hesm-history-copy"><strong>{getHistoryEventLabel(entry)}</strong><small>{entry.actorName ? `By ${entry.actorName} · ` : ""}{formatDate(entry.at)}</small></div>
                  </li>)}
                </ol> : <p className="hesm-helper-text">No event history was recorded for this settlement.</p>}
              </section>
              </div>
            </main>
          ) : (
            <main className="hesm-main-panel hesm-no-selection"><Gavel size={26} /><h2>No settlement selected</h2><p>Select a case from the list or create a new settlement.</p></main>
          )}
        </div>
      )}
        </>
      )}

      {composerOpen && <div className="hesm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) resetComposer(); }}>
        <form className="hesm-modal" onSubmit={createSettlement} role="dialog" aria-modal="true" aria-labelledby="hesm-create-title">
          <div className="hesm-modal-header"><div><p>Case setup · {formatMonthLabel(getCurrentSettlementMonth())}</p><h3 id="hesm-create-title">Create a settlement</h3><span>Select employees. All saved elements will be included automatically.</span></div><button type="button" className="icon-close" onClick={resetComposer} disabled={saving} aria-label="Close"><X size={16} /></button></div>
          <div className="hesm-modal-form">
            <label><span>Settlement title</span><input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required placeholder="Enter a clear title" /></label>
            <fieldset className="hesm-picker"><legend>Participants <small>Select at least two employees · {participantIds.length} selected</small></legend>
              {employees.length ? <>
                <div className="hesm-participant-toolbar">
                  <label className="hesm-team-filter"><span>Filter by team</span><select value={participantTeamFilter} onChange={(event) => setParticipantTeamFilter(event.target.value)}><option value="all">All teams</option>{participantTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
                  <span className="hesm-participant-count">{filteredEmployees.length} employee{filteredEmployees.length === 1 ? "" : "s"}</span>
                </div>
                {filteredEmployees.length ? <div className="member-grid">{filteredEmployees.map((employee) => <label key={employee.id} className={`member-chip ${participantIds.includes(employee.id) ? "selected" : ""}`}><input type="checkbox" checked={participantIds.includes(employee.id)} onChange={(event) => setParticipantIds((current) => event.target.checked ? [...current, employee.id] : current.filter((id) => id !== employee.id))} /><span>{employee.name}</span><small>{employee.teamName} · {employee.role}</small></label>)}</div> : <p className="hesm-inline-empty">No active employees are available in this team.</p>}
              </> : <p className="hesm-inline-empty">No active employees are available for selection.</p>}
            </fieldset>
            <fieldset className="hesm-picker"><legend>Settlement elements <small>{elementLibrary.length} saved elements will be included automatically</small></legend>
              {elementLibrary.length ? <div className="hesm-library-picker">{elementLibrary.map((element) => <div key={element.id} className="hesm-library-choice selected is-automatic">
                <span className="hesm-library-choice-copy"><strong dir="auto">{element.label}</strong><small>Included automatically</small></span>
                <span className="hesm-element-weight">{element.weight} pts</span>
              </div>)}</div> : <div className="hesm-inline-empty">No saved elements yet. An Admin must add elements to the library before creating a settlement.</div>}
              {elementLibrary.length > 40 && <div className="hesm-inline-empty">There are more than 40 saved elements. Reduce the library to 40 or fewer before creating a settlement.</div>}
              {isAdmin && <button type="button" className="mini-button" onClick={() => { setComposerOpen(false); setLibraryOpen(true); }}><PencilLine size={13} /> Manage saved elements</button>}
            </fieldset>
          </div>
          <div className="hesm-modal-footer"><button type="button" className="hesm-secondary-button" onClick={resetComposer} disabled={saving}>Cancel</button><button type="submit" className="hesm-primary-button" disabled={saving || participantIds.length < 2 || elementLibrary.length === 0 || elementLibrary.length > 40}>{saving ? "Creating…" : "Create settlement"}</button></div>
        </form>
      </div>}

      {libraryOpen && isAdmin && <div className="hesm-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) { setLibraryOpen(false); setElementDraft({ id: "", label: "", weight: 1 }); } }}>
        <section className="hesm-modal hesm-library-modal" role="dialog" aria-modal="true" aria-labelledby="hesm-library-title">
          <div className="hesm-modal-header"><div><p>Admin controls</p><h3 id="hesm-library-title">Saved settlement elements</h3><span>Manage the reusable elements available in every new settlement.</span></div><button type="button" className="icon-close" onClick={() => { setLibraryOpen(false); setElementDraft({ id: "", label: "", weight: 1 }); }} disabled={saving} aria-label="Close"><X size={16} /></button></div>
          <div className="hesm-modal-form">
            <form className="hesm-library-form" onSubmit={saveElement}>
              <label><span>Element name (up to 1,000 characters)</span><input value={elementDraft.label} onChange={(event) => setElementDraft((current) => ({ ...current, label: event.target.value }))} maxLength={HESM_ELEMENT_LABEL_MAX_LENGTH} required placeholder="Enter a reusable element name" /></label>
              <label><span>Default weight</span><input type="number" min="0" max="10000" step="any" value={elementDraft.weight} onChange={(event) => setElementDraft((current) => ({ ...current, weight: event.target.value }))} required /></label>
              <div className="hesm-library-form-actions">
                <button type="submit" className="hesm-primary-button" disabled={saving}>{saving ? "Saving…" : elementDraft.id ? "Update element" : "Add element"}</button>
                {elementDraft.id && <button type="button" className="hesm-secondary-button" onClick={() => setElementDraft({ id: "", label: "", weight: 1 })} disabled={saving}>Cancel edit</button>}
              </div>
            </form>
            <div className="hesm-library-list">
              <div className="hesm-library-list-heading"><strong>Library</strong><span>{elementLibrary.length} saved</span></div>
              {elementLibrary.length ? elementLibrary.map((element) => <div className="hesm-library-item" key={element.id}>
                <div className="hesm-library-item-copy"><strong dir="auto">{element.label}</strong><span>Default weight · {element.weight} pts</span></div>
                <div className="hesm-library-item-actions">
                  <button type="button" className="mini-icon" onClick={() => setElementDraft({ id: element.id, label: element.label, weight: element.weight })} disabled={saving} aria-label={`Edit ${element.label}`}><PencilLine size={14} /></button>
                  <button type="button" className="mini-icon danger" onClick={() => void deleteLibraryElement(element)} disabled={saving} aria-label={`Delete ${element.label}`}><Trash2 size={14} /></button>
                </div>
              </div>) : <div className="hesm-inline-empty">No saved elements yet. Add one above to make it available for future settlements.</div>}
            </div>
          </div>
          <div className="hesm-modal-footer"><button type="button" className="hesm-secondary-button" onClick={() => { setLibraryOpen(false); setElementDraft({ id: "", label: "", weight: 1 }); }} disabled={saving}>Done</button></div>
        </section>
      </div>}
    </div>
  );
}

export default HesmPage;
