const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const {
  createHandler,
  getQualityTrackingSummary,
  objectIds,
} = require("../awfar-service/lib/desktop-api-handlers/desktop-quality-tracking.cjs").helpers;

function createDatabase({ teams = [], employees = [], qualityOwners = [] } = {}) {
  const calls = {};
  return {
    calls,
    collection(name) {
      return {
        find(filter, options) {
          calls[`${name}Find`] = { filter, options };
          const documents = name === "teams" ? teams : qualityOwners;
          return { toArray: async () => documents };
        },
        aggregate(pipeline) {
          calls.employeePipeline = pipeline;
          return { toArray: async () => employees };
        },
      };
    },
  };
}

function makeResponse() {
  return {
    statusCode: null,
    payload: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(payload) {
      this.payload = payload;
      return this;
    },
    setHeader() {},
  };
}

test("Quality Tracking summary preserves its response and monthly calculations", async () => {
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  const ownerId = new ObjectId();
  const database = createDatabase({
    employees: [{
      _id: employeeId,
      fullName: "Example Agent",
      email: "agent@example.test",
      code3cx: "100",
      awfarCode: "A1",
      teamId,
      teamName: "Example Team",
      employeeType: "Agent",
      qualityOwnerId: String(ownerId),
      kpiTarget: { agent: { evaluatedCalls: { enabled: true, target: 12 } } },
      qualityEvaluations: [{ qualityScore: 90, evaluatedCalls: 7, sales: 3 }],
      coachingCount: 2,
      actionPlan: { status: "active" },
    }],
    qualityOwners: [{ _id: ownerId, name: "Quality Owner" }],
  });

  const result = await getQualityTrackingSummary(
    database,
    { user: { _id: new ObjectId(), role: "Manager" } },
    { month: "2026-06" },
  );

  assert.deepEqual(result, {
    ok: true,
    month: "2026-06",
    summary: {
      totalEmployees: 1,
      averageQualityScore: 90,
      totalEvaluatedCalls: 7,
      totalSales: 3,
      totalCoaching: 2,
      totalAlerts: null,
      totalTeams: 1,
    },
    employees: [{
      id: String(employeeId),
      fullName: "Example Agent",
      email: "agent@example.test",
      code3cx: "100",
      awfarCode: "A1",
      teamId: String(teamId),
      teamName: "Example Team",
      employeeType: "Agent",
      qualityOwnerId: String(ownerId),
      qualityOwner: "Quality Owner",
      qualityScore: 90,
      evaluatedCalls: 7,
      sales: 3,
      coachingCount: 2,
      kpiTarget: 12,
      alertsCount: null,
      hasActionPlan: true,
    }],
    teams: [{
      id: String(teamId),
      name: "Example Team",
      totalEvaluatedCalls: 7,
      totalSales: 3,
      totalCoaching: 2,
      employeeCount: 1,
      totalAlerts: null,
      averageQualityScore: 90,
    }],
    qualityOwners: [{
      id: String(ownerId),
      name: "Quality Owner",
      totalEvaluatedCalls: 7,
      totalEvaluatedCallsTarget: 12,
      totalSales: 3,
      totalCoaching: 2,
      totalActionPlans: 1,
      totalAlerts: null,
      teams: [{
        id: String(teamId),
        name: "Example Team",
        totalEvaluatedCalls: 7,
        totalSales: 3,
        totalCoaching: 2,
        totalAlerts: null,
      }],
    }],
  });

  const coachingLookup = database.calls.employeePipeline.find(
    (stage) => stage.$lookup?.from === "coachingReports",
  ).$lookup.pipeline[0].$match;
  assert.equal(coachingLookup.$or[0].month, "2026-06");
  assert.equal(coachingLookup.$or[1].createdAt.$gte.toISOString(), "2026-06-01T00:00:00.000Z");
  assert.equal(coachingLookup.$or[1].createdAt.$lt.toISOString(), "2026-07-01T00:00:00.000Z");
});

test("Quality and Team Leader summaries are constrained to their authorized teams", async () => {
  const qualityTeamId = new ObjectId();
  const leaderTeamId = new ObjectId();
  const qualityDatabase = createDatabase({ teams: [{ _id: qualityTeamId }] });
  const qualityAccess = {
    user: { _id: new ObjectId(), role: "Quality" },
  };
  await getQualityTrackingSummary(qualityDatabase, qualityAccess, { month: "2026-06" });
  assert.deepEqual(qualityDatabase.calls.teamsFind.filter, {
    qualityOwnerId: String(qualityAccess.user._id),
  });
  const qualityFilter = qualityDatabase.calls.employeePipeline[0].$match;
  assert.deepEqual(qualityFilter.employmentStatus, { $ne: "Resigned" });
  assert.deepEqual(qualityFilter.teamId.$in.map(String), [String(qualityTeamId)]);

  const leaderDatabase = createDatabase();
  await getQualityTrackingSummary(
    leaderDatabase,
    { user: { role: "Team Leader", teamIds: [String(leaderTeamId), "invalid"] } },
    { month: "2026-06" },
  );
  const leaderFilter = leaderDatabase.calls.employeePipeline[0].$match;
  assert.deepEqual(leaderFilter.employmentStatus, { $ne: "Resigned" });
  assert.deepEqual(leaderFilter.teamId.$in.map(String), [String(leaderTeamId)]);

  const unassignedLeaderDatabase = createDatabase();
  await getQualityTrackingSummary(
    unassignedLeaderDatabase,
    { user: { role: "Team Leader", teamIds: [] } },
    { month: "2026-06" },
  );
  assert.deepEqual(unassignedLeaderDatabase.calls.employeePipeline[0].$match.teamId, { $in: [] });
  assert.deepEqual(objectIds(["invalid"]), []);
});

test("Quality Tracking keeps YYYY-MM validation and defaults to the current local month", async () => {
  const database = createDatabase();
  const access = { user: { role: "Admin" } };
  assert.deepEqual(
    await getQualityTrackingSummary(database, access, { month: "2026-6" }),
    { ok: false, message: "Invalid month format. Use YYYY-MM." },
  );
  assert.equal(database.calls.employeePipeline, undefined);

  const defaultMonth = await getQualityTrackingSummary(database, access, {}, new Date(2026, 5, 15));
  assert.equal(defaultMonth.month, "2026-06");
});

test("the standalone API authenticates Quality Tracking access and handles its named action", async () => {
  const database = createDatabase();
  const access = { user: { role: "Admin", _id: new ObjectId() } };
  let requiredPage;
  const handler = createHandler({
    methodNotAllowed: (request, response) => {
      if (request.method === "POST") return false;
      response.setHeader("Allow", "POST");
      response.status(405).json({ ok: false, message: "Method not allowed." });
      return true;
    },
    getDatabase: async () => database,
    authorizeSession: async (_request, _database, page) => {
      requiredPage = page;
      return { ok: true, ...access };
    },
    sendJson: (response, status, payload) => response.status(status).json(payload),
  });
  const response = makeResponse();

  await handler({ method: "POST", body: { action: "quality-tracking:summary", month: "2026-06" } }, response);

  assert.equal(requiredPage, "Quality Tracking");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.payload, {
    ok: true,
    month: "2026-06",
    summary: {
      totalEmployees: 0,
      averageQualityScore: null,
      totalEvaluatedCalls: 0,
      totalSales: 0,
      totalCoaching: 0,
      totalAlerts: null,
      totalTeams: 0,
    },
    employees: [],
    teams: [],
    qualityOwners: [],
  });
});
