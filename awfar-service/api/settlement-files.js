const { ObjectId, MongoClient } = require("mongodb");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const MAX_ARCHIVE_SIZE = 150 * 1024 * 1024;
const FILE_ID_PATTERN = /^[\da-f-]{36}$/i;
const USER_ID_PATTERN = /^[\da-f]{24}$/i;
const SESSION_ID_PATTERN = /^[\da-f-]{36}$/i;

let mongoClientPromise;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("The central file service is missing its database configuration.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

function getFileServerConfig() {
  const serverUrl = String(process.env.SERVER_URL || "").trim().replace(/\/+$/, "");
  const token = String(process.env.API_Filess_Server || "").trim();
  if (!serverUrl || !token) throw new Error("The central file service is missing its file-server configuration.");
  const baseUrl = new URL(serverUrl);
  if (baseUrl.protocol !== "https:") throw new Error("The public file-server address must use HTTPS.");
  return { baseUrl, token };
}

function getSafeErrorMessage(error) {
  return String(error?.message || "")
    .replace(/mongodb(?:\+srv)?:\/\/[^\s"'<>]+/gi, "[MongoDB connection string redacted]")
    .slice(0, 300);
}

function hasHesmPermission(user) {
  if (!["Admin", "Quality", "Team Leader", "Manager", "Back Office", "Back Office Manager"].includes(user.role)) return false;
  if (["Admin", "Quality", "Back Office", "Back Office Manager"].includes(user.role)) return true;
  if (Array.isArray(user.permissions?.pages)) return user.permissions.pages.includes("حسم");
  return true;
}

async function qualityCanAccessSettlementArchive(database, userId, employeeId) {
  const teams = await database.collection("teams").find(
    { qualityOwnerId: String(userId) },
    { projection: { _id: 1 } },
  ).toArray();
  const teamIds = teams.map((team) => String(team._id));
  if (!teamIds.length) return false;
  const sharedSettlement = await database.collection("hesmSettlements").findOne({
    teamIds: { $in: teamIds },
    "participants.id": String(employeeId),
  }, { projection: { _id: 1 } });
  return Boolean(sharedSettlement);
}

async function getAuthorizedRequest(request, database) {
  const userId = String(request.body?.userId || "").trim();
  const sessionId = String(request.body?.sessionId || "").trim();
  const employeeId = String(request.body?.employeeId || "").trim();
  if (!USER_ID_PATTERN.test(userId) || !SESSION_ID_PATTERN.test(sessionId) || !ObjectId.isValid(employeeId)) {
    return { status: 401, message: "Sign in again to access settlement files." };
  }

  const now = new Date();
  const [user, session, workspace] = await Promise.all([
    database.collection("users").findOne(
      { _id: new ObjectId(userId), isActive: { $ne: false }, isLocked: { $ne: true } },
      { projection: { role: 1, permissions: 1, teamIds: 1 } },
    ),
    database.collection("systemMonitoringSessions").findOne({
      sessionId,
      userId,
      status: "online",
      onlineUntil: { $gt: now },
    }, { projection: { _id: 1 } }),
    database.collection("workspaceSettings").findOne(
      { _id: "workspace", maintenanceEnabled: true },
      { projection: { _id: 1 } },
    ),
  ]);
  if (!user || !session) {
    return { status: 403, message: "Your sign-in session is no longer active. Sign in again before accessing this settlement file." };
  }
  if (workspace) {
    return { status: 403, message: "Settlement file access is paused during workspace maintenance." };
  }
  if (!hasHesmPermission(user)) {
    return { status: 403, message: "Your account role cannot access settlement files." };
  }

  const employee = await database.collection("employees").findOne(
    { _id: new ObjectId(employeeId) },
    { projection: { teamId: 1, code3cx: 1, awfarCode: 1, hesmArchive: 1 } },
  );
  const teamId = String(employee?.teamId || "");
  if (!employee || !ObjectId.isValid(teamId)) {
    return { status: 404, message: "The employee is no longer available." };
  }
  const team = await database.collection("teams").findOne(
    { _id: new ObjectId(teamId) },
    { projection: { qualityOwnerId: 1 } },
  );
  let teamIsInScope = user.role === "Admin"
    || user.role === "Manager"
    || user.role === "Back Office"
    || user.role === "Back Office Manager"
    || (user.role === "Team Leader" && (user.teamIds || []).some((id) => String(id) === teamId));
  if (user.role === "Quality") {
    teamIsInScope = await qualityCanAccessSettlementArchive(database, userId, employeeId);
  }
  if (!team || !teamIsInScope) {
    return { status: 403, message: "Your account cannot access files for this employee." };
  }

  return {
    user,
    employee,
    employeeId,
    employeeNumber: String(employee.code3cx || employee.awfarCode || employeeId),
  };
}

function getServerFileUrl(baseUrl, fileId, suffix = "") {
  const url = new URL(`/api/files/${encodeURIComponent(fileId)}${suffix}`, baseUrl);
  return url.toString();
}

function getPublicUploadUrl(value, fileId, baseUrl) {
  let sourceUrl;
  try {
    sourceUrl = new URL(String(value || ""));
  } catch {
    return null;
  }

  const expectedPath = `/api/files/upload-tickets/${encodeURIComponent(fileId)}`;
  const tokenValues = sourceUrl.searchParams.getAll("token");
  if (!["http:", "https:"].includes(sourceUrl.protocol)
    || sourceUrl.pathname.replace(/\/+$/, "") !== expectedPath
    || sourceUrl.username
    || sourceUrl.password
    || sourceUrl.hash
    || tokenValues.length !== 1
    || !tokenValues[0]
    || [...sourceUrl.searchParams.keys()].some((key) => key !== "token")) {
    return null;
  }

  const publicUrl = new URL(expectedPath, baseUrl.origin);
  publicUrl.searchParams.set("token", tokenValues[0]);
  return publicUrl;
}

function getSafeFileServerError(result, fileName, employeeNumber) {
  let message = String(result?.message || result?.error || result?.detail || "");
  for (const value of [fileName, employeeNumber]) {
    if (value) message = message.split(value).join("[redacted]");
  }
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/([?&]token=)[^&\s]+/gi, "$1[redacted]")
    .slice(0, 200);
}

async function handleTicket(request, response, database, config) {
  const access = await getAuthorizedRequest(request, database);
  if (access.status) return response.status(access.status).json({ ok: false, message: access.message });
  if (!["Admin", "Back Office", "Back Office Manager"].includes(access.user.role)) {
    return response.status(403).json({ ok: false, message: "Only Admin, Back Office, and Back Office Manager accounts can upload settlement archives." });
  }

  const fileName = String(request.body?.fileName || "").trim();
  const size = Number(request.body?.size);
  const contentType = String(request.body?.contentType || "").trim().toLowerCase();
  if (!fileName || fileName.length > 255 || /[\\/\r\n]/.test(fileName)
    || !fileName.toLowerCase().endsWith(".zip")
    || !Number.isSafeInteger(size) || size < 1 || size > MAX_ARCHIVE_SIZE
    || contentType !== "application/zip") {
    return response.status(400).json({ ok: false, message: "Choose a ZIP archive no larger than 150 MiB." });
  }

  const serverResponse = await fetch(new URL("/api/files/upload-tickets", config.baseUrl), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      fileName,
      size,
      contentType,
      employeeNumber: access.employeeNumber,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const result = await serverResponse.json().catch(() => null);
  const fileId = String(result?.fileId || "").trim();
  const validFileId = FILE_ID_PATTERN.test(fileId);
  const uploadUrl = validFileId ? getPublicUploadUrl(result?.uploadUrl, fileId, config.baseUrl) : null;
  if (serverResponse.status !== 201 || !validFileId || !uploadUrl) {
    console.error(
      "File server did not create a valid settlement upload ticket:",
      serverResponse.status,
      getSafeFileServerError(result, fileName, access.employeeNumber),
    );
    const invalidUrl = validFileId && !uploadUrl;
    return response.status(502).json({
      ok: false,
      message: invalidUrl
        ? "The file server returned an invalid upload address."
        : "The file server could not create a secure upload ticket.",
    });
  }

  response.setHeader("Cache-Control", "no-store");
  return response.status(201).json({
    ok: true,
    ticket: {
      fileId,
      uploadUrl: uploadUrl.toString(),
      expiresAt: result.expiresAt || null,
      employeeNumber: access.employeeNumber,
    },
  });
}

async function handleMetadata(request, response, database, config) {
  const access = await getAuthorizedRequest(request, database);
  if (access.status) return response.status(access.status).json({ ok: false, message: access.message });
  const fileId = String(request.body?.fileId || "").trim();
  if (!FILE_ID_PATTERN.test(fileId) || String(access.employee.hesmArchive?.fileId || "") !== fileId) {
    return response.status(404).json({ ok: false, message: "This employee has no matching archive." });
  }

  const serverResponse = await fetch(getServerFileUrl(config.baseUrl, fileId), {
    headers: { Authorization: `Bearer ${config.token}`, Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!serverResponse.ok) {
    console.error("File server metadata request failed:", serverResponse.status);
    return response.status(502).json({ ok: false, message: "Archive information could not be loaded." });
  }
  const body = await serverResponse.json().catch(() => null);
  const file = body?.file || body;
  if (!file || typeof file !== "object" || String(file.fileId || file.id || fileId) !== fileId) {
    return response.status(502).json({ ok: false, message: "The file server returned invalid archive information." });
  }
  return response.status(200).json({
    ok: true,
    file: {
      fileId: String(file.fileId || file.id || fileId),
      name: String(file.name || ""),
      contentType: String(file.contentType || ""),
      size: Number(file.size || 0),
      employeeNumber: String(file.employeeNumber || access.employeeNumber),
      uploadedAt: file.uploadedAt || file.uploaded_at || null,
      expiresAt: file.expiresAt || file.expires_at || null,
    },
  });
}

async function handleDownload(request, response, database, config) {
  const access = await getAuthorizedRequest(request, database);
  if (access.status) return response.status(access.status).json({ ok: false, message: access.message });
  const fileId = String(request.body?.fileId || "").trim();
  if (!FILE_ID_PATTERN.test(fileId) || String(access.employee.hesmArchive?.fileId || "") !== fileId) {
    return response.status(404).json({ ok: false, message: "This employee has no matching archive." });
  }

  const serverResponse = await fetch(getServerFileUrl(config.baseUrl, fileId, "/download"), {
    headers: { Authorization: `Bearer ${config.token}` },
    signal: AbortSignal.timeout(15 * 60_000),
  });
  if (!serverResponse.ok || !serverResponse.body) {
    console.error("File server download failed:", serverResponse.status);
    return response.status(502).json({ ok: false, message: "The employee archive could not be downloaded." });
  }

  response.statusCode = serverResponse.status;
  response.setHeader("Content-Type", serverResponse.headers.get("content-type") || "application/octet-stream");
  response.setHeader("Cache-Control", "no-store");
  const contentLength = serverResponse.headers.get("content-length");
  if (contentLength && /^\d+$/.test(contentLength)) response.setHeader("Content-Length", contentLength);
  try {
    await pipeline(Readable.fromWeb(serverResponse.body), response);
  } catch (error) {
    console.error("Could not stream an employee archive:", error.name || "StreamError");
    if (!response.destroyed) response.destroy();
  }
}

module.exports = async function settlementFiles(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ ok: false, message: "Method not allowed." });
  }
  if (!String(process.env.MONGODB_URI || "").trim()) {
    return response.status(503).json({ ok: false, message: "The central file service is missing its database configuration." });
  }

  let config;
  try {
    config = getFileServerConfig();
  } catch (error) {
    return response.status(503).json({ ok: false, message: error.message });
  }

  try {
    const client = await getMongoClient();
    const database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const action = String(request.body?.action || "");
    if (action === "ticket") return await handleTicket(request, response, database, config);
    if (action === "metadata") return await handleMetadata(request, response, database, config);
    if (action === "download") return await handleDownload(request, response, database, config);
    return response.status(400).json({ ok: false, message: "Choose a valid settlement file operation." });
  } catch (error) {
    console.error(
      "Central settlement file request failed:",
      error.name || "FileServiceError",
      error.code || "",
      getSafeErrorMessage(error),
    );
    return response.status(503).json({ ok: false, message: "The settlement file service is temporarily unavailable." });
  }
};

module.exports.helpers = { qualityCanAccessSettlementArchive };
