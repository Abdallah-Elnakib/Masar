import { useState, useEffect, useCallback } from "react";
import {
  UserPlus,
  Users,
  Headphones,
  CheckCircle,
  XCircle,
  RotateCcw,
  Clock,
  Target,
  GraduationCap,
  Calendar,
  Play,
  Pencil,
  Search,
  Filter,
  Plus,
  ArrowLeft,
  Award,
  AlertCircle,
  ShieldCheck,
  ClipboardList,
} from "lucide-react";
import { EvaluationRunner, calculateFormScore } from "./QualityEvaluationWorkflows.jsx";
import CallSelectionPage from "./CallSelectionPage.jsx";
import { EmployeeEditor } from "./EmployeesPage.jsx";
import "./training-page.css";

export default function TrainingPage({ canManageEmployees = false, canEvaluate = false }) {
  const [trainees, setTrainees] = useState([]);
  const [teams, setTeams] = useState([]);
  const [history, setHistory] = useState([]);
  const [forms, setForms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedTrainee, setSelectedTrainee] = useState(null);
  const [reviewingTrainee, setReviewingTrainee] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [screen, setScreen] = useState("dashboard");
  const [selectedCall, setSelectedCall] = useState(null);
  const [audioUrl, setAudioUrl] = useState(null);
  const [selectedCallIndex, setSelectedCallIndex] = useState(0);
  const [editingEmployee, setEditingEmployee] = useState(null);
  const [employeeEditorTeams, setEmployeeEditorTeams] = useState([]);
  const [employeeEditorError, setEmployeeEditorError] = useState("");
  const [savingEmployee, setSavingEmployee] = useState(false);
  const [loadingEmployeeId, setLoadingEmployeeId] = useState("");
  const [approvingTraineeId, setApprovingTraineeId] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [traineesResult, historyResult] = await Promise.all([
        window.qaDesk.training.listTrainees(),
        window.qaDesk.training.listHistory(),
      ]);

      console.log("Trainees result:", traineesResult);
      console.log("History result:", historyResult);

      if (!traineesResult.ok) {
        setError(traineesResult.message);
        return;
      }
      if (!historyResult.ok) {
        setError(historyResult.message);
        return;
      }

      setTrainees(traineesResult.trainees || []);
      setTeams(traineesResult.teams || []);
      setHistory(historyResult.history || []);

      console.log("Loaded trainees:", traineesResult.trainees);

      try {
        const formsResult = await window.qaDesk.qualityEvaluation.formList();
        console.log("Forms result:", formsResult);
        if (formsResult && formsResult.ok) {
          setForms(formsResult.forms || []);
        } else {
          console.log("Forms not loaded, using empty array");
          setForms([]);
        }
      } catch (formsErr) {
        console.error("Could not load forms:", formsErr);
        setForms([]);
      }

    } catch (err) {
      console.error("Error loading training data:", err);
      setError("Training data could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredTrainees = trainees.filter((trainee) => {
    if (statusFilter !== "all" && trainee.status !== statusFilter) return false;
    const needle = searchQuery.trim().toLowerCase();
    if (needle && ![trainee.fullName, trainee.teamName, trainee.awfarCode, trainee.code3cx]
      .some((value) => String(value || "").toLowerCase().includes(needle))) return false;
    return true;
  });

  function getTraineeEvaluations(trainee) {
    const previousEvaluations = history
      .filter((record) => record.traineeId === trainee.id)
      .flatMap((record) => (record.evaluations || []).map((evaluation) => ({
        ...evaluation,
        cycleStatus: record.status,
        cycleId: record.id,
      })));
    const currentEvaluations = (trainee.evaluations || []).map((evaluation) => ({
      ...evaluation,
      cycleStatus: trainee.status,
      cycleId: "current-cycle",
    }));
    return [...previousEvaluations, ...currentEvaluations];
  }

  console.log("Total trainees:", trainees.length);
  console.log("Filtered trainees:", filteredTrainees.length);
  console.log("Search query:", searchQuery);
  console.log("Status filter:", statusFilter);

  async function addTrainee(employeeId, teamId) {
    try {
      const result = await window.qaDesk.training.addTrainee({ employeeId, teamId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setShowAddModal(false);
      await loadData();
    } catch {
      setError("Trainee could not be added. Check the database connection.");
    }
  }

  async function startEvaluation(trainee) {
    setSelectedTrainee(trainee);
    setSelectedCall(null);
    setAudioUrl(null);
    setSelectedCallIndex(trainee.callsEvaluated || 0);
    setScreen("call-selection");
  }

  function getFormForTeam(teamId) {
    if (!forms.length) return null;
    return forms.find((form) => form.teamIds?.includes(teamId)) || forms[0];
  }

  async function saveCallEvaluation(traineeId, evaluation, formId) {
    if (typeof window.qaDesk.training.saveCallEvaluation !== "function") {
      return {
        ok: false,
        message: "Training evaluation support is not loaded. Restart the application and try again.",
      };
    }
    try {
      const result = await window.qaDesk.training.saveCallEvaluation({
        traineeId,
        evaluation,
        formId,
      });
      if (!result.ok) {
        return result;
      }

      setSelectedTrainee((current) => current?.id === traineeId
        ? {
          ...current,
          callsEvaluated: result.evaluatedCalls,
          scores: result.scores,
          averageScore: result.averageScore,
          evaluations: [...(current.evaluations || []), result.evaluation],
          status: "in_progress",
        }
        : current);
      await loadData();
      return result;
    } catch (error) {
      console.error("Could not save training call evaluation:", error);
      const message = String(error?.message || "");
      if (/no handler registered|no handler found/i.test(message)) {
        return {
          ok: false,
          message: "Training evaluation support is not loaded. Restart the application and try again.",
        };
      }
      return { ok: false, message: "Training call evaluation could not be saved. Check the application log for details." };
    }
  }

  async function completeEvaluation(traineeId, scores, passed, evaluationData) {
    try {
      const result = await window.qaDesk.training.completeEvaluation({
        traineeId,
        scores,
        passed,
        evaluationData,
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (result.awaitingApproval) {
        setNotice("Training passed. The trainee is waiting for approval from the assigned Quality owner or an Admin.");
      }
      setSelectedTrainee(null);
      setSelectedCall(null);
      setAudioUrl(null);
      setScreen("dashboard");
      await loadData();
      return true;
    } catch {
      setError("Evaluation could not be completed. Check the database connection.");
      return false;
    }
  }

  async function finishTraining(trainee) {
    await completeEvaluation(trainee.id, trainee.scores, undefined, trainee.evaluations);
  }

  async function approveTrainee(traineeId) {
    setApprovingTraineeId(traineeId);
    setError("");
    try {
      const result = await window.qaDesk.training.approveTrainee({ traineeId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setNotice("Trainee approved and added to the team.");
      await loadData();
    } catch {
      setError("Trainee could not be approved. Check the database connection.");
    } finally {
      setApprovingTraineeId("");
    }
  }

  async function retryTrainee(traineeId) {
    if (!window.confirm("Start a new training cycle for this trainee?")) return;
    try {
      const result = await window.qaDesk.training.retryTrainee({ traineeId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("Trainee could not be retried. Check the database connection.");
    }
  }

  async function rejectTrainee(traineeId) {
    if (!window.confirm("Reject this trainee? They will not be added to the team.")) return;
    try {
      const result = await window.qaDesk.training.rejectTrainee({ traineeId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("Trainee could not be rejected. Check the database connection.");
    }
  }

  async function deleteTrainee(traineeId) {
    if (!window.confirm("Delete this trainee? This action cannot be undone.")) return;
    try {
      const result = await window.qaDesk.training.deleteTrainee({ traineeId });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await loadData();
    } catch {
      setError("Trainee could not be deleted. Check the database connection.");
    }
  }

  async function editTraineeEmployee(trainee) {
    setError("");
    setLoadingEmployeeId(trainee.id);
    try {
      const result = await window.qaDesk.employees.list({ includeTraining: true });
      if (!result.ok) {
        setError(result.message);
        return;
      }

      const employee = result.employees.find((item) => item.id === trainee.employeeId);
      if (!employee) {
        setError("Employee details could not be found. Refresh the page and try again.");
        return;
      }

      const availableTeamIds = new Set(teams.map((team) => team.id));
      setEmployeeEditorTeams((result.teams || []).filter((team) => availableTeamIds.has(team.id)));
      setEmployeeEditorError("");
      setEditingEmployee(employee);
    } catch {
      setError("Employee details could not be loaded. Check the database connection.");
    } finally {
      setLoadingEmployeeId("");
    }
  }

  async function saveEmployee(draft) {
    setSavingEmployee(true);
    setEmployeeEditorError("");
    try {
      const result = await window.qaDesk.employees.save(draft);
      if (!result.ok) {
        setEmployeeEditorError(result.message);
        return;
      }
      setEditingEmployee(null);
      setEmployeeEditorTeams([]);
      await loadData();
    } catch {
      setEmployeeEditorError("Employee could not be saved. Check the database connection and try again.");
    } finally {
      setSavingEmployee(false);
    }
  }

  return (
    <div className="training-page">
      {editingEmployee && (
        <EmployeeEditor
          employee={editingEmployee}
          teams={employeeEditorTeams}
          loading={savingEmployee}
          error={employeeEditorError}
          backLabel="Back to training"
          onCancel={() => {
            setEditingEmployee(null);
            setEmployeeEditorTeams([]);
            setEmployeeEditorError("");
          }}
          onSave={saveEmployee}
        />
      )}

      {screen === "dashboard" && !editingEmployee && (
        <>
          <div className="page-header">
            <div className="header-content">
              <div className="header-icon">
                <GraduationCap size={32} />
              </div>
              <div>
                <h1>Training</h1>
                <p>Manage new employee training and evaluation</p>
              </div>
            </div>
            {canManageEmployees && (
              <button
                className="primary-button"
                onClick={() => setShowAddModal(true)}
                disabled={teams.length === 0}
                title={teams.length === 0 ? "No teams are available for this account." : undefined}
              >
                <Plus size={18} />
                Add Trainee
              </button>
            )}
          </div>

          {error && (
            <div className="error-banner">
              <AlertCircle size={20} />
              <span>{error}</span>
              <button onClick={() => setError("")}>
                <XCircle size={18} />
              </button>
            </div>
          )}
          {notice && (
            <div className="training-notice" role="status">
              <CheckCircle size={20} />
              <span>{notice}</span>
              <button onClick={() => setNotice("")}>
                <XCircle size={18} />
              </button>
            </div>
          )}

          <div className="training-stats">
            <div className="stat-card">
              <div className="stat-icon active">
                <Users size={24} />
              </div>
              <div className="stat-content">
                <span className="stat-label">Active Trainees</span>
                <strong className="stat-value">
                  {trainees.filter((t) => t.status === "in_progress").length}
                </strong>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon passed">
                <CheckCircle size={24} />
              </div>
              <div className="stat-content">
                <span className="stat-label">Passed</span>
                <strong className="stat-value">
                  {history.filter((record) => record.status === "passed").length
                    + trainees.filter((trainee) => trainee.status === "passed").length}
                </strong>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon failed">
                <XCircle size={24} />
              </div>
              <div className="stat-content">
                <span className="stat-label">Rejected</span>
                <strong className="stat-value">
                  {trainees.filter((t) => t.status === "rejected").length}
                </strong>
              </div>
            </div>
            <div className="stat-card">
              <div className="stat-icon retry">
                <RotateCcw size={24} />
              </div>
              <div className="stat-content">
                <span className="stat-label">In Retry</span>
                <strong className="stat-value">
                  {trainees.filter((t) => t.status === "retry").length}
                </strong>
              </div>
            </div>
          </div>

          <div className="content-section">
            <div className="section-header">
              <h2>Trainees</h2>
              <div className="filters">
                <div className="search-wrapper">
                  <Search size={16} />
                  <input
                    placeholder="Search trainees..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <div className="filter-group">
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                    <option value="all">All</option>
                    <option value="in_progress">In Progress</option>
                    <option value="passed">Passed</option>
                    <option value="rejected">Rejected</option>
                    <option value="retry">In Retry</option>
                  </select>
                </div>
              </div>
            </div>

            {loading ? (
              <div className="loading-state">
                <div className="spinner" />
                <p>Loading trainees...</p>
              </div>
            ) : filteredTrainees.length === 0 ? (
              <div className="empty-state">
                <GraduationCap size={48} />
                <h3>No trainees found</h3>
                <p>Add a new trainee to start the training process.</p>
              </div>
            ) : (
              <div className="trainees-grid">
                {filteredTrainees.map((trainee) => (
                  <div key={trainee.id} className="trainee-card">
                    <div className="card-header">
                      <div className="trainee-info">
                        <div className="trainee-avatar">
                          {(trainee.fullName || "").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase()}
                        </div>
                        <div>
                          <h3>{trainee.fullName}</h3>
                          <span className="team-badge">{trainee.teamName}</span>
                        </div>
                      </div>
                      <span className={`status-badge ${trainee.status} ${trainee.approvalStatus === "pending" ? "pending-approval" : ""}`}>
                        {trainee.approvalStatus === "pending" ? "Passed · Awaiting approval" : trainee.status.replace("_", " ")}
                      </span>
                    </div>

                    <div className="card-metrics">
                    <div className="metric">
                      <Headphones size={16} />
                      <span>Calls Evaluated: {trainee.callsEvaluated || 0}/3</span>
                    </div>
                    <div className="metric">
                      <ShieldCheck size={16} />
                      <span>Average Score: {trainee.averageScore ? trainee.averageScore.toFixed(1) : "—"}%</span>
                    </div>
                  </div>

                  <div className="card-actions">
                    {canManageEmployees && (
                      <button
                        className="secondary-button"
                        onClick={() => editTraineeEmployee(trainee)}
                        disabled={loadingEmployeeId === trainee.id}
                      >
                        <Pencil size={14} />
                        {loadingEmployeeId === trainee.id ? "Loading..." : "Edit Employee"}
                      </button>
                    )}
                    {canEvaluate && ["in_progress", "retry"].includes(trainee.status) && trainee.callsEvaluated < 3 && (
                      <button
                        className="primary-button"
                        onClick={() => startEvaluation(trainee)}
                      >
                        <Play size={14} />
                        Evaluate
                      </button>
                    )}
                    {canEvaluate && ["in_progress", "retry"].includes(trainee.status) && trainee.callsEvaluated >= 3 && (
                      <button
                        className="success-button"
                        onClick={() => finishTraining(trainee)}
                      >
                        <CheckCircle size={14} />
                        Complete Training
                      </button>
                    )}
                    {trainee.status === "passed" && trainee.approvalStatus === "pending" && trainee.canApprove && (
                      <button
                        className="success-button"
                        onClick={() => approveTrainee(trainee.id)}
                        disabled={approvingTraineeId === trainee.id}
                      >
                        <CheckCircle size={14} />
                        {approvingTraineeId === trainee.id ? "Approving..." : "Approve & Add to Team"}
                      </button>
                    )}
                    {getTraineeEvaluations(trainee).length > 0 && (
                      <button
                        className="secondary-button"
                        onClick={() => {
                          setReviewingTrainee({ ...trainee, evaluations: getTraineeEvaluations(trainee) });
                          setScreen("review");
                        }}
                      >
                        <ClipboardList size={14} />
                        View Evaluations
                      </button>
                    )}
                    {canEvaluate && trainee.status === "rejected" && (
                      <button
                        className="secondary-button"
                        onClick={() => retryTrainee(trainee.id)}
                      >
                        <RotateCcw size={14} />
                        Retry
                      </button>
                    )}
                    {canManageEmployees && !(trainee.status === "passed" && trainee.approvalStatus === "pending") && (
                      <button
                        className="warning-button"
                        onClick={() => deleteTrainee(trainee.id)}
                      >
                        <XCircle size={14} />
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="content-section">
          <div className="section-header">
            <h2>Training History</h2>
          </div>

          {history.length === 0 ? (
            <div className="empty-state">
              <Clock size={48} />
              <h3>No training history</h3>
              <p>Training history will appear here as trainees complete their evaluations.</p>
            </div>
          ) : (
            <div className="history-list">
              {history.map((record) => (
                <div key={record.id} className="history-item">
                  <div className="history-info">
                    <span className="history-name">{record.traineeName}</span>
                    <span className="history-team">{record.teamName}</span>
                  </div>
                  <div className="history-details">
                    <span className="history-date">
                      {new Date(record.completedAt).toLocaleDateString()}
                    </span>
                    <span className={`history-status ${record.status}`}>
                      {record.status.replace("_", " ")}
                    </span>
                    <span className="history-score">
                      Score: {record.averageScore}%
                    </span>
                    {record.evaluations?.length > 0 && (
                      <button
                        className="history-review-button"
                        type="button"
                        onClick={() => {
                          setReviewingTrainee({
                            fullName: record.traineeName,
                            teamName: record.teamName,
                            averageScore: record.averageScore,
                            evaluations: record.evaluations.map((evaluation) => ({
                              ...evaluation,
                              cycleStatus: record.status,
                              cycleId: record.id,
                            })),
                          });
                          setScreen("review");
                        }}
                      >
                        <ClipboardList size={14} />
                        View Evaluations
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {showAddModal && canManageEmployees && (
          <AddTraineeModal
            teams={teams}
            onClose={() => setShowAddModal(false)}
            onAdd={addTrainee}
            />
          )}
        </>
      )}

      {screen === "review" && reviewingTrainee && (
        <TrainingEvaluationReview
          trainee={reviewingTrainee}
          onBack={() => {
            setReviewingTrainee(null);
            setScreen("dashboard");
          }}
        />
      )}

      {screen === "call-selection" && selectedTrainee && (
        <CallSelectionPage
          employee={selectedTrainee}
          month={new Date().toISOString().slice(0, 7)}
          isActive={screen === "call-selection"}
          trainingMode
          onBack={() => {
            setScreen("dashboard");
            setSelectedTrainee(null);
            setSelectedCall(null);
            setAudioUrl(null);
          }}
          onCallSelected={(call, audio) => {
            setSelectedCall(call);
            setAudioUrl(audio);
            setScreen("evaluation");
          }}
        />
      )}

      {screen === "evaluation" && selectedTrainee && (
        <TrainingEvaluationModal
          trainee={selectedTrainee}
          teamId={selectedTrainee.teamId}
          forms={forms}
          selectedCall={selectedCall}
          audioUrl={audioUrl}
          callIndex={selectedCallIndex}
          onClose={() => {
            setScreen("dashboard");
            setSelectedTrainee(null);
            setSelectedCall(null);
            setAudioUrl(null);
            setSelectedCallIndex(0);
          }}
          onComplete={completeEvaluation}
          onSaveCallEvaluation={saveCallEvaluation}
          onSelectCallSlot={(callIndex) => {
            setSelectedCallIndex(callIndex);
            setSelectedCall(null);
            setAudioUrl(null);
            setScreen("call-selection");
          }}
        />
      )}
    </div>
  );
}

function AddTraineeModal({ teams, onClose, onAdd }) {
  const [selectedTeam, setSelectedTeam] = useState("");
  const [employeeName, setEmployeeName] = useState("");
  const [awfarCode, setAwfarCode] = useState("");
  const [code3cx, setCode3cx] = useState("");
  const [awfarUser, setAwfarUser] = useState("");
  const [email, setEmail] = useState("");
  const [employeeType, setEmployeeType] = useState("Agent");
  const [hireDate, setHireDate] = useState("");
  const [optionalFields, setOptionalFields] = useState({
    code3cx: false,
    awfarCode: false,
    awfarUser: false,
    email: false,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setHireDate(new Date().toISOString().split("T")[0]);
  }, []);

  function toggleOptional(field) {
    setOptionalFields((current) => ({ ...current, [field]: !current[field] }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const result = await window.qaDesk.employees.save({
        fullName: employeeName,
        teamId: selectedTeam,
        awfarCode,
        code3cx,
        awfarUser,
        email,
        employeeType,
        hireDate,
        optionalFields,
        performanceTargets: {
          salesMode: "team",
          sales: {
            red: { from: "", to: "" },
            yellow: { from: "", to: "" },
            green: { from: "" },
            redZoneOverride: false,
            greenZoneOverride: false,
          },
          talkingTimeMode: "team",
          talkingTimeHours: "",
        },
      });

      if (!result.ok) {
        setError(result.message);
        return;
      }

      await onAdd(result.id, selectedTeam);
    } catch {
      setError("Trainee could not be added. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <div className="modal-header">
          <h2>Add New Trainee</h2>
          <button onClick={onClose}>
            <XCircle size={20} />
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          {error && <div className="error-message">{error}</div>}

          <div className="form-group">
            <label>Full Name <b>*</b></label>
            <input
              type="text"
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              required
              maxLength={160}
              placeholder="First and family name"
            />
          </div>

          <div className="form-group">
            <label>Employee Type <b>*</b></label>
            <select
              value={employeeType}
              onChange={(e) => setEmployeeType(e.target.value)}
              required
            >
              <option value="Agent">Agent</option>
              <option value="Senior">Senior</option>
            </select>
          </div>

          <div className="form-group">
            <label>Hire Date <b>*</b></label>
            <input
              type="date"
              value={hireDate}
              onChange={(e) => setHireDate(e.target.value)}
              required
            />
          </div>

          <div className="form-group">
            <label>Assigned Team <b>*</b></label>
            <select
              value={selectedTeam}
              onChange={(e) => setSelectedTeam(e.target.value)}
              required
              disabled={teams.length === 0}
            >
              <option value="">Select a team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.teamName}
                </option>
              ))}
            </select>
            {teams.length === 0 && (
              <small className="form-hint">
                No teams available. Please create a team first in the Teams page.
              </small>
            )}
          </div>

          <div className="form-group">
            <label>3CX Code <b>*</b></label>
            <input
              type="text"
              value={code3cx}
              onChange={(e) => setCode3cx(e.target.value)}
              required={!optionalFields.code3cx}
              disabled={optionalFields.code3cx}
              maxLength={64}
              placeholder="Enter 3CX code"
            />
            <label className="optional-toggle">
              <input
                type="checkbox"
                checked={optionalFields.code3cx}
                onChange={() => toggleOptional("code3cx")}
              />
              <span>Not required</span>
            </label>
          </div>

          <div className="form-group">
            <label>Awfar Code <b>*</b></label>
            <input
              type="text"
              value={awfarCode}
              onChange={(e) => setAwfarCode(e.target.value)}
              required={!optionalFields.awfarCode}
              disabled={optionalFields.awfarCode}
              maxLength={64}
              placeholder="Enter Awfar code"
            />
            <label className="optional-toggle">
              <input
                type="checkbox"
                checked={optionalFields.awfarCode}
                onChange={() => toggleOptional("awfarCode")}
              />
              <span>Not required</span>
            </label>
          </div>

          <div className="form-group">
            <label>Awfar User <b>*</b></label>
            <input
              type="text"
              value={awfarUser}
              onChange={(e) => setAwfarUser(e.target.value)}
              required={!optionalFields.awfarUser}
              disabled={optionalFields.awfarUser}
              maxLength={120}
              placeholder="Enter Awfar user"
            />
            <label className="optional-toggle">
              <input
                type="checkbox"
                checked={optionalFields.awfarUser}
                onChange={() => toggleOptional("awfarUser")}
              />
              <span>Not required</span>
            </label>
          </div>

          <div className="form-group">
            <label>Email Address <b>*</b></label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required={!optionalFields.email}
              disabled={optionalFields.email}
              maxLength={254}
              placeholder="employee@company.com"
            />
            <label className="optional-toggle">
              <input
                type="checkbox"
                checked={optionalFields.email}
                onChange={() => toggleOptional("email")}
              />
              <span>Not required</span>
            </label>
          </div>

          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="primary-button" disabled={loading}>
              {loading ? "Adding..." : "Add Trainee"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function TrainingEvaluationModal({ trainee, teamId, forms, selectedCall, audioUrl, callIndex, onClose, onComplete, onSaveCallEvaluation, onSelectCallSlot }) {
  const [currentCallIndex, setCurrentCallIndex] = useState(callIndex);
  const [evaluations, setEvaluations] = useState(trainee.evaluations || []);
  const [loading, setLoading] = useState(false);
  const [activeForm, setActiveForm] = useState(null);
  const [error, setError] = useState("");
  const [emailStatus, setEmailStatus] = useState(null);

  const form = activeForm || (forms.length > 0 ? forms.find((f) => f.teamIds?.includes(teamId)) || forms[0] : null);

  useEffect(() => {
    if (form) setActiveForm(form);
  }, [form]);

  async function handleCallEvaluation(callData) {
    setLoading(true);
    setError("");
    try {
      const result = await onSaveCallEvaluation(trainee.id, callData, form.id);
      if (!result.ok) {
        setError(result.message);
        return;
      }

      const completedEvaluations = [...evaluations, result.evaluation];
      setEvaluations(completedEvaluations);
      setEmailStatus(result.emailStatus);

      if (result.evaluatedCalls >= 3) {
        const allScores = completedEvaluations.map((evaluation) => evaluation.score);
        const finalPassed = allScores.reduce((sum, score) => sum + score, 0) / allScores.length >= 80;
        const completed = await onComplete(trainee.id, allScores, finalPassed, completedEvaluations);
        if (!completed) {
          setError("The final training result could not be recorded. The call evaluation was saved; try completing the training again.");
        }
        return;
      }

      const nextCallIndex = result.evaluatedCalls;
      setCurrentCallIndex(nextCallIndex);
      onSelectCallSlot?.(nextCallIndex);
    } catch (error) {
      console.error("Training evaluation failed:", error);
      setError("Training call evaluation could not be saved. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }

  if (!form) {
    return (
      <div className="evaluation-page-wrapper">
        <div className="page-header">
          <div className="header-content">
            <div className="header-icon">
              <AlertCircle size={32} />
            </div>
            <div>
              <h1>No Evaluation Form Available</h1>
              <p>Please create an evaluation form in the Quality Evaluation page before evaluating trainees.</p>
            </div>
          </div>
          <button className="secondary-button" onClick={onClose}>
            <ArrowLeft size={18} />
            Back
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="evaluation-page-wrapper">
      <div className="page-header">
        <div className="header-content">
          <div className="header-icon">
            <ClipboardList size={32} />
          </div>
          <div>
            <h1>Evaluate {trainee.fullName}</h1>
            <p>Call {currentCallIndex + 1} of 3</p>
          </div>
        </div>
        <button className="secondary-button" onClick={onClose}>
          <ArrowLeft size={18} />
          Back
        </button>
      </div>

      {error && <div className="error-banner" role="alert"><AlertCircle size={18} /><span>{error}</span></div>}
      {emailStatus && (
        <div className={`training-email-status ${emailStatus.state === "sent" ? "success" : "warning"}`} role="status">
          {emailStatus.state === "sent" ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
          <span>{emailStatus.message}</span>
        </div>
      )}

      <div className="training-evaluation-progress">
        <div className="call-indicators">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className={`call-indicator ${index === currentCallIndex ? "active" : ""} ${evaluations[index] ? "completed" : ""}`}
            >
              {index + 1}
            </div>
          ))}
        </div>
      </div>

      <EvaluationRunner
        employee={trainee}
        month={new Date().toISOString().slice(0, 7)}
        callIndex={currentCallIndex + 1}
        forms={[form]}
        loading={loading}
        saving={loading}
        error={error}
        onBack={onClose}
        onSave={handleCallEvaluation}
        evaluation={null}
        readOnly={false}
        selectedCall={selectedCall}
        audioUrl={audioUrl}
        onSelectCallSlot={onSelectCallSlot}
      />
    </div>
  );
}

function TrainingEvaluationReview({ trainee, onBack }) {
  const cycles = [...(trainee.evaluations || []).reduce((groups, evaluation, index) => {
    const cycleId = evaluation.cycleId || "current-cycle";
    if (!groups.has(cycleId)) {
      groups.set(cycleId, {
        id: cycleId,
        status: evaluation.cycleStatus || trainee.status,
        evaluations: [],
      });
    }
    groups.get(cycleId).evaluations.push({ ...evaluation, originalIndex: index });
    return groups;
  }, new Map()).values()];

  return (
    <section className="training-review-page">
      <div className="page-header">
        <div className="header-content">
          <div className="header-icon"><ClipboardList size={28} /></div>
          <div>
            <h1>Training Evaluations</h1>
            <p>{trainee.fullName} · {trainee.teamName} · Average {Number(trainee.averageScore || 0).toFixed(1)}%</p>
          </div>
        </div>
        <button className="secondary-button" type="button" onClick={onBack}>
          <ArrowLeft size={17} />
          Back to Training
        </button>
      </div>

      {cycles.length === 0 ? (
        <div className="empty-state">
          <ClipboardList size={44} />
          <h3>No saved evaluations</h3>
          <p>There are no evaluations available for this training cycle.</p>
        </div>
      ) : cycles.map((cycle) => (
        <section className="training-review-cycle" key={cycle.id}>
          <h2 className="training-review-cycle-heading">{cycle.status.replace("_", " ")} training cycle</h2>
          {cycle.evaluations
            .sort((left, right) => Number(left.callIndex || 0) - Number(right.callIndex || 0) || left.originalIndex - right.originalIndex)
            .map((evaluation, index) => {
              const form = evaluation.formSnapshot;
              return (
                <article className="training-review-card" key={`${evaluation.callIndex || index}-${evaluation.createdAt || index}`}>
                  <header className="training-review-card-heading">
                    <div>
                      <span className="training-review-eyebrow">CALL {evaluation.callIndex || index + 1}</span>
                      <h2>{form?.name || "Training Evaluation Form"}</h2>
                      <p>{evaluation.callReference || "No call reference"}{evaluation.evaluatorName ? ` · Evaluated by ${evaluation.evaluatorName}` : ""}</p>
                    </div>
                    <strong className="training-review-score">{Number(evaluation.score || 0).toFixed(1)}%</strong>
                  </header>

                  {form?.questions?.length > 0 ? (
                    <div className="training-review-questions">
                      {form.questions.map((question, questionIndex) => {
                        const answer = evaluation.answers?.[question.id];
                        const answerText = Array.isArray(answer) ? answer.join(", ") : String(answer || "—");
                        return (
                          <div className="training-review-question" key={question.id || questionIndex}>
                            <span>Question {questionIndex + 1}</span>
                            <h3>{question.label}</h3>
                            <p>{answerText}</p>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="training-review-empty-form">The saved evaluation does not include a copy of its form.</p>
                  )}

                  {evaluation.feedback && (
                    <div className="training-review-feedback">
                      <h3>Evaluator Feedback</h3>
                      <p>{evaluation.feedback}</p>
                    </div>
                  )}
                </article>
              );
            })}
        </section>
      ))}
    </section>
  );
}
