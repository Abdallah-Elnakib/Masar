const { ObjectId, MongoClient } = require("mongodb");

const AWFAR_API_URL = "https://whatsapi.awfar.io/api/instance/platformInformation";
const REPORT_CACHE_MS = 60_000;
const REQUEST_TIMEOUT_MS = 30_000;

let mongoClientPromise;
let cachedPayload = null;
let cachedAt = 0;
let inFlightRequest = null;
let retryAt = 0;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("Missing central database configuration.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

function hasAwfarPermission(user) {
  if (user.isActive === false || user.isLocked === true) return false;
  const pages = user.permissions?.pages;
  if (Array.isArray(pages)) return pages.includes("Awfar Kanban") || pages.includes("Quality Daily Tasks");
  return ["Admin", "Quality", "Team Leader", "Manager"].includes(user.role);
}

function cachedResponse() {
  return { ok: true, payload: cachedPayload, stale: true, warning: "Showing the last successful Awfar report while the service recovers." };
}

async function loadPlatformInformation() {
  const token = String(process.env.AWFAR_PLATFORM_API_TOKEN || "").trim();
  if (!token) throw new Error("Awfar Campaign is not configured on the central service.");

  const response = await fetch(AWFAR_API_URL, {
    method: "GET",
    headers: { "x-api-token": token, Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after"));
    retryAt = Date.now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60_000);
    throw new Error("Awfar is limiting requests. Please retry after the cooldown.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error("Awfar rejected the central platform API token. Update AWFAR_PLATFORM_API_TOKEN in the masar-awfar-service Vercel Production environment, then redeploy the service.");
  }
  if (!response.ok) throw new Error(`Awfar platform request failed (HTTP ${response.status}).`);

  const payload = await response.json();
  if (!payload || !Array.isArray(payload.campaigns)) {
    throw new Error("Awfar returned an invalid platform information response.");
  }
  cachedPayload = payload;
  cachedAt = Date.now();
  retryAt = 0;
  return { ok: true, payload, stale: false, warning: "" };
}

async function getPlatformInformation(forceRefresh) {
  if (!forceRefresh && cachedPayload && Date.now() - cachedAt < REPORT_CACHE_MS) {
    return { ok: true, payload: cachedPayload, stale: false, warning: "" };
  }
  if (inFlightRequest) return inFlightRequest;
  if (Date.now() < retryAt) {
    if (cachedPayload) return cachedResponse();
    throw new Error("Awfar is limiting requests. Please retry after the cooldown.");
  }

  inFlightRequest = loadPlatformInformation()
    .catch((error) => {
      if (cachedPayload) return cachedResponse();
      throw error;
    })
    .finally(() => { inFlightRequest = null; });
  return inFlightRequest;
}

module.exports = async function platformInformation(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ ok: false, message: "Method not allowed." });
  }

  const userId = String(request.body?.userId || "").trim();
  const sessionId = String(request.body?.sessionId || "").trim();
  if (!ObjectId.isValid(userId) || !/^[\da-f-]{36}$/i.test(sessionId)) {
    return response.status(401).json({ ok: false, message: "Sign in again before viewing Awfar Campaign." });
  }
  if (!String(process.env.MONGODB_URI || "").trim()) {
    return response.status(503).json({ ok: false, message: "Central Awfar service is missing its database configuration." });
  }
  if (!String(process.env.AWFAR_PLATFORM_API_TOKEN || "").trim()) {
    return response.status(503).json({ ok: false, message: "Awfar Campaign is not configured on the central service." });
  }

  try {
    const client = await getMongoClient();
    const database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const now = new Date();
    const [user, session, workspace] = await Promise.all([
      database.collection("users").findOne(
        { _id: new ObjectId(userId), isActive: { $ne: false }, isLocked: { $ne: true } },
        { projection: { role: 1, permissions: 1 } },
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

    if (!user || !session || workspace || !hasAwfarPermission(user)) {
      return response.status(403).json({ ok: false, message: "Your session does not have permission to access Awfar Campaign." });
    }
    return response.status(200).json(await getPlatformInformation(request.body?.forceRefresh === true));
  } catch (error) {
    console.error("Central Awfar service request failed:", error.name || "AwfarError", error.code || "");
    return response.status(503).json({
      ok: false,
      message: error.message || "Awfar Campaign could not be loaded from the central service.",
    });
  }
};
