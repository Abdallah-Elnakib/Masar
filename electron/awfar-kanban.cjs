const API_URL = "https://whatsapi.awfar.io/api/instance/platformInformation";
const REQUEST_TIMEOUT = 30000;
const CACHE_DURATION = 60000;
const RETRYABLE_STATUSES = new Set([408, 500, 502, 503, 504]);
const DEFAULT_RATE_LIMIT_COOLDOWN = 60000;

const STATUSES = [
  { key: "pending", label: "Pending", responseKey: "pending" },
  { key: "processing", label: "Processing", responseKey: "processing" },
  { key: "follow_up", label: "Follow Up", responseKey: "followUp" },
  { key: "done", label: "Done", responseKey: "done" },
  { key: "unassigned", label: "Unassigned", responseKey: "unassigned" },
  { key: "other", label: "Other", responseKey: "other" },
  { key: "unread", label: "Unread", responseKey: "unread" },
];

let cachedReport = null;
let cachedAt = 0;
let inFlightRequest = null;
let rateLimitUntil = 0;

class AwfarRateLimitError extends Error {
  constructor(retryAfterMs) {
    super("Awfar rate limit is active.");
    this.retryAfterMs = retryAfterMs;
  }
}

function getRetryAfterMs(response) {
  const retryAfter = response.headers?.get?.("retry-after");
  if (retryAfter) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1000, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(1000, date - Date.now());
  }
  return DEFAULT_RATE_LIMIT_COOLDOWN;
}

function formatRateLimitMessage(retryAfterMs) {
  const retrySeconds = Math.ceil(retryAfterMs / 1000);
  return `Awfar is limiting requests. Try again in about ${retrySeconds} seconds.`;
}

function getRateLimitedReport(retryAfterMs) {
  if (!cachedReport) return null;
  return {
    ...cachedReport,
    stale: true,
    warning: `${formatRateLimitMessage(retryAfterMs)} Showing the last successfully loaded report.`,
  };
}

function readCount(value, fieldName) {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" && typeof value !== "string") {
    throw new Error(`Awfar returned an invalid count for ${fieldName}.`);
  }
  if (typeof value === "string" && !value.trim()) return 0;
  const count = Number(value);
  if (!Number.isFinite(count) || count < 0) {
    throw new Error(`Awfar returned an invalid count for ${fieldName}.`);
  }
  return count;
}

function readCounts(counts = {}, label) {
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) {
    throw new Error(`Awfar returned invalid campaign counts for ${label}.`);
  }
  return Object.fromEntries(STATUSES.map((status) => [
    status.key,
    readCount(counts[status.responseKey], `${label}.${status.responseKey}`),
  ]));
}

function normalizePlatformInformation(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.campaigns)) {
    throw new Error("Awfar returned an invalid platform information response.");
  }

  const campaigns = [];
  const employeesById = new Map();
  const campaignTotals = {};

  for (const [campaignIndex, sourceCampaign] of payload.campaigns.entries()) {
    if (!sourceCampaign || typeof sourceCampaign !== "object") {
      throw new Error(`Awfar returned an invalid campaign at position ${campaignIndex + 1}.`);
    }

    const campaignId = String(sourceCampaign.campaignId || "").trim();
    const name = String(sourceCampaign.campaignName || "").trim();
    if (!campaignId || !name) {
      throw new Error(`Awfar returned a campaign without an ID or name at position ${campaignIndex + 1}.`);
    }
    if (sourceCampaign.agents !== undefined && !Array.isArray(sourceCampaign.agents)) {
      throw new Error(`Awfar returned an invalid agent list for ${name}.`);
    }

    const sourceCounts = sourceCampaign.counts || {};
    const statusTotals = readCounts(sourceCounts, name);
    const totalContacts = readCount(sourceCounts.totalContacts, `${name}.totalContacts`);
    campaigns.push({
      name,
      instance: campaignId,
      active: sourceCampaign.active !== false,
      connectionStatus: String(sourceCampaign.connectionStatus || ""),
      agentCount: Array.isArray(sourceCampaign.agents) ? sourceCampaign.agents.length : 0,
    });
    campaignTotals[name] = { totalContacts, statusTotals };

    for (const sourceAgent of sourceCampaign.agents || []) {
      if (!sourceAgent || typeof sourceAgent !== "object") {
        throw new Error(`Awfar returned an invalid agent in ${name}.`);
      }
      const agentId = String(sourceAgent.agentId || "").trim();
      const awfarUser = String(sourceAgent.agentUsername || "").trim();
      const fullName = String(sourceAgent.agentName || awfarUser || agentId).trim();
      const employeeId = agentId || awfarUser || fullName;
      if (!employeeId) {
        throw new Error(`Awfar returned an agent without an ID or name in ${name}.`);
      }
      const agentCounts = readCounts(sourceAgent.counts || {}, `${name}.${fullName}`);
      const employee = employeesById.get(employeeId) || {
        employeeId,
        fullName,
        awfarUser,
        campaigns: [],
      };
      employee.campaigns.push({
        name,
        counts: agentCounts,
        totalContacts: readCount(sourceAgent.counts?.totalContacts, `${name}.${fullName}.totalContacts`),
      });
      employeesById.set(employeeId, employee);
    }
  }

  return {
    ok: true,
    campaigns,
    statuses: STATUSES.map(({ key, label }) => ({ key, label })),
    employees: [...employeesById.values()]
      .map((employee) => ({
        ...employee,
        campaigns: employee.campaigns.sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    campaignTotals,
    failedJobs: [],
    generatedAt: payload.generatedAt || null,
    fetchedAt: new Date().toISOString(),
  };
}

function normalizePlatformInformationResponse(response) {
  if (!response || typeof response !== "object" || response.ok !== true) {
    throw new Error("Awfar returned an invalid platform information response.");
  }
  return {
    ...normalizePlatformInformation(response.payload),
    stale: response.stale === true,
    warning: String(response.warning || ""),
  };
}

async function requestPlatformInformation(token, fetchImpl) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetchImpl(API_URL, {
        method: "GET",
        headers: { "x-api-token": token, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
    } catch (error) {
      if (attempt < 2 && (error instanceof TypeError || ["AbortError", "TimeoutError"].includes(error?.name))) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
        continue;
      }
      throw new Error(error?.name === "TimeoutError"
        ? "Awfar platform information request timed out."
        : "Could not connect to Awfar platform information.");
    }

    if (!response.ok) {
      if (response.status === 429) {
        throw new AwfarRateLimitError(getRetryAfterMs(response));
      }
      if (attempt < 2 && RETRYABLE_STATUSES.has(response.status)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (2 ** attempt)));
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new Error("Awfar rejected the platform API token. Ask an administrator to replace it.");
      }
      throw new Error(`Awfar platform information request failed (HTTP ${response.status}).`);
    }

    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error("Awfar returned an invalid platform information response.");
    }
    return normalizePlatformInformation(payload);
  }
}

function fetchPlatformInformation(token, { forceRefresh = false, fetchImpl = fetch } = {}) {
  const apiToken = String(token || "").trim();
  if (!apiToken) {
    return Promise.reject(new Error("Awfar is not configured. Set AWFAR_PLATFORM_API_TOKEN in the application .env file."));
  }
  if (inFlightRequest) return inFlightRequest;
  const cooldownRemaining = rateLimitUntil - Date.now();
  if (cooldownRemaining > 0) {
    const staleReport = getRateLimitedReport(cooldownRemaining);
    if (staleReport) return Promise.resolve(staleReport);
    return Promise.reject(new Error(formatRateLimitMessage(cooldownRemaining)));
  }
  if (!forceRefresh && cachedReport && Date.now() - cachedAt < CACHE_DURATION) {
    return Promise.resolve(cachedReport);
  }

  inFlightRequest = requestPlatformInformation(apiToken, fetchImpl)
    .then((report) => {
      cachedReport = report;
      cachedAt = Date.now();
      rateLimitUntil = 0;
      return report;
    })
    .catch((error) => {
      if (!(error instanceof AwfarRateLimitError)) throw error;
      rateLimitUntil = Date.now() + error.retryAfterMs;
      const staleReport = getRateLimitedReport(error.retryAfterMs);
      if (staleReport) return staleReport;
      throw new Error(formatRateLimitMessage(error.retryAfterMs));
    })
    .finally(() => {
      inFlightRequest = null;
    });
  return inFlightRequest;
}

module.exports = {
  STATUSES: STATUSES.map(({ key, label }) => ({ key, label })),
  fetchPlatformInformation,
  normalizePlatformInformation,
  normalizePlatformInformationResponse,
};
