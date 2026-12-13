import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, BarChart3, CalendarDays, Check, CheckCircle2, CircleAlert, Clock3, CloudDownload, CloudUpload, Database, Download, FileSpreadsheet, Headphones,
  LockKeyhole, Mail, Moon, Pencil, Plus, RefreshCw, Search, Send, ShieldCheck, Sparkles, Sun, Trash2, Upload, UserRound, Users, UserX, X,
} from "lucide-react";
import TargetSettingsSection from "./TargetSettingsSection.jsx";
import { DEFAULT_THEME_APPEARANCE, normalizeThemeAppearance } from "./theme-appearance.js";
import "./settings-page.css";
import "./quality-holidays.css";

const accountPages = ["Dashboard", "Teams", "Employees", "HR Report", "Team Leader", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"];
const qualityDailyTaskFields = [
  ["listenCalls", "Listen to recorded calls"],
  ["evaluateCalls", "Evaluate recorded calls"],
  ["reviewChats", "Review chats"],
  ["evaluateChats", "Evaluate chats"],
  ["branchVisit", "Visit the branch"],
  ["odooValidation", "Odoo Validation"],
];
function normalizeQualityDailyTaskRequirements(value) {
  const requirements = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(qualityDailyTaskFields.map(([key]) => [key, requirements[key] !== false]));
}
const backOfficeRoleDefaults = { pages: ["حسم", "Response Time", "Settings", "Support"], canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false };
const rolePermissionDefaults = {
  HR: { pages: ["Dashboard", "Teams", "Employees", "HR Report", "Response Time", "Red Zone Report", "Settings", "Support", "AI Support"], canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  Admin: { pages: [...accountPages], canEditSales: true, canEvaluate: true, canViewQualityEvaluation: true, canEditTalkingTime: true, canEditCalls: true, canManageEmployees: true, canManageTeams: true, canManageQualityForms: true, canImportTalkingTime: true, canImportSales: true, canSendEmails: true, canViewRedZoneQuality: true, canEditRedZoneQuality: true, canViewRedZoneLeader: true, canEditRedZoneLeader: true },
  Quality: { pages: ["Dashboard", "Alerts", "Red Zone Report", "Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "Response Time", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"], canEditSales: true, canEvaluate: true, canViewQualityEvaluation: true, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: true, canViewRedZoneQuality: true, canEditRedZoneQuality: true, canViewRedZoneLeader: false, canEditRedZoneLeader: false, qualityBranchVisitWeekdays: [], qualityDailyTaskRequirements: normalizeQualityDailyTaskRequirements() },
  "Team Leader": { pages: ["Dashboard", "Teams", "Employees", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Awfar Kanban", "حسم", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"], canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: true, canEditCalls: true, canManageEmployees: true, canManageTeams: true, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: true, canEditRedZoneLeader: true },
  Manager: { pages: ["Dashboard", "Teams", "Employees", "Team Leader", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation", "Quality Tracking", "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"], canEditSales: false, canEvaluate: false, canViewQualityEvaluation: true, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  "Back Office": backOfficeRoleDefaults,
  "Back Office Manager": backOfficeRoleDefaults,
};
const blankAccount = () => ({ id: "", name: "", username: "", email: "", role: "Quality", permissions: { ...rolePermissionDefaults.Quality, canManageTargets: false, canManageTeamKpiTargets: false }, password: "" });
const blankTransfer = () => ({ kind: "team", sourceTeamId: "", employeeId: "", toQualityId: "", targetTeamId: "" });
const permissionLabels = [
  ["canEditSales", "Edit monthly sales", "Change and import employee sales figures."],
  ["canEvaluate", "Allow call evaluations", "Start, submit, and edit quality evaluations."],
  ["canViewQualityEvaluation", "View quality evaluations", "View completed evaluations and forms without editing."],
  ["canEditTalkingTime", "Edit talking time", "Add or update daily talking-time entries."],
  ["canEditCalls", "Edit call counts", "Add call counts, leave, or system-outage entries."],
  ["canManageEmployees", "Manage employees", "Create, edit, archive, and remove employees."],
  ["canManageTeams", "Manage teams", "Create, edit, or remove team details."],
  ["canManageTargets", "Manage target settings", "Edit team and employee targets. This permission is independent of managing basic team or employee details."],
  ["canManageTeamKpiTargets", "Manage Team KPI targets", "Edit both Agent and Senior KPI targets in team target settings."],
  ["canImportTalkingTime", "Upload talking time", "Import 3CX or Afwar time for any active employee. This does not control call evaluation access or API credentials."],
  ["canImportSales", "Upload sales sheets", "Import monthly sales for all active employees."],
  ["canSendEmails", "Send emails", "Send dashboard reports and quality evaluation emails."],
  ["canViewRedZoneQuality", "Read Quality section", "View Quality comments and recommendations in Agent Profile."],
  ["canEditRedZoneQuality", "Write Quality section", "Add or edit Quality comments and recommendations in Agent Profile."],
  ["canViewRedZoneLeader", "Read Team Leader section", "View Team Leader comments and recommendations in Agent Profile."],
  ["canEditRedZoneLeader", "Write Team Leader section", "Add or edit Team Leader comments and recommendations in Agent Profile."],
];

function formatDate(value) {
  if (!value) return "Never signed in";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Never signed in" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function initials(value) {
  return String(value || "User").split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();
}

function accountStatus(account) {
  if (account.isLocked) return "locked";
  if (!account.isActive) return "frozen";
  return account.online ? "online" : "offline";
}

function currentMonth() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function localDateValue(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function cairoDateValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function previousCairoDate(date = new Date()) {
  const previous = new Date(`${cairoDateValue(date)}T12:00:00.000Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

function AccountEditor({ account, onClose, onSave, saving, error, availableTeams }) {
  const accountPermissions = account?.permissions || rolePermissionDefaults[account?.role];
  const [holidayDate, setHolidayDate] = useState("");
  const [draft, setDraft] = useState(() => account
    ? {
      ...account,
      permissions: {
        ...accountPermissions,
        canManageTeamKpiTargets: typeof account.permissions?.canManageTeamKpiTargets === "boolean"
          ? account.permissions.canManageTeamKpiTargets
          : typeof account.permissions?.canManageAgentTargets === "boolean"
            ? account.permissions.canManageAgentTargets
            : account.permissions?.canManageTargets === true,
        pages: [...new Set([
          ...(accountPermissions?.pages || rolePermissionDefaults[account.role]?.pages || []),
          ...(account.role === "Quality" && accountPermissions?.qualityDailyTasksPageConfigured !== true ? ["Quality Daily Tasks"] : []),
          ...(account.role === "Quality" && accountPermissions?.chatEvaluationPageConfigured !== true ? ["Chat Evaluation"] : []),
          "Support",
        ])],
        qualityDailyTaskRequirements: normalizeQualityDailyTaskRequirements(accountPermissions?.qualityDailyTaskRequirements),
      },
      password: "",
      teamIds: account.teamIds || [],
    }
    : blankAccount());
  function change(key, value) { setDraft((current) => ({ ...current, [key]: value })); }
  const savedPermissions = account?.permissions
    ? {
      ...account.permissions,
      qualityDailyTaskRequirements: normalizeQualityDailyTaskRequirements(account.permissions.qualityDailyTaskRequirements),
    }
    : rolePermissionDefaults[account?.role || draft.role];
  const hasChanges = Boolean(account && (
    ["name", "username", "email", "role"].some((key) => draft[key] !== (account[key] || ""))
    || draft.password.length > 0
    || JSON.stringify(draft.permissions) !== JSON.stringify(savedPermissions)
    || JSON.stringify(draft.teamIds || []) !== JSON.stringify(account.teamIds || [])
  ));

  function closeEditor() {
    if (saving) return;
    const createIsComplete = draft.name.trim() && draft.username.trim() && draft.password.length >= 8;
    if (hasChanges || (!account && createIsComplete)) onSave(draft);
    else onClose();
  }

  function togglePage(page) {
    const selected = draft.permissions.pages.includes(page);
    change("permissions", {
      ...draft.permissions,
      pages: selected ? draft.permissions.pages.filter((item) => item !== page) : [...draft.permissions.pages, page],
      ...(page === "Quality Daily Tasks" ? { qualityDailyTasksPageConfigured: true } : {}),
      ...(page === "Chat Evaluation" ? { chatEvaluationPageConfigured: true } : {}),
    });
  }

  function toggleTeam(teamId) {
    const selected = (draft.teamIds || []).includes(teamId);
    change("teamIds", selected ? (draft.teamIds || []).filter((id) => id !== teamId) : [...(draft.teamIds || []), teamId]);
  }

  function toggleQualityDayOff(day) {
    const daysOff = draft.permissions.qualityWeeklyDaysOff || [];
    change("permissions", {
      ...draft.permissions,
      qualityWeeklyDaysOff: daysOff.includes(day)
        ? daysOff.filter((item) => item !== day)
        : [...daysOff, day].sort((a, b) => a - b),
    });
  }

  function toggleBranchVisitWeekday(day) {
    const visitDays = draft.permissions.qualityBranchVisitWeekdays || [];
    change("permissions", {
      ...draft.permissions,
      qualityBranchVisitWeekdays: visitDays.includes(day)
        ? visitDays.filter((item) => item !== day)
        : [...visitDays, day].sort((a, b) => a - b),
    });
  }

  function toggleQualityDailyTask(key, required) {
    change("permissions", {
      ...draft.permissions,
      qualityDailyTaskRequirements: {
        ...normalizeQualityDailyTaskRequirements(draft.permissions.qualityDailyTaskRequirements),
        [key]: required,
      },
    });
  }

  function addQualityHoliday() {
    if (!holidayDate) return;
    const holidays = draft.permissions.qualityHolidayDates || [];
    if (!holidays.includes(holidayDate)) {
      change("permissions", {
        ...draft.permissions,
        qualityHolidayDates: [...holidays, holidayDate].sort(),
      });
    }
    setHolidayDate("");
  }

  return <div className="settings-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor(); }}>
    <form className="settings-dialog" onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
      <header><div><span className="settings-eyebrow">ACCOUNT ACCESS</span><h3>{account ? "Edit account" : "Create account"}</h3><p>Set up the account details and choose exactly what this user can access.</p></div><button type="button" className="settings-icon-button" onClick={closeEditor} aria-label="Save and close" title="Save and close" disabled={saving}><X size={17} /></button></header>
      {error && <p className="settings-inline-error" role="alert"><CircleAlert size={15} />{error}</p>}
      <section className="settings-account-fields">
        <header className="settings-account-section-heading"><span className="settings-account-section-icon"><UserRound size={17} /></span><div><strong>Account details</strong><small>Basic profile and sign-in information.</small></div></header>
        <label className="settings-field"><span>Display name</span><input autoFocus value={draft.name} onChange={(event) => change("name", event.target.value)} maxLength={120} required /></label>
        <div className="settings-field-grid"><label className="settings-field"><span>Username</span><input autoComplete="off" value={draft.username} onChange={(event) => change("username", event.target.value)} minLength={3} maxLength={40} required /></label><label className="settings-field"><span>Role</span><select value={draft.role} onChange={(event) => { const role = event.target.value; change("role", role); change("permissions", { ...rolePermissionDefaults[role], canManageTargets: role === "Admin", canManageTeamKpiTargets: role === "Admin" }); if (role !== "Team Leader") change("teamIds", []); }}><option>HR</option><option>Quality</option><option>Team Leader</option><option>Manager</option><option>Back Office</option><option>Back Office Manager</option><option>Admin</option></select></label></div>
        <div className="settings-field-grid"><label className="settings-field"><span>Email address <small>Optional</small></span><input type="email" value={draft.email} onChange={(event) => change("email", event.target.value)} maxLength={254} /></label><label className="settings-field"><span>Password {account && <small>Leave blank to keep it unchanged</small>}</span><input type="password" autoComplete="new-password" value={draft.password} onChange={(event) => change("password", event.target.value)} minLength={8} required={!account} /></label></div>
      </section>
      {draft.role === "Team Leader" && <section className="settings-permission-group"><header><strong>Assigned teams</strong><small>Select the teams this Team Leader can manage.</small></header><div className="settings-permission-grid">{availableTeams.map((team) => <label className="settings-permission-toggle" key={team.id}><input type="checkbox" checked={(draft.teamIds || []).includes(team.id)} onChange={() => toggleTeam(team.id)} /><span>{team.name || team.teamName || "Unnamed team"}</span></label>)}</div></section>}
      {draft.role === "Quality" && <section className="settings-permission-group"><header><strong>Required daily tasks</strong><small>Uncheck any task this Quality account is not required to complete. Unchecked tasks will be hidden from their Daily Quality Tasks page.</small></header><div className="settings-permission-grid">{qualityDailyTaskFields.map(([key, label]) => <label className="settings-permission-toggle" key={key}><input type="checkbox" checked={normalizeQualityDailyTaskRequirements(draft.permissions.qualityDailyTaskRequirements)[key]} onChange={(event) => toggleQualityDailyTask(key, event.target.checked)} /><span>{label}</span></label>)}</div></section>}
      {draft.role === "Quality" && <section className="settings-permission-group"><header><strong>Quality daily task days off</strong><small>Choose recurring weekly days off and add one-time holiday dates. Daily tasks will be unavailable on these days.</small></header><div className="settings-permission-grid">{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, day) => <label className="settings-permission-toggle" key={label}><input type="checkbox" checked={(draft.permissions.qualityWeeklyDaysOff || []).includes(day)} onChange={() => toggleQualityDayOff(day)} /><span>{label}</span></label>)}</div><div className="qdt-holiday-form"><label className="settings-field"><span>One-time holiday</span><input type="date" value={holidayDate} onChange={(event) => setHolidayDate(event.target.value)} /></label><button className="settings-primary-button" type="button" onClick={addQualityHoliday} disabled={!holidayDate}>Add date</button></div>{(draft.permissions.qualityHolidayDates || []).length > 0 && <ul className="qdt-holiday-list">{draft.permissions.qualityHolidayDates.map((date) => <li key={date}><time dateTime={date}>{date}</time><button type="button" className="settings-secondary-button" onClick={() => change("permissions", { ...draft.permissions, qualityHolidayDates: draft.permissions.qualityHolidayDates.filter((item) => item !== date) })}>Remove</button></li>)}</ul>}</section>}
      {draft.role === "Quality" && <section className="settings-permission-group"><header><strong>Branch visit schedule</strong><small>Choose the recurring weekdays when this Quality account must visit a branch.</small></header><div className="settings-permission-grid">{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((label, day) => <label className="settings-permission-toggle" key={label}><input type="checkbox" checked={(draft.permissions.qualityBranchVisitWeekdays || []).includes(day)} onChange={() => toggleBranchVisitWeekday(day)} /><span>{label}</span></label>)}</div></section>}
      {draft.role !== "Admin" && <div className="settings-permission-groups">
        <section className="settings-permission-group"><header><strong>Visible pages</strong><small>Quality Daily Tasks and Chat Evaluation are enabled by default for Quality accounts and can be assigned to any role. Support is available to every account. Settlements is required for Quality, Manager, Team Leader, and Back Office accounts.</small></header><div className="settings-permission-grid">{accountPages.map((page) => { const required = page === "Support" || (page === "حسم" && ["Quality", "Team Leader", "Manager", "Back Office", "Back Office Manager"].includes(draft.role)); return <label className="settings-permission-toggle" key={page}><input type="checkbox" checked={required || draft.permissions.pages.includes(page)} disabled={required} onChange={() => togglePage(page)} /><span>{page === "Red Zone Report" ? "Agent Profile" : page === "حسم" ? "Settlements" : page}</span></label>; })}</div></section>
        <section className="settings-permission-group"><header><strong>Actions and permissions</strong><small>Control which records and workspace resources this account can change.</small></header><div className="settings-permission-actions">{permissionLabels.filter(([key]) => !["Back Office", "Back Office Manager"].includes(draft.role) || key === "canManageTeamKpiTargets").map(([key, label, description]) => <label className="settings-permission-action" key={key}><input type="checkbox" checked={Boolean(draft.permissions[key])} onChange={(event) => change("permissions", { ...draft.permissions, [key]: event.target.checked })} /><span><strong>{label}</strong><small>{description}</small></span></label>)}</div></section>
      </div>}
      {draft.role === "Admin" && <p className="settings-admin-note"><ShieldCheck size={15} />Admin accounts always retain full page and action access.</p>}
      <footer><button className="settings-secondary-button" type="button" onClick={closeEditor} disabled={saving}>{account ? "Save and close" : "Close"}</button><button className="settings-primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : account ? "Save account" : "Create account"}</button></footer>
    </form>
  </div>;
}

function SettingsPage({ user, onUserUpdate, theme, onThemeChange, themeAppearance, onThemeAppearanceChange }) {
  const isAdmin = user.role === "Admin";
  const isBackOfficeRole = ["Back Office", "Back Office Manager"].includes(user.role);
  const canManageTargets = isAdmin || user.permissions?.canManageTargets === true;
  const canManageTeamKpiTargets = isAdmin
    || user.permissions?.canManageTeamKpiTargets === true
    || (typeof user.permissions?.canManageTeamKpiTargets !== "boolean"
      && (user.permissions?.canManageAgentTargets === true
        || (typeof user.permissions?.canManageAgentTargets !== "boolean" && user.permissions?.canManageTargets === true)));
  const canOpenTargetSettings = canManageTargets || canManageTeamKpiTargets;
  const canImportTalkingTime = isAdmin || user.permissions?.canImportTalkingTime === true;
  const canImportSales = isAdmin || user.permissions?.canImportSales === true;
  const canConfigureCallCredentials = isAdmin
    || user.permissions?.canEvaluate === true
    || user.permissions?.canViewQualityEvaluation === true
    || canImportTalkingTime;
  const [section, setSection] = useState("profile");
  const [profile, setProfile] = useState({ name: user.name || "", username: user.username || "", email: user.email || "", currentPassword: "", newPassword: "" });
  const [appearanceDraft, setAppearanceDraft] = useState(() => normalizeThemeAppearance(themeAppearance));
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [accountSearch, setAccountSearch] = useState("");
  const [accountRoleFilter, setAccountRoleFilter] = useState("all");
  const [accountStatusFilter, setAccountStatusFilter] = useState("all");
  const [teams, setTeams] = useState([]);
  const [receivingTeams, setReceivingTeams] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [qualityAccounts, setQualityAccounts] = useState([]);
  const [requests, setRequests] = useState([]);
  const [maintenance, setMaintenance] = useState(false);
  const [maintenanceReason, setMaintenanceReason] = useState("");
  const [maintenanceDialogOpen, setMaintenanceDialogOpen] = useState(false);
  const [maintenanceReasonDraft, setMaintenanceReasonDraft] = useState("");
  const [qualityReportRecipients, setQualityReportRecipients] = useState([]);
  const [qualityReportRecipientDraft, setQualityReportRecipientDraft] = useState("");
  const qualityReportRecipientsDirty = useRef(false);
  const [qualityReportDate, setQualityReportDate] = useState(() => previousCairoDate());
  const [qualityReportSending, setQualityReportSending] = useState(false);
  const [transfer, setTransfer] = useState(blankTransfer);
  const [editingAccount, setEditingAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [threecxConfig, setThreecxConfig] = useState({ configured: false, username: "", groupNumber: "GRP0000" });
  const [aiSupportConfig, setAiSupportConfig] = useState({ configured: false, groqConfigured: false, encryptionConfigured: false });
  const [aiSupportKey, setAiSupportKey] = useState("");
  const [groqApiKey, setGroqApiKey] = useState("");
  const [threecxImportConfig, setThreecxImportConfig] = useState({ configured: false });
  const [threecxCredentials, setThreecxCredentials] = useState({ username: "", password: "", groupNumber: "GRP0000" });
  const [threecxMode, setThreecxMode] = useState("date");
  const [threecxDate, setThreecxDate] = useState(localDateValue());
  const [threecxMonth, setThreecxMonth] = useState(currentMonth());
  const [afwarConfig, setAfwarConfig] = useState({ configured: false, extension: "" });
  const [afwarImportConfig, setAfwarImportConfig] = useState({ configured: false });
  const [afwarCredentials, setAfwarCredentials] = useState({ extension: "", password: "" });
  const [afwarMode, setAfwarMode] = useState("date");
  const [afwarDate, setAfwarDate] = useState(localDateValue());
  const [afwarMonth, setAfwarMonth] = useState(currentMonth());
  const [salesMonth, setSalesMonth] = useState(currentMonth());
  const [importBusy, setImportBusy] = useState(false);
  const salesFileRef = useRef(null);
  const [updateStatus, setUpdateStatus] = useState(null);
  const [updateProgress, setUpdateProgress] = useState(0);
  const [updateReminderCount, setUpdateReminderCount] = useState(0);
  const [currentVersion, setCurrentVersion] = useState("");
  const [updateInfo, setUpdateInfo] = useState(null);

  useEffect(() => {
    setProfile({ name: user.name || "", username: user.username || "", email: user.email || "", currentPassword: "", newPassword: "" });
    // Get current app version
    window.qaDesk.updater.getVersion().then((result) => {
      if (result.ok) {
        setCurrentVersion(result.version);
      }
    });
  }, [user.id, user.name, user.username, user.email]);

  useEffect(() => {
    const listener = (data) => {
      console.log("Update status received:", data);
      setUpdateStatus(data.status);
      if (data.info) {
        setUpdateInfo(data.info);
      }
      if (data.progress) {
        setUpdateProgress(Math.round(data.progress.percent || 0));
      }
      if (Number.isInteger(data.reminderCount)) {
        setUpdateReminderCount(data.reminderCount);
      }
      if (data.status === "error" && data.error) {
        setError(data.error);
      }
    };
    const unsubscribe = window.qaDesk.updater.onUpdateStatus(listener);
    return () => unsubscribe();
  }, []);

  // Auto-check for updates when entering the updates section
  useEffect(() => {
    if (section === "updates") {
      setUpdateStatus(null);
      setError("");
      setTimeout(() => {
        void checkForUpdates();
      }, 100);
    }
  }, [section]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [optionsResult, requestsResult, accountsResult, maintenanceResult, qualityReportRecipientsResult, threecxResult, afwarResult, threecxImportResult, afwarImportResult, aiSupportResult] = await Promise.all([
        window.qaDesk.settings.transferOptions(user.id),
        window.qaDesk.settings.transfersList(user.id),
        isAdmin ? window.qaDesk.settings.accountsList(user.id) : Promise.resolve(null),
        isAdmin ? window.qaDesk.settings.maintenanceGet(user.id) : Promise.resolve(null),
        isAdmin ? window.qaDesk.settings.qualityDailyReportRecipientsGet(user.id) : Promise.resolve(null),
        canConfigureCallCredentials ? window.qaDesk.settings.callCredentialsGet("3cx") : Promise.resolve(null),
        canConfigureCallCredentials ? window.qaDesk.settings.callCredentialsGet("afwar") : Promise.resolve(null),
        canImportTalkingTime ? window.qaDesk.settings.threecxConfigGet(user.id) : Promise.resolve(null),
        canImportTalkingTime ? window.qaDesk.settings.afwarConfigGet(user.id) : Promise.resolve(null),
        isAdmin ? window.qaDesk.settings.aiSupportKeyGet(user.id) : Promise.resolve(null),
      ]);
      if (!optionsResult.ok) throw new Error(optionsResult.message);
      if (!requestsResult.ok) throw new Error(requestsResult.message);
      setTeams(optionsResult.teams);
      setReceivingTeams(optionsResult.receivingTeams);
      setEmployees(optionsResult.employees);
      setQualityAccounts(optionsResult.qualityAccounts);
      setRequests(requestsResult.requests);
      if (isAdmin && accountsResult?.ok) setAccounts(accountsResult.accounts);
      if (isAdmin && maintenanceResult?.ok) {
        setMaintenance(maintenanceResult.enabled);
        setMaintenanceReason(maintenanceResult.reason || "");
      }
      if (isAdmin && qualityReportRecipientsResult?.ok && !qualityReportRecipientsDirty.current) {
        setQualityReportRecipients(qualityReportRecipientsResult.recipients);
      }
      if (threecxResult?.ok) {
        setThreecxConfig({ configured: threecxResult.configured, username: threecxResult.username, groupNumber: threecxResult.groupNumber });
        if (canConfigureCallCredentials) setThreecxCredentials((current) => ({ ...current, username: threecxResult.username, groupNumber: threecxResult.groupNumber }));
      }
      if (afwarResult?.ok) {
        setAfwarConfig({ configured: afwarResult.configured, extension: afwarResult.extension });
        if (canConfigureCallCredentials) setAfwarCredentials((current) => ({ ...current, extension: afwarResult.extension }));
      }
      if (threecxImportResult?.ok) setThreecxImportConfig({ configured: threecxImportResult.configured });
      if (afwarImportResult?.ok) setAfwarImportConfig({ configured: afwarImportResult.configured });
      if (aiSupportResult?.ok) {
        setAiSupportConfig({
          configured: aiSupportResult.configured,
          groqConfigured: aiSupportResult.groqConfigured,
          encryptionConfigured: aiSupportResult.encryptionConfigured,
        });
        if (aiSupportResult.legacyKeysMigrated) {
          setNotice("Your previously saved AI key was securely migrated and is now shared with authorized workspace users.");
        }
      }
      if (isAdmin && accountsResult && !accountsResult.ok) throw new Error(accountsResult.message);
      if (isAdmin && maintenanceResult && !maintenanceResult.ok) throw new Error(maintenanceResult.message);
      if (qualityReportRecipientsResult && !qualityReportRecipientsResult.ok) throw new Error(qualityReportRecipientsResult.message);
      if (threecxResult && !threecxResult.ok) throw new Error(threecxResult.message);
      if (afwarResult && !afwarResult.ok) throw new Error(afwarResult.message);
      if (threecxImportResult && !threecxImportResult.ok) throw new Error(threecxImportResult.message);
      if (afwarImportResult && !afwarImportResult.ok) throw new Error(afwarImportResult.message);
      if (aiSupportResult && !aiSupportResult.ok) throw new Error(aiSupportResult.message);
    } catch (caught) {
      setError(caught.message || "Settings could not be loaded. Check the database connection.");
    } finally {
      setLoading(false);
    }
  }, [canConfigureCallCredentials, canImportTalkingTime, isAdmin, user.id]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const tabs = [
    { id: "profile", label: "My profile", description: "Manage your personal information, password, and workspace appearance.", icon: UserRound },
    ...(!isBackOfficeRole ? [
      ...(isAdmin ? [{ id: "accounts", label: "Accounts", description: "Manage workspace users, access, and account permissions.", icon: Users }] : []),
      ...(isAdmin ? [{ id: "database-backup", label: "Database backup", description: "Create a secure operational copy of workspace records.", icon: Database }] : []),
      { id: "uploads", label: "API data uploads", description: "Configure integrations and import operational data.", icon: CloudUpload },
      { id: "transfers", label: "Quality transfers", description: "Transfer team ownership or employees between Quality accounts.", icon: RefreshCw, count: requests.filter((request) => request.status === "pending" && request.toQualityId === user.id).length },
      ...(isAdmin ? [{ id: "ai-support", label: "AI Support", description: "Configure AI providers used by the support workspace.", icon: Sparkles }] : []),
      ...(isAdmin ? [{ id: "status", label: "Account status", description: "Review account availability and recent activity.", icon: Activity }] : []),
      ...(isAdmin ? [{ id: "quality-report", label: "Daily Quality report", description: "Manage recipients for the scheduled Quality activity email.", icon: Mail }] : []),
      { id: "updates", label: "App updates", description: "Check for the latest Northstar improvements.", icon: CloudDownload },
    ] : []),
    ...(canOpenTargetSettings ? [{ id: "targets", label: "Target settings", description: "Manage performance targets for teams and employees.", icon: BarChart3 }] : []),
  ];
  const activeTab = tabs.find((tab) => tab.id === section) || tabs[0];
  const tabGroups = [
    { label: "Account", ids: ["profile"] },
    { label: "People & access", ids: ["accounts", "targets", "status", "transfers"] },
    { label: "Data & integrations", ids: ["database-backup", "uploads", "ai-support"] },
    { label: "System", ids: ["quality-report", "updates"] },
  ].map((group) => ({ ...group, tabs: tabs.filter((tab) => group.ids.includes(tab.id)) })).filter((group) => group.tabs.length);
  const selectedTeam = teams.find((team) => team.id === transfer.sourceTeamId);
  const destinationTeams = receivingTeams.filter((team) => team.qualityOwnerId === transfer.toQualityId && team.id !== transfer.sourceTeamId);
  const sourceEmployees = employees.filter((employee) => employee.teamId === transfer.sourceTeamId);
  const pendingRequests = requests.filter((request) => request.status === "pending");
  const onlineCount = accounts.filter((account) => account.online && account.isActive).length;
  const offlineCount = accounts.filter((account) => !account.online && account.isActive).length;
  const frozenCount = accounts.filter((account) => !account.isActive).length;
  const filteredAccounts = useMemo(() => {
    const query = accountSearch.trim().toLocaleLowerCase();
    return accounts.filter((account) => {
      if (accountRoleFilter !== "all" && account.role !== accountRoleFilter) return false;
      if (accountStatusFilter !== "all" && accountStatus(account) !== accountStatusFilter) return false;
      if (!query) return true;
      return [account.name, account.username, account.email]
        .some((value) => String(value || "").toLocaleLowerCase().includes(query));
    });
  }, [accounts, accountSearch, accountRoleFilter, accountStatusFilter]);

  async function save3cxConfig(event) {
    event.preventDefault();
    setImportBusy(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.callCredentialsSave({ system: "3cx", ...threecxCredentials });
      if (!result.ok) { setError(result.message); return; }
      setThreecxConfig({ configured: true, username: result.username, groupNumber: result.groupNumber });
      if (isAdmin) setThreecxImportConfig({ configured: true });
      setThreecxCredentials((current) => ({ ...current, password: "", username: result.username, groupNumber: result.groupNumber }));
      setNotice("Your 3CX credentials were encrypted and saved for your account.");
    } catch {
      setError("3CX credentials could not be saved securely.");
    } finally { setImportBusy(false); }
  }

  async function saveAiSupportKey(event) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.aiSupportKeySave({ actorId: user.id, apiKey: aiSupportKey });
      if (!result.ok) { setError(result.message); return; }
      setAiSupportConfig((current) => ({
        ...current,
        configured: result.configured,
        groqConfigured: result.groqConfigured,
        encryptionConfigured: result.encryptionConfigured,
      }));
      setAiSupportKey("");
      setNotice("Gemini is configured for the workspace. The encrypted key is shared with authorized users.");
    } catch {
      setError("Gemini API key could not be saved securely.");
    } finally { setSaving(false); }
  }

  async function saveGroqApiKey(event) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.aiSupportGroqKeySave({ actorId: user.id, apiKey: groqApiKey });
      if (!result.ok) { setError(result.message); return; }
      setAiSupportConfig((current) => ({
        ...current,
        configured: result.configured,
        groqConfigured: result.groqConfigured,
        encryptionConfigured: result.encryptionConfigured,
      }));
      setGroqApiKey("");
      setNotice("Groq is configured for the workspace. Authorized users will use the shared key.");
    } catch {
      setError("Groq API key could not be saved securely.");
    } finally { setSaving(false); }
  }

  function addQualityReportRecipient() {
    const email = qualityReportRecipientDraft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      setError("Enter a valid email address.");
      return;
    }
    if (qualityReportRecipients.includes(email)) {
      setError("This email address is already on the recipient list.");
      return;
    }
    if (qualityReportRecipients.length >= 50) {
      setError("The recipient list cannot contain more than 50 email addresses.");
      return;
    }
    qualityReportRecipientsDirty.current = true;
    setQualityReportRecipients((current) => [...current, email]);
    setQualityReportRecipientDraft("");
    setError("");
    setNotice("");
  }

  async function saveQualityReportRecipients(event) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.qualityDailyReportRecipientsSave({
        actorId: user.id,
        recipients: qualityReportRecipients,
      });
      if (!result.ok) { setError(result.message); return; }
      qualityReportRecipientsDirty.current = false;
      setQualityReportRecipients(result.recipients);
      setNotice(result.recipients.length
        ? "Daily Quality report recipients were saved."
        : "The recipient list is empty; scheduled report delivery is paused.");
    } catch (caught) {
      setError(caught.message || "Daily Quality report recipients could not be saved.");
    } finally { setSaving(false); }
  }

  async function sendQualityReportNow() {
    setError(""); setNotice("");
    if (!qualityReportDate) {
      setError("Choose the report date.");
      return;
    }
    if (!qualityReportRecipients.length) {
      setError("Add and save at least one recipient before sending a report.");
      return;
    }
    if (qualityReportRecipientsDirty.current) {
      setError("Save your recipient changes before sending the report.");
      return;
    }
    setQualityReportSending(true);
    try {
      const result = await window.qaDesk.settings.qualityDailyReportSend({
        actorId: user.id,
        date: qualityReportDate,
        requestId: window.crypto.randomUUID(),
      });
      if (!result.ok) { setError(result.message); return; }
      setNotice(result.skipped
        ? result.message
        : `Daily Quality report for ${result.date} was sent to ${result.recipientCount} recipient${result.recipientCount === 1 ? "" : "s"}.`);
    } catch (caught) {
      setError(caught.message || "The Daily Quality report could not be sent.");
    } finally { setQualityReportSending(false); }
  }

  async function clearGroqApiKey() {
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.aiSupportGroqKeyClear(user.id);
      if (!result.ok) { setError(result.message); return; }
      setAiSupportConfig((current) => ({
        ...current,
        configured: result.configured,
        groqConfigured: result.groqConfigured,
        encryptionConfigured: result.encryptionConfigured,
      }));
      setNotice("The Groq key was removed. AI Support will use Gemini if its key is configured.");
    } catch {
      setError("Groq API key could not be removed.");
    } finally { setSaving(false); }
  }

  async function clearGeminiApiKey() {
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.aiSupportGeminiKeyClear(user.id);
      if (!result.ok) { setError(result.message); return; }
      setAiSupportConfig((current) => ({
        ...current,
        configured: result.configured,
        groqConfigured: result.groqConfigured,
        encryptionConfigured: result.encryptionConfigured,
      }));
      setNotice("The Gemini key was removed from the workspace.");
    } catch {
      setError("Gemini API key could not be removed.");
    } finally { setSaving(false); }
  }

  async function import3cxTalkingTime(event) {
    event.preventDefault();
    setImportBusy(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.threecxImportTalkingTime(threecxMode === "date"
        ? { mode: "date", date: threecxDate }
        : { mode: "month", month: threecxMonth });
      if (!result.ok) { setError(result.message); return; }
      setNotice(result.processedDays
        ? `3CX import completed for ${result.processedDays} day(s): ${result.importedEmployees} employee-day entries added; ${result.unmatchedExtensions} extensions did not match an active employee.`
        : result.message);
    } catch (caught) {
      console.error("Could not import 3CX talking time:", caught);
      setError(caught.message || "3CX talking time could not be imported. Check the API connection and try again.");
    } finally { setImportBusy(false); }
  }

  async function saveAfwarConfig(event) {
    event.preventDefault();
    setImportBusy(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.callCredentialsSave({ system: "afwar", ...afwarCredentials });
      if (!result.ok) { setError(result.message); return; }
      setAfwarConfig({ configured: true, extension: result.extension });
      if (isAdmin) setAfwarImportConfig({ configured: true });
      setAfwarCredentials((current) => ({ ...current, password: "", extension: result.extension }));
      setNotice("Your Awfar credentials were encrypted and saved for your account.");
    } catch {
      setError("Afwar credentials could not be saved securely.");
    } finally { setImportBusy(false); }
  }

  async function importAfwarTalkingTime(event) {
    event.preventDefault();
    setImportBusy(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.afwarImportTalkingTime(afwarMode === "date"
        ? { mode: "date", date: afwarDate }
        : { mode: "month", month: afwarMonth });
      if (!result.ok) { setError(result.message); return; }
      setNotice(result.processedDays
        ? `Afwar import completed for ${result.processedDays} day(s): ${result.importedEmployees} employee-day entries added; ${result.unmatchedAgents} agents did not match an active employee.`
        : result.message);
    } catch {
      setError("Afwar talking time could not be imported. Check the API connection and try again.");
    } finally { setImportBusy(false); }
  }

  async function importSalesWorkbook(file) {
    if (!file) return;
    setImportBusy(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.qualityEvaluation.importSales({ month: salesMonth, workbookData: await file.arrayBuffer() });
      if (!result.ok) { setError(result.message); return; }
      if (!result.totalRows) { setError("No employee sales rows were found in Sheet1."); return; }
      let noticeMessage = `Sales imported for ${salesMonth}: ${result.imported} employees updated across the company; unmatched ${result.unmatched}, duplicate codes ${result.duplicates}, ambiguous codes ${result.ambiguous}, invalid rows ${result.invalid}.`;
      if (result.adhamUpdated > 0) {
        noticeMessage += ` Adham sheet: ${result.adhamUpdated} Safer KPI actual values updated.`;
      }
      setNotice(noticeMessage);
    } catch (caught) {
      setError(caught.message || "The sales workbook could not be read.");
    } finally { setImportBusy(false); }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.profileSave({ userId: user.id, ...profile });
      if (!result.ok) { setError(result.message); return; }
      onUserUpdate(result.user);
      let successMessage = "Profile updated.";
      if (window.qaDesk.auth?.loadRemembered && window.qaDesk.auth?.saveRemembered) {
        const remembered = await window.qaDesk.auth.loadRemembered();
        const previousIdentifiers = [user.username, user.email].filter(Boolean).map((value) => value.toLocaleLowerCase());
        if (remembered.ok && remembered.credentials && previousIdentifiers.includes(remembered.credentials.identifier.toLocaleLowerCase())) {
          const saved = await window.qaDesk.auth.saveRemembered({
            identifier: result.user.username,
            password: profile.newPassword || remembered.credentials.password,
            remember: true,
          });
          if (!saved.ok) successMessage = "Profile updated. Saved sign-in details may need to be refreshed at your next sign-in.";
        }
      }
      setProfile((current) => ({ ...current, ...result.user, currentPassword: "", newPassword: "" }));
      setNotice(successMessage);
    } catch {
      setError("Profile could not be saved. Check the database connection and try again.");
    } finally { setSaving(false); }
  }

  function changeThemeAppearance(key, value) {
    const nextAppearance = normalizeThemeAppearance({ ...appearanceDraft, [key]: value });
    setAppearanceDraft(nextAppearance);
    onThemeAppearanceChange(nextAppearance);
  }

  async function saveThemeAppearance() {
    setAppearanceSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.appearanceSave({
        userId: user.id,
        appearance: appearanceDraft,
      });
      if (!result?.ok) { setError(result?.message || "Theme colors could not be saved."); return; }
      const savedAppearance = normalizeThemeAppearance(result.appearance);
      setAppearanceDraft(savedAppearance);
      onThemeAppearanceChange(savedAppearance);
      onUserUpdate({ themeAppearance: savedAppearance });
      setNotice("Theme colors saved to your account.");
    } catch {
      setError("Theme colors could not be saved. Check the database connection and try again.");
    } finally { setAppearanceSaving(false); }
  }

  async function saveAccount(draft) {
    setSaving(true); setError("");
    try {
      const result = await window.qaDesk.settings.accountSave({ ...draft, actorId: user.id });
      if (!result.ok) { setError(result.message); return; }
      setEditingAccount(null);
      if (draft.id) {
        // If updating the current user's account, update their permissions in real-time
        if (draft.id === user.id) {
          onUserUpdate({
            name: draft.name,
            username: draft.username,
            email: draft.email,
            role: draft.role,
            permissions: draft.permissions,
            teamIds: draft.teamIds || [],
          });
          setNotice("Account updated. Your permissions have been updated.");
        } else {
          setNotice("Account updated. The user must log out and log back in for permission changes to take effect.");
        }
      } else {
        setNotice("Account created.");
      }
      await refresh();
    } catch {
      setError("Account could not be saved. Check the database connection and try again.");
    } finally { setSaving(false); }
  }

  async function changeAccountState(account, active) {
    setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.accountFreeze({ actorId: user.id, id: account.id, active });
      if (!result.ok) { setError(result.message); return; }
      setNotice(active ? "Account reactivated." : "Account frozen.");
      await refresh();
    } catch {
      setError("Account status could not be changed. Check the desktop service and try again.");
    }
  }

  async function unlockAccount(account) {
    setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.accountUnlock({ actorId: user.id, id: account.id });
      if (!result.ok) { setError(result.message); return; }
      setNotice("Account unlocked successfully.");
      await refresh();
    } catch {
      setError("Account could not be unlocked. Check the desktop service and try again.");
    }
  }

  async function deleteAccount(account) {
    if (!window.confirm(`Permanently delete ${account.name}'s account? This cannot be undone.`)) return;
    setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.accountDelete({ actorId: user.id, id: account.id });
      if (!result.ok) { setError(result.message); return; }
      setNotice("Account deleted.");
      await refresh();
    } catch {
      setError("Account could not be deleted. Check the desktop service and try again.");
    }
  }

  async function changeMaintenance(enabled, reason = "") {
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.maintenanceSet({ actorId: user.id, enabled, reason });
      if (!result.ok) { setError(result.message); return; }
      setMaintenance(result.enabled);
      setMaintenanceReason(result.reason || "");
      setMaintenanceDialogOpen(false);
      setMaintenanceReasonDraft("");
      setNotice(enabled ? "Workspace access is paused for non-admin accounts." : "Workspace access is open for all active accounts.");
    } catch {
      setError("Workspace access could not be changed.");
    } finally { setSaving(false); }
  }

  function openMaintenanceDialog() {
    setMaintenanceReasonDraft("");
    setError("");
    setMaintenanceDialogOpen(true);
  }

  function submitMaintenanceReason(event) {
    event.preventDefault();
    void changeMaintenance(true, maintenanceReasonDraft);
  }

  async function createTransfer(event) {
    event.preventDefault();
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.transferCreate({ actorId: user.id, ...transfer });
      if (!result.ok) { setError(result.message); return; }
      setNotice(result.immediate ? "Transfer completed." : "Transfer request sent to the receiving Quality account.");
      setTransfer(blankTransfer());
      await refresh();
    } catch {
      setError("The transfer could not be submitted. Check the database connection and try again.");
    } finally { setSaving(false); }
  }

  async function respondToTransfer(request, approve) {
    setSaving(true); setError(""); setNotice("");
    try {
      const result = await window.qaDesk.settings.transferRespond({ actorId: user.id, requestId: request.id, approve });
      if (!result.ok) { setError(result.message); return; }
      setNotice(approve ? "Transfer approved and completed." : "Transfer request declined.");
      await refresh();
    } catch {
      setError("The request could not be handled. Check the database connection and try again.");
    } finally { setSaving(false); }
  }

  async function changeTransferKind(kind) {
    setTransfer((current) => ({ ...current, ...blankTransfer(), kind }));
  }

  async function checkForUpdates() {
    setUpdateStatus("checking");
    setError("");
    try {
      const result = await window.qaDesk.updater.check();
      if (result?.code === "unsupported") {
        setUpdateStatus("unsupported");
      } else if (!result?.ok) {
        setError(result?.message || "Could not check for updates.");
        setUpdateStatus("error");
      } else if (result.status) {
        setUpdateStatus(result.status.status);
        setUpdateInfo(result.status.info || null);
        setUpdateReminderCount(result.status.reminderCount || 0);
      }
    } catch (error) {
      setError(error.message || "Could not check for updates.");
      setUpdateStatus("error");
    }
  }

  async function installUpdate() {
    try {
      const result = await window.qaDesk.updater.install();
      if (!result.ok) {
        setError(result.message);
      }
    } catch {
      setError("Could not install update.");
    }
  }

  async function createDatabaseBackup() {
    setBackupBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await window.qaDesk.settings.databaseBackup();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (!result.canceled) {
        setNotice(`Database backup saved successfully: ${result.collections} collections and ${result.documents} documents.`);
      }
    } catch (caught) {
      console.error("Could not create database backup:", caught);
      setError(caught.message || "Database backup could not be created.");
    } finally {
      setBackupBusy(false);
    }
  }

  return <div className="settings-page">
    <header className="settings-page-heading">
      <div className="settings-heading-copy"><span className="settings-eyebrow"><ShieldCheck size={13} />WORKSPACE CONTROL</span><h2>Settings</h2><p>Manage your account, workspace access, and operational preferences.</p></div>
      <div className="settings-heading-actions">
        <div className="settings-user-chip"><span className="settings-user-avatar">{initials(user.name)}</span><span><strong>{user.name}</strong><small>{user.role}</small></span></div>
        <button type="button" className="settings-refresh" title="Refresh settings" onClick={async () => {
      const cacheResult = await window.qaDesk.pageCache.refreshPage();
      if (!cacheResult?.ok) {
        setError(cacheResult?.message || "Settings cache could not be refreshed.");
        return;
      }
      await refresh();
    }} disabled={loading}><RefreshCw size={15} className={loading ? "is-spinning" : ""} />Refresh</button>
      </div>
    </header>
    <div className="settings-workspace">
    <nav className="settings-tabs" aria-label="Settings sections">{tabGroups.map((group) => <div className="settings-tab-group" key={group.label}><span className="settings-tab-group-label">{group.label}</span>{group.tabs.map(({ id, label, icon: Icon, count }) => <button type="button" key={id} className={section === id ? "active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => { setSection(id); setError(""); setNotice(""); }}><Icon size={17} /><span>{label}</span>{count > 0 && <span className="settings-tab-count">{count}</span>}</button>)}</div>)}</nav>
    <div className="settings-main">
    <header className="settings-section-heading"><div><span className="settings-section-kicker">SETTINGS / {activeTab.label.toUpperCase()}</span><h2>{activeTab.label}</h2><p>{activeTab.description}</p></div><span className="settings-section-icon"><activeTab.icon size={20} /></span></header>
    {(error || notice) && <div className={`settings-feedback ${error ? "is-error" : "is-success"}`} role={error ? "alert" : "status"}>{error ? <CircleAlert size={16} /> : <CheckCircle2 size={16} />}{error || notice}</div>}
    {section === "targets" && canOpenTargetSettings && <TargetSettingsSection canManageTargets={canManageTargets} canManageTeamKpiTargets={canManageTeamKpiTargets} />}
    {updateStatus === "available" && <div className="settings-update-notification">
      <div className="settings-update-notification-content">
        <Download size={20} />
        <div>
          <strong>New update available!</strong>
          <small>A new version is ready to install. Go to "App updates" to download and install it.</small>
        </div>
        <button type="button" className="settings-notification-button" onClick={() => setSection("updates")}>View update</button>
      </div>
    </div>}

    {section === "profile" && <div className="settings-content-grid">
      <form className="settings-panel settings-profile-panel" onSubmit={saveProfile}>
        <header className="settings-panel-heading"><span className="settings-panel-icon"><UserRound size={18} /></span><div><h3>Account profile</h3><p>Update your sign-in and contact details.</p></div></header>
        <label className="settings-field"><span>Display name</span><input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} maxLength={120} required /></label>
        <label className="settings-field"><span>Username</span><input autoComplete="username" value={profile.username} onChange={(event) => setProfile({ ...profile, username: event.target.value })} minLength={3} maxLength={40} required /></label>
        <label className="settings-field"><span>Email address <small>Optional</small></span><input type="email" autoComplete="email" value={profile.email} onChange={(event) => setProfile({ ...profile, email: event.target.value })} maxLength={254} /></label>
        <div className="settings-password-divider"><LockKeyhole size={15} /><span>Change password</span><small>Leave blank to keep it</small></div>
        <label className="settings-field"><span>Current password</span><input type="password" autoComplete="current-password" value={profile.currentPassword} onChange={(event) => setProfile({ ...profile, currentPassword: event.target.value })} /></label>
        <label className="settings-field"><span>New password <small>At least 8 characters</small></span><input type="password" autoComplete="new-password" value={profile.newPassword} onChange={(event) => setProfile({ ...profile, newPassword: event.target.value })} minLength={8} /></label>
        <footer className="settings-form-footer"><span><ShieldCheck size={14} />Passwords are securely encrypted.</span><button className="settings-primary-button" type="submit" disabled={saving}>{saving ? "Saving..." : "Save profile"}</button></footer>
      </form>
      <div className="settings-side-stack">
        <section className="settings-panel settings-appearance-panel">
          <header className="settings-panel-heading"><span className="settings-panel-icon is-gold"><Sun size={17} /></span><div><h3>Appearance</h3><p>Choose a workspace color theme.</p></div></header>
          <div className="settings-theme-switch"><button type="button" className={theme === "light" ? "active" : ""} onClick={() => onThemeChange("light")}><Sun size={16} />Light</button><button type="button" className={theme === "dark" ? "active" : ""} onClick={() => onThemeChange("dark")}><Moon size={16} />Dark</button></div>
          <div className="settings-palette-picker">
            <div className="settings-palette-title"><strong>Workspace color</strong><span>Preview changes across the system as you adjust them.</span></div>
            <div className="settings-palette-colors">
              <label className="settings-color-input"><span>Choose a color</span><input type="color" value={appearanceDraft.color} onChange={(event) => changeThemeAppearance("color", event.target.value)} aria-label="Choose workspace color" /></label>
              <div className="settings-color-swatches" role="group" aria-label="Suggested workspace colors">
                {["#3f685b", "#547e6c", "#587f9b", "#77669b", "#a45f70", "#b07f47", "#52657f", "#424d59"].map((color) => <button key={color} type="button" className={appearanceDraft.color === color ? "active" : ""} style={{ "--palette-swatch": color }} onClick={() => changeThemeAppearance("color", color)} aria-label={`Choose ${color}`} aria-pressed={appearanceDraft.color === color} />)}
              </div>
            </div>
            <label className="settings-palette-range">
              <span><strong>Shade</strong><output>{appearanceDraft.shade > 0 ? `${appearanceDraft.shade}% lighter` : appearanceDraft.shade < 0 ? `${Math.abs(appearanceDraft.shade)}% darker` : "Default"}</output></span>
              <input type="range" min="-20" max="20" step="1" value={appearanceDraft.shade} onChange={(event) => changeThemeAppearance("shade", Number(event.target.value))} aria-label="Workspace color shade" />
              <small>Adjust how light or dark the palette appears.</small>
            </label>
            <label className="settings-palette-range">
              <span><strong>Opacity</strong><output>{Math.round(appearanceDraft.opacity * 100)}%</output></span>
              <input type="range" min="0.3" max="1" step="0.05" value={appearanceDraft.opacity} onChange={(event) => changeThemeAppearance("opacity", Number(event.target.value))} aria-label="Workspace color opacity" />
              <small>Lower opacity makes the palette more transparent.</small>
            </label>
            <div className="settings-palette-preview"><span style={{ backgroundColor: "var(--theme-color-3f685bff)" }} /><div><strong>Live preview</strong><small>Applies to buttons, highlights, and colored surfaces.</small></div></div>
            <footer className="settings-palette-actions"><button className="settings-secondary-button" type="button" onClick={() => { const defaultAppearance = normalizeThemeAppearance(DEFAULT_THEME_APPEARANCE); setAppearanceDraft(defaultAppearance); onThemeAppearanceChange(defaultAppearance); }} disabled={appearanceSaving}>Reset</button><button className="settings-primary-button" type="button" onClick={() => void saveThemeAppearance()} disabled={appearanceSaving}>{appearanceSaving ? "Saving..." : "Save colors"}</button></footer>
          </div>
        </section>
        <section className="settings-panel settings-role-panel"><header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><ShieldCheck size={17} /></span><div><h3>Workspace role</h3><p>Your role controls available actions.</p></div></header><div className="settings-role-value"><span>{initials(user.name)}</span><div><strong>{user.name}</strong><small>{user.role}</small></div><CheckCircle2 size={17} /></div></section>
        <section className="settings-panel settings-role-panel"><header className="settings-panel-heading"><span className="settings-panel-icon is-gold"><ShieldCheck size={17} /></span><div><h3>Awfar Campaign data</h3><p>This report uses the shared platform API. Individual Awfar usernames and passwords are not required.</p></div></header></section>
        {isAdmin && <section className={`settings-panel settings-maintenance ${maintenance ? "is-paused" : ""}`}><header className="settings-panel-heading"><span className="settings-panel-icon is-coral"><UserX size={17} /></span><div><h3>Pause workspace access</h3><p>Temporarily sign out and block all non-admin accounts.</p></div></header><div className="settings-maintenance-control"><div><strong>{maintenance ? "Access paused" : "Workspace open"}</strong><small>{maintenance ? "Admins can still sign in and resume access." : "Active Quality, HR, Manager, and Team Leader accounts can sign in."}</small></div><button type="button" role="switch" aria-checked={maintenance} aria-label={maintenance ? "Resume workspace access" : "Pause workspace access"} className={`settings-switch ${maintenance ? "on" : ""}`} onClick={() => maintenance ? void changeMaintenance(false) : openMaintenanceDialog()} disabled={saving}><span /></button></div>{maintenance && maintenanceReason && <div className="settings-maintenance-reason"><strong>Reason shown to users</strong><p>{maintenanceReason}</p></div>}</section>}
      </div>
    </div>}

    {section === "database-backup" && isAdmin && <section className="settings-panel settings-database-backup">
      <header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><Database size={18} /></span><div><h3>Database backup</h3><p>Save a copy of every database collection and its records on this computer.</p></div></header>
      <p className="settings-api-note">The backup includes all database records and collection indexes. The file is not encrypted and may contain confidential employee and business information; keep it in a secure location.</p>
      <footer className="settings-form-footer"><span><ShieldCheck size={14} />Available to Admin accounts only.</span><button className="settings-primary-button" type="button" onClick={() => void createDatabaseBackup()} disabled={backupBusy}>{backupBusy ? <><RefreshCw size={15} className="is-spinning" />Creating backup...</> : <><Download size={15} />Download database backup</>}</button></footer>
    </section>}

    {section === "uploads" && (
      <div className="settings-upload-grid">
        <section className="settings-panel settings-api-panel">
          <header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><Headphones size={18} /></span><div><h3>3CX talking time</h3><p>Fetch extension reports and add call counts and talking time for every matching active employee.</p></div><span className={`settings-api-status ${threecxConfig.configured ? "configured" : "pending"}`}><i />{threecxConfig.configured ? "Connected" : "Needs setup"}</span></header>
          {canConfigureCallCredentials ? <form className="settings-api-config" onSubmit={save3cxConfig}><div className="settings-api-fields"><label className="settings-field"><span>3CX username</span><input value={threecxCredentials.username} onChange={(event) => setThreecxCredentials((current) => ({ ...current, username: event.target.value }))} autoComplete="off" required /></label><label className="settings-field"><span>3CX group number</span><input value={threecxCredentials.groupNumber} onChange={(event) => setThreecxCredentials((current) => ({ ...current, groupNumber: event.target.value }))} placeholder="GRP0000" required /></label><label className="settings-field"><span>Password <small>{threecxConfig.configured ? "Leave blank to keep the saved password" : "Stored encrypted for your account"}</small></span><input type="password" autoComplete="new-password" value={threecxCredentials.password} onChange={(event) => setThreecxCredentials((current) => ({ ...current, password: event.target.value }))} required={!threecxConfig.configured} /></label></div><button className="settings-secondary-button" type="submit" disabled={importBusy}>{importBusy ? "Saving..." : "Save encrypted credentials"}</button><small className="settings-api-note">These account-specific credentials can be used for 3CX imports, call lists, and quality evaluations.</small></form> : <p className="settings-api-note">3CX credentials are configured separately for each account with Quality Evaluation or talking-time import access.</p>}
          {canImportTalkingTime && <form className="settings-api-import" onSubmit={import3cxTalkingTime}><div className="settings-api-section-title"><strong>Import reports</strong><span>Existing entries are added to, not replaced.</span></div><small className="settings-api-note">Uses this account's saved 3CX credentials when available; otherwise, it uses the shared 3CX connection configured by an Admin.</small><div className="settings-segmented" role="group" aria-label="3CX import range"><button type="button" className={threecxMode === "date" ? "active" : ""} onClick={() => setThreecxMode("date")}>Single day</button><button type="button" className={threecxMode === "month" ? "active" : ""} onClick={() => setThreecxMode("month")}>Full month</button></div>{threecxMode === "date" ? <label className="settings-field"><span>Report date</span><input type="date" value={threecxDate} max={localDateValue()} onChange={(event) => setThreecxDate(event.target.value)} required /></label> : <label className="settings-field"><span>Report month</span><input type="month" value={threecxMonth} max={currentMonth()} onChange={(event) => setThreecxMonth(event.target.value)} required /><small className="settings-api-note">For the current month, completed days are imported through yesterday.</small></label>}<button className="settings-primary-button settings-api-submit" type="submit" disabled={importBusy || !threecxImportConfig.configured}>{importBusy ? "Importing..." : "Import 3CX data"}</button></form>}
        </section>
        <section className="settings-panel settings-api-panel">
          <header className="settings-panel-heading"><span className="settings-panel-icon is-gold"><Clock3 size={18} /></span><div><h3>Afwar talking time</h3><p>Fetch agent reports and add call counts and talking time for every matching active employee.</p></div><span className={`settings-api-status ${afwarConfig.configured ? "configured" : "pending"}`}><i />{afwarConfig.configured ? "Connected" : "Needs setup"}</span></header>
          {canConfigureCallCredentials ? <form className="settings-api-config" onSubmit={saveAfwarConfig}><div className="settings-api-fields"><label className="settings-field"><span>Afwar extension</span><input value={afwarCredentials.extension} onChange={(event) => setAfwarCredentials((current) => ({ ...current, extension: event.target.value }))} autoComplete="off" required /></label><label className="settings-field"><span>Password <small>{afwarConfig.configured ? "Leave blank to keep the saved password" : "Stored encrypted for your account"}</small></span><input type="password" autoComplete="new-password" value={afwarCredentials.password} onChange={(event) => setAfwarCredentials((current) => ({ ...current, password: event.target.value }))} required={!afwarConfig.configured} /></label></div><button className="settings-secondary-button" type="submit" disabled={importBusy}>{importBusy ? "Saving..." : "Save encrypted credentials"}</button><small className="settings-api-note">These account-specific credentials are used by your call list and quality evaluations.</small></form> : <p className="settings-api-note">Afwar credentials are configured separately for each evaluating account.</p>}
          {canImportTalkingTime && <form className="settings-api-import" onSubmit={importAfwarTalkingTime}><div className="settings-api-section-title"><strong>Import reports</strong><span>Existing entries are added to, not replaced.</span></div><div className="settings-segmented" role="group" aria-label="Afwar import range"><button type="button" className={afwarMode === "date" ? "active" : ""} onClick={() => setAfwarMode("date")}>Single day</button><button type="button" className={afwarMode === "month" ? "active" : ""} onClick={() => setAfwarMode("month")}>Full month</button></div>{afwarMode === "date" ? <label className="settings-field"><span>Report date</span><input type="date" value={afwarDate} max={localDateValue()} onChange={(event) => setAfwarDate(event.target.value)} required /></label> : <label className="settings-field"><span>Report month</span><input type="month" value={afwarMonth} max={currentMonth()} onChange={(event) => setAfwarMonth(event.target.value)} required /><small className="settings-api-note">For the current month, completed days are imported through yesterday.</small></label>}<button className="settings-primary-button settings-api-submit" type="submit" disabled={importBusy || !afwarImportConfig.configured}>{importBusy ? "Importing..." : "Import Afwar data"}</button></form>}
        </section>
        {!canImportTalkingTime && !canImportSales && <p className="settings-api-note">Data import permissions are disabled for this account. The saved 3CX and Afwar connections remain available for call selection and quality evaluations.</p>}
        {canImportSales && (
          <section className="settings-panel settings-api-panel settings-sales-import-panel">
            <header className="settings-panel-heading"><span className="settings-panel-icon is-coral"><FileSpreadsheet size={18} /></span><div><h3>Monthly sales workbook</h3><p>Upload the Quality Evaluation sales sheet for all active employees, across every team.</p></div></header>
            <div className="settings-api-fields settings-sales-fields"><label className="settings-field"><span>Sales month</span><input type="month" value={salesMonth} max={currentMonth()} onChange={(event) => setSalesMonth(event.target.value)} required /></label><input ref={salesFileRef} className="settings-upload-file" type="file" accept=".xlsx,.xls" onChange={(event) => { const [file] = event.target.files || []; event.target.value = ""; if (file) void importSalesWorkbook(file); }} /></div>
            <button className="settings-primary-button settings-api-submit" type="button" disabled={importBusy || !salesMonth} onClick={() => salesFileRef.current?.click()}><Upload size={15} />{importBusy ? "Importing..." : "Choose sales workbook"}</button>
            <p className="settings-api-note">The Sheet1 columns must contain 3CX and Total. The Adham sheet (if present) is processed automatically to update Awfar targets. Existing employees are matched by 3CX/Awfar code.</p>
          </section>
        )}
      </div>
    )}

    {section === "ai-support" && isAdmin && <>
      <section className="settings-panel settings-api-panel">
        <header className="settings-panel-heading">
          <span className="settings-panel-icon is-blue"><Sparkles size={18} /></span>
          <div><h3>Groq API key</h3><p>Shared cloud provider for authorized workspace accounts. Groq takes priority over Gemini.</p></div>
          <span className={`settings-api-status ${aiSupportConfig.groqConfigured ? "configured" : "pending"}`}><i />{aiSupportConfig.groqConfigured ? "Active for workspace" : "Not configured"}</span>
        </header>
        <form className="settings-api-config" onSubmit={saveGroqApiKey}>
          <label className="settings-field">
            <span>API key <small>{aiSupportConfig.groqConfigured ? "Enter a new key to replace the saved one" : "The key is never displayed after saving"}</small></span>
            <input type="password" autoComplete="new-password" value={groqApiKey} onChange={(event) => setGroqApiKey(event.target.value)} maxLength={500} required />
          </label>
          <div className="settings-api-actions">
            <button className="settings-secondary-button" type="submit" disabled={saving || !aiSupportConfig.encryptionConfigured}>{saving ? "Saving..." : "Save shared Groq key"}</button>
            {aiSupportConfig.groqConfigured && <button className="settings-secondary-button" type="button" onClick={() => void clearGroqApiKey()} disabled={saving}>Remove Groq key</button>}
          </div>
          <small className="settings-api-note">
            {aiSupportConfig.encryptionConfigured
              ? "The key is encrypted by the central service and never returned to user devices. AI requests still use each signed-in account's permissions."
              : "Configure AI_SUPPORT_ENCRYPTION_KEY in the central Vercel service before saving shared AI keys."}
          </small>
        </form>
      </section>
      <section className="settings-panel settings-api-panel">
        <header className="settings-panel-heading">
          <span className="settings-panel-icon is-blue"><Sparkles size={18} /></span>
          <div><h3>Gemini API key</h3><p>Shared Google AI Studio fallback used when Groq is not configured.</p></div>
          <span className={`settings-api-status ${aiSupportConfig.configured ? "configured" : "pending"}`}><i />{aiSupportConfig.configured ? "Configured" : "Needs setup"}</span>
        </header>
        <form className="settings-api-config" onSubmit={saveAiSupportKey}>
          <label className="settings-field">
            <span>API key <small>{aiSupportConfig.configured ? "Enter a new key to replace the saved one" : "The key is never displayed after saving"}</small></span>
            <input type="password" autoComplete="new-password" value={aiSupportKey} onChange={(event) => setAiSupportKey(event.target.value)} maxLength={500} required />
          </label>
          <div className="settings-api-actions">
            <button className="settings-secondary-button" type="submit" disabled={saving || !aiSupportConfig.encryptionConfigured}>{saving ? "Saving..." : "Save shared Gemini key"}</button>
            {aiSupportConfig.configured && <button className="settings-secondary-button" type="button" onClick={() => void clearGeminiApiKey()} disabled={saving}>Remove Gemini key</button>}
          </div>
          <small className="settings-api-note">
            {aiSupportConfig.encryptionConfigured
              ? "The key is encrypted by the central service and never returned to user devices. Local Ollama installation remains per device."
              : "Configure AI_SUPPORT_ENCRYPTION_KEY in the central Vercel service before saving shared AI keys."}
          </small>
        </form>
      </section>
    </>}

    {section === "accounts" && isAdmin && <section className="settings-panel settings-accounts-panel">
      <header className="settings-panel-heading">
        <span className="settings-panel-icon"><Users size={18} /></span>
        <div><h3>Accounts</h3><p>Manage access, roles, and account security across your workspace.</p></div>
        <button className="settings-primary-button" type="button" onClick={() => { setError(""); setEditingAccount(blankAccount()); }}><Plus size={15} />Add account</button>
      </header>

      <div className="settings-accounts-overview">
        <article><span>Total accounts</span><strong>{accounts.length}</strong><small>Workspace users</small></article>
        <article><span>Online</span><strong>{onlineCount}</strong><small>Currently active</small></article>
        <article><span>Offline</span><strong>{offlineCount}</strong><small>Active accounts</small></article>
        <article><span>Restricted</span><strong>{frozenCount}</strong><small>Frozen accounts</small></article>
      </div>

      <div className="settings-accounts-toolbar">
        <label className="settings-account-search">
          <Search size={17} />
          <input
            type="search"
            value={accountSearch}
            onChange={(event) => setAccountSearch(event.target.value)}
            placeholder="Search by name, username, or email"
            aria-label="Search accounts"
          />
          {accountSearch && <button type="button" onClick={() => setAccountSearch("")} aria-label="Clear account search"><X size={15} /></button>}
        </label>
        <label className="settings-account-role-filter">
          <span>Filter by role</span>
          <select value={accountRoleFilter} onChange={(event) => setAccountRoleFilter(event.target.value)} aria-label="Filter accounts by role">
            <option value="all">All roles</option>
            {["Admin", "HR", "Quality", "Team Leader", "Manager", "Back Office", "Back Office Manager"].map((role) => <option key={role} value={role}>{role}</option>)}
          </select>
        </label>
        <label className="settings-account-role-filter settings-account-status-filter">
          <span>Filter by status</span>
          <select value={accountStatusFilter} onChange={(event) => setAccountStatusFilter(event.target.value)} aria-label="Filter accounts by status">
            <option value="all">All statuses</option>
            <option value="online">Online</option>
            <option value="offline">Offline</option>
            <option value="frozen">Frozen</option>
            <option value="locked">Locked</option>
          </select>
        </label>
        <span className="settings-account-result-count">{filteredAccounts.length} of {accounts.length} accounts</span>
      </div>

      <div className="settings-account-list settings-accounts-grid">
        {filteredAccounts.map((account) => (
          <article className={`settings-account-card ${!account.isActive ? "is-frozen" : ""} ${account.isLocked ? "is-locked" : ""}`} key={account.id}>
            <div className="settings-account-card-main">
              <span className="settings-account-avatar">{initials(account.name)}</span>
              <div className="settings-account-identity">
                <strong title={account.name}>{account.name}</strong>
                <span title={`${account.username}${account.email ? ` · ${account.email}` : ""}`}>@{account.username}{account.email ? ` · ${account.email}` : ""}</span>
              </div>
              <span className="settings-role-pill">{account.role}</span>
              <span className={`settings-presence ${accountStatus(account)}`}>
                <i />{account.isLocked ? "Locked" : !account.isActive ? "Frozen" : account.online ? "Online" : "Offline"}
              </span>
            </div>
            <div className="settings-account-card-footer">
              <div className="settings-account-version">
                <span className="settings-account-version-icon"><Activity size={15} /></span>
                <span><small>{account.online ? "Active app version" : "Last app version"}</small><strong>{account.appVersion ? `v${account.appVersion}` : "Not reported yet"}</strong></span>
              </div>
              <div className="settings-row-actions">
                <button type="button" className="settings-icon-button" title="Edit account" aria-label={`Edit ${account.name}`} onClick={() => { setError(""); setEditingAccount(account); }}><Pencil size={15} /></button>
                {account.id !== user.id && <>
                  <button type="button" className="settings-icon-button" title={account.isActive ? "Freeze account" : "Reactivate account"} aria-label={account.isActive ? `Freeze ${account.name}` : `Reactivate ${account.name}`} onClick={() => void changeAccountState(account, !account.isActive)}><LockKeyhole size={15} /></button>
                  {account.isLocked && <button type="button" className="settings-icon-button is-success" title="Unlock account" aria-label={`Unlock ${account.name}`} onClick={() => void unlockAccount(account)}><ShieldCheck size={15} /></button>}
                  <button type="button" className="settings-icon-button is-danger" title="Delete account" aria-label={`Delete ${account.name}`} onClick={() => void deleteAccount(account)}><Trash2 size={15} /></button>
                </>}
              </div>
            </div>
          </article>
        ))}
        {!loading && !accounts.length && <div className="settings-empty">No accounts found.</div>}
        {!loading && accounts.length > 0 && !filteredAccounts.length && <div className="settings-empty">No accounts match your search, role, and status filters.</div>}
      </div>
    </section>}

    {section === "status" && isAdmin && <section className="settings-panel settings-status-panel"><header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><Activity size={18} /></span><div><h3>Account status</h3><p>Live presence updates while signed-in accounts are active.</p></div><span className="settings-live-label"><i />LIVE</span></header><div className="settings-status-summary"><article><span className="is-online"><i />Online</span><strong>{onlineCount}</strong></article><article><span className="is-offline"><i />Offline</span><strong>{offlineCount}</strong></article><article><span className="is-frozen"><i />Frozen</span><strong>{frozenCount}</strong></article></div><div className="settings-status-table"><div className="settings-status-header"><span>ACCOUNT</span><span>ROLE</span><span>STATUS</span><span>LAST SEEN</span></div>{accounts.map((account) => <div className="settings-status-row" key={account.id}><div><strong>{account.name}</strong><small>@{account.username}{account.email ? ` · ${account.email}` : ""}</small></div><span>{account.role}</span><span className={`settings-presence ${!account.isActive ? "frozen" : account.online ? "online" : "offline"}`}><i />{!account.isActive ? "Frozen" : account.online ? "Online" : "Offline"}</span><time>{formatDate(account.lastSeenAt)}</time></div>)}</div></section>}

    {section === "quality-report" && isAdmin && <section className="settings-panel settings-quality-report-panel">
      <header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><Mail size={18} /></span><div><h3>Daily Quality report</h3><p>The scheduled report for the previous Cairo-local day is sent daily at 11:00 AM.</p></div></header>
      <form onSubmit={saveQualityReportRecipients}>
        <div className="settings-quality-report-add">
          <label className="settings-field"><span>Email address</span><input type="email" autoComplete="email" value={qualityReportRecipientDraft} onChange={(event) => setQualityReportRecipientDraft(event.target.value)} onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              addQualityReportRecipient();
            }
          }} maxLength={254} placeholder="name@example.com" /></label>
          <button type="button" className="settings-secondary-button" onClick={addQualityReportRecipient}><Plus size={15} />Add recipient</button>
        </div>
        {qualityReportRecipients.length
          ? <ul className="settings-quality-report-list">{qualityReportRecipients.map((email) => <li key={email}><span>{email}</span><button type="button" className="settings-icon-button is-danger" title={`Remove ${email}`} aria-label={`Remove ${email}`} onClick={() => {
            qualityReportRecipientsDirty.current = true;
            setQualityReportRecipients((current) => current.filter((recipient) => recipient !== email));
            setError("");
            setNotice("");
          }}><X size={15} /></button></li>)}</ul>
          : <p className="settings-quality-report-empty">No recipients configured. Saving an empty list pauses report delivery.</p>}
        <p className="settings-quality-report-note">The external scheduler must call the secured report endpoint at 11:00 in the Africa/Cairo timezone.</p>
        <footer className="settings-form-footer"><span><ShieldCheck size={14} />Only Admin accounts can edit this list.</span><button className="settings-primary-button" type="submit" disabled={saving || loading}>{saving ? "Saving..." : "Save recipients"}</button></footer>
      </form>
      <section className="settings-quality-report-manual">
        <div><h4>Send a report now</h4><p>Choose the report date and send it immediately to the saved recipients.</p></div>
        <div className="settings-quality-report-manual-actions">
          <label className="settings-field"><span>Report date</span><input type="date" value={qualityReportDate} max={cairoDateValue()} onChange={(event) => setQualityReportDate(event.target.value)} required /></label>
          <button className="settings-primary-button" type="button" onClick={() => void sendQualityReportNow()} disabled={qualityReportSending || saving || loading || !qualityReportRecipients.length || qualityReportRecipientsDirty.current || !qualityReportDate}>
            <Send size={15} />{qualityReportSending ? "Sending..." : "Send report now"}
          </button>
        </div>
        <p className="settings-quality-report-manual-note">Manual sending uses the saved recipient list. Save any recipient changes before sending.</p>
      </section>
    </section>}

    {section === "transfers" && <div className="settings-transfer-layout">
      <form className="settings-panel settings-transfer-form" onSubmit={createTransfer}><header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><RefreshCw size={18} /></span><div><h3>Start a transfer</h3><p>{isAdmin ? "Admin transfers take effect immediately." : "The receiving Quality account must approve the request."}</p></div></header>
        <div className="settings-segmented" role="group" aria-label="Transfer type"><button type="button" className={transfer.kind === "team" ? "active" : ""} onClick={() => void changeTransferKind("team")}>Team</button><button type="button" className={transfer.kind === "employee" ? "active" : ""} onClick={() => void changeTransferKind("employee")}>Employee</button></div>
        <label className="settings-field"><span>{transfer.kind === "team" ? "Team to transfer" : "Employee's current team"}</span><select required value={transfer.sourceTeamId} onChange={(event) => setTransfer({ ...transfer, sourceTeamId: event.target.value, employeeId: "", targetTeamId: "" })}><option value="">Choose a team</option>{teams.map((team) => <option key={team.id} value={team.id}>{team.name}{team.qualityOwnerId ? "" : " · Unassigned"}</option>)}</select></label>
        {transfer.kind === "employee" && <label className="settings-field"><span>Employee</span><select required value={transfer.employeeId} onChange={(event) => setTransfer({ ...transfer, employeeId: event.target.value })} disabled={!transfer.sourceTeamId}><option value="">Choose an active employee</option>{sourceEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} · {employee.employeeType}</option>)}</select></label>}
        <label className="settings-field"><span>Receiving Quality account</span><select required value={transfer.toQualityId} onChange={(event) => setTransfer({ ...transfer, toQualityId: event.target.value, targetTeamId: "" })}><option value="">Choose Quality account</option>{qualityAccounts.filter((account) => account.id !== selectedTeam?.qualityOwnerId).map((account) => <option key={account.id} value={account.id}>{account.name}{account.email ? ` · ${account.email}` : ""}</option>)}</select></label>
        {transfer.kind === "employee" && <label className="settings-field"><span>Receiving team</span><select required value={transfer.targetTeamId} onChange={(event) => setTransfer({ ...transfer, targetTeamId: event.target.value })} disabled={!transfer.toQualityId}><option value="">Choose a team assigned to this account</option>{destinationTeams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select>{transfer.toQualityId && !destinationTeams.length && <small className="settings-field-note">The receiving account has no other assigned teams.</small>}</label>}
        {isAdmin && <p className="settings-admin-note"><ShieldCheck size={15} />This transfer updates the assignment immediately without recipient approval.</p>}
        <button className="settings-primary-button settings-transfer-submit" type="submit" disabled={saving || loading}>{saving ? "Working..." : isAdmin ? "Transfer now" : "Send approval request"}</button>
      </form>
      <section className="settings-panel settings-requests-panel"><header className="settings-panel-heading"><span className="settings-panel-icon is-gold"><Clock3 size={18} /></span><div><h3>Transfer requests</h3><p>Incoming approvals and recent assignment activity.</p></div><span className="settings-request-count">{pendingRequests.length} pending</span></header>
        <div className="settings-request-list">{requests.map((request) => {
          const incoming = request.toQualityId === user.id;
          const canRespond = request.status === "pending" && (isAdmin || incoming);
          const description = request.kind === "team"
            ? `${request.sourceTeamName} · team ownership`
            : `${request.employeeName} · ${request.sourceTeamName} to ${request.targetTeamName}`;
          return <article className="settings-request-row" key={request.id}><span className={`settings-request-icon ${request.status}`}><RefreshCw size={15} /></span><div className="settings-request-copy"><strong>{request.kind === "team" ? "Team ownership transfer" : "Employee transfer"}</strong><span>{description}</span><small>{request.fromQualityName} → {request.toQualityName} · {formatDate(request.createdAt)}</small>{request.statusNote && request.status !== "pending" && <small>{request.statusNote}</small>}</div><span className={`settings-request-status ${request.status}`}>{request.status}</span>{canRespond && <div className="settings-request-actions"><button type="button" title="Approve" aria-label="Approve transfer" disabled={saving} onClick={() => void respondToTransfer(request, true)}><Check size={15} /></button><button type="button" title="Decline" aria-label="Decline transfer" disabled={saving} onClick={() => void respondToTransfer(request, false)}><X size={15} /></button></div>}</article>;
        })}{!loading && !requests.length && <div className="settings-empty">No transfer requests yet.</div>}</div>
      </section>
    </div>}

    {section === "updates" && <section className="settings-panel settings-updates-panel">
      <header className="settings-panel-heading"><span className="settings-panel-icon is-blue"><CloudDownload size={18} /></span><div><h3>App updates</h3><p>Stay up to date with the latest features and improvements.</p>{currentVersion && <span className="settings-version-badge">v{currentVersion}</span>}</div></header>
      <div className="settings-update-status">
        {!updateStatus && <div className="settings-update-idle">
          <CloudDownload size={32} />
          <strong>Check for updates</strong>
          <small>Click the button below to see if a new version is available.</small>
        </div>}
        {updateStatus === "checking" && <div className="settings-update-checking">
          <RefreshCw size={32} className="is-spinning" />
          <strong>Checking for updates...</strong>
          <small>Please wait while we check for the latest version.</small>
        </div>}
        {updateStatus === "unsupported" && <div className="settings-update-idle">
          <CloudDownload size={32} />
          <strong>Updates are available in the installed app</strong>
          <small>Automatic update checks are disabled while running the development version.</small>
        </div>}
        {updateStatus === "available" && <div className="settings-update-available">
          <Download size={32} />
          <strong>New update available!</strong>
          <small>{updateInfo ? `Version ${updateInfo.version} is available (${updateInfo.releaseName || ""})` : "A new version is ready to download."}</small>
          <small>The update is downloading automatically. You can keep working while it downloads.</small>
        </div>}
        {updateStatus === "downloading" && <div className="settings-update-downloading">
          <RefreshCw size={32} className="is-spinning" />
          <strong>Downloading update...</strong>
          <small>{updateProgress}% complete. Please don't close the application.</small>
        </div>}
        {updateStatus === "downloaded" && <div className="settings-update-downloaded">
          <CheckCircle2 size={32} />
          <strong>Restart required to install</strong>
          <small>The update has downloaded. Reminder {Math.max(1, updateReminderCount)} of 5. The app installs and restarts automatically after the fifth reminder if you don't restart it first.</small>
          <button className="settings-primary-button settings-update-install-button" type="button" onClick={installUpdate}><RefreshCw size={15} />Install and restart application</button>
          <p className="settings-update-warning"><CircleAlert size={14} />The application will close and restart automatically during installation.</p>
        </div>}
        {updateStatus === "not-available" && <div className="settings-update-not-available">
          <CheckCircle2 size={32} />
          <strong>You're up to date</strong>
          <small>The application is running the latest version.</small>
        </div>}
        {updateStatus === "error" && <div className="settings-update-error">
          <CircleAlert size={32} />
          <strong>Update error</strong>
          <small>There was a problem checking for or downloading updates. Please try again later.</small>
        </div>}
        {updateStatus === "cancelled" && <div className="settings-update-error">
          <CircleAlert size={32} />
          <strong>Update cancelled</strong>
          <small>The update was cancelled. Please try again later.</small>
        </div>}
      </div>
      <footer className="settings-form-footer">
        <button className="settings-secondary-button" type="button" onClick={checkForUpdates} disabled={updateStatus === "checking" || updateStatus === "downloading" || updateStatus === "unsupported"}><RefreshCw size={15} />Check for updates</button>
      </footer>
    </section>}
    </div>
    </div>

    {maintenanceDialogOpen && <div className="settings-maintenance-dialog-backdrop"><section className="settings-maintenance-dialog" role="dialog" aria-modal="true" aria-labelledby="maintenance-dialog-title" aria-describedby="maintenance-dialog-description">
      <header className="settings-maintenance-dialog-heading"><span><Activity size={19} /></span><button type="button" aria-label="Close dialog" onClick={() => setMaintenanceDialogOpen(false)} disabled={saving}><X size={18} /></button></header>
      <h3 id="maintenance-dialog-title">Pause workspace access?</h3>
      <p id="maintenance-dialog-description">All non-admin users will be signed out. Add a short reason so they understand why access is temporarily unavailable.</p>
      <form onSubmit={submitMaintenanceReason}>
        <label htmlFor="maintenance-reason">Reason for pausing</label>
        <textarea id="maintenance-reason" value={maintenanceReasonDraft} onChange={(event) => setMaintenanceReasonDraft(event.target.value)} placeholder="For example: System update in progress. Please try again shortly." maxLength={300} rows={4} required autoFocus />
        <small>{maintenanceReasonDraft.length}/300 characters</small>
        {error && <div className="settings-maintenance-dialog-error" role="alert"><CircleAlert size={15} />{error}</div>}
        <footer><button type="button" className="settings-secondary-button" onClick={() => { setMaintenanceDialogOpen(false); setError(""); }} disabled={saving}>Cancel</button><button type="submit" className="settings-maintenance-confirm" disabled={saving || !maintenanceReasonDraft.trim()}>{saving ? "Pausing..." : "Pause access"}</button></footer>
      </form>
    </section></div>}

    {editingAccount && <AccountEditor account={editingAccount.id ? editingAccount : null} onClose={() => { setEditingAccount(null); setError(""); }} onSave={saveAccount} saving={saving} error={error} availableTeams={teams} />}
  </div>;
}

export default SettingsPage;