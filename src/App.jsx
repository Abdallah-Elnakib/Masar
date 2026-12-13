import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useState, useRef } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Building2,
  Check,
  ChevronDown,
  CircleAlert,
  CircleHelp,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  CloudDownload,
  Crown,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  FileWarning,
  Gavel,
  GraduationCap,
  Headphones,
  LayoutDashboard,
  Layers,
  Loader2,
  LockKeyhole,
  LogOut,
  Menu,
  Minus,
  MessageSquareText,
  PanelLeftClose,
  PanelLeftOpen,
  Copy,
  RefreshCw,
  Search,
  ChartNoAxesCombined,
  LifeBuoy,
  Sparkles,
  Settings,
  ShieldCheck,
  Target,
  Users,
  Square,
  X,
  Zap,
} from "lucide-react";
import { DEFAULT_THEME_APPEARANCE, normalizeThemeAppearance } from "./theme-appearance.js";
import starLogo from "../star.png";
import DashboardPage from "./DashboardPage.jsx";

const SIDEBAR_WIDTH_STORAGE_KEY = "qa-sidebar-width";
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 420;
const DEFAULT_SIDEBAR_WIDTH = 278;

function clampSidebarWidth(width) {
  return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, Math.round(width)));
}

const loadTeamsPage = () => import("./TeamsPage.jsx");
const loadEmployeesPage = () => import("./EmployeesPage.jsx");
const loadQualityEvaluationPage = () => import("./QualityEvaluationPage.jsx");
const loadChatEvaluationPage = () => import("./ChatEvaluationPage.jsx");
const loadQualityTrackingPage = () => import("./QualityTrackingPage.jsx");
const loadQualityDailyTasksPage = () => import("./QualityDailyTasksPage.jsx");
const loadHesmPage = () => import("./HesmPage.jsx");
const loadTalkingTimePage = () => import("./TalkingTimePage.jsx");
const loadCallsTrackingPage = () => import("./CallsTrackingPage.jsx");
const loadCustomKpiPage = () => import("./CustomKpiPage.jsx");
const loadSettingsPage = () => import("./SettingsPage.jsx");
const loadAwfarKanbanPage = () => import("./AwfarKanbanPage.jsx");
const loadPerformancePage = () => import("./PerformancePage.jsx");
const loadReportsPage = () => import("./ReportsPage.jsx");
const loadAlertsPage = () => import("./AlertsPage.jsx");
const loadRedZoneReportPage = () => import("./RedZoneReportPage.jsx");
const loadCoachingPage = () => import("./CoachingPage.jsx");
const loadTrainingPage = () => import("./TrainingPage.jsx");
const loadMonitoringPage = () => import("./MonitoringPage.jsx");
const loadDatabaseBrowserPage = () => import("./DatabaseBrowserPage.jsx");
const loadSupportPage = () => import("./SupportPage.jsx");
const loadAiSupportPage = () => import("./AiSupportPage.jsx");
const loadTeamLeaderPage = () => import("./TeamLeaderPage.jsx");
const loadHrReportPage = () => import("./HrReportPage.jsx");
const loadResponseTimePage = () => import("./ResponseTimePage.jsx");
const TeamsPage = lazy(loadTeamsPage);
const EmployeesPage = lazy(loadEmployeesPage);
const QualityEvaluationPage = lazy(loadQualityEvaluationPage);
const ChatEvaluationPage = lazy(loadChatEvaluationPage);
const QualityTrackingPage = lazy(loadQualityTrackingPage);
const QualityDailyTasksPage = lazy(loadQualityDailyTasksPage);
const HesmPage = lazy(loadHesmPage);
const TalkingTimePage = lazy(loadTalkingTimePage);
const CallsTrackingPage = lazy(loadCallsTrackingPage);
const CustomKpiPage = lazy(loadCustomKpiPage);
const SettingsPage = lazy(loadSettingsPage);
const AwfarKanbanPage = lazy(loadAwfarKanbanPage);
const PerformancePage = lazy(loadPerformancePage);
const ReportsPage = lazy(loadReportsPage);
const AlertsPage = lazy(loadAlertsPage);
const RedZoneReportPage = lazy(loadRedZoneReportPage);
const CoachingPage = lazy(loadCoachingPage);
const TrainingPage = lazy(loadTrainingPage);
const MonitoringPage = lazy(loadMonitoringPage);
const DatabaseBrowserPage = lazy(loadDatabaseBrowserPage);
const SupportPage = lazy(loadSupportPage);
const AiSupportPage = lazy(loadAiSupportPage);
const TeamLeaderPage = lazy(loadTeamLeaderPage);
const HrReportPage = lazy(loadHrReportPage);
const ResponseTimePage = lazy(loadResponseTimePage);
const pageLoaders = {
  Teams: loadTeamsPage,
  Employees: loadEmployeesPage,
  "Quality Evaluation": loadQualityEvaluationPage,
  "Chat Evaluation": loadChatEvaluationPage,
  "Quality Tracking": loadQualityTrackingPage,
  "Quality Daily Tasks": loadQualityDailyTasksPage,
  "حسم": loadHesmPage,
  "Talking Time": loadTalkingTimePage,
  "Calls Tracking": loadCallsTrackingPage,
  "Custom KPI": loadCustomKpiPage,
  Settings: loadSettingsPage,
  "Awfar Kanban": loadAwfarKanbanPage,
  Performance: loadPerformancePage,
  Reports: loadReportsPage,
  Alerts: loadAlertsPage,
  "Red Zone Report": loadRedZoneReportPage,
  Coaching: loadCoachingPage,
  Training: loadTrainingPage,
  Monitoring: loadMonitoringPage,
  Database: loadDatabaseBrowserPage,
  Support: loadSupportPage,
  "AI Support": loadAiSupportPage,
  "Team Leader": loadTeamLeaderPage,
  "HR Report": loadHrReportPage,
  "Response Time": loadResponseTimePage,
};

function prefetchPage(pageId) {
  const loadPage = pageLoaders[pageId];
  if (loadPage) {
    void loadPage().catch((error) => {
      console.error(`Could not prefetch ${pageId} page:`, error);
    });
  }
}
import FloatingCallSearch from "./FloatingCallSearch.jsx";
import "./dashboard-page.css";

const allPages = [
  { id: "Dashboard", icon: LayoutDashboard },
  { id: "Teams", icon: Building2 },
  { id: "Employees", icon: Users },
  { id: "HR Report", icon: FileSpreadsheet },
  { id: "Response Time", icon: Clock3 },
  { id: "Team Leader", icon: Crown },
  { id: "Alerts", icon: Bell },
  { id: "Red Zone Report", label: "Agent Profile", icon: Users },
  { id: "Talking Time", icon: Clock3 },
  { id: "Calls Tracking", icon: Headphones },
  { id: "Awfar Kanban", label: "Awfar Campaign", icon: Layers },
  { id: "Quality Evaluation", icon: ClipboardCheck },
  { id: "Chat Evaluation", icon: MessageSquareText },
  { id: "Quality Tracking", icon: Zap },
  { id: "Quality Daily Tasks", icon: ClipboardList },
  { id: "حسم", label: "Settlements", icon: Gavel },
  { id: "Coaching", icon: MessageSquareText },
  { id: "Training", icon: GraduationCap },
  { id: "Performance", icon: Activity },
  { id: "Reports", icon: ChartNoAxesCombined },
  { id: "Monitoring", label: "System Monitor", icon: ShieldCheck },
  { id: "Database", label: "Database browser", icon: Database },
  { id: "Support", label: "Support", icon: LifeBuoy },
  { id: "AI Support", label: "AI Support", icon: Sparkles },
  { id: "Custom KPI", icon: Target },
  { id: "Settings", icon: Settings },
];

const rolePages = {
  Admin: allPages.map((page) => page.id),
  HR: ["Dashboard", "Teams", "Employees", "HR Report", "Response Time", "Red Zone Report", "Settings", "Support", "AI Support"],
  Quality: ["Dashboard", "Alerts", "Red Zone Report", "Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "HR Report", "Response Time", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"],
  "Team Leader": ["Dashboard", "Teams", "Employees", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Awfar Kanban", "حسم", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"],
  Manager: ["Dashboard", "Teams", "Employees", "HR Report", "Team Leader", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation", "Quality Tracking", "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"],
  "Back Office": ["حسم", "Response Time", "Settings", "Support"],
  "Back Office Manager": ["حسم", "Response Time", "Settings", "Support"],
};

const pageDetails = {
  "Response Time": {
    subtitle: "Review monthly response times across campaigns and employees.",
  },
  Teams: {
    subtitle: "Manage team structure and day-to-day coverage.",
  },
  "Red Zone Report": {
    subtitle: "Review agent profiles and performance across the company.",
  },
  Employees: {
    subtitle: "A clear view of every agent and their current status.",
  },
  Monitoring: {
    subtitle: "Monitor application health, database performance and security events.",
  },
  Support: {
    subtitle: "Send a support ticket and follow its status.",
  },
  "AI Support": {
    subtitle: "Explore authorized workspace insights, performance trends, and practical coaching plans.",
  },
  "Team Leader": {
    subtitle: "Review monthly team performance, document coaching, and share action plans.",
  },
  "Awfar Kanban": {
    subtitle: "Review campaign assignments, contact statuses, and live totals.",
  },
  "Quality Daily Tasks": {
    subtitle: "A dedicated daily workspace for the Quality team.",
  },
  "Chat Evaluation": {
    subtitle: "Evaluate customer chat conversations against the team's assigned quality form.",
  },
  Training: {
    subtitle: "Track trainee progress, evaluations, and training outcomes.",
  },
  "Custom KPI": {
    subtitle: "Set monthly KPI targets and review weighted employee results.",
  },
  Alerts: {
    subtitle: "Items that need a closer look from your team.",
    action: "View all alerts",
    columns: ["ALERT", "EMPLOYEE", "TEAM", "PRIORITY", "TIME"],
    rows: [
      ["Quality score below target", "ليلى سامي", "Alexandria", "High", "10:42 AM"],
      ["Unusually long hold time", "هنا مصطفى", "Cairo North", "Medium", "10:18 AM"],
      ["Evaluation needs review", "يوسف إبراهيم", "Cairo Central", "Low", "09:56 AM"],
    ],
  },
  "Talking Time": {
    subtitle: "Track daily talk hours and each employee's monthly target contribution.",
  },
  "Calls Tracking": {
    subtitle: "Review recent calls and follow-up status.",
    action: "Export calls",
    columns: ["CALL ID", "EMPLOYEE", "CUSTOMER", "DURATION", "OUTCOME"],
    rows: [
      ["CL-28419", "مريم حسن", "أحمد عبد الله", "08:24", "Resolved"],
      ["CL-28418", "يوسف إبراهيم", "سلمى عادل", "12:06", "Follow-up"],
      ["CL-28417", "ليلى سامي", "كريم نبيل", "06:51", "Escalated"],
      ["CL-28416", "آدم محمود", "ندى فؤاد", "09:32", "Resolved"],
    ],
  },
  "Quality Evaluation": {
    subtitle: "Keep customer conversations consistent and human.",
  },
  Performance: {
    subtitle: "Recognize the work behind every customer conversation.",
    action: "Export report",
    columns: ["EMPLOYEE", "TEAM", "QUALITY", "CSAT", "RANK"],
    rows: [
      ["مريم حسن", "Cairo North", "97.4%", "98.2%", "01"],
      ["آدم محمود", "Giza West", "95.3%", "96.8%", "02"],
      ["نور أحمد", "Alexandria", "94.8%", "96.3%", "03"],
      ["يوسف إبراهيم", "Cairo Central", "92.1%", "94.7%", "04"],
    ],
  },
  Reports: {
    subtitle: "Compare monthly talk time, calls, sales, and team custom KPIs.",
  },
};

function LoginScreen({ onLogin, notice, onThemeAppearanceChange }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState("");

  useEffect(() => {
    if (notice && typeof notice === "object" && notice.maintenanceReason) {
      setMaintenanceMessage(notice.maintenanceReason);
      setError("");
    } else if (notice) {
      setError(notice);
    }
  }, [notice]);

  useEffect(() => {
    const loginIdentifier = identifier.trim();
    if (!loginIdentifier) return undefined;

    let active = true;
    const timeout = window.setTimeout(async () => {
      try {
        const result = await window.qaDesk.auth.themeAppearance(loginIdentifier);
        if (!active) return;
        if (!result?.ok) {
          console.error("Could not load login theme preview:", result?.message || "Unknown error");
          return;
        }
        onThemeAppearanceChange(normalizeThemeAppearance(result.appearance));
      } catch (error) {
        if (active) console.error("Could not load login theme preview:", error);
      }
    }, 250);

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [identifier, onThemeAppearanceChange]);

  useEffect(() => {
    let active = true;

    async function loadRememberedCredentials() {
      try {
        const result = await window.qaDesk.auth.loadRemembered();
        if (!active || !result.ok || !result.credentials) return;
        setIdentifier(result.credentials.identifier);
        setPassword(result.credentials.password);
        setRememberMe(true);
      } catch {
        return;
      }
    }

    if (window.qaDesk?.auth?.loadRemembered) void loadRememberedCredentials();
    return () => { active = false; };
  }, []);

  async function toggleRemember(event) {
    const remember = event.target.checked;
    setRememberMe(remember);
    if (remember) return;

    try {
      const result = await window.qaDesk.auth.saveRemembered({ remember: false });
      if (!result.ok) setError(result.message);
    } catch {
      setError("Saved sign-in details could not be cleared.");
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const result = await window.qaDesk.auth.login({ identifier, password });
      if (!result.ok) {
        if (result.maintenance) {
          setMaintenanceMessage(result.maintenanceReason || "Workspace access is temporarily paused by an Admin.");
          return;
        }
        setError(result.message);
        return;
      }

      const saved = await window.qaDesk.auth.saveRemembered({ identifier, password, remember: rememberMe });
      if (!saved.ok) {
        setError(saved.message);
        return;
      }
      onLogin(result.user);
    } catch {
      setError("The desktop service could not be reached. Restart the app and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <div className="login-background">
        <div className="login-mesh-gradient" />
        <div className="login-grid-pattern" />
        <div className="login-gradient-orb orb-1" />
        <div className="login-gradient-orb orb-2" />
        <div className="login-gradient-orb orb-3" />
        <div className="login-gradient-orb orb-4" />
      </div>

      <div className="login-container">
        <div className="login-left-panel">
          <div className="login-brand" aria-label="Northstar Quality Operations">
            <BrandMark />
            <div className="brand-text">
              <h1>Northstar</h1>
              <p>Quality Operations</p>
            </div>
          </div>

          <div className="login-identity">
            <span className="login-eyebrow">Operations intelligence</span>
            <h2>One workspace for quality, performance and teams.</h2>
            <p>Sign in to manage daily operations, evaluate performance and keep every team aligned.</p>
          </div>

          <div className="login-features">
            <div className="feature-item">
              <div className="feature-icon">
                <ShieldCheck size={24} />
              </div>
              <div className="feature-content">
                <h3>Secure access</h3>
                <p>Protected workspace authentication</p>
              </div>
            </div>
            <div className="feature-item">
              <div className="feature-icon">
                <Activity size={24} />
              </div>
              <div className="feature-content">
                <h3>Live operations</h3>
                <p>Clear performance and quality visibility</p>
              </div>
            </div>
            <div className="feature-item">
              <div className="feature-icon">
                <Users size={24} />
              </div>
              <div className="feature-content">
                <h3>Team control</h3>
                <p>Structured tools for every team</p>
              </div>
            </div>
          </div>

          <div className="login-producer">
            <span className="login-producer-mark">D</span>
            <span><small>POWERED BY</small><strong>BY DIAMOND ADS</strong></span>
          </div>
        </div>

        <div className="login-right-panel">
          <div className="login-form-wrapper">
            <div className="login-header">
              <div className="header-badge">
                <span className="header-badge-dot" />
                <span>Secure workspace</span>
              </div>
              <h2>{identifier.trim() ? `Welcome ${identifier.trim()}` : "Sign in"}</h2>
              <p>Enter your account details to continue.</p>
            </div>

            <form onSubmit={submit} className="login-form">
              <div className="form-group">
                <label htmlFor="username">
                  <Users size={16} />
                  Username or Email
                </label>
                <div className="form-input-wrapper">
                  <span className="input-icon" aria-hidden="true">
                    <Users size={19} />
                  </span>
                  <input
                    id="username"
                    type="text"
                    autoComplete="username"
                    placeholder="Username or Email"
                    value={identifier}
                    onChange={(event) => {
                      setIdentifier(event.target.value);
                      if (!event.target.value.trim()) onThemeAppearanceChange(DEFAULT_THEME_APPEARANCE);
                    }}
                    required
                  />
                  <div className="input-border" />
                </div>
              </div>

              <div className="form-group">
                <label htmlFor="password">
                  <LockKeyhole size={16} />
                  Password
                </label>
                <div className="form-input-wrapper">
                  <span className="input-icon" aria-hidden="true">
                    <LockKeyhole size={19} />
                  </span>
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder="Password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    onClick={() => setShowPassword((visible) => !visible)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                  <div className="input-border" />
                </div>
                <div className="form-actions">
                  <label className="remember-me" htmlFor="remember-me">
                    <input
                      id="remember-me"
                      type="checkbox"
                      checked={rememberMe}
                      onChange={toggleRemember}
                    />
                    <span className="checkbox-custom">
                      <Check size={12} />
                    </span>
                    <span>Remember me for 30 days</span>
                  </label>
                  <button
                    type="button"
                    className="forgot-password"
                    onClick={() => setError("Contact your workspace administrator to reset your password.")}
                  >
                    Forgot password?
                  </button>
                </div>
              </div>

              {error && (
                <div className="form-error" role="alert">
                  <CircleAlert size={18} />
                  <span>{error}</span>
                  <button onClick={() => setError("")} aria-label="Dismiss">
                    <X size={16} />
                  </button>
                </div>
              )}

              <button
                type="submit"
                className="login-submit-btn"
                disabled={loading}
              >
                {loading ? (
                  <>
                    <Loader2 size={20} className="spinner" />
                    <span>Signing in...</span>
                  </>
                ) : (
                  <>
                    <span>Sign In</span>
                    <ArrowRight size={20} />
                  </>
                )}
              </button>
            </form>

            <div className="login-footer">
              <div className="footer-security">
                <ShieldCheck size={14} />
                <span>Protected by enterprise-grade encryption</span>
              </div>
              <div className="footer-links">
                <a href="#">Privacy Policy</a>
                <span>•</span>
                <a href="#">Terms of Service</a>
              </div>
            </div>
          </div>
        </div>
      </div>
      {maintenanceMessage && <div className="login-maintenance-backdrop"><section className="login-maintenance-dialog" role="dialog" aria-modal="true" aria-labelledby="login-maintenance-title" aria-describedby="login-maintenance-description">
        <div className="login-maintenance-icon"><Activity size={23} /></div>
        <span className="login-maintenance-eyebrow">WORKSPACE NOTICE</span>
        <h2 id="login-maintenance-title">Access temporarily paused</h2>
        <p id="login-maintenance-description">{maintenanceMessage}</p>
        <small>Please try again later or contact your administrator.</small>
        <button type="button" onClick={() => setMaintenanceMessage("")}>Understood</button>
      </section></div>}
    </main>
  );
}

function BrandMark() {
  return <img className="brand-mark" src={starLogo} alt="" aria-hidden="true" />;
}

function WindowTitleBar() {
  const controls = window.qaDesk?.windowControls;
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (!controls) return undefined;
    let active = true;
    const unsubscribe = controls.onMaximizedChange(setMaximized);
    controls.isMaximized()
      .then((value) => {
        if (active) setMaximized(Boolean(value));
      })
      .catch((error) => console.error("Could not read the window state:", error));

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (!controls) return null;

  return (
    <header className="window-titlebar">
      <div
        className="window-titlebar-drag"
        onDoubleClick={controls.toggleMaximize}
        title="Northstar Quality Operations"
      >
        <BrandMark />
        <span className="window-titlebar-name">Northstar</span>
        <span className="window-titlebar-divider" />
        <span className="window-titlebar-subtitle">Quality Operations</span>
      </div>
      <div className="window-titlebar-controls">
        <button type="button" aria-label="Minimize window" title="Minimize" onClick={controls.minimize}>
          <Minus size={15} />
        </button>
        <button
          type="button"
          aria-label={maximized ? "Restore window" : "Maximize window"}
          title={maximized ? "Restore" : "Maximize"}
          onClick={controls.toggleMaximize}
        >
          {maximized ? <Copy size={12} /> : <Square size={12} />}
        </button>
        <button type="button" className="window-titlebar-close" aria-label="Close window" title="Close" onClick={controls.close}>
          <X size={15} />
        </button>
      </div>
    </header>
  );
}

function AlertRow({ tone, title, person, time }) {
  return <div className="alert-row"><span className={`alert-indicator ${tone}`}><Bell size={15} /></span><div className="alert-copy"><strong>{title}</strong><span dir="auto">{person}</span></div><time>{time}</time></div>;
}

function DataTable({ columns, rows }) {
  const statusValues = ["Active", "Review", "Coaching", "Follow-up", "Escalated", "Resolved", "Complete", "Pending"];

  return <div className="table-scroll"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{rows.map((row, rowIndex) => <tr key={`${row[0]}-${rowIndex}`}>{row.map((cell, cellIndex) => {
    const isStatus = cellIndex === row.length - 1 && statusValues.includes(cell);
    return <td key={`${cell}-${cellIndex}`} dir={cellIndex === 0 && /[\u0600-\u06FF]/.test(cell) ? "rtl" : undefined}>{isStatus ? <span className={`status status-${cell.toLowerCase().replaceAll(" ", "-")}`}>{cell}<i /></span> : cell}</td>;
  })}</tr>)}</tbody></table></div>;
}

class PageErrorBoundary extends Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Page render failed:", error);
    console.error("Error stack:", error.stack);
    console.error("Component stack:", errorInfo.componentStack);
    const report = window.qaDesk?.monitoring?.report;
    if (report) {
      void report({ message: `Page render failed: ${error.message || "Unknown renderer error"}` })
        .then((result) => {
          if (!result?.ok) console.error("Could not add page error to monitoring history:", result?.message);
        })
        .catch((reportError) => console.error("Could not add page error to monitoring history:", reportError));
    }
  }

  render() {
    if (this.state.hasError) {
      return <section className="page-render-error" role="alert"><CircleHelp size={22} /><div><strong>This page could not be displayed.</strong><span>{this.state.error?.message || "Return to another page or try opening this page again."}</span></div><button type="button" onClick={() => this.setState({ hasError: false, error: null })}>Retry</button></section>;
    }
    return this.props.children;
  }
}

function PageLoading() {
  return <section className="route-loading" role="status" aria-live="polite">
    <span className="route-loading-spinner" />
    <span>Loading page...</span>
  </section>;
}

function PageContent({ page, user, can, onNavigate, onUserUpdate, theme, onThemeChange, themeAppearance, onThemeAppearanceChange, onAlertsCountUpdate, onOpenAgentProfile, onOpenEmployeeEvaluations, onViewEmployeeDetails, initialProfileEmployee, onProfileClose, initialEvaluationTarget, onEvaluationTargetConsumed, initialEmployeeDetailsId, onEmployeeDetailsConsumed }) {
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");

  if (page === "Teams") return <TeamsPage canManage={can("canManageTeams")} user={user} />;
  if (page === "Employees") return <div className="content-area"><EmployeesPage canManage={can("canManageEmployees")} user={user} initialEmployeeId={initialEmployeeDetailsId} onInitialEmployeeConsumed={onEmployeeDetailsConsumed} /></div>;
  if (page === "Alerts") return <AlertsPage onAlertsCountUpdate={onAlertsCountUpdate} />;
  if (page === "Red Zone Report") return <RedZoneReportPage user={user} />;
  if (page === "Talking Time") return <TalkingTimePage canEdit={can("canEditTalkingTime")} user={user} />;
  if (page === "Calls Tracking") return <CallsTrackingPage canEdit={can("canEditCalls")} user={user} />;
  if (page === "Awfar Kanban") return <AwfarKanbanPage user={user} />;
  if (page === "Quality Evaluation") return <QualityEvaluationPage evaluatorId={user.id} canEditSales={can("canEditSales")} canEvaluate={can("canEvaluate")} canViewQualityEvaluation={can("canViewQualityEvaluation")} canManageEmployees={can("canManageEmployees")} user={user} initialEmployeeId={initialEvaluationTarget?.employeeId} initialMonth={initialEvaluationTarget?.month} onInitialTargetConsumed={onEvaluationTargetConsumed} />;
  if (page === "Chat Evaluation") return <ChatEvaluationPage user={user} canEvaluate={can("canEvaluate")} />;
  if (page === "Quality Tracking") return <QualityTrackingPage user={user} />;
  if (page === "Quality Daily Tasks") return <QualityDailyTasksPage user={user} onNavigate={onNavigate} />;
  if (page === "حسم") return <HesmPage user={user} />;
  if (page === "Coaching") return <CoachingPage user={user} />;
  if (page === "Training") return <TrainingPage canManageEmployees={can("canManageEmployees")} canEvaluate={can("canEvaluate")} />;
  if (page === "Monitoring") return <MonitoringPage />;
  if (page === "Database") return user.role === "Admin" ? <DatabaseBrowserPage /> : null;
  if (page === "Support") return <SupportPage user={user} />;
  if (page === "AI Support") return <AiSupportPage user={user} />;
  if (page === "Team Leader") return <TeamLeaderPage />;
  if (page === "Custom KPI") return <CustomKpiPage user={user} />;
  if (page === "HR Report") return <HrReportPage />;
  if (page === "Response Time") return <ResponseTimePage />;
  if (page === "Performance") return <PerformancePage user={user} />;
  if (page === "Reports") return <ReportsPage />;
  if (page === "Dashboard") return <>
    <DashboardPage user={user} can={can} onOpenAgentProfile={onOpenAgentProfile} onOpenEmployeeEvaluations={onOpenEmployeeEvaluations} onViewEmployeeDetails={onViewEmployeeDetails} />
    {initialProfileEmployee && <Suspense fallback={null}>
      <RedZoneReportPage user={user} profileOnly initialProfileEmployee={initialProfileEmployee} onProfileClose={onProfileClose} />
    </Suspense>}
  </>;
  if (page === "Settings") return <SettingsPage user={user} onUserUpdate={onUserUpdate} theme={theme} onThemeChange={onThemeChange} themeAppearance={themeAppearance} onThemeAppearanceChange={onThemeAppearanceChange} />;

  const details = pageDetails[page];
  if (!details) return null;
  const rows = details.rows.filter((row) => row.some((cell) => cell.toLowerCase().includes(query.toLowerCase())));

  return <section className="panel table-panel list-page-panel">
    <div className="list-toolbar"><div className="table-search"><Search size={16} /><input aria-label={`Search ${page}`} placeholder={`Search ${page.toLowerCase()}...`} value={query} onChange={(event) => setQuery(event.target.value)} /></div><button className="quiet-button" onClick={() => setNotice(`${details.action} will be available when workspace data is connected.`)}>{details.action}<ArrowRight size={15} /></button></div>
    {notice && <p className="inline-notice" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={14} /></button></p>}
    <DataTable columns={details.columns} rows={rows} />
    {rows.length === 0 && <p className="empty-results">No matching records.</p>}
    <div className="table-foot"><span>Showing {rows.length} of {details.rows.length} records</span><span>Updated just now</span></div>
  </section>;
}

function getReleaseNoteLines(releaseNotes) {
  const notes = Array.isArray(releaseNotes)
    ? releaseNotes.map((entry) => typeof entry === "string" ? entry : entry?.note || "")
    : [releaseNotes || ""];
  return notes
    .flatMap((note) => String(note).split(/\r?\n/))
    .map((line) => line
      .replace(/^\s{0,3}#{1,6}\s*/, "")
      .replace(/^\s*[-*+]\s+/, "")
      .replace(/^\s*\d+[.)]\s+/, "")
      .trim())
    .filter((line) => !/^release v\d/i.test(line))
    .filter(Boolean);
}

function GlobalUpdateNotification({ status, info, progress, error, reminderCount, releaseNotes, onInstall, onRetry }) {
  if (!["available", "downloading", "downloaded", "error"].includes(status)) return null;

  const isDownloaded = status === "downloaded";
  const isError = status === "error";
  const finalReminder = reminderCount >= 5;
  const title = isDownloaded
    ? `Restart required${info?.version ? ` · v${info.version}` : ""}`
    : isError
      ? "Automatic update problem"
      : `New update${info?.version ? ` · v${info.version}` : ""}`;
  const message = isDownloaded
    ? finalReminder
      ? "Final reminder (5 of 5). The update will install and restart automatically in 10 minutes."
      : `Reminder ${Math.max(1, reminderCount)} of 5. Restart to install now; otherwise, this reminder returns every 10 minutes and the update installs after the fifth reminder.`
    : isError
      ? "The update could not be checked or downloaded. Try again."
      : status === "downloading"
        ? `The update is downloading automatically (${progress}% complete).`
        : "An update is available and will download automatically.";

  return <div key={`${status}-${isDownloaded ? reminderCount : ""}`} className={`global-update-notification${isError ? " is-error" : ""}`} role={isDownloaded || isError ? "alert" : "status"} aria-live={isDownloaded || isError ? "assertive" : "polite"}>
    <div className="global-update-notification-content">
      <CloudDownload size={20} />
      <div className="global-update-copy">
        <strong>{title}</strong>
        <small>{message}</small>
        {isDownloaded && (releaseNotes.length > 0
          ? <ul className="global-update-release-notes">
            {releaseNotes.slice(0, 3).map((note, index) => <li key={`${index}-${note}`}>{note}</li>)}
            {releaseNotes.length > 3 && <li><details>
              <summary>Show {releaseNotes.length - 3} more updates</summary>
              <ul>{releaseNotes.slice(3).map((note, index) => <li key={`${index + 3}-${note}`}>{note}</li>)}</ul>
            </details></li>}
          </ul>
          : <small className="global-update-notes-missing">Release notes were not included with this update.</small>)}
        {error && <small className="global-update-error">{error}</small>}
      </div>
      <div className="global-update-notification-actions">
        {isDownloaded && <button type="button" className="global-update-action" onClick={onInstall}>Restart and install</button>}
        {isError && <button type="button" className="global-update-action" onClick={onRetry}>Try again</button>}
      </div>
    </div>
  </div>;
}

const themeAppearanceStorageKey = "qa-theme-appearance";

function getStoredThemeAppearance() {
  try {
    const storedAppearance = window.localStorage.getItem(themeAppearanceStorageKey);
    return storedAppearance
      ? normalizeThemeAppearance(JSON.parse(storedAppearance))
      : DEFAULT_THEME_APPEARANCE;
  } catch (error) {
    console.error("Could not load saved workspace colors:", error);
    return DEFAULT_THEME_APPEARANCE;
  }
}

function App() {
  const [user, setUser] = useState(null);
  const [accessNotice, setAccessNotice] = useState("");
  const [page, setPage] = useState("Dashboard");
  const [initialProfileEmployee, setInitialProfileEmployee] = useState(null);
  const [initialEvaluationTarget, setInitialEvaluationTarget] = useState(null);
  const [initialEmployeeDetailsId, setInitialEmployeeDetailsId] = useState("");
  const [theme, setTheme] = useState(() => window.localStorage.getItem("qa-theme") === "dark" ? "dark" : "light");
  const [themeAppearance, setThemeAppearance] = useState(getStoredThemeAppearance);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    const storedWidth = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    const parsedWidth = Number(storedWidth);
    return storedWidth && Number.isFinite(parsedWidth)
      ? clampSidebarWidth(parsedWidth)
      : DEFAULT_SIDEBAR_WIDTH;
  });
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [sidebarSearch, setSidebarSearch] = useState("");
  const [collapsedNavSections, setCollapsedNavSections] = useState({});
  const appShellRef = useRef(null);
  const sidebarRef = useRef(null);
  const sidebarResizeStart = useRef(null);
  const sidebarSearchInput = useRef(null);
  const [search, setSearch] = useState("");
  const [globalResults, setGlobalResults] = useState([]);
  const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [updateStatus, setUpdateStatus] = useState(null);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateError, setUpdateError] = useState("");
  const [updateReminderCount, setUpdateReminderCount] = useState(0);
  const [pageRefreshKey, setPageRefreshKey] = useState(0);
  const [pageRefreshing, setPageRefreshing] = useState(false);
  const [pageRefreshError, setPageRefreshError] = useState("");
  const [appVersion, setAppVersion] = useState("");
  const [alertsCount, setAlertsCount] = useState(0);
  const [openSettlementsCount, setOpenSettlementsCount] = useState(0);
  const [updateAlertsCount, setUpdateAlertsCount] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const idleTimer = useRef(null);
  const requestedPages = Array.isArray(user?.permissions?.pages) ? user.permissions.pages : null;
  const allowedPages = useMemo(() => {
    const assignedPages = user?.role === "Admin"
      ? allPages.map((item) => item.id)
      : requestedPages || rolePages[user?.role] || [];
    let pages = user?.role === "Admin"
      ? assignedPages
      : assignedPages.filter((pageId) => pageId !== "Monitoring");
    if (user?.role !== "Admin" && user?.permissions?.responseTimePageConfigured !== true) {
      pages = pages.includes("Response Time") ? pages : [...pages, "Response Time"];
    }
    if (user?.role === "Quality" && user?.permissions?.qualityDailyTasksPageConfigured !== true) {
      pages = pages.includes("Quality Daily Tasks") ? pages : [...pages, "Quality Daily Tasks"];
    }
    if (user?.role === "Quality" && user?.permissions?.chatEvaluationPageConfigured !== true) {
      pages = pages.includes("Chat Evaluation") ? pages : [...pages, "Chat Evaluation"];
    }
    const pagesWithSettings = pages.includes("Awfar Kanban") && !pages.includes("Settings")
      ? [...pages, "Settings"]
      : pages;
    const pagesWithSupport = pagesWithSettings.includes("Support")
      ? pagesWithSettings
      : [...pagesWithSettings, "Support"];
    if (user?.role === "Admin" || user?.role === "Manager") {
      return pagesWithSupport.includes("Team Leader")
        ? pagesWithSupport
        : [...pagesWithSupport, "Team Leader"];
    }
    return pagesWithSupport.filter((pageId) => pageId !== "Team Leader");
  }, [user?.role, requestedPages, user?.permissions?.qualityDailyTasksPageConfigured, user?.permissions?.chatEvaluationPageConfigured]);
  const can = (permission) => user?.role === "Admin" || user?.permissions?.[permission] === true;
  const previewLoginThemeAppearance = useCallback((appearance) => {
    setThemeAppearance(normalizeThemeAppearance(appearance));
  }, []);
  const visiblePages = useMemo(() => allPages.filter((item) => allowedPages.includes(item.id)), [allowedPages]);
  const currentPage = allowedPages.includes(page) ? page : allowedPages[0];
  const clearInitialProfileEmployee = useCallback(() => setInitialProfileEmployee(null), []);
  const clearInitialEvaluationTarget = useCallback(() => setInitialEvaluationTarget(null), []);
  const clearInitialEmployeeDetails = useCallback(() => setInitialEmployeeDetailsId(""), []);

  useLayoutEffect(() => {
    window.qaDesk?.pageCache?.setPage(currentPage);
  }, [currentPage, user?.id]);

  useEffect(() => {
    if (currentPage !== "Dashboard" || !sidebarRef.current) return undefined;
    const sidebar = sidebarRef.current;

    const forwardWheelToDashboard = (event) => {
      if (event.ctrlKey || event.shiftKey || !event.deltaY) return;
      const nav = event.target instanceof Element
        ? event.target.closest(".main-nav")
        : null;
      if (nav) {
        const navMaxScroll = nav.scrollHeight - nav.clientHeight;
        const navCanScroll = event.deltaY < 0
          ? nav.scrollTop > 0
          : nav.scrollTop < navMaxScroll - 1;
        if (navCanScroll) return;
      }

      const dashboard = document.querySelector(".dashboard-page");
      if (!dashboard) return;
      const delta = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * dashboard.clientHeight
          : event.deltaY;
      const maxScroll = dashboard.scrollHeight - dashboard.clientHeight;
      const nextScrollTop = Math.min(maxScroll, Math.max(0, dashboard.scrollTop + delta));
      if (nextScrollTop === dashboard.scrollTop) return;
      dashboard.scrollTop = nextScrollTop;
      event.preventDefault();
    };

    sidebar.addEventListener("wheel", forwardWheelToDashboard, { passive: false });
    return () => sidebar.removeEventListener("wheel", forwardWheelToDashboard);
  }, [currentPage]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.body.dataset.theme = theme;
    window.localStorage.setItem("qa-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (!user?.id) return;
    const savedAppearance = normalizeThemeAppearance(user.themeAppearance);
    setThemeAppearance(savedAppearance);
    try {
      window.localStorage.setItem(themeAppearanceStorageKey, JSON.stringify(savedAppearance));
    } catch (error) {
      console.error("Could not save workspace colors on this device:", error);
    }
  }, [user?.id, user?.themeAppearance]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const color = themeAppearance.color.slice(1);
    const accentRgb = [0, 2, 4]
      .map((offset) => Number.parseInt(color.slice(offset, offset + 2), 16))
      .join(", ");
    root.style.setProperty("--workspace-accent", themeAppearance.color);
    root.style.setProperty("--workspace-accent-rgb", accentRgb);
    root.style.setProperty("--workspace-shade", String(1 + themeAppearance.shade / 100));
    root.style.setProperty("--workspace-opacity", String(themeAppearance.opacity));
  }, [themeAppearance]);

  useEffect(() => {
    if (!user?.id) return undefined;
    const report = (message) => {
      const reporter = window.qaDesk?.monitoring?.report;
      if (!reporter) return;
      void reporter({ message })
        .then((result) => {
          if (!result?.ok) console.error("Could not add renderer error to monitoring history:", result?.message);
        })
        .catch((error) => console.error("Could not add renderer error to monitoring history:", error));
    };
    const handleError = (event) => report(`Renderer error: ${event.message || "Unknown error"}`);
    const handleRejection = (event) => {
      const reason = event.reason;
      const message = typeof reason?.message === "string"
        ? reason.message
        : typeof reason === "string" ? reason : "Unhandled promise rejection";
      report(`Unhandled renderer rejection: ${message}`);
    };

    window.addEventListener("error", handleError);
    window.addEventListener("unhandledrejection", handleRejection);
    return () => {
      window.removeEventListener("error", handleError);
      window.removeEventListener("unhandledrejection", handleRejection);
    };
  }, [user?.id]);

  useEffect(() => {
    window.qaDesk?.updater?.getVersion?.().then((result) => {
      if (result?.ok) {
        setAppVersion(result.version);
      }
    });
  }, []);

  useEffect(() => {
    const loadAlertsCount = async () => {
      try {
        const result = await window.qaDesk?.alerts?.getCount?.({ months: 3 });
        if (result?.ok) {
          setAlertsCount(result.count);
        }
      } catch {
        setAlertsCount(0);
      }
    };
    void loadAlertsCount();
  }, []);

  const canViewSettlements = allowedPages.includes("حسم");
  useEffect(() => {
    if (!user?.id || !canViewSettlements) {
      setOpenSettlementsCount(0);
      return undefined;
    }

    let active = true;
    const loadOpenSettlementsCount = async () => {
      try {
        const result = await window.qaDesk?.hesm?.openCount?.();
        if (!result?.ok) throw new Error(result?.message || "Open settlements could not be counted.");
        if (active) setOpenSettlementsCount(Number(result.count) || 0);
      } catch (error) {
        if (active) console.error("Could not load open settlements count:", error);
      }
    };

    void loadOpenSettlementsCount();
    const interval = window.setInterval(() => void loadOpenSettlementsCount(), 30000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user?.id, canViewSettlements]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    const loadNotifications = async () => {
      try {
        const result = await window.qaDesk?.notifications?.list?.({ userId: user.id });
        if (active && result?.ok) {
          setNotifications(result.notifications || []);
          setUnreadNotifications(result.unreadCount || 0);
        }
      } catch (error) {
        console.error("Could not load notifications:", error);
      }
    };
    void loadNotifications();
    const interval = window.setInterval(() => { void loadNotifications(); }, 10_000);
    const unsubscribe = window.qaDesk?.notifications?.onNew?.(({ recipientId, notification }) => {
      if (recipientId !== String(user.id)) return;
      setNotifications((current) => [notification, ...current.filter((item) => item.id !== notification.id)].slice(0, 100));
      setUnreadNotifications((count) => count + 1);
    });
    return () => {
      active = false;
      window.clearInterval(interval);
      unsubscribe?.();
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !window.qaDesk?.settings?.heartbeat) return undefined;
    let active = true;
    async function heartbeat() {
      try {
        const result = await window.qaDesk.settings.heartbeat(user.id);
        if (!active) return;
        if (result.maintenance) {
          setAccessNotice({
            maintenanceReason: result.maintenanceReason || "Workspace access is temporarily paused by an Admin.",
          });
          setUser(null);
        } else if (result.deviceApprovalRequired) {
          setAccessNotice(result.message || "This device is waiting for Admin approval.");
          setUser(null);
        } else if (result.inactive) {
          setAccessNotice(result.accountInactive
            ? "This account is no longer active. Contact an Admin."
            : "Your session has ended. Please sign in again.");
          setUser(null);
        } else if (result.permissions) {
          setUser((current) => current?.id === user.id ? { ...current, permissions: result.permissions } : current);
        }
      } catch {
        return;
      }
    }
    void heartbeat();
    const interval = window.setInterval(() => { void heartbeat(); }, 20_000);
    return () => { active = false; window.clearInterval(interval); };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id || !currentPage || !window.qaDesk?.monitoring?.trackPage) return undefined;
    let active = true;
    window.qaDesk.monitoring.trackPage({ page: currentPage })
      .then((result) => {
        if (active && !result?.ok) console.error("Could not record page activity:", result?.message);
      })
      .catch((error) => {
        if (active) console.error("Could not record page activity:", error);
      });
    return () => { active = false; };
  }, [user?.id, currentPage]);

  useEffect(() => {
    if (!user?.id) return undefined;

    const INACTIVITY_TIMEOUT = 30 * 60 * 1000;

    const resetTimer = () => {
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => {
        void window.qaDesk.settings.logout(user.id);
        setUser(null);
      }, INACTIVITY_TIMEOUT);
    };

    const activityEvents = [
      "mousemove",
      "mousedown",
      "keydown",
      "scroll",
      "touchstart",
      "click",
    ];

    activityEvents.forEach((event) => {
      window.addEventListener(event, resetTimer);
    });

    resetTimer();

    return () => {
      if (idleTimer.current) window.clearTimeout(idleTimer.current);
      activityEvents.forEach((event) => {
        window.removeEventListener(event, resetTimer);
      });
    };
  }, [user?.id]);

  useEffect(() => {
    if (!window.qaDesk?.updater?.onUpdateStatus) return undefined;
    const applyUpdateStatus = (data) => {
      if (!data) return;
      setUpdateStatus(data.status);
      if (data.info) setUpdateInfo(data.info);
      if (data.progress) setUpdateProgress(Math.round(Number(data.progress.percent) || 0));
      if (Number.isInteger(data.reminderCount)) setUpdateReminderCount(data.reminderCount);
      setUpdateError(data.error || "");
    };
    const unsubscribe = window.qaDesk.updater.onUpdateStatus(applyUpdateStatus);
    void window.qaDesk.updater.getStatus().then((result) => {
      if (result?.ok) applyUpdateStatus(result.status);
    }).catch((error) => console.error("Could not load current update status:", error));
    return typeof unsubscribe === "function" ? unsubscribe : undefined;
  }, []);

  async function installDownloadedUpdate() {
    setUpdateError("");
    try {
      const result = await window.qaDesk?.updater?.install();
      if (!result?.ok) setUpdateError(result?.message || "Could not install the update.");
    } catch (error) {
      console.error("Could not install the update:", error);
      setUpdateError(error.message || "Could not install the update.");
    }
  }

  async function retryUpdateCheck() {
    setUpdateError("");
    try {
      const result = await window.qaDesk?.updater?.check();
      if (!result?.ok) {
        setUpdateStatus("error");
        setUpdateError(result?.message || "Could not check for updates.");
      } else if (result?.status) {
        setUpdateStatus(result.status.status);
        setUpdateInfo(result.status.info || null);
        setUpdateReminderCount(result.status.reminderCount || 0);
      }
    } catch (error) {
      console.error("Could not check for updates:", error);
      setUpdateStatus("error");
      setUpdateError(error.message || "Could not check for updates.");
    }
  }

  useEffect(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) {
      setGlobalResults([]);
      setGlobalSearchLoading(false);
      return undefined;
    }

    let active = true;
    const timeout = setTimeout(async () => {
      setGlobalSearchLoading(true);
      const results = [];
      for (const item of visiblePages) {
        if ([item.label, item.id].filter(Boolean).some((value) => value.toLocaleLowerCase().includes(query))) {
          results.push({ type: "page", title: item.label || item.id, detail: "Open page", pageId: item.id });
        }
      }

      const [employeeResult, teamResult] = await Promise.allSettled([
        window.qaDesk.employees.list(),
        window.qaDesk.teams.list(),
      ]);

      if (employeeResult.status === "fulfilled" && employeeResult.value.ok) {
        for (const employee of employeeResult.value.employees) {
          if (![employee.fullName, employee.code3cx, employee.awfarCode, employee.email, employee.teamName]
            .some((value) => String(value || "").toLocaleLowerCase().includes(query))) continue;
          results.push({
            type: "employee",
            title: employee.fullName,
            detail: [employee.teamName, employee.code3cx && `3CX ${employee.code3cx}`, employee.awfarCode && `Awfar ${employee.awfarCode}`].filter(Boolean).join(" · "),
            pageId: "Employees",
          });
        }
      }

      if (teamResult.status === "fulfilled" && teamResult.value.ok) {
        for (const team of teamResult.value.teams) {
          if (![team.teamName, team.teamLeader?.name, team.teamLeader?.email, team.qualityOwnerName]
            .some((value) => String(value || "").toLocaleLowerCase().includes(query))) continue;
          results.push({ type: "team", title: team.teamName, detail: `${team.employeeCount} employees · Team`, pageId: "Teams" });
        }
      }

      for (const [pageId, details] of Object.entries(pageDetails)) {
        if (!allowedPages.includes(pageId) || !details.rows) continue;
        for (const row of details.rows) {
          if (!row.some((value) => String(value).toLocaleLowerCase().includes(query))) continue;
          const rowSlice = row.slice(1, 3);
          results.push({ type: "record", title: row[0], detail: `${pageId} · ${Array.isArray(rowSlice) ? rowSlice.join(" · ") : ""}`, pageId });
        }
      }

      if (active) {
        setGlobalResults(results.slice(0, 12));
        setGlobalSearchLoading(false);
      }
    }, 220);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [search, visiblePages, allowedPages]);

  const releaseNoteLines = getReleaseNoteLines(updateInfo?.releaseNotes);
  const updateNotificationProps = {
    status: updateStatus,
    info: updateInfo,
    progress: updateProgress,
    error: updateError,
    reminderCount: updateReminderCount,
    releaseNotes: releaseNoteLines,
    onInstall: () => void installDownloadedUpdate(),
    onRetry: () => void retryUpdateCheck(),
  };

  if (!user) return <>
    <WindowTitleBar />
    <LoginScreen notice={accessNotice} onLogin={(signedInUser) => { setAccessNotice(""); setUser(signedInUser); setPage("Dashboard"); }} onThemeAppearanceChange={previewLoginThemeAppearance} />
    <GlobalUpdateNotification {...updateNotificationProps} />
  </>;

  const currentPageLabel = allPages.find((item) => item.id === currentPage)?.label || currentPage;
  const heading = currentPage === "Dashboard" ? "Good morning" : currentPageLabel;
  const subheading = currentPage === "Dashboard" ? "Here's what's happening across your teams today." : currentPage === "Coaching" ? "Document coaching conversations and follow-up plans for your teams." : pageDetails[currentPage]?.subtitle || "Manage your workspace preferences.";
  const initials = (user.name || "").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
  const normalizedSidebarSearch = sidebarSearch.trim().toLocaleLowerCase();
  const navigationSections = [
    { label: "Overview", pages: ["Dashboard"] },
    { label: "People", pages: ["Teams", "Employees", "HR Report", "Team Leader"] },
    { label: "Operations", pages: ["Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking"] },
    { label: "Quality", pages: ["Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "Awfar Kanban", "Coaching", "Training"] },
    { label: "Insights", pages: ["Performance", "Reports", "Custom KPI"] },
    { label: "Tools", pages: ["AI Support", "Monitoring", "Database", "Support"] },
    { label: "Workspace", pages: ["Settings"] },
  ].map((section, index) => ({
    ...section,
    id: `navigation-section-${index}`,
    items: visiblePages
      .filter((item) => section.pages.includes(item.id))
      .sort((a, b) => section.pages.indexOf(a.id) - section.pages.indexOf(b.id))
      .filter((item) => !normalizedSidebarSearch
        || section.label.toLocaleLowerCase().includes(normalizedSidebarSearch)
        || [item.label, item.id].filter(Boolean).some((value) => value.toLocaleLowerCase().includes(normalizedSidebarSearch))),
  })).filter((section) => section.items.length > 0);

  function openGlobalResult(result) {
    if (!allowedPages.includes(result.pageId)) return;
    setPage(result.pageId);
    setSearch("");
    setGlobalSearchOpen(false);
    setMenuOpen(false);
  }

  function openAgentProfile(employee) {
    if (!allowedPages.includes("Red Zone Report")) return;
    setInitialProfileEmployee(employee);
  }

  function openEmployeeEvaluations(employee, month) {
    if (!allowedPages.includes("Quality Evaluation")) return;
    setInitialEvaluationTarget({ employeeId: String(employee.id), month });
    setPage("Quality Evaluation");
    setMenuOpen(false);
  }

  function viewEmployeeDetails(employee) {
    if (!allowedPages.includes("Employees")) return;
    setInitialEmployeeDetailsId(String(employee.id));
    setPage("Employees");
    setMenuOpen(false);
  }

  async function markNotificationRead(notification) {
    if (!notification?.read) {
      await window.qaDesk?.notifications?.markRead?.({ userId: user.id, notificationId: notification.id });
      setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read: true } : item));
      setUnreadNotifications((count) => Math.max(0, count - 1));
    }
  }

  async function markAllNotificationsRead() {
    await window.qaDesk?.notifications?.markRead?.({ userId: user.id });
    setNotifications((current) => current.map((item) => ({ ...item, read: true })));
    setUnreadNotifications(0);
  }

  async function testLiveNotification() {
    try {
      const result = await window.qaDesk?.notifications?.test?.();
      if (!result?.ok) {
        console.error("Notification test failed:", result?.message);
      }
    } catch (error) {
      console.error("Notification test failed:", error);
    }
  }

  async function deleteNotification(notificationId) {
    await window.qaDesk?.notifications?.delete?.({ userId: user.id, notificationId });
    setNotifications((current) => {
      const removed = current.find((item) => item.id === notificationId);
      if (removed && !removed.read) setUnreadNotifications((count) => Math.max(0, count - 1));
      return current.filter((item) => item.id !== notificationId);
    });
  }

  async function deleteAllNotifications() {
    if (!notifications.length || !window.confirm("Delete all notifications?")) return;
    try {
      const result = await window.qaDesk?.notifications?.deleteAll?.({ userId: user.id });
      if (!result?.ok) throw new Error(result?.message || "Notifications could not be deleted.");
      setNotifications([]);
      setUnreadNotifications(0);
    } catch (error) {
      console.error("Could not delete all notifications:", error);
    }
  }

  async function refreshCurrentPage() {
    setPageRefreshing(true);
    setPageRefreshError("");
    try {
      const result = await window.qaDesk?.pageCache?.refreshPage(currentPage);
      if (!result?.ok) throw new Error(result?.message || "Page cache could not be refreshed.");
      setPageRefreshKey((key) => key + 1);
    } catch (error) {
      console.error("Could not refresh current page data:", error);
      setPageRefreshError(error.message || "Could not refresh this page.");
    } finally {
      setPageRefreshing(false);
    }
  }

  function startSidebarResize(event) {
    if (sidebarCollapsed || window.innerWidth <= 820) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    sidebarResizeStart.current = {
      startX: event.clientX,
      startWidth: sidebarWidth,
      currentWidth: sidebarWidth,
    };
    setSidebarResizing(true);
  }

  function moveSidebarResize(event) {
    const resizeStart = sidebarResizeStart.current;
    if (!resizeStart) return;
    const width = clampSidebarWidth(resizeStart.startWidth + event.clientX - resizeStart.startX);
    resizeStart.currentWidth = width;
    appShellRef.current?.style.setProperty("--sidebar-width", `${width}px`);
  }

  function finishSidebarResize() {
    const resizeStart = sidebarResizeStart.current;
    if (!resizeStart) return;
    const width = resizeStart.currentWidth;
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
    setSidebarWidth(width);
    sidebarResizeStart.current = null;
    setSidebarResizing(false);
  }

  function handleSidebarResizeKeyDown(event) {
    let nextWidth = sidebarWidth;
    const step = event.shiftKey ? 24 : 8;
    if (event.key === "ArrowRight") nextWidth += step;
    else if (event.key === "ArrowLeft") nextWidth -= step;
    else if (event.key === "Home") nextWidth = SIDEBAR_MIN_WIDTH;
    else if (event.key === "End") nextWidth = SIDEBAR_MAX_WIDTH;
    else return;

    event.preventDefault();
    const width = clampSidebarWidth(nextWidth);
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(width));
    setSidebarWidth(width);
    appShellRef.current?.style.setProperty("--sidebar-width", `${width}px`);
  }

  return <div
    ref={appShellRef}
    className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${sidebarResizing ? "sidebar-resizing" : ""}`}
    data-theme={theme}
    style={sidebarCollapsed ? undefined : { "--sidebar-width": `${sidebarWidth}px` }}
  >
    <WindowTitleBar />
    <aside ref={sidebarRef} className={`sidebar ${menuOpen ? "open" : ""}`}>
      <div className="sidebar-brand">
        <BrandMark />
        <span className="sidebar-brand-copy"><span className="sidebar-brand-name">Northstar</span><small>BY DIAMOND ADS</small></span>
        <button className="sidebar-collapse-button" onClick={() => setSidebarCollapsed((collapsed) => !collapsed)} aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"} title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}>{sidebarCollapsed ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}</button>
        <button className="mobile-close" onClick={() => setMenuOpen(false)} aria-label="Close menu"><X size={18} /></button>
      </div>
      <div className="workspace-switcher">
        <img className="workspace-symbol" src={starLogo} alt="" aria-hidden="true" />
        <span className="workspace-name"><strong>Northstar Ops</strong><small>DIAMOND ADS workspace</small></span>
        <span className="workspace-status" title="Workspace active" aria-label="Workspace active" />
      </div>
      <div className={`sidebar-search ${sidebarCollapsed ? "is-collapsed" : ""}`}>
        <div className="sidebar-search-field">
          <Search size={16} aria-hidden="true" />
          <input
            ref={sidebarSearchInput}
            type="search"
            value={sidebarSearch}
            onChange={(event) => setSidebarSearch(event.target.value)}
            placeholder="Find a page..."
            aria-label="Search navigation pages"
          />
          {sidebarSearch && (
            <button type="button" onClick={() => setSidebarSearch("")} aria-label="Clear navigation search">
              <X size={14} />
            </button>
          )}
        </div>
        {sidebarCollapsed && (
          <button
            type="button"
            className="sidebar-search-expand"
            title="Search navigation"
            aria-label="Expand sidebar to search navigation"
            onClick={() => {
              setSidebarCollapsed(false);
              window.setTimeout(() => sidebarSearchInput.current?.focus(), 0);
            }}
          >
            <Search size={17} />
          </button>
        )}
      </div>
      <nav className="main-nav" aria-label="Main navigation">
        {navigationSections.map((section) => {
          const sectionCollapsed = !sidebarCollapsed
            && !normalizedSidebarSearch
            && collapsedNavSections[section.label] !== false;
          const hasActivePage = section.items.some((item) => currentPage === item.id);
          return <section className={`nav-section ${sectionCollapsed ? "is-collapsed" : ""}`} key={section.label}>
            <button
              type="button"
              className={`nav-section-toggle ${hasActivePage ? "has-active-page" : ""}`}
              aria-expanded={!sectionCollapsed}
              aria-controls={!sectionCollapsed ? section.id : undefined}
              title={sidebarCollapsed ? section.label : undefined}
              onClick={() => setCollapsedNavSections((current) => ({
                ...current,
                [section.label]: current[section.label] === undefined ? false : !current[section.label],
              }))}
            >
              <span className="nav-label">{section.label}</span>
              <span className="nav-section-count" aria-hidden="true">{section.items.length}</span>
              {hasActivePage && <span className="nav-section-active-dot" aria-hidden="true" />}
              <ChevronDown size={14} className="nav-section-chevron" aria-hidden="true" />
            </button>
            {!sectionCollapsed && <div className="nav-section-items" id={section.id}>
              {section.items.map(({ id, label, icon: Icon }, index) => (
                <button
                  className={`nav-item ${currentPage === id ? "active" : ""}`}
                  key={id}
                  title={sidebarCollapsed ? label || id : undefined}
                  aria-current={currentPage === id ? "page" : undefined}
                  style={{ "--nav-index": index }}
                  onPointerEnter={() => prefetchPage(id)}
                  onFocus={() => prefetchPage(id)}
                  onClick={() => {
                    setPage(id);
                    setSidebarSearch("");
                    setMenuOpen(false);
                  }}
                >
                  <span className="nav-icon-wrap"><Icon size={17} strokeWidth={1.9} /></span>
                  <span className="nav-item-label">{label || id}</span>
                  {id === "Alerts" && alertsCount > 0 && <i className="nav-count">{alertsCount}</i>}
                  {id === "حسم" && openSettlementsCount > 0 && <i className="nav-count">{openSettlementsCount}</i>}
                </button>
              ))}
            </div>}
          </section>;
        })}
        {normalizedSidebarSearch && navigationSections.length === 0 && (
          <div className="sidebar-search-empty">
            <Search size={16} />
            <span>No pages match “{sidebarSearch.trim()}”</span>
          </div>
        )}
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-account">
          <span className="avatar">{initials}</span>
          <span className="account-copy"><strong>{user.name || "User"}</strong><small>{user.role || "Member"}</small>{appVersion && <small className="version-tag">v{appVersion}</small>}</span>
          <button className="logout-button" title="Sign out" aria-label="Sign out" onClick={() => { void window.qaDesk.settings.logout(user.id); setThemeAppearance(normalizeThemeAppearance(user.themeAppearance)); setUser(null); }}><LogOut size={16} /><span className="logout-label">Sign out</span></button>
        </div>
      </div>
      {!sidebarCollapsed && <div
        className="sidebar-resize-handle"
        role="separator"
        aria-label="Resize sidebar"
        aria-orientation="vertical"
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        aria-valuenow={sidebarWidth}
        aria-valuetext={`${sidebarWidth}px`}
        tabIndex={0}
        onPointerDown={startSidebarResize}
        onPointerMove={moveSidebarResize}
        onPointerUp={finishSidebarResize}
        onPointerCancel={finishSidebarResize}
        onKeyDown={handleSidebarResizeKeyDown}
      />}
    </aside>
    {sidebarCollapsed && <button className="sidebar-toggle-float" onClick={() => setSidebarCollapsed(false)} aria-label="Expand sidebar" title="Expand sidebar"><PanelLeftOpen size={16} /></button>}
    {menuOpen && <button className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
    <GlobalUpdateNotification {...updateNotificationProps} />
    <main className="main-area">
      <header className="topbar">
        <button className="mobile-menu" onClick={() => setMenuOpen(true)} aria-label="Open menu"><Menu size={20} /></button>
        <div className="breadcrumb"><span>Workspace</span><span>/</span><strong>{currentPageLabel}</strong></div>
        <div className="topbar-actions">
          <div className="global-search-wrap" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setGlobalSearchOpen(false); }}>
            <label className="global-search">
              <Search size={16} />
              <input placeholder="Search anything..." value={search} onFocus={() => setGlobalSearchOpen(true)} onKeyDown={(event) => { if (event.key === "Escape") { setSearch(""); setGlobalSearchOpen(false); } if (event.key === "Enter" && globalResults[0]) openGlobalResult(globalResults[0]); }} onChange={(event) => { setSearch(event.target.value); setGlobalSearchOpen(true); }} />
              <kbd>⌘ K</kbd>
            </label>
            {globalSearchOpen && search.trim() && <div className="global-search-results" role="listbox" aria-label="Search results">
              {globalSearchLoading ? <div className="global-search-empty">Searching workspace...</div> : globalResults.length ? globalResults.map((result, index) => {
                const Icon = result.type === "page" ? (visiblePages.find((item) => item.id === result.pageId)?.icon || Search) : result.type === "team" || result.type === "employee" ? Users : Search;
                return <button type="button" className="global-search-result" role="option" key={`${result.type}-${result.pageId}-${result.title}-${index}`} onClick={() => openGlobalResult(result)}><span className={`global-result-icon ${result.type}`}><Icon size={15} /></span><span><strong>{result.title}</strong><small>{result.detail}</small></span><ArrowRight size={14} /></button>;
              }) : <div className="global-search-empty">No results found.</div>}
            </div>}
          </div>
          <div className={`notification-center ${notificationsOpen ? "is-open" : ""}`}>
            <button type="button" className="notification-center-button" aria-label="Notifications" aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}>
              <Bell size={18} />
              {unreadNotifications > 0 && <span>{unreadNotifications > 99 ? "99+" : unreadNotifications}</span>}
            </button>
            {notificationsOpen && <section className="notification-panel" role="dialog" aria-label="Notifications">
              <header>
                <div className="notification-heading"><strong>Notifications</strong><small>{unreadNotifications ? `${unreadNotifications} unread` : "All caught up"}</small></div>
                <div className="notification-header-actions">
                  <button type="button" onClick={() => void testLiveNotification()}>Test live</button>
                  {unreadNotifications > 0 && <button type="button" onClick={() => void markAllNotificationsRead()}><Check size={13} /> Mark all read</button>}
                  {notifications.length > 0 && <button type="button" className="notification-delete-all" onClick={() => void deleteAllNotifications()}>Delete all</button>}
                </div>
              </header>
              <div className="notification-list">
                {notifications.length ? notifications.map((notification) => (
                  <article className={!notification.read ? "is-unread" : ""} key={notification.id} onClick={() => void markNotificationRead(notification)}>
                    <button type="button" className="notification-open" onClick={(event) => {
                      event.stopPropagation();
                      void markNotificationRead(notification);
                      if (notification.page && allowedPages.includes(notification.page)) setPage(notification.page);
                      setNotificationsOpen(false);
                    }}>
                      <span className="notification-type"><Bell size={14} /></span>
                      <span><strong>{notification.title}</strong><small>{notification.message}</small><time>{notification.createdAt ? new Date(notification.createdAt).toLocaleString() : ""}</time></span>
                    </button>
                    <button type="button" className="notification-delete" aria-label="Delete notification" onClick={(event) => { event.stopPropagation(); void deleteNotification(notification.id); }}><X size={13} /></button>
                  </article>
                )) : <div className="notification-empty"><Bell size={20} /><span>No notifications yet</span></div>}
              </div>
            </section>}
          </div>
        </div>
      </header>
      <div className={`content-area ${currentPage === "Dashboard" ? "is-dashboard" : ""} ${currentPage === "AI Support" ? "is-ai-support" : ""}`}>
        {currentPage !== "Dashboard" && currentPage !== "حسم" && currentPage !== "AI Support" && (
          <div className="page-heading">
            <div>
              <div className="date-line"><span className="live-dot" /> WORKSPACE</div>
              <h1>{heading}</h1>
              <p>{subheading}</p>
            </div>
            <div className="page-heading-actions">
              {pageRefreshError && <small role="alert">{pageRefreshError}</small>}
              <button type="button" onClick={() => void refreshCurrentPage()} disabled={pageRefreshing}>
                <RefreshCw size={14} className={pageRefreshing ? "is-spinning" : ""} />
                {pageRefreshing ? "Refreshing..." : "Refresh data"}
              </button>
            </div>
          </div>
        )}
        <PageErrorBoundary key={currentPage}>
          <Suspense fallback={<PageLoading />}>
            <PageContent key={`${currentPage}-${pageRefreshKey}`} page={currentPage} user={user} can={can} onNavigate={setPage} onUserUpdate={(updatedUser) => setUser((current) => ({ ...current, ...updatedUser }))} theme={theme} onThemeChange={setTheme} themeAppearance={themeAppearance} onThemeAppearanceChange={setThemeAppearance} onAlertsCountUpdate={setAlertsCount} onOpenAgentProfile={allowedPages.includes("Red Zone Report") ? openAgentProfile : undefined} onOpenEmployeeEvaluations={allowedPages.includes("Quality Evaluation") ? openEmployeeEvaluations : undefined} onViewEmployeeDetails={allowedPages.includes("Employees") ? viewEmployeeDetails : undefined} initialProfileEmployee={initialProfileEmployee} onProfileClose={clearInitialProfileEmployee} initialEvaluationTarget={initialEvaluationTarget} onEvaluationTargetConsumed={clearInitialEvaluationTarget} initialEmployeeDetailsId={initialEmployeeDetailsId} onEmployeeDetailsConsumed={clearInitialEmployeeDetails} />
          </Suspense>
        </PageErrorBoundary>
      </div>
      <footer className="app-footer"><span>Northstar Operations <i /> Internal workspace</span><span>All systems operational <i className="footer-live" /></span></footer>
    </main>
    <FloatingCallSearch />
  </div>;
}

export default App;
