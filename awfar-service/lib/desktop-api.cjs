const { ObjectId, MongoClient } = require("mongodb");
const { normalizeQualityDailyTaskRequirements } = require("./quality-daily-task-requirements.cjs");

const ALLOWED_ROLES = new Set([
  "Admin",
  "HR",
  "Quality",
  "Team Leader",
  "Manager",
  "Back Office",
  "Back Office Manager",
]);
const ACCOUNT_PAGES = ["Dashboard", "Teams", "Employees", "HR Report", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Monitoring", "Support", "AI Support", "Team Leader", "Custom KPI", "Settings"];
const DEFAULT_PAGES = {
  Admin: ACCOUNT_PAGES,
  Quality: ["Dashboard", "Alerts", "Red Zone Report", "Quality Evaluation", "Chat Evaluation", "Quality Tracking", "Quality Daily Tasks", "حسم", "Response Time", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"],
  HR: ["Dashboard", "Teams", "Employees", "HR Report", "Response Time", "Red Zone Report", "Settings", "Support", "AI Support"],
  "Team Leader": ["Dashboard", "Teams", "Employees", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Awfar Kanban", "حسم", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support"],
  Manager: ["Dashboard", "Teams", "Employees", "Alerts", "Red Zone Report", "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation", "Quality Tracking", "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Custom KPI", "Settings", "Support", "AI Support", "Team Leader"],
  "Back Office": ["حسم", "Response Time", "Settings", "Support"],
  "Back Office Manager": ["حسم", "Response Time", "Settings", "Support"],
};
const DEFAULT_FLAGS = {
  Admin: { canEditSales: true, canEvaluate: true, canViewQualityEvaluation: true, canEditTalkingTime: true, canEditCalls: true, canManageEmployees: true, canManageTeams: true, canManageTargets: true, canManageTeamKpiTargets: true, canManageQualityForms: true, canImportTalkingTime: true, canImportSales: true, canSendEmails: true, canViewRedZoneQuality: true, canEditRedZoneQuality: true, canViewRedZoneLeader: true, canEditRedZoneLeader: true },
  HR: { canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  Quality: { canEditSales: true, canEvaluate: true, canViewQualityEvaluation: true, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: true, canViewRedZoneQuality: true, canEditRedZoneQuality: true, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  "Team Leader": { canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: true, canEditCalls: true, canManageEmployees: true, canManageTeams: true, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: true, canEditRedZoneLeader: true },
  Manager: { canEditSales: false, canEvaluate: false, canViewQualityEvaluation: true, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  "Back Office": { canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
  "Back Office Manager": { canEditSales: false, canEvaluate: false, canViewQualityEvaluation: false, canEditTalkingTime: false, canEditCalls: false, canManageEmployees: false, canManageTeams: false, canManageTargets: false, canManageTeamKpiTargets: false, canManageQualityForms: false, canImportTalkingTime: false, canImportSales: false, canSendEmails: false, canViewRedZoneQuality: false, canEditRedZoneQuality: false, canViewRedZoneLeader: false, canEditRedZoneLeader: false },
};

let mongoClientPromise;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("Central service database configuration is missing.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

async function getDatabase() {
  const client = await getMongoClient();
  return client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
}

function normalizePermissions(user) {
  const defaults = DEFAULT_FLAGS[user.role] || DEFAULT_FLAGS.Quality;
  const stored = user.permissions?.pages;
  const pages = Array.isArray(stored)
    ? [...new Set(stored.filter((page) => ACCOUNT_PAGES.includes(page)))]
    : [...(DEFAULT_PAGES[user.role] || DEFAULT_PAGES.Quality || [])];
  if (user.permissions?.responseTimePageConfigured !== true && !pages.includes("Response Time")) pages.push("Response Time");
  if (user.role === "Quality"
    && user.permissions?.qualityDailyTasksPageConfigured !== true
    && !pages.includes("Quality Daily Tasks")) pages.push("Quality Daily Tasks");
  if (user.role === "Quality"
    && user.permissions?.chatEvaluationPageConfigured !== true
    && !pages.includes("Chat Evaluation")) pages.push("Chat Evaluation");
  if (["Quality", "Team Leader", "Manager", "Back Office", "Back Office Manager"].includes(user.role)
    && !pages.includes("حسم")) pages.push("حسم");
  if (!pages.includes("Support")) pages.push("Support");
  const weeklyDaysOff = [...new Set(
    (Array.isArray(user.permissions?.qualityWeeklyDaysOff) ? user.permissions.qualityWeeklyDaysOff : [])
      .map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  )].sort((left, right) => left - right);
  const branchVisitWeekdays = [...new Set(
    (Array.isArray(user.permissions?.qualityBranchVisitWeekdays) ? user.permissions.qualityBranchVisitWeekdays : [])
      .map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
  )].sort((a, b) => a - b);
  const holidayDates = [...new Set(
    (Array.isArray(user.permissions?.qualityHolidayDates) ? user.permissions.qualityHolidayDates : [])
      .map(String).filter(isValidDateKey),
  )].sort();
  const flags = Object.fromEntries(Object.entries(defaults).map(([key, defaultValue]) => [
    key,
    typeof user.permissions?.[key] === "boolean" ? user.permissions[key] : defaultValue,
  ]));
  flags.canManageTeamKpiTargets = typeof user.permissions?.canManageTeamKpiTargets === "boolean"
    ? user.permissions.canManageTeamKpiTargets
    : typeof user.permissions?.canManageAgentTargets === "boolean"
      ? user.permissions.canManageAgentTargets
      : user.role === "Admin" || user.permissions?.canManageTargets === true;
  return {
    ...flags,
    pages,
    responseTimePageConfigured: user.permissions?.responseTimePageConfigured === true,
    qualityDailyTasksPageConfigured: user.permissions?.qualityDailyTasksPageConfigured === true,
    chatEvaluationPageConfigured: user.permissions?.chatEvaluationPageConfigured === true,
    qualityWeeklyDaysOff: weeklyDaysOff,
    qualityBranchVisitWeekdays: branchVisitWeekdays,
    qualityHolidayDates: holidayDates,
    qualityDailyTaskRequirements: normalizeQualityDailyTaskRequirements(user.permissions?.qualityDailyTaskRequirements),
  };
}

function serializeUser(user) {
  const permissions = normalizePermissions(user);
  return {
    id: String(user._id),
    name: String(user.name || user.username || user.email || "User"),
    username: String(user.username || ""),
    email: String(user.email || ""),
    role: String(user.role || ""),
    permissions,
    teamIds: Array.isArray(user.teamIds) ? user.teamIds.map(String) : [],
    themeAppearance: user.themeAppearance || null,
  };
}

function getBearerToken(request) {
  const header = String(request.headers?.authorization || "");
  const match = header.match(/^Bearer ([\da-f-]{36})$/i);
  return match ? match[1] : "";
}

function isValidDateKey(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function localDateKey(now, timeZone = "UTC") {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function isDayOff(date, permissions) {
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  const weeklyDays = Array.isArray(permissions.qualityWeeklyDaysOff)
    ? permissions.qualityWeeklyDaysOff.map(Number)
    : [];
  const holidays = Array.isArray(permissions.qualityHolidayDates)
    ? permissions.qualityHolidayDates.map(String)
    : [];
  return weeklyDays.includes(weekday) || holidays.includes(date);
}

async function authorizeSession(request, database, requiredPage = "") {
  const sessionId = getBearerToken(request);
  if (!sessionId) return { ok: false, status: 401, message: "Sign in again before using this feature." };
  const now = new Date();
  const session = await database.collection("systemMonitoringSessions").findOne({
    sessionId,
    status: "online",
    onlineUntil: { $gt: now },
  });
  if (!session || !ObjectId.isValid(String(session.userId || ""))) {
    return { ok: false, status: 401, message: "Your session has expired. Sign in again." };
  }
  const user = await database.collection("users").findOne({
    _id: new ObjectId(String(session.userId)),
    isActive: { $ne: false },
    isLocked: { $ne: true },
  });
  if (!user || !ALLOWED_ROLES.has(user.role)) {
    return { ok: false, status: 401, message: "Your account is no longer authorized. Sign in again." };
  }
  const workspace = user.role === "Admin" ? null : await database.collection("workspaceSettings").findOne(
    { _id: "workspace", maintenanceEnabled: true },
    { projection: { _id: 1 } },
  );
  if (workspace) return { ok: false, status: 403, message: "Workspace access is temporarily paused by an Admin." };
  if (user.role !== "Admin") {
    const device = await database.collection("systemDeviceAccess").findOne(
      { deviceId: session.deviceId },
      { projection: { status: 1 } },
    );
    if (device?.status !== "approved") {
      return { ok: false, status: 403, message: "This device is not approved for workspace access." };
    }
  }
  const permissions = normalizePermissions(user);
  const pages = permissions.pages;
  if (requiredPage && user.role !== "Admin" && !pages.includes(requiredPage)) {
    return { ok: false, status: 403, message: "Your account does not have permission to access this feature." };
  }
  return {
    ok: true,
    user,
    permissions,
    session,
    sessionId,
  };
}

function sendJson(response, status, payload) {
  return response.status(status).json(payload);
}

function methodNotAllowed(request, response) {
  if (request.method === "POST") return false;
  response.setHeader("Allow", "POST");
  sendJson(response, 405, { ok: false, message: "Method not allowed." });
  return true;
}

module.exports = {
  authorizeSession,
  getBearerToken,
  getDatabase,
  getMongoClient,
  isDayOff,
  isValidDateKey,
  localDateKey,
  methodNotAllowed,
  normalizePermissions,
  sendJson,
  serializeUser,
};
