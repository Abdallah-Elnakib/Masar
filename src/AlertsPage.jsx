import { useCallback, useEffect, useMemo, useState, memo } from "react";
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  Download,
  FileText,
  Mail,
  Search,
  SlidersHorizontal,
  Users,
  X,
  Loader2,
  History,
  Clock,
} from "lucide-react";
import "./alerts-page.css";

const DEFAULT_MONTHS = 3;

function formatDate(dateString) {
  if (!dateString) return "—";
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function getMonthsSinceHire(hireDate) {
  if (!hireDate) return 0;
  const hire = new Date(hireDate);
  if (Number.isNaN(hire.getTime())) return 0;

  const now = new Date();
  const years = now.getFullYear() - hire.getFullYear();
  const months = now.getMonth() - hire.getMonth();
  const totalMonths = years * 12 + months;

  return totalMonths >= 0 ? totalMonths : 0;
}

function formatNumber(value, digits = 1) {
  if (value === undefined || value === null || value === "") return "—";
  const number = Number(value);
  if (Number.isNaN(number)) return "—";
  return number.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function getRecentMonthKeys(count) {
  const now = new Date();
  return Array.from({ length: count }, (_, offset) => {
    const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

function formatMonth(month) {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(year, monthNumber - 1, 1).toLocaleDateString("en-US", { year: "numeric", month: "long" });
}

function getMonthKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function formatEvaluationAnswer(answer) {
  if (Array.isArray(answer)) return answer.length ? answer.join(", ") : "—";
  if (answer === undefined || answer === null || answer === "") return "—";
  return String(answer);
}

const EmployeeRow = memo(({ employee, onOpenActionPlan, onViewData }) => {
  return (
    <tr key={employee.id}>
      <td className="alerts-name-cell">
        <strong>{employee.fullName}</strong>
        <small>{employee.employeeType || "Agent"}</small>
      </td>
      <td>{employee.code3cx || "—"}</td>
      <td>{employee.awfarCode || "—"}</td>
      <td>{employee.teamName}</td>
      <td>{formatDate(employee.hireDate)}</td>
      <td className="alerts-period-cell">
        <span className="alert-badge">
          <AlertTriangle size={14} />
          {employee.monthsInRedZone} month{employee.monthsInRedZone > 1 ? 's' : ''} in Red Zone
        </span>
      </td>
      <td>
        <button 
          className="alerts-action-btn"
          onClick={() => onOpenActionPlan(employee)}
        >
          <FileText size={16} />
          {employee.actionPlan ? "Edit" : "Create"}
        </button>
      </td>
      <td>
        <button 
          className="alerts-view-btn"
          onClick={() => onViewData(employee)}
        >
          <Download size={16} />
          View Data
        </button>
      </td>
    </tr>
  );
});

EmployeeRow.displayName = "EmployeeRow";

EmployeeRow.displayName = "EmployeeRow";

export default function AlertsPage({ onAlertsCountUpdate }) {
  const [months, setMonths] = useState(DEFAULT_MONTHS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTeam, setSelectedTeam] = useState("all");
  const [alertsData, setAlertsData] = useState(null);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [showActionPlanModal, setShowActionPlanModal] = useState(false);
  const [showEmployeeHistory, setShowEmployeeHistory] = useState(false);
  const [employeeHistoryLoading, setEmployeeHistoryLoading] = useState(false);
  const [employeeHistoryMonthKeys, setEmployeeHistoryMonthKeys] = useState([]);
  const [employeeCallEvaluations, setEmployeeCallEvaluations] = useState([]);
  const [employeeCallEvaluationsError, setEmployeeCallEvaluationsError] = useState("");
  const [employeeCoachingReports, setEmployeeCoachingReports] = useState([]);
  const [employeeCoachingReportsError, setEmployeeCoachingReportsError] = useState("");
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [actionPlanData, setActionPlanData] = useState({ strengths: "", weaknesses: "", nextSteps: "" });
  const [emailRecipients, setEmailRecipients] = useState([]);
  const [emailCC, setEmailCC] = useState("");
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailDataOptions, setEmailDataOptions] = useState({
    includeEmployeeData: true,
    includePerformanceMetrics: true,
    includeActionPlan: true,
    includeTeamLeaderInfo: true,
    includeSales: true,
    includeCalls: true,
    includeQualityPercent: true,
    includeTalkTime: true,
    includeKPI: true,
  });
  const [historyData, setHistoryData] = useState(null);
  const [historyMonth, setHistoryMonth] = useState("");

  const loadAlertsData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (!window.qaDesk?.alerts?.list) {
        setError("Alerts API is not available. Restart the desktop app.");
        return;
      }
      const result = await window.qaDesk.alerts.list({
        months,
        teamId: selectedTeam === "all" ? null : selectedTeam
      });
      if (!result.ok) {
        setError(result.message || "Alerts data could not be loaded.");
        return;
      }
      setAlertsData(result);
      setEmailRecipients(result.employees.map((emp) => ({
        ...emp,
        selected: true,
        selectedCC: false,
      })));
    } catch {
      setError("Alerts data could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, [months, selectedTeam]);

  const loadHistoryData = useCallback(async () => {
    try {
      if (!window.qaDesk?.alerts?.getHistory) {
        return;
      }
      const now = new Date();
      const targetMonth = historyMonth || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
      const result = await window.qaDesk.alerts.getHistory({ month: targetMonth });
      if (result.ok) {
        setHistoryData(result);
      }
    } catch {
      console.error("Could not load history data");
    }
  }, [historyMonth]);

  useEffect(() => {
    void loadAlertsData();
  }, [loadAlertsData]);

  useEffect(() => {
    void loadHistoryData();
  }, [loadHistoryData]);

  const filteredEmployees = useMemo(() => {
    if (!alertsData?.employees) return [];
    const query = searchQuery.trim().toLowerCase();

    return alertsData.employees.filter((employee) => {
      // Filter out employees who haven't completed the selected period
      const monthsSinceHire = getMonthsSinceHire(employee.hireDate);
      if (monthsSinceHire < months) {
        return false;
      }

      // Apply search filter if query exists
      if (query) {
        const searchFields = [
          employee.fullName,
          employee.code3cx,
          employee.awfarCode,
          employee.teamName,
        ].map((value) => String(value || "").toLowerCase());

        return searchFields.some((field) => field.includes(query));
      }

      return true;
    });
  }, [alertsData, searchQuery, months]);

  // Update sidebar count when filtered employees change
  useEffect(() => {
    if (onAlertsCountUpdate) {
      onAlertsCountUpdate(filteredEmployees.length);
    }
  }, [filteredEmployees, onAlertsCountUpdate]);

  const handleViewEmployeeData = (employee) => {
    setSelectedEmployee(employee);
    setShowEmployeeModal(true);
  };

  const handleOpenActionPlan = (employee) => {
    setSelectedEmployee(employee);
    setShowEmployeeHistory(false);
    setEmployeeHistoryMonthKeys([]);
    setEmployeeCallEvaluations([]);
    setEmployeeCallEvaluationsError("");
    setEmployeeCoachingReports([]);
    setEmployeeCoachingReportsError("");
    setActionPlanData({
      strengths: employee.actionPlan?.strengths || "",
      weaknesses: employee.actionPlan?.weaknesses || "",
      nextSteps: employee.actionPlan?.nextSteps || "",
    });
    setShowActionPlanModal(true);
  };

  const handleShowEmployeeHistory = async () => {
    if (!selectedEmployee?.id) {
      setEmployeeCallEvaluationsError("Employee details are unavailable.");
      setEmployeeCoachingReportsError("Employee details are unavailable.");
      setShowEmployeeHistory(true);
      return;
    }

    const monthKeys = getRecentMonthKeys(months);
    const monthSet = new Set(monthKeys);
    const employeeId = String(selectedEmployee.id);
    setEmployeeHistoryMonthKeys(monthKeys);
    setEmployeeHistoryLoading(true);
    setShowEmployeeHistory(true);
    setEmployeeCallEvaluations([]);
    setEmployeeCallEvaluationsError("");
    setEmployeeCoachingReports([]);
    setEmployeeCoachingReportsError("");

    try {
      const cacheResult = await window.qaDesk?.pageCache?.refreshPage?.();
      if (cacheResult && !cacheResult.ok) {
        throw new Error(cacheResult.message || "Employee history could not be refreshed.");
      }

      const [callOutcome, coachingOutcome] = await Promise.all([
        (async () => {
          try {
            const callList = window.qaDesk?.qualityEvaluation?.callList;
            if (!callList) throw new Error("Call evaluation data is unavailable.");
            const results = await Promise.all(monthKeys.map(async (month) => {
              const result = await callList(employeeId, month);
              if (!result?.ok) throw new Error(result?.message || `Call evaluations for ${formatMonth(month)} could not be loaded.`);
              return (result.evaluations || []).map((evaluation) => ({ ...evaluation, month }));
            }));
            return { ok: true, evaluations: results.flat() };
          } catch (error) {
            return { ok: false, message: error instanceof Error ? error.message : String(error) };
          }
        })(),
        (async () => {
          try {
            const reportsList = window.qaDesk?.coaching?.reportsList;
            if (!reportsList) throw new Error("Coaching history is unavailable.");
            const result = await reportsList(employeeId);
            if (!result?.ok) throw new Error(result?.message || "Coaching history could not be loaded.");
            return {
              ok: true,
              reports: (result.reports || []).filter((report) => monthSet.has(getMonthKey(report.createdAt))),
            };
          } catch (error) {
            return { ok: false, message: error instanceof Error ? error.message : String(error) };
          }
        })(),
      ]);

      if (callOutcome.ok) setEmployeeCallEvaluations(callOutcome.evaluations);
      else setEmployeeCallEvaluationsError(callOutcome.message);
      if (coachingOutcome.ok) setEmployeeCoachingReports(coachingOutcome.reports);
      else setEmployeeCoachingReportsError(coachingOutcome.message);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setEmployeeCallEvaluationsError(message);
      setEmployeeCoachingReportsError(message);
    } finally {
      setEmployeeHistoryLoading(false);
    }
  };

  const handleSaveActionPlan = async () => {
    if (!selectedEmployee) return;
    
    try {
      if (!window.qaDesk?.alerts?.saveActionPlan) {
        setError("Action Plan API is not available.");
        return;
      }
      
      const result = await window.qaDesk.alerts.saveActionPlan({
        employeeId: selectedEmployee.id,
        strengths: actionPlanData.strengths,
        weaknesses: actionPlanData.weaknesses,
        nextSteps: actionPlanData.nextSteps,
      });
      
      if (!result.ok) {
        setError(result.message || "Action Plan could not be saved.");
        return;
      }
      
      // Update local data
      setAlertsData((prev) => ({
        ...prev,
        employees: prev.employees.map((emp) => 
          emp.id === selectedEmployee.id 
            ? { ...emp, actionPlan: actionPlanData }
            : emp
        ),
      }));
      
      setShowActionPlanModal(false);
      setError("Action Plan saved successfully!");
    } catch {
      setError("Action Plan could not be saved. Check the database connection.");
    }
  };

  const handleSendEmail = async () => {
    const selectedRecipients = emailRecipients.filter((r) => r.selected);
    const ccEmails = emailCC.split(/[\s,;]+/).filter((e) => e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    
    if (selectedRecipients.length === 0) {
      setError("Please select at least one recipient.");
      return;
    }

    setSendingEmail(true);
    setError("Sending warning emails...");

    try {
      if (!window.qaDesk?.alerts?.sendWarningEmail) {
        setError("Email API is not available. Restart the desktop app.");
        setSendingEmail(false);
        return;
      }
      
      const result = await window.qaDesk.alerts.sendWarningEmail({
        recipients: selectedRecipients,
        cc: ccEmails,
        dataOptions: emailDataOptions,
        months,
      });
      
      if (!result.ok) {
        setError(result.message || "Email could not be sent.");
        setSendingEmail(false);
        return;
      }
      
      setShowEmailModal(false);
      setError(`✓ Warning emails sent successfully to ${selectedRecipients.length} recipient${selectedRecipients.length > 1 ? 's' : ''}!`);
      setSendingEmail(false);
    } catch (err) {
      console.error("Email error:", err);
      setError("Email could not be sent by the central mail service. Check your connection and try again.");
      setSendingEmail(false);
    }
  };

  if (loading && !alertsData) {
    return (
      <div className="alerts-page">
        <div className="alerts-loading">
          <Loader2 size={48} />
          <p>Loading alerts data…</p>
        </div>
      </div>
    );
  }

  return (
    <div className="alerts-page">
      <header className="alerts-header">
        <div className="alerts-title-block">
          <h1>
            <AlertTriangle size={32} />
            Performance Alerts
          </h1>
          <p>Employees requiring immediate attention</p>
        </div>
        
        <div className="alerts-controls">
          <div className="alerts-search">
            <Search size={18} />
            <input
              type="search"
              placeholder="Search employee, codes, team..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>
          
          <div className="alerts-months-selector">
            <label>
              <Calendar size={18} />
              <span>Months:</span>
              <select 
                value={months} 
                onChange={(e) => setMonths(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5, 6].map((m) => (
                  <option key={m} value={m}>{m} Month{m > 1 ? 's' : ''}</option>
                ))}
              </select>
            </label>
          </div>
          
          <div className="alerts-team-selector">
            <label>
              <Users size={18} />
              <span>Team:</span>
              <select 
                value={selectedTeam} 
                onChange={(e) => setSelectedTeam(e.target.value)}
              >
                <option value="all">All Teams</option>
                {alertsData?.teams?.map((team) => (
                  <option key={team.id} value={team.id}>{team.teamName}</option>
                ))}
              </select>
            </label>
          </div>
          
          <button 
            className="alerts-email-btn"
            onClick={() => setShowEmailModal(true)}
            disabled={filteredEmployees.length === 0}
          >
            <Mail size={18} />
            Send Warning Email
          </button>
        </div>
      </header>

      {error && (
        <div className={`alerts-error ${error.startsWith('✓') ? 'success' : ''}`} role="alert">
          {error}
          <button onClick={() => setError("")}><X size={16} /></button>
        </div>
      )}

      <div className="alerts-stats">
        <div className="alert-stat">
          <AlertTriangle size={24} />
          <div>
            <strong>{alertsData?.employees?.length || 0}</strong>
            <span>Employees at Risk</span>
          </div>
        </div>
        <div className="alert-stat">
          <Calendar size={24} />
          <div>
            <strong>{months} Month{months > 1 ? 's' : ''}</strong>
            <span>Period</span>
          </div>
        </div>
        <div className="alert-stat">
          <FileText size={24} />
          <div>
            <strong>{filteredEmployees.length}</strong>
            <span>Filtered Results</span>
          </div>
        </div>
      </div>

      {/* History Section */}
      <div className="alerts-history-section">
        <div className="history-header">
          <h2>
            <History size={24} />
            History - {historyMonth || "Current Month"}
          </h2>
          <div className="history-month-selector">
            <label>
              <Calendar size={16} />
              <select
                value={historyMonth}
                onChange={(e) => setHistoryMonth(e.target.value)}
              >
                <option value="">Current Month</option>
                {(() => {
                  const options = [];
                  const now = new Date();
                  for (let i = 0; i < 6; i++) {
                    const date = new Date(now.getFullYear(), now.getMonth() - i, 1);
                    const monthValue = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
                    const monthLabel = date.toLocaleDateString("en-US", { year: "numeric", month: "long" });
                    options.push(
                      <option key={monthValue} value={monthValue}>
                        {monthLabel}
                      </option>
                    );
                  }
                  return options;
                })()}
              </select>
            </label>
          </div>
        </div>

        <div className="history-stats">
          <div className="history-stat-card action-plans">
            <FileText size={28} />
            <div>
              <strong>{historyData?.actionPlanCount || 0}</strong>
              <span>Action Plans Added</span>
            </div>
          </div>
          <div className="history-stat-card emails">
            <Mail size={28} />
            <div>
              <strong>{historyData?.emailCount || 0}</strong>
              <span>Emails Sent</span>
            </div>
          </div>
        </div>

        {/* Action Plans History */}
        {historyData?.actionPlans && historyData.actionPlans.length > 0 && (
          <div className="history-subsection">
            <h3>
              <FileText size={20} />
              Action Plans Added This Month
            </h3>
            <div className="history-table-container">
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>3CX Code</th>
                    <th>Awfar Code</th>
                    <th>Team</th>
                    <th>Date Added</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {historyData.actionPlans.map((plan) => (
                    <tr key={plan.id}>
                      <td className="history-name-cell">
                        <strong>{plan.employeeName}</strong>
                      </td>
                      <td>{plan.code3cx}</td>
                      <td>{plan.awfarCode}</td>
                      <td>{plan.teamName}</td>
                      <td>{formatDate(plan.createdAt)}</td>
                      <td>
                        <button
                          className="history-view-btn"
                          onClick={() => {
                            setSelectedEmployee({
                              fullName: plan.employeeName,
                              teamName: plan.teamName,
                              actionPlan: {
                                strengths: plan.strengths,
                                weaknesses: plan.weaknesses,
                                nextSteps: plan.nextSteps,
                              },
                            });
                            setActionPlanData({
                              strengths: plan.strengths,
                              weaknesses: plan.weaknesses,
                              nextSteps: plan.nextSteps,
                            });
                            setShowActionPlanModal(true);
                          }}
                        >
                          View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Emails History */}
        {historyData?.emails && historyData.emails.length > 0 && (
          <div className="history-subsection">
            <h3>
              <Mail size={20} />
              Emails Sent This Month
            </h3>
            <div className="history-table-container">
              <table className="history-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>3CX Code</th>
                    <th>Awfar Code</th>
                    <th>Team</th>
                    <th>Sent To</th>
                    <th>Date Sent</th>
                  </tr>
                </thead>
                <tbody>
                  {historyData.emails.map((email) => (
                    <tr key={email.id}>
                      <td className="history-name-cell">
                        <strong>{email.employeeName}</strong>
                      </td>
                      <td>{email.code3cx}</td>
                      <td>{email.awfarCode}</td>
                      <td>{email.teamName}</td>
                      <td className="history-emails-cell">
                        {email.recipientEmail && (
                          <div>
                            <span className="email-tag employee">👤 {email.recipientEmail}</span>
                          </div>
                        )}
                        {email.teamLeaderEmail && (
                          <div>
                            <span className="email-tag leader">👔 {email.teamLeaderEmail}</span>
                          </div>
                        )}
                        {email.ccEmails && Array.isArray(email.ccEmails) && email.ccEmails.length > 0 && (
                          <div>
                            <span className="email-tag cc">📧 CC: {email.ccEmails.join(", ")}</span>
                          </div>
                        )}
                      </td>
                      <td>{formatDate(email.sentAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {historyData && !historyData.actionPlans?.length && !historyData.emails?.length && (
          <div className="history-empty">
            <Clock size={48} />
            <p>No history records for this month yet.</p>
          </div>
        )}
      </div>

      <div className="alerts-table-container">
        <table className="alerts-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>3CX Code</th>
              <th>Awfar Code</th>
              <th>Team</th>
              <th>Hire Date</th>
              <th>Alert Period</th>
              <th>Action Plan</th>
              <th>View Data</th>
            </tr>
          </thead>
          <tbody>
            {filteredEmployees.map((employee) => (
              <EmployeeRow 
                key={employee.id}
                employee={employee}
                onOpenActionPlan={handleOpenActionPlan}
                onViewData={handleViewEmployeeData}
              />
            ))}
            {!filteredEmployees.length && (
              <tr>
                <td colSpan={8} className="alerts-empty-row">
                  No employees match the current criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Employee Data Modal */}
      {showEmployeeModal && selectedEmployee && (
        <div className="alerts-modal-overlay" onClick={() => setShowEmployeeModal(false)}>
          <div className="alerts-modal alerts-modal-large" onClick={(e) => e.stopPropagation()}>
            <div className="alerts-modal-header">
              <h2>
                <Download size={24} />
                Employee Performance Data
              </h2>
              <button onClick={() => setShowEmployeeModal(false)}><X size={20} /></button>
            </div>
            <div className="alerts-modal-body">
              <div className="employee-data-summary">
                <h3>{selectedEmployee.fullName}</h3>
                <p>{selectedEmployee.teamName} • {selectedEmployee.employeeType}</p>
                <p className="alert-period-text">
                  <AlertTriangle size={16} />
                  {selectedEmployee.monthsInRedZone} month{selectedEmployee.monthsInRedZone > 1 ? 's' : ''} in Red Zone
                </p>
              </div>
              
              <div className="employee-data-grid">
                {selectedEmployee.performanceData?.map((monthData, index) => (
                  <div key={index} className="month-data-card">
                    <h4>{monthData.month}</h4>
                    <div className="data-grid">
                      <div className="data-item">
                        <span>Sales</span>
                        <strong>{formatNumber(monthData.sales, 0)}</strong>
                      </div>
                      <div className="data-item">
                        <span>Calls</span>
                        <strong>{formatNumber(monthData.calls, 0)}</strong>
                      </div>
                      <div className="data-item">
                        <span>Quality %</span>
                        <strong>{monthData.qualityWeightedPercent !== undefined ? formatNumber(monthData.qualityWeightedPercent, 0) : "—"}</strong>
                      </div>
                      <div className="data-item">
                        <span>Talk Time</span>
                        <strong>{monthData.talkingTime}</strong>
                      </div>
                      <div className="data-item">
                        <span>KPI</span>
                        <strong className={monthData.kpi < 80 ? "danger" : ""}>{formatNumber(monthData.kpi, 0)}%</strong>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Action Plan Modal */}
      {showActionPlanModal && selectedEmployee && (
        <div className="alerts-modal-overlay" onClick={() => setShowActionPlanModal(false)}>
          <div className="alerts-modal" onClick={(e) => e.stopPropagation()}>
            <div className="alerts-modal-header">
              <h2>
                <FileText size={24} />
                Action Plan
              </h2>
              <button onClick={() => setShowActionPlanModal(false)}><X size={20} /></button>
            </div>
            <div className="alerts-modal-body">
              <div className="action-plan-employee-info">
                <h3>{selectedEmployee.fullName}</h3>
                <p>{selectedEmployee.teamName}</p>
              </div>

              <button
                type="button"
                className="action-plan-history-button"
                aria-expanded={showEmployeeHistory}
                onClick={() => {
                  if (showEmployeeHistory) setShowEmployeeHistory(false);
                  else void handleShowEmployeeHistory();
                }}
              >
                {employeeHistoryLoading ? <Loader2 size={17} className="spinner-icon" /> : <History size={17} />}
                {employeeHistoryLoading
                  ? "Loading evaluations and coaching..."
                  : showEmployeeHistory
                    ? "Hide evaluations and coaching"
                    : `View evaluations and coaching · ${months} month${months === 1 ? "" : "s"}`}
              </button>

              {showEmployeeHistory && (
                <section className="action-plan-history" aria-label="Employee call evaluations and coaching">
                  <p className="action-plan-history-period">
                    Alerts filter: {months} month{months === 1 ? "" : "s"} · {employeeHistoryMonthKeys.length
                      ? `${formatMonth(employeeHistoryMonthKeys[employeeHistoryMonthKeys.length - 1])} – ${formatMonth(employeeHistoryMonthKeys[0])}`
                      : ""}
                  </p>
                  {employeeHistoryLoading ? (
                    <div className="action-plan-history-loading" role="status">
                      <Loader2 size={20} className="spinner-icon" />
                      Loading employee records...
                    </div>
                  ) : (
                    <>
                      <div className="action-plan-history-section">
                        <header>
                          <h4>Call evaluations</h4>
                          {!employeeCallEvaluationsError && <span>{employeeCallEvaluations.length} calls</span>}
                        </header>
                        {employeeCallEvaluationsError ? (
                          <p className="action-plan-history-error" role="alert">{employeeCallEvaluationsError}</p>
                        ) : employeeCallEvaluations.length ? (
                          <div className="action-plan-evaluation-list">
                            {employeeCallEvaluations.map((evaluation) => (
                              <article className="action-plan-evaluation-card" key={`${evaluation.month}-${evaluation.id}`}>
                                <header>
                                  <div>
                                    <strong>{formatMonth(evaluation.month)} · Call {evaluation.callIndex || "—"}</strong>
                                    <small>{evaluation.callReference || evaluation.formName || "No call reference"}</small>
                                  </div>
                                  <span className="action-plan-evaluation-score">{formatNumber(evaluation.score, 2)}<small> / 100</small></span>
                                </header>
                                {evaluation.isCritical && <span className="action-plan-critical-badge">Critical · {evaluation.criticalType || "Call"}</span>}
                                <p className="action-plan-evaluation-feedback">{evaluation.feedback || "No written feedback was saved."}</p>
                                {evaluation.formSnapshot?.questions?.length > 0 && (
                                  <details className="action-plan-evaluation-answers">
                                    <summary>Evaluation answers</summary>
                                    {evaluation.formSnapshot.questions.map((question, index) => (
                                      <div key={question.id || `${evaluation.id}-${index}`}>
                                        <strong>{question.label || `Question ${index + 1}`}</strong>
                                        <span>{formatEvaluationAnswer(evaluation.answers?.[question.id])}</span>
                                      </div>
                                    ))}
                                  </details>
                                )}
                              </article>
                            ))}
                          </div>
                        ) : (
                          <p className="action-plan-history-empty">No call evaluations were saved during this period.</p>
                        )}
                      </div>

                      <div className="action-plan-history-section">
                        <header>
                          <h4>Coaching history</h4>
                          {!employeeCoachingReportsError && <span>{employeeCoachingReports.length} reports</span>}
                        </header>
                        {employeeCoachingReportsError ? (
                          <p className="action-plan-history-error" role="alert">{employeeCoachingReportsError}</p>
                        ) : employeeCoachingReports.length ? (
                          <div className="action-plan-coaching-list">
                            {employeeCoachingReports.map((report) => (
                              <article className="action-plan-coaching-card" key={report.id}>
                                <header>
                                  <strong>{formatDate(report.createdAt)}</strong>
                                  <span>Coached by {report.authorName || "—"}</span>
                                </header>
                                <h5>What was covered</h5>
                                <p>{report.coachingDone || "—"}</p>
                                <h5>Next steps</h5>
                                <p>{report.nextSteps || "—"}</p>
                              </article>
                            ))}
                          </div>
                        ) : (
                          <p className="action-plan-history-empty">No coaching reports were added during this period.</p>
                        )}
                      </div>
                    </>
                  )}
                </section>
              )}
              
              <div className="action-plan-form">
                <div className="form-group">
                  <label>
                    <span className="label-icon">💪</span>
                    Strengths
                  </label>
                  <textarea
                    value={actionPlanData.strengths}
                    onChange={(e) => setActionPlanData({ ...actionPlanData, strengths: e.target.value })}
                    placeholder="Enter the employee's strengths..."
                    rows={3}
                  />
                </div>
                
                <div className="form-group">
                  <label>
                    <span className="label-icon">⚠️</span>
                    Weaknesses
                  </label>
                  <textarea
                    value={actionPlanData.weaknesses}
                    onChange={(e) => setActionPlanData({ ...actionPlanData, weaknesses: e.target.value })}
                    placeholder="Enter areas for improvement..."
                    rows={3}
                  />
                </div>
                
                <div className="form-group">
                  <label>
                    <span className="label-icon">📋</span>
                    Next Steps
                  </label>
                  <textarea
                    value={actionPlanData.nextSteps}
                    onChange={(e) => setActionPlanData({ ...actionPlanData, nextSteps: e.target.value })}
                    placeholder="Define action steps for the upcoming period..."
                    rows={4}
                  />
                </div>
              </div>
            </div>
            <div className="alerts-modal-footer">
              <button 
                className="btn-secondary"
                onClick={() => setShowActionPlanModal(false)}
              >
                Cancel
              </button>
              <button 
                className="btn-primary"
                onClick={handleSaveActionPlan}
              >
                Save Action Plan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Email Modal */}
      {showEmailModal && (
        <div className="alerts-modal-overlay" onClick={() => setShowEmailModal(false)}>
          <div className="alerts-modal alerts-modal-large" onClick={(e) => e.stopPropagation()}>
            <div className="alerts-modal-header">
              <h2>
                <Mail size={24} />
                Send Warning Emails
              </h2>
              <button onClick={() => setShowEmailModal(false)}><X size={20} /></button>
            </div>
            <div className="alerts-modal-body">
              <div className="email-section">
                <h3>Recipients</h3>
                <div className="email-recipients-list">
                  {emailRecipients.map((recipient) => (
                    <div key={recipient.id} className="email-recipient-item">
                      <label className="recipient-checkbox">
                        <input
                          type="checkbox"
                          checked={recipient.selected}
                          onChange={(e) => {
                            setEmailRecipients(emailRecipients.map((r) => 
                              r.id === recipient.id ? { ...r, selected: e.target.checked } : r
                            ));
                          }}
                        />
                        <span className="recipient-name">{recipient.fullName}</span>
                        <span className="recipient-team">{recipient.teamName}</span>
                      </label>
                      <div className="recipient-emails">
                        {recipient.email && (
                          <span className="recipient-email">👤 {recipient.email}</span>
                        )}
                        {recipient.teamLeaderEmail && (
                          <span className="recipient-email leader">👔 {recipient.teamLeaderEmail}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="email-section">
                <h3>CC (Additional Recipients)</h3>
                <input
                  type="text"
                  className="email-cc-input"
                  placeholder="Enter email addresses separated by commas..."
                  value={emailCC}
                  onChange={(e) => setEmailCC(e.target.value)}
                />
              </div>

              <div className="email-section">
                <h3>Email Content Options</h3>
                <div className="email-options-grid">
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeEmployeeData}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeEmployeeData: e.target.checked })}
                    />
                    <span>Include Employee Basic Data</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includePerformanceMetrics}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includePerformanceMetrics: e.target.checked })}
                    />
                    <span>Include Performance Metrics</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeActionPlan}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeActionPlan: e.target.checked })}
                    />
                    <span>Include Action Plan (if available)</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeTeamLeaderInfo}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeTeamLeaderInfo: e.target.checked })}
                    />
                    <span>Include Team Leader Info</span>
                  </label>
                </div>
              </div>

              <div className="email-section">
                <h3>Performance Metrics Details</h3>
                <div className="email-options-grid">
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeSales}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeSales: e.target.checked })}
                    />
                    <span>Include Sales</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeCalls}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeCalls: e.target.checked })}
                    />
                    <span>Include Calls</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeQualityPercent}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeQualityPercent: e.target.checked })}
                    />
                    <span>Include Quality %</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeTalkTime}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeTalkTime: e.target.checked })}
                    />
                    <span>Include Talk Time</span>
                  </label>
                  <label className="email-option">
                    <input
                      type="checkbox"
                      checked={emailDataOptions.includeKPI}
                      onChange={(e) => setEmailDataOptions({ ...emailDataOptions, includeKPI: e.target.checked })}
                    />
                    <span>Include KPI</span>
                  </label>
                </div>
              </div>
            </div>
            <div className="alerts-modal-footer">
              <button 
                className="btn-secondary"
                onClick={() => setShowEmailModal(false)}
                disabled={sendingEmail}
              >
                Cancel
              </button>
              <button 
                className="btn-primary btn-danger"
                onClick={handleSendEmail}
                disabled={sendingEmail}
              >
                {sendingEmail ? (
                  <>
                    <Loader2 size={18} className="spinner-icon" />
                    Sending...
                  </>
                ) : (
                  <>
                    <Mail size={18} />
                    Send Warning Emails
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
