const { ObjectId } = require("mongodb");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../desktop-api.cjs");

function currentMonth(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function objectIds(values) {
  return (Array.isArray(values) ? values : [])
    .map(String)
    .filter(ObjectId.isValid)
    .map((id) => new ObjectId(id));
}

async function getQualityTrackingSummary(database, access, input = {}, now = new Date()) {
  const targetMonth = String(input.month || currentMonth(now));
  if (!targetMonth || !/^\d{4}-\d{2}$/.test(targetMonth)) {
    return { ok: false, message: "Invalid month format. Use YYYY-MM." };
  }

  const actor = access.user;
  const matchCondition = { employmentStatus: { $ne: "Resigned" } };
  if (actor.role === "Quality") {
    const qualityTeams = await database.collection("teams").find(
      { qualityOwnerId: String(actor._id) },
      { projection: { _id: 1 } },
    ).toArray();
    matchCondition.teamId = { $in: qualityTeams.map((team) => team._id) };
  } else if (actor.role === "Team Leader") {
    matchCondition.teamId = { $in: objectIds(actor.teamIds) };
  }

  const [year, monthNumber] = targetMonth.split("-").map(Number);
  const employees = await database.collection("employees").aggregate([
    { $match: matchCondition },
    { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
    { $unwind: "$team" },
    {
      $lookup: {
        from: "qualityEvaluations",
        let: { employeeId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$employeeId", "$$employeeId"] },
              month: targetMonth,
            },
          },
          { $project: { month: 1, sales: 1, qualityScore: 1, evaluatedCalls: 1 } },
        ],
        as: "qualityEvaluations",
      },
    },
    {
      $lookup: {
        from: "coachingReports",
        let: { employeeId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$employeeId", "$$employeeId"] },
              $or: [
                { month: targetMonth },
                {
                  createdAt: {
                    $gte: new Date(Date.UTC(year, monthNumber - 1, 1)),
                    $lt: new Date(Date.UTC(year, monthNumber, 1)),
                  },
                },
              ],
            },
          },
          { $count: "count" },
        ],
        as: "coachingCount",
      },
    },
    {
      $project: {
        _id: 1,
        fullName: 1,
        email: 1,
        code3cx: 1,
        awfarCode: 1,
        teamId: 1,
        teamName: "$team.teamName",
        employeeType: 1,
        actionPlan: 1,
        kpiTarget: "$team.kpis",
        qualityOwnerId: "$team.qualityOwnerId",
        qualityEvaluations: 1,
        coachingCount: { $arrayElemAt: ["$coachingCount.count", 0] },
      },
    },
  ]).toArray();

  const qualityOwnerIds = [...new Set(
    employees.map((employee) => String(employee.qualityOwnerId || "")).filter(Boolean),
  )];
  const qualityOwners = qualityOwnerIds.length
    ? await database.collection("users").find(
      { _id: { $in: qualityOwnerIds.filter(ObjectId.isValid).map((id) => new ObjectId(id)) } },
      { projection: { name: 1, username: 1, email: 1 } },
    ).toArray()
    : [];
  const qualityOwnerNames = new Map(qualityOwners.map((owner) => [
    String(owner._id),
    String(owner.name || owner.username || owner.email || "Quality"),
  ]));

  const employeesData = employees.map((employee) => {
    const evaluation = employee.qualityEvaluations?.[0] || {};
    const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
    return {
      id: employee._id.toString(),
      fullName: employee.fullName,
      email: employee.email,
      code3cx: employee.code3cx,
      awfarCode: employee.awfarCode,
      teamId: employee.teamId?.toString(),
      teamName: employee.teamName,
      employeeType: employee.employeeType,
      qualityOwnerId: employee.qualityOwnerId || "",
      qualityOwner: qualityOwnerNames.get(String(employee.qualityOwnerId || "")) || "Unassigned",
      qualityScore: evaluation.qualityScore ?? null,
      evaluatedCalls: evaluation.evaluatedCalls || 0,
      sales: evaluation.sales || 0,
      coachingCount: employee.coachingCount || 0,
      kpiTarget: employee.kpiTarget?.[level]?.evaluatedCalls?.enabled !== false
        ? employee.kpiTarget?.[level]?.evaluatedCalls?.target ?? null
        : null,
      alertsCount: null,
      hasActionPlan: Boolean(employee.actionPlan),
    };
  });

  const teamMap = new Map();
  for (const employee of employeesData) {
    if (!teamMap.has(employee.teamId)) {
      teamMap.set(employee.teamId, {
        id: employee.teamId,
        name: employee.teamName,
        totalEvaluatedCalls: 0,
        totalSales: 0,
        totalCoaching: 0,
        employeeCount: 0,
        totalAlerts: null,
        qualityScores: [],
      });
    }
    const team = teamMap.get(employee.teamId);
    team.employeeCount += 1;
    team.totalEvaluatedCalls += employee.evaluatedCalls;
    team.totalSales += employee.sales;
    team.totalCoaching += employee.coachingCount;
    if (employee.qualityScore !== null) team.qualityScores.push(employee.qualityScore);
  }

  const teamsData = [...teamMap.values()].map((team) => ({
    id: team.id,
    name: team.name,
    totalEvaluatedCalls: team.totalEvaluatedCalls,
    totalSales: team.totalSales,
    totalCoaching: team.totalCoaching,
    employeeCount: team.employeeCount,
    totalAlerts: team.totalAlerts,
    averageQualityScore: team.qualityScores.length
      ? team.qualityScores.reduce((total, score) => total + score, 0) / team.qualityScores.length
      : null,
  }));

  const qualityOwnerMap = new Map();
  for (const employee of employeesData) {
    const id = employee.qualityOwnerId || "";
    if (!qualityOwnerMap.has(id)) {
      qualityOwnerMap.set(id, {
        id,
        name: employee.qualityOwner,
        totalEvaluatedCalls: 0,
        totalEvaluatedCallsTarget: 0,
        totalSales: 0,
        totalCoaching: 0,
        totalActionPlans: 0,
        totalAlerts: null,
        teams: new Map(),
      });
    }
    const owner = qualityOwnerMap.get(id);
    owner.totalEvaluatedCalls += employee.evaluatedCalls;
    owner.totalEvaluatedCallsTarget += employee.kpiTarget || 0;
    owner.totalSales += employee.sales;
    owner.totalCoaching += employee.coachingCount;
    if (employee.hasActionPlan) owner.totalActionPlans += 1;
    if (!owner.teams.has(employee.teamId)) {
      owner.teams.set(employee.teamId, {
        id: employee.teamId,
        name: employee.teamName,
        totalEvaluatedCalls: 0,
        totalSales: 0,
        totalCoaching: 0,
        totalAlerts: null,
      });
    }
    const ownerTeam = owner.teams.get(employee.teamId);
    ownerTeam.totalEvaluatedCalls += employee.evaluatedCalls;
    ownerTeam.totalSales += employee.sales;
    ownerTeam.totalCoaching += employee.coachingCount;
  }
  const qualityOwnersData = [...qualityOwnerMap.values()].map((owner) => ({
    ...owner,
    teams: [...owner.teams.values()],
  }));

  const scoredEmployees = employeesData.filter((employee) => employee.qualityScore !== null);
  const summary = {
    totalEmployees: employeesData.length,
    averageQualityScore: scoredEmployees.length
      ? scoredEmployees.reduce((total, employee) => total + employee.qualityScore, 0) / scoredEmployees.length
      : null,
    totalEvaluatedCalls: employeesData.reduce((total, employee) => total + employee.evaluatedCalls, 0),
    totalSales: employeesData.reduce((total, employee) => total + employee.sales, 0),
    totalCoaching: employeesData.reduce((total, employee) => total + employee.coachingCount, 0),
    totalAlerts: null,
    totalTeams: teamsData.length,
  };

  return {
    ok: true,
    month: targetMonth,
    summary,
    employees: employeesData,
    teams: teamsData,
    qualityOwners: qualityOwnersData,
  };
}

function createHandler(api = { authorizeSession, getDatabase, methodNotAllowed, sendJson }) {
  return async function desktopQualityTracking(request, response) {
    if (api.methodNotAllowed(request, response)) return;
    try {
      const database = await api.getDatabase();
      const access = await api.authorizeSession(request, database, "Quality Tracking");
      if (!access.ok) return api.sendJson(response, access.status, { ok: false, message: access.message });
      if (String(request.body?.action || "") !== "quality-tracking:summary") {
        return api.sendJson(response, 400, { ok: false, message: "Unsupported Quality Tracking operation." });
      }
      const result = await getQualityTrackingSummary(database, access, request.body || {});
      return api.sendJson(response, 200, result);
    } catch (error) {
      console.error("Central Quality Tracking request failed:", error?.name || "QualityTrackingError", error?.code || "");
      return api.sendJson(response, 503, { ok: false, message: "Quality Tracking data could not be loaded from the central service." });
    }
  };
}

module.exports = createHandler();
module.exports.helpers = { createHandler, currentMonth, getQualityTrackingSummary, objectIds };
