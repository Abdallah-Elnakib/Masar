const { randomUUID } = require("node:crypto");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../desktop-api.cjs");

const ACCOUNT_PAGES = [
  "Dashboard", "Teams", "Employees", "HR Report", "Alerts", "Red Zone Report",
  "Response Time", "Talking Time", "Calls Tracking", "Quality Evaluation",
  "Quality Tracking", "Quality Daily Tasks", "حسم", "Awfar Kanban", "Coaching",
  "Training", "Performance", "Reports", "Monitoring", "Support", "AI Support",
  "Team Leader", "Custom KPI", "Settings",
];
const MONITORING_EVENT_LIMIT = 200;
const MONITORING_RETENTION_SECONDS = 30 * 24 * 60 * 60;
const DEVICE_ACCESS_EMAIL_API_URL = "https://masar-awfar-service.vercel.app/api/device-access-email";

async function ensureMonitoringStorage(database) {
  const events = database.collection("systemMonitoringEvents");
  const sessions = database.collection("systemMonitoringSessions");
  const deviceAccess = database.collection("systemDeviceAccess");
  await Promise.all([
    events.createIndex({ id: 1 }, { unique: true, name: "monitoring_event_id_unique" }),
    events.createIndex({ timestamp: -1 }, { name: "monitoring_event_timestamp_desc" }),
    events.createIndex(
      { timestamp: 1 },
      { expireAfterSeconds: MONITORING_RETENTION_SECONDS, name: "monitoring_event_retention_ttl" },
    ),
    sessions.createIndex({ sessionId: 1 }, { unique: true, name: "monitoring_session_id_unique" }),
    sessions.createIndex({ userId: 1, onlineUntil: -1 }, { name: "monitoring_session_user_online" }),
    sessions.createIndex(
      { lastSeenAt: 1 },
      { expireAfterSeconds: MONITORING_RETENTION_SECONDS, name: "monitoring_session_retention_ttl" },
    ),
    deviceAccess.createIndex({ deviceId: 1 }, { unique: true, name: "system_device_access_device_unique" }),
    deviceAccess.createIndex({ status: 1, updatedAt: -1 }, { name: "system_device_access_status_updated" }),
  ]);
  await events.updateMany(
    { timestamp: { $type: "string" } },
    [{ $set: { timestamp: { $convert: { input: "$timestamp", to: "date", onError: null, onNull: null } } } }],
  );
}

function actorFromAccess(access) {
  const user = access.user || {};
  const session = access.session || {};
  return {
    userId: String(user._id),
    userName: String(user.name || user.username || user.email || "User").slice(0, 120),
    userRole: String(user.role || "").slice(0, 40),
    sessionId: String(access.sessionId || session.sessionId || ""),
    deviceId: String(session.deviceId || ""),
    deviceName: String(session.deviceName || ""),
  };
}

function createMonitoringEvent(access, { category, severity, message, details } = {}) {
  return {
    id: randomUUID(),
    category: ["activity", "application", "database", "security"].includes(category) ? category : "application",
    severity: ["info", "warning", "error", "critical"].includes(severity) ? severity : "info",
    message: String(message || "System event").replace(/\s+/g, " ").trim().slice(0, 500) || "System event",
    timestamp: new Date(),
    ...actorFromAccess(access),
    ...(details && typeof details === "object" && !Array.isArray(details) ? { details } : {}),
  };
}

async function recordMonitoringEvent(database, access, event) {
  await ensureMonitoringStorage(database);
  const document = createMonitoringEvent(access, event);
  await database.collection("systemMonitoringEvents").updateOne(
    { id: document.id },
    { $setOnInsert: document },
    { upsert: true },
  );
  return document;
}

async function trackPage(database, access, input = {}) {
  const page = String(input.page || "");
  if (!ACCOUNT_PAGES.includes(page)) {
    return { ok: false, message: "This page activity could not be recorded." };
  }
  if (access.user.role !== "Admin" && !access.permissions.pages.includes(page)) {
    return { ok: false, message: "Your account is not authorized to open this page." };
  }
  await database.collection("systemMonitoringSessions").updateOne(
    { sessionId: access.sessionId, status: "online" },
    { $set: { currentPage: page, pageOpenedAt: new Date() } },
  );
  return { ok: true };
}

async function sendDeviceAccessRequestEmail(request) {
  const response = await fetch(DEVICE_ACCESS_EMAIL_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ requestId: request.requestId, deviceId: request.deviceId }),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) {
    throw new Error(result?.message || `Central email relay failed (HTTP ${response.status}).`);
  }
  return result;
}

function deviceEmailFailureMessage(error) {
  const message = String(error?.message || "");
  if (message.includes("Central email relay")) return message;
  return "Email could not be sent by the central relay. Check its deployment and logs.";
}

async function updateDeviceAccess(database, access, input = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin can manage device access." };
  }
  const deviceId = String(input.deviceId || "").trim();
  const action = String(input.deviceAction || input.action || "");
  if (!deviceId || deviceId.length > 100) return { ok: false, message: "Choose a valid device." };
  if (!["approve", "reject", "revoke", "resend-email"].includes(action)) {
    return { ok: false, message: "Choose a valid device access action." };
  }
  await ensureMonitoringStorage(database);
  const collection = database.collection("systemDeviceAccess");
  const request = await collection.findOne({ deviceId });
  if (!request) {
    return { ok: false, message: "This device access request no longer exists. Refresh and try again." };
  }
  if (action === "resend-email") {
    if (request.status !== "pending") return { ok: false, message: "Only pending device requests can be emailed." };
    try {
      await sendDeviceAccessRequestEmail(request);
      await collection.updateOne(
        { deviceId, status: "pending" },
        {
          $set: { emailNotificationStatus: "sent", emailNotifiedAt: new Date(), updatedAt: new Date() },
          $unset: { emailNotificationError: "" },
        },
      );
      return { ok: true, status: "pending", emailSent: true };
    } catch (error) {
      const emailNotificationError = deviceEmailFailureMessage(error);
      await collection.updateOne(
        { deviceId, status: "pending" },
        { $set: { emailNotificationStatus: "failed", emailNotificationError, updatedAt: new Date() } },
      );
      return { ok: false, message: emailNotificationError };
    }
  }
  if (action === "approve" && request.status === "approved") return { ok: true, status: "approved" };
  if (action === "reject" && request.status !== "pending") {
    return { ok: false, message: "Only pending device requests can be rejected." };
  }
  if (action === "revoke" && request.status !== "approved") {
    return { ok: false, message: "Only approved devices can be revoked." };
  }

  const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "revoked";
  const now = new Date();
  const result = await collection.updateOne(
    { deviceId, status: request.status },
    {
      $set: {
        status,
        updatedAt: now,
        decidedAt: now,
        decidedBy: {
          userId: String(access.user._id),
          name: String(access.user.name || access.user.username || "Admin"),
        },
      },
    },
  );
  if (!result.matchedCount) return { ok: false, message: "This device request changed. Refresh and try again." };
  await recordMonitoringEvent(database, access, {
    category: "activity",
    severity: "info",
    message: `Device access ${status}`,
    details: {
      entity: "device",
      targetName: String(request.deviceName || "Device").slice(0, 120),
      requestId: String(request.requestId || "").slice(0, 120),
    },
  });
  return { ok: true, status };
}

function readMetric(metrics, key, fallback = 0, maximum = Number.MAX_SAFE_INTEGER) {
  const value = Number(metrics?.[key]);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, maximum) : fallback;
}

function readTextMetric(metrics, key, fallback, maximum) {
  const value = metrics?.[key];
  return typeof value === "string" ? value.trim().slice(0, maximum) : fallback;
}

function clientTelemetry(input = {}) {
  const metrics = input.telemetry && typeof input.telemetry === "object" ? input.telemetry : {};
  return {
    app: {
      cpuPercent: readMetric(metrics.app, "cpuPercent", 0, 1000),
      memoryBytes: readMetric(metrics.app, "memoryBytes"),
      uptimeSeconds: readMetric(metrics.app, "uptimeSeconds"),
    },
    system: {
      totalMemoryBytes: readMetric(metrics.system, "totalMemoryBytes"),
      usedMemoryBytes: readMetric(metrics.system, "usedMemoryBytes"),
      uptimeSeconds: readMetric(metrics.system, "uptimeSeconds"),
    },
    runtime: {
      appVersion: readTextMetric(metrics.runtime, "appVersion", "", 40),
      electronVersion: readTextMetric(metrics.runtime, "electronVersion", "", 40),
      nodeVersion: readTextMetric(metrics.runtime, "nodeVersion", "", 40),
      platform: readTextMetric(metrics.runtime, "platform", "", 160),
    },
  };
}

async function snapshot(database, access, input = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin session can access system monitoring." };
  }
  const telemetry = clientTelemetry(input);
  const accountCounts = { total: 0, active: 0, online: 0, locked: 0, inactive: 0 };
  let databaseStatus = "connected";
  let databaseHealthMessage = "";
  let databaseLatencyMs = null;
  let accounts = [];
  let sessions = [];
  let deviceAccessRequests = [];
  let events = [];
  let sharedSecurityEventCount = 0;
  const databaseStartedAt = performance.now();

  try {
    await database.command({ ping: 1 });
    databaseLatencyMs = Math.round(performance.now() - databaseStartedAt);
    await ensureMonitoringStorage(database);

    const usersCollection = database.collection("users");
    const eventsCollection = database.collection("systemMonitoringEvents");
    const sessionsCollection = database.collection("systemMonitoringSessions");
    const deviceAccessCollection = database.collection("systemDeviceAccess");
    const now = new Date();
    const expiredSessions = await sessionsCollection.updateMany(
      { status: "online", onlineUntil: { $lte: now } },
      { $set: { status: "offline", endedAt: now, endReason: "Heartbeat expired" } },
    );
    if (expiredSessions.modifiedCount) {
      await recordMonitoringEvent(database, access, {
        category: "activity",
        severity: "warning",
        message: `${expiredSessions.modifiedCount} device session(s) stopped sending heartbeats.`,
        details: { sessions: expiredSessions.modifiedCount },
      });
    }

    const [userDocuments, eventDocuments, securityEventsTotal, sessionDocuments, deviceAccessDocuments] = await Promise.all([
      usersCollection.find(
        {},
        { projection: { name: 1, username: 1, role: 1, isActive: 1, isLocked: 1, failedLoginAttempts: 1, lastSeenAt: 1, onlineUntil: 1 } },
      ).sort({ lastSeenAt: -1, name: 1 }).toArray(),
      eventsCollection.find(
        {},
        { projection: { _id: 0, id: 1, category: 1, severity: 1, message: 1, timestamp: 1, userId: 1, userName: 1, userRole: 1, sessionId: 1, deviceId: 1, deviceName: 1, details: 1 } },
      ).sort({ timestamp: -1 }).limit(MONITORING_EVENT_LIMIT).toArray(),
      eventsCollection.countDocuments({
        category: "security",
        timestamp: { $gte: new Date(Date.now() - MONITORING_RETENTION_SECONDS * 1000) },
      }),
      sessionsCollection.find(
        {},
        { projection: { _id: 0, sessionId: 1, userId: 1, userName: 1, userRole: 1, deviceId: 1, deviceName: 1, operatingSystem: 1, architecture: 1, cpuModel: 1, cpuCores: 1, systemCpuPercent: 1, systemMemoryBytes: 1, systemMemoryUsedBytes: 1, appCpuPercent: 1, appMemoryBytes: 1, appUptimeSeconds: 1, appVersion: 1, electronVersion: 1, nodeVersion: 1, databaseLatencyMs: 1, currentPage: 1, pageOpenedAt: 1, startedAt: 1, lastSeenAt: 1, onlineUntil: 1, status: 1 } },
      ).sort({ lastSeenAt: -1 }).limit(500).toArray(),
      deviceAccessCollection.find(
        {},
        { projection: { _id: 0, deviceId: 1, requestId: 1, status: 1, deviceName: 1, operatingSystem: 1, architecture: 1, appVersion: 1, databaseName: 1, databaseFingerprint: 1, requestedBy: 1, requestedUsers: 1, createdAt: 1, updatedAt: 1, decidedAt: 1, decidedBy: 1, emailNotificationStatus: 1, emailNotificationError: 1 } },
      ).sort({ updatedAt: -1 }).limit(300).toArray(),
    ]);

    const userById = new Map(userDocuments.map((account) => [String(account._id), account]));
    sessions = sessionDocuments.map((session) => {
      const user = userById.get(String(session.userId));
      const accountActive = user?.isActive !== false;
      const online = accountActive && session.status === "online" && session.onlineUntil && new Date(session.onlineUntil) > now;
      return {
        ...session,
        userName: String(user?.name || session.userName || "Unknown account"),
        userRole: String(user?.role || session.userRole || "Unknown"),
        status: !accountActive ? "inactive" : online ? "online" : "offline",
      };
    });
    const usersWithOnlineSessions = new Set(
      sessions.filter((session) => session.status === "online").map((session) => String(session.userId)),
    );
    for (const user of userDocuments) {
      const userId = String(user._id);
      const online = user.isActive !== false && user.onlineUntil && new Date(user.onlineUntil) > now;
      if (!online || usersWithOnlineSessions.has(userId)) continue;
      sessions.push({
        sessionId: `account-${userId}`,
        userId,
        userName: String(user.name || user.username || "Unknown account"),
        userRole: String(user.role || "Unknown"),
        deviceName: "Device details unavailable",
        operatingSystem: "Unknown OS",
        architecture: "Unknown arch",
        appVersion: "",
        electronVersion: "",
        nodeVersion: "",
        currentPage: "Unknown",
        lastSeenAt: user.lastSeenAt || user.onlineUntil,
        startedAt: user.lastSeenAt || user.onlineUntil,
        status: "online",
        telemetryAvailable: false,
      });
    }

    const onlineAccounts = new Set(sessions
      .filter((session) => session.status === "online")
      .map((session) => String(session.userId)));
    accounts = userDocuments.map((account) => {
      const active = account.isActive !== false;
      const online = active && (onlineAccounts.has(String(account._id))
        || (account.onlineUntil && new Date(account.onlineUntil) > now));
      if (active) accountCounts.active += 1;
      else accountCounts.inactive += 1;
      if (online) accountCounts.online += 1;
      if (account.isLocked === true) accountCounts.locked += 1;
      return {
        id: String(account._id),
        name: String(account.name || account.username || "Unknown account"),
        username: String(account.username || ""),
        role: String(account.role || "Unknown"),
        status: !active ? "inactive" : account.isLocked === true ? "locked" : online ? "online" : "offline",
        failedLoginAttempts: Math.max(0, Number(account.failedLoginAttempts) || 0),
        lastSeenAt: account.lastSeenAt || null,
      };
    });
    accountCounts.total = accounts.length;
    deviceAccessRequests = deviceAccessDocuments;
    events = eventDocuments;
    sharedSecurityEventCount = securityEventsTotal;
  } catch (error) {
    if (databaseStatus === "connected" && databaseLatencyMs === null) {
      databaseStatus = "disconnected";
      databaseHealthMessage = `${error.name || "DatabaseError"}: ${String(error.message || "Database health check failed.")
        .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "MongoDB connection URI")
        .slice(0, 300)}`;
      console.error("Monitoring database health check failed:", error.name || "DatabaseError");
    } else {
      console.error("Could not collect monitoring data:", error.name || "MonitoringError");
      return { ok: false, message: "Monitoring history could not be loaded. Check local application storage." };
    }
  }

  const dbName = String(database.databaseName || process.env.MONGODB_DB || "qa_sys").slice(0, 100);
  return {
    ok: true,
    snapshot: {
      database: { status: databaseStatus, latencyMs: databaseLatencyMs, message: databaseHealthMessage },
      app: telemetry.app,
      system: telemetry.system,
      runtime: {
        ...telemetry.runtime,
        databaseName: dbName,
        databaseFingerprint: "CENTRAL",
      },
      eventCounts: {
        security: databaseStatus === "connected" ? sharedSecurityEventCount : 0,
      },
      accountCounts,
    },
    accounts,
    sessions: databaseStatus === "connected" ? sessions : [],
    deviceAccessRequests,
    events,
  };
}

async function report(database, access, input = {}) {
  await recordMonitoringEvent(database, access, {
    category: "application",
    severity: "error",
    message: input.message,
  });
  return { ok: true };
}

async function handleAction(database, access, action, input = {}) {
  if (action === "monitoring:track-page") return trackPage(database, access, input);
  if (action === "monitoring:device-access-update") return updateDeviceAccess(database, access, input);
  if (action === "monitoring:snapshot") return snapshot(database, access, input);
  if (action === "monitoring:report") return report(database, access, input);
  return null;
}

function requiredPageForAction(action) {
  if (action === "monitoring:snapshot" || action === "monitoring:device-access-update") return "Monitoring";
  return "";
}

module.exports = async function desktopMonitoring(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const action = String(request.body?.action || "");
    const access = await authorizeSession(request, database, requiredPageForAction(action));
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const result = await handleAction(database, access, action, request.body || {});
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported monitoring operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    console.error("Central desktop monitoring request failed:", error?.name || "MonitoringError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Monitoring data could not be loaded from the central service." });
  }
};

module.exports.helpers = {
  ACCOUNT_PAGES,
  clientTelemetry,
  createMonitoringEvent,
  ensureMonitoringStorage,
  handleAction,
  requiredPageForAction,
  report,
  snapshot,
  trackPage,
  updateDeviceAccess,
};
