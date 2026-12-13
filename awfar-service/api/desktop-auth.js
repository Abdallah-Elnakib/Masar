const bcrypt = require("bcryptjs");
const { randomUUID } = require("node:crypto");
const { ObjectId } = require("mongodb");
const {
  authorizeSession,
  getDatabase,
  getBearerToken,
  methodNotAllowed,
  sendJson,
  serializeUser,
} = require("../lib/desktop-api.cjs");

const AUTHORIZED_ROLES = new Set([
  "Admin",
  "HR",
  "Quality",
  "Team Leader",
  "Manager",
  "Back Office",
  "Back Office Manager",
]);

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function deviceUser(user) {
  return {
    userId: String(user._id),
    name: String(user.name || user.username || user.email || "User"),
    username: String(user.username || ""),
    role: String(user.role || ""),
  };
}

async function themeAppearance(database, body = {}) {
  const identifier = String(body.identifier || "").trim().toLowerCase();
  const defaultAppearance = { color: "#3f685b", shade: 0, opacity: 1 };
  if (!identifier || identifier.length > 254) {
    return { status: 200, body: { ok: true, appearance: defaultAppearance } };
  }
  const user = await database.collection("users").findOne({
    $or: [
      { usernameLower: identifier },
      { username: { $regex: `^${escapedRegex(identifier)}$`, $options: "i" } },
      { email: identifier },
    ],
    isActive: { $ne: false },
  }, { projection: { themeAppearance: 1 } });
  const appearance = user?.themeAppearance || {};
  const color = String(appearance.color || "").trim().toLowerCase();
  const shade = Number(appearance.shade);
  const opacity = Number(appearance.opacity);
  return {
    status: 200,
    body: {
      ok: true,
      appearance: {
        color: /^#[0-9a-f]{6}$/.test(color) ? color : defaultAppearance.color,
        shade: Number.isFinite(shade) && shade >= -20 && shade <= 20 ? shade : defaultAppearance.shade,
        opacity: Number.isFinite(opacity) && opacity >= 0.3 && opacity <= 1 ? opacity : defaultAppearance.opacity,
      },
    },
  };
}

async function ensureDeviceRequest(database, body, user) {
  const deviceId = String(body.deviceId || "").trim();
  if (!/^[\da-f-]{36}$/i.test(deviceId)) {
    return { status: "unavailable", message: "This device could not be identified securely." };
  }
  const collection = database.collection("systemDeviceAccess");
  await collection.createIndex({ deviceId: 1 }, { unique: true, name: "system_device_access_device_unique" });
  let existing = await collection.findOne({ deviceId });
  if (!existing) {
    const now = new Date();
    const metrics = body.device && typeof body.device === "object" ? body.device : {};
    const request = {
      deviceId,
      requestId: randomUUID(),
      status: "pending",
      deviceName: String(metrics.deviceName || "Desktop device").slice(0, 120),
      operatingSystem: String(metrics.operatingSystem || "").slice(0, 80),
      architecture: String(metrics.architecture || "").slice(0, 40),
      appVersion: String(body.appVersion || "").slice(0, 40),
      databaseName: "qa_sys",
      databaseFingerprint: "CENTRAL",
      requestedBy: {
        ...deviceUser(user),
        email: String(user.email || ""),
      },
      requestedUsers: [{
        ...deviceUser(user),
      }],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await collection.insertOne(request);
      existing = request;
    } catch (error) {
      if (error.code !== 11000) throw error;
      existing = await collection.findOne({ deviceId });
    }
  }
  if (existing?.status === "pending") {
    await collection.updateOne(
      { deviceId, status: "pending" },
      {
        $addToSet: { requestedUsers: deviceUser(user) },
        $set: { lastRequestedAt: new Date() },
      },
    );
  }
  return {
    status: String(existing?.status || "pending"),
    requestId: String(existing?.requestId || ""),
    emailSent: existing?.emailNotificationStatus === "sent",
  };
}

async function login(database, body) {
  const identifier = String(body.identifier || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!identifier || !password || identifier.length > 254 || password.length > 1024) {
    return { status: 400, body: { ok: false, message: "Enter your username and password." } };
  }
  const escapedIdentifier = escapedRegex(identifier);
  const user = await database.collection("users").findOne({
    $or: [
      { usernameLower: identifier },
      { username: { $regex: `^${escapedIdentifier}$`, $options: "i" } },
      { email: identifier },
    ],
    isActive: { $ne: false },
  });
  if (user?.isLocked) {
    return { status: 403, body: { ok: false, message: "This account has been locked due to multiple failed login attempts. Please contact an administrator." } };
  }
  if (!user || typeof user.passwordHash !== "string" || !(await bcrypt.compare(password, user.passwordHash))) {
    if (user && user.role !== "Admin") {
      const failedAttempts = (Number(user.failedLoginAttempts) || 0) + 1;
      const set = { failedLoginAttempts: failedAttempts };
      if (failedAttempts >= 3) {
        set.isLocked = true;
        set.lockedAt = new Date();
      }
      await database.collection("users").updateOne({ _id: user._id }, { $set: set });
      if (failedAttempts >= 3) {
        return { status: 403, body: { ok: false, message: "This account has been locked due to multiple failed login attempts. Please contact an administrator." } };
      }
    }
    return { status: 401, body: { ok: false, message: "The username or password is incorrect." } };
  }
  if (!AUTHORIZED_ROLES.has(user.role)) {
    return { status: 403, body: { ok: false, message: "This account does not have an authorized role." } };
  }
  if (user.role !== "Admin") {
    await database.collection("users").updateOne(
      { _id: user._id },
      { $set: { failedLoginAttempts: 0, isLocked: false, lockedAt: null } },
    );
    const workspace = await database.collection("workspaceSettings").findOne(
      { _id: "workspace" },
      { projection: { maintenanceEnabled: 1, maintenanceReason: 1 } },
    );
    if (workspace?.maintenanceEnabled) {
      return {
        status: 403,
        body: {
          ok: false,
          maintenance: true,
          maintenanceReason: String(workspace.maintenanceReason || "Workspace access is temporarily paused by an Admin."),
        },
      };
    }
    const access = await ensureDeviceRequest(database, body, user);
    if (access.status !== "approved") {
      if (access.status === "rejected" || access.status === "revoked") {
        return { status: 403, body: { ok: false, message: `Access from this device was ${access.status}. Contact an Admin if you think this was a mistake.` } };
      }
      return {
        status: 403,
        body: {
          ok: false,
          deviceApprovalRequired: true,
          deviceAccessRequest: {
            requestId: access.requestId,
            deviceId: String(body.deviceId || ""),
            emailSent: access.emailSent,
          },
          message: "This device is waiting for Admin approval. The request is available in System Monitor.",
        },
      };
    }
  }

  const now = new Date();
  const sessionId = randomUUID();
  const deviceId = String(body.deviceId || "").trim();
  const device = body.device && typeof body.device === "object" ? body.device : {};
  const timeZone = String(body.timeZone || "UTC").slice(0, 80);
  const onlineUntil = new Date(now.getTime() + 60_000);
  await database.collection("systemMonitoringSessions").createIndex(
    { sessionId: 1 },
    { unique: true, name: "monitoring_session_id_unique" },
  );
  await Promise.all([
    database.collection("users").updateOne(
      { _id: user._id },
      { $set: { lastSeenAt: now, onlineUntil, appVersion: String(body.appVersion || "").slice(0, 40), appVersionUpdatedAt: now } },
    ),
    database.collection("systemMonitoringSessions").insertOne({
      sessionId,
      userId: String(user._id),
      userName: String(user.name || user.username || user.email || "User"),
      userRole: String(user.role || ""),
      deviceId,
      timeZone,
      deviceName: String(device.deviceName || "Desktop device").slice(0, 120),
      operatingSystem: String(device.operatingSystem || "").slice(0, 80),
      architecture: String(device.architecture || "").slice(0, 40),
      currentPage: "Dashboard",
      pageOpenedAt: now,
      startedAt: now,
      lastSeenAt: now,
      onlineUntil,
      status: "online",
    }),
  ]);
  return { status: 200, body: { ok: true, sessionId, user: serializeUser(user) } };
}

async function heartbeat(database, sessionId) {
  const now = new Date();
  const sessions = database.collection("systemMonitoringSessions");
  const session = await sessions.findOne({
    sessionId,
    $or: [
      { status: "online" },
      { status: "offline", endReason: "Heartbeat expired" },
    ],
  });
  if (!session) return { status: 401, body: { ok: false, inactive: true, sessionExpired: true } };
  const users = database.collection("users");
  const user = await users.findOne({
    _id: ObjectId.isValid(String(session.userId)) ? new ObjectId(String(session.userId)) : null,
    isActive: { $ne: false },
    isLocked: { $ne: true },
  });
  if (!user || !AUTHORIZED_ROLES.has(user.role)) {
    await database.collection("systemMonitoringSessions").updateOne(
      { sessionId },
      { $set: { status: "offline", onlineUntil: now, endedAt: now, endReason: "Account is no longer active" } },
    );
    return { status: 401, body: { ok: false, inactive: true, accountInactive: true } };
  }
  if (user.role !== "Admin") {
    const [workspace, device] = await Promise.all([
      database.collection("workspaceSettings").findOne(
        { _id: "workspace", maintenanceEnabled: true },
        { projection: { maintenanceReason: 1 } },
      ),
      database.collection("systemDeviceAccess").findOne(
        { deviceId: session.deviceId },
        { projection: { status: 1 } },
      ),
    ]);
    if (workspace || device?.status !== "approved") {
      await database.collection("systemMonitoringSessions").updateOne(
        { sessionId },
        { $set: { status: "offline", onlineUntil: now, endedAt: now, endReason: "Workspace or device access revoked" } },
      );
      return {
        status: 403,
        body: workspace
          ? { ok: false, inactive: true, maintenance: true, maintenanceReason: String(workspace.maintenanceReason || "Workspace access is temporarily paused by an Admin.") }
          : { ok: false, inactive: true, deviceApprovalRequired: true },
      };
    }
  }
  const onlineUntil = new Date(now.getTime() + 60_000);
  const activeSessionFilter = session.status === "online"
    ? { sessionId, status: "online" }
    : { sessionId, status: "offline", endReason: "Heartbeat expired" };
  const sessionUpdate = await sessions.updateOne(activeSessionFilter, {
    $set: {
      status: "online",
      lastSeenAt: now,
      onlineUntil,
      userName: String(user.name || user.username || user.email || "User"),
      userRole: user.role,
      endedAt: null,
      endReason: null,
    },
  });
  if (!sessionUpdate.matchedCount) return { status: 401, body: { ok: false, inactive: true, sessionExpired: true } };
  await users.updateOne({ _id: user._id }, { $set: { lastSeenAt: now, onlineUntil } });
  return { status: 200, body: { ok: true, role: user.role, permissions: serializeUser(user).permissions } };
}

async function logout(database, sessionId) {
  if (!sessionId) return { status: 401, body: { ok: false } };
  const now = new Date();
  const session = await database.collection("systemMonitoringSessions").findOneAndUpdate(
    {
      sessionId,
      $or: [
        { status: "online" },
        { status: "offline", endReason: "Heartbeat expired" },
      ],
    },
    { $set: { status: "offline", endedAt: now, onlineUntil: now, lastSeenAt: now, endReason: "Signed out" } },
    { returnDocument: "before", projection: { userId: 1 } },
  );
  const previous = session?.value || session;
  if (previous?.userId) {
    const activeSessions = await database.collection("systemMonitoringSessions").countDocuments({
      userId: String(previous.userId),
      status: "online",
      onlineUntil: { $gt: now },
    });
    if (!activeSessions) {
      await database.collection("users").updateOne(
        { _id: ObjectId.isValid(String(previous.userId)) ? new ObjectId(String(previous.userId)) : null },
        { $set: { onlineUntil: now, lastSeenAt: now } },
      );
    }
  }
  return { status: 200, body: { ok: true } };
}

async function trackPage(request, database, sessionId) {
  const page = String(request.body?.page || "");
  const access = await authorizeSession(request, database);
  if (!access.ok) return { status: access.status, body: { ok: false, message: access.message } };
  if (![
    "Dashboard", "Teams", "Employees", "HR Report", "Alerts", "Red Zone Report", "Response Time",
    "Talking Time", "Calls Tracking", "Quality Evaluation", "Quality Tracking", "Quality Daily Tasks",
    "حسم", "Awfar Kanban", "Coaching", "Training", "Performance", "Reports", "Monitoring",
    "Support", "AI Support", "Team Leader", "Custom KPI", "Settings",
  ].includes(page)) {
    return { status: 400, body: { ok: false, message: "This page activity could not be recorded." } };
  }
  if (access.user.role !== "Admin" && !access.permissions.pages.includes(page)) {
    return { status: 403, body: { ok: false, message: "Your account is not authorized to open this page." } };
  }
  const now = new Date();
  await database.collection("systemMonitoringSessions").updateOne(
    { sessionId, status: "online" },
    { $set: { currentPage: page, pageOpenedAt: now } },
  );
  return { status: 200, body: { ok: true } };
}

module.exports = async function desktopAuth(request, response) {
  if (methodNotAllowed(request, response)) return;
  const action = String(request.body?.action || "");
  try {
    const database = await getDatabase();
    let result;
    if (action === "theme-appearance") result = await themeAppearance(database, request.body || {});
    else if (action === "login") result = await login(database, request.body || {});
    else {
      const token = getBearerToken(request);
      if (!token) return sendJson(response, 401, { ok: false, message: "Sign in again before continuing." });
      if (action === "heartbeat") result = await heartbeat(database, token);
      else if (action === "logout") result = await logout(database, token);
      else if (action === "track-page") result = await trackPage(request, database, token);
      else return sendJson(response, 400, { ok: false, message: "Unsupported desktop authentication action." });
    }
    return sendJson(response, result.status, result.body);
  } catch (error) {
    console.error("Central desktop authentication request failed:", error.name || "AuthError", error.code || "");
    return sendJson(response, 503, { ok: false, message: "The central sign-in service is temporarily unavailable." });
  }
};

module.exports.helpers = { heartbeat, login, logout, themeAppearance, trackPage };
