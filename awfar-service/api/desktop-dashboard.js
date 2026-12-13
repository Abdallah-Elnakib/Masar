const { ObjectId } = require("mongodb");
const { randomUUID } = require("node:crypto");
const { getDashboardSummary } = require("../lib/dashboard-summary.cjs");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../lib/desktop-api.cjs");

class DashboardFilterValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "DashboardFilterValidationError";
  }
}

function buildDashboardEmployeeFilter(user, input = {}) {
  const month = String(input.month || "");
  const includeMonthResigned = input.includeMonthResigned === true
    && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  let employeeFilter = includeMonthResigned
    ? {
      $or: [
        { employmentStatus: { $ne: "Resigned" } },
        {
          employmentStatus: "Resigned",
          $or: [
            { resignDate: { $gte: new Date(`${month}-01T00:00:00.000Z`), $lt: null } },
            { resignDate: { $gte: `${month}-01`, $lt: `${month}-32` } },
          ],
        },
      ],
    }
    : { employmentStatus: { $ne: "Resigned" } };

  if (includeMonthResigned) {
    const [year, monthNumber] = month.split("-").map(Number);
    employeeFilter.$or[1].$or[0].resignDate.$lt = new Date(Date.UTC(year, monthNumber, 1));
  }

  if (user.role === "Team Leader") {
    const teamIds = (Array.isArray(user.teamIds) ? user.teamIds : [])
      .map((id) => String(id))
      .filter((id) => ObjectId.isValid(id))
      .map((id) => new ObjectId(id));
    employeeFilter = { $and: [employeeFilter, { teamId: { $in: teamIds } }] };
  }

  return employeeFilter;
}

async function loadDashboard(database, access, input = {}) {
  return getDashboardSummary(database, input, {
    employeeFilter: buildDashboardEmployeeFilter(access.user, input),
  });
}

function normalizeDashboardFilterPreset(input = {}) {
  const name = String(input.name || "").trim();
  if (!name) throw new DashboardFilterValidationError("Enter a name for this saved dashboard filter.");
  if (name.length > 80) throw new DashboardFilterValidationError("Saved dashboard filter names cannot exceed 80 characters.");

  const config = input.config && typeof input.config === "object" ? input.config : {};
  const month = String(config.month || "");
  const date = String(config.date || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !date.startsWith(`${month}-`)) {
    throw new DashboardFilterValidationError("Choose a valid dashboard month and date before saving.");
  }
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new DashboardFilterValidationError("Choose a valid dashboard month and date before saving.");
  }

  const numberInRange = (value, fallback, min, max) => {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
  };
  const normalizeMap = (value, convert) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [
      key.slice(0, 120),
      convert(item),
    ]));
  };

  return {
    name,
    config: {
      month,
      date,
      searchQuery: String(config.searchQuery || "").slice(0, 200),
      selectedTeam: String(config.selectedTeam || "all").slice(0, 160),
      selectedSalesZone: ["all", "Green", "Yellow", "Red", "Below"].includes(config.selectedSalesZone)
        ? config.selectedSalesZone
        : "all",
      kpiRange: {
        min: numberInRange(config.kpiRange?.min, 0, 0, 100),
        max: numberInRange(config.kpiRange?.max, 100, 0, 100),
      },
      sortField: /^[a-zA-Z0-9:_-]{1,120}$/.test(String(config.sortField || ""))
        ? String(config.sortField)
        : "totalKpi",
      sortDirection: config.sortDirection === "asc" ? "asc" : "desc",
      visibleColumns: normalizeMap(config.visibleColumns, (value) => value === true),
      columnWidths: normalizeMap(config.columnWidths, (value) => numberInRange(value, 120, 64, 1000)),
      rowHeight: numberInRange(config.rowHeight, 46, 36, 88),
      showFilters: config.showFilters === true,
      showColumnSelector: config.showColumnSelector === true,
    },
  };
}

async function handleDashboardAction(database, access, action, input = {}) {
  const actor = access.user;
  if (action === "summary") return loadDashboard(database, access, input);
  if (action === "filters-get") {
    return {
      ok: true,
      presets: Array.isArray(actor.dashboardFilterPresets) ? actor.dashboardFilterPresets : [],
      defaultPresetId: actor.dashboardDefaultFilterPresetId || "",
    };
  }
  if (action === "filters-save") {
    const normalized = normalizeDashboardFilterPreset(input);
    const presets = Array.isArray(actor.dashboardFilterPresets) ? [...actor.dashboardFilterPresets] : [];
    const id = String(input.id || randomUUID()).slice(0, 80);
    const existingIndex = presets.findIndex((preset) => preset.id === id);
    if (existingIndex < 0 && presets.length >= 30) {
      return { ok: false, message: "You can save up to 30 dashboard filters. Delete one before adding another." };
    }
    if (presets.some((preset) => preset.id !== id && String(preset.name || "").toLocaleLowerCase() === normalized.name.toLocaleLowerCase())) {
      return { ok: false, message: "A saved dashboard filter already uses this name." };
    }
    const now = new Date();
    const preset = { id, ...normalized, updatedAt: now };
    if (existingIndex < 0) presets.push({ ...preset, createdAt: now });
    else presets[existingIndex] = { ...presets[existingIndex], ...preset };
    const update = { $set: { dashboardFilterPresets: presets, updatedAt: now } };
    if (actor.dashboardDefaultFilterPresetId === id) update.$set.dashboardDefaultFilterPresetId = id;
    const result = await database.collection("users").updateOne(
      { _id: actor._id, isActive: { $ne: false } },
      update,
    );
    if (result.matchedCount !== 1) return { ok: false, message: "The signed-in account could not be updated." };
    return { ok: true, preset };
  }
  if (action === "filters-delete") {
    const id = String(input.presetId || "");
    const original = Array.isArray(actor.dashboardFilterPresets) ? actor.dashboardFilterPresets : [];
    const presets = original.filter((preset) => preset.id !== id);
    if (presets.length === original.length) {
      return { ok: false, message: "This saved dashboard filter no longer exists." };
    }
    const update = { $set: { dashboardFilterPresets: presets, updatedAt: new Date() } };
    if (actor.dashboardDefaultFilterPresetId === id) update.$unset = { dashboardDefaultFilterPresetId: "" };
    await database.collection("users").updateOne(
      { _id: actor._id, isActive: { $ne: false } },
      update,
    );
    return { ok: true, presetId: id };
  }
  if (action === "filters-set-default") {
    const id = String(input.presetId || "");
    const presets = Array.isArray(actor.dashboardFilterPresets) ? actor.dashboardFilterPresets : [];
    if (id && !presets.some((preset) => preset.id === id)) {
      return { ok: false, message: "Choose one of your saved dashboard filters." };
    }
    const update = id
      ? { $set: { dashboardDefaultFilterPresetId: id, updatedAt: new Date() } }
      : { $unset: { dashboardDefaultFilterPresetId: "" }, $set: { updatedAt: new Date() } };
    const result = await database.collection("users").updateOne(
      { _id: actor._id, isActive: { $ne: false } },
      update,
    );
    if (result.matchedCount !== 1) return { ok: false, message: "The signed-in account could not be updated." };
    return { ok: true, defaultPresetId: id };
  }
  return null;
}

module.exports = async function desktopDashboard(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const access = await authorizeSession(request, database, "Dashboard");
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const input = request.body || {};
    const result = await handleDashboardAction(database, access, String(input.action || ""), input);
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported Dashboard operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    if (error?.name === "DashboardSummaryValidationError") {
      return sendJson(response, 400, { ok: false, message: error.message });
    }
    if (error?.name === "DashboardFilterValidationError") {
      return sendJson(response, 400, { ok: false, message: error.message });
    }
    console.error("Central Dashboard request failed:", error?.name || "DashboardError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Dashboard data could not be loaded from the central service." });
  }
};

module.exports.helpers = {
  buildDashboardEmployeeFilter,
  handleDashboardAction,
  loadDashboard,
  normalizeDashboardFilterPreset,
};
