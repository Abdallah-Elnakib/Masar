const test = require("node:test");
const assert = require("node:assert/strict");
const { BSON, ObjectId } = require("mongodb");
const {
  handleAction,
  handleCoachingAction,
  handleNotificationAction,
  handleTeamLeaderAction,
  getResponseTimeSummary,
  handleWorkspaceSettingsAction,
  handleQualityDailyReportSettings,
  handleDatabaseBrowserAction,
  handleDatabaseBackupAction,
  listAdminAccounts,
  handleTargetsAction,
  listHrKpiClosures,
  listQualityCallEvaluations,
  listSupportTickets,
  objectIds,
  requiredPageForAction,
  saveCoachingReport,
  listChatEvaluationData,
  saveChatEvaluationForm,
  saveChatEvaluation,
  getChatEvaluationQuotaSchedule,
  saveQualityCallEvaluation,
  saveTalkingTime,
  toEmployeeResponse,
  validMonth,
  visibleTeamFilter,
} = require("../awfar-service/api/desktop-core-data.js").helpers;

test("core data scopes Quality and Team Leader team reads", () => {
  const teamId = new ObjectId();
  assert.deepEqual(visibleTeamFilter({ role: "Quality", _id: "quality-1" }), {
    qualityOwnerId: "quality-1",
  });
  const teamLeaderFilter = visibleTeamFilter({ role: "Team Leader", teamIds: [String(teamId), "bad"] });
  assert.deepEqual(teamLeaderFilter._id.$in.map(String), [String(teamId)]);
  assert.deepEqual(visibleTeamFilter({ role: "Manager" }), {});
  assert.deepEqual(visibleTeamFilter({ role: "Team Leader", teamIds: [] }), {
    _id: { $in: [] },
  });
});

test("core data converts only valid assigned team IDs", () => {
  const id = new ObjectId();
  assert.deepEqual(objectIds([String(id), "invalid"]).map(String), [String(id)]);
});

test("employee response preserves fields and supplies legacy defaults", () => {
  const id = new ObjectId();
  const employee = toEmployeeResponse({ _id: id, fullName: "Example Employee" });
  assert.equal(employee.id, String(id));
  assert.equal(employee.teamName, "Unassigned");
  assert.equal(employee.employmentStatus, "Active");
  assert.deepEqual(employee.performanceTargets, {
    salesMode: "team",
    sales: {},
    talkingTimeMode: "team",
    talkingTimeHours: null,
  });
});

test("listing all teams requires the team-management permission", async () => {
  const result = await handleAction(
    {},
    { user: { role: "Quality" }, permissions: { canManageTeams: false } },
    "teams:listAll",
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /permission/i);
});

test("team edits dispatch to the central team saver", async () => {
  const teamId = new ObjectId();
  let savedTeam;
  const disabledMetric = { enabled: false };
  const teams = {
    findOne: async (filter) => (filter.teamNameLower ? null : { _id: teamId }),
    updateOne: async (filter, update) => {
      savedTeam = { filter, update };
      return { matchedCount: 1 };
    },
  };
  const result = await handleAction(
    { collection: (name) => {
      assert.equal(name, "teams");
      return teams;
    } },
    { user: { role: "Admin" }, permissions: { canManageTeams: true } },
    "teams:save",
    {
      id: String(teamId),
      teamName: "Cairo North",
      teamLeader: { name: "Team Lead", email: "lead@example.com" },
      kpis: {
        agent: { evaluatedCalls: disabledMetric, talkingTimeHours: disabledMetric, dailyCalls: disabledMetric },
        senior: { evaluatedCalls: disabledMetric, talkingTimeHours: disabledMetric, dailyCalls: disabledMetric },
      },
    },
  );

  assert.deepEqual(result, { ok: true, id: String(teamId) });
  assert.equal(String(savedTeam.filter._id), String(teamId));
  assert.equal(savedTeam.update.$set.teamName, "Cairo North");
});

test("employee edits dispatch to the central employee saver", async () => {
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  let savedEmployee;
  const employees = {
    findOne: async () => null,
    updateOne: async (filter, update) => {
      savedEmployee = { filter, update };
      return { matchedCount: 1 };
    },
  };
  const result = await handleAction(
    { collection: (name) => {
      if (name === "teams") return { findOne: async () => ({ _id: teamId }) };
      if (name === "employees") return employees;
      throw new Error(`Unexpected collection: ${name}`);
    } },
    { user: { role: "Admin" }, permissions: { canManageEmployees: true } },
    "employees:save",
    {
      id: String(employeeId),
      fullName: "Example Employee",
      employeeType: "Agent",
      hireDate: new Date().toISOString().slice(0, 10),
      teamId: String(teamId),
      code3cx: "101",
      awfarCode: "awfar-101",
      awfarUser: "agent101",
      email: "employee@example.com",
    },
  );

  assert.equal(result.ok, true);
  assert.equal(result.id, String(employeeId));
  assert.equal(String(savedEmployee.filter._id), String(employeeId));
  assert.equal(savedEmployee.update.$set.fullName, "Example Employee");
});

test("team call thresholds save evaluation and daily listening limits together", async () => {
  const teamId = new ObjectId();
  let writeOperations;
  const teams = {
    find: () => ({ toArray: async () => [{ _id: teamId }] }),
    bulkWrite: async (operations) => { writeOperations = operations; },
  };
  const result = await handleAction(
    { collection: (name) => {
      assert.equal(name, "teams");
      return teams;
    } },
    { user: { role: "Admin" }, permissions: { canManageTeams: true } },
    "teams:minimum-talk-times-save",
    {
      updates: [{
        teamId: String(teamId),
        minimumEvaluatableTalkTimeMinutes: 2,
        minimumListeningTalkTimeMinutes: 3,
      }],
    },
  );

  assert.deepEqual(result, { ok: true, updatedCount: 1 });
  assert.equal(writeOperations[0].updateOne.update.$set.minimumEvaluatableTalkTimeSeconds, 120);
  assert.equal(writeOperations[0].updateOne.update.$set.minimumListeningTalkTimeSeconds, 180);
});

test("core data actions require their owning page and valid month format", () => {
  assert.equal(requiredPageForAction("talking-time:list"), "Talking Time");
  assert.equal(requiredPageForAction("calls-tracking:list"), "Calls Tracking");
  assert.equal(requiredPageForAction("quality-evaluation:list"), "Quality Evaluation");
  assert.equal(requiredPageForAction("quality-call-evaluations:list"), "Quality Evaluation");
  assert.equal(requiredPageForAction("teams:save"), "Teams");
  assert.equal(requiredPageForAction("employees:save"), "Employees");
  assert.equal(requiredPageForAction("employees:updateManualKpi"), "Custom KPI");
  assert.equal(requiredPageForAction("team-leader:summary"), "Team Leader");
  assert.equal(requiredPageForAction("database:check"), "");
  assert.equal(requiredPageForAction("settings:targets-list"), "Settings");
  assert.equal(requiredPageForAction("settings:targets-save"), "Settings");
  assert.equal(requiredPageForAction("settings:database-browser-read"), "Settings");
  assert.equal(requiredPageForAction("settings:accounts-list"), "Settings");
  assert.equal(requiredPageForAction("settings:quality-daily-report-recipients-save"), "Settings");
  assert.equal(validMonth("2026-12"), "2026-12");
  assert.equal(validMonth("2026-13"), "");
});

test("database health check pings the central database without requiring a page permission", async () => {
  let command;
  const result = await handleAction(
    { command: async (value) => { command = value; } },
    { user: { role: "Manager" }, permissions: { pages: [] } },
    "database:check",
  );
  assert.deepEqual(command, { ping: 1 });
  assert.deepEqual(result, { ok: true });
});

test("database backups are Admin-only and require Settings access", async () => {
  const denied = await handleDatabaseBackupAction(
    { listCollections() { throw new Error("Unauthorized backup accessed the database"); } },
    { user: { role: "Quality" } },
    "settings:database-backup-start",
  );
  assert.equal(denied.ok, false);
  assert.match(denied.message, /Admin/i);
  assert.equal(requiredPageForAction("settings:database-backup-start"), "Settings");
  assert.equal(requiredPageForAction("settings:database-backup-page"), "Settings");
});

test("database backup start preserves collection metadata and indexes", async () => {
  const collectionInfo = { name: "employees", type: "collection", options: {} };
  const index = { name: "_id_", key: { _id: 1 } };
  const database = {
    databaseName: "qa_sys",
    listCollections: () => ({ toArray: async () => [collectionInfo] }),
    collection: () => ({ listIndexes: () => ({ toArray: async () => [index] }) }),
  };
  const result = await handleAction(
    database,
    { user: { role: "Admin" }, permissions: { pages: ["Settings"] } },
    "settings:database-backup-start",
  );
  assert.equal(result.ok, true);
  assert.equal(result.database, "qa_sys");
  assert.equal(result.collections.length, 1);
  assert.deepEqual(BSON.deserialize(Buffer.from(result.collections[0].metadataBson, "base64")), collectionInfo);
  assert.deepEqual(
    BSON.deserialize(Buffer.from(result.collections[0].indexesBson[0], "base64")),
    index,
  );
});

test("database backup pages paginate with BSON-safe cursors and reject invalid cursors", async () => {
  const documents = Array.from({ length: 101 }, (_, index) => ({
    _id: String(index).padStart(3, "0"),
    value: index,
  }));
  let lastFilter;
  const collection = {
    find(filter) {
      lastFilter = filter;
      const afterId = filter.$expr?.$gt?.[1];
      const remaining = documents.filter((document) => !afterId || document._id > afterId);
      return {
        sort() { return this; },
        batchSize() { return this; },
        async close() {},
        async *[Symbol.asyncIterator]() {
          for (const document of remaining) yield document;
        },
      };
    },
  };
  const database = {
    listCollections: () => ({
      next: async () => ({ name: "employees", type: "collection" }),
    }),
    collection: () => collection,
  };
  const access = { user: { role: "Admin" } };
  const firstPage = await handleDatabaseBackupAction(
    database,
    access,
    "settings:database-backup-page",
    { collection: "employees" },
  );
  assert.equal(firstPage.ok, true);
  assert.equal(firstPage.documents.length, 100);
  assert.equal(firstPage.hasMore, true);
  assert.deepEqual(BSON.deserialize(Buffer.from(firstPage.documents[0], "base64")), documents[0]);

  const secondPage = await handleDatabaseBackupAction(
    database,
    access,
    "settings:database-backup-page",
    { collection: "employees", afterId: firstPage.afterId },
  );
  assert.deepEqual(lastFilter, { $expr: { $gt: ["$_id", "099"] } });
  assert.deepEqual(secondPage.documents.map((entry) => BSON.deserialize(Buffer.from(entry, "base64"))), [documents[100]]);
  assert.equal(secondPage.hasMore, false);

  const invalidCursor = await handleDatabaseBackupAction(
    database,
    access,
    "settings:database-backup-page",
    { collection: "employees", afterId: "not-bson" },
  );
  assert.equal(invalidCursor.ok, false);
  assert.match(invalidCursor.message, /cursor/i);
});

test("call credential access requires import, evaluation, or daily-task permission", async () => {
  const denied = await handleAction(
    {},
    { user: { _id: new ObjectId(), role: "Manager" }, permissions: { pages: [] } },
    "settings:call-credentials-access",
  );
  assert.equal(denied.ok, false);

  const allowed = await handleAction(
    {},
    {
      user: { _id: new ObjectId(), role: "Quality" },
      permissions: { canImportTalkingTime: true, pages: [] },
    },
    "settings:call-credentials-access",
  );
  assert.equal(allowed.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(allowed, "password"), false);
  assert.equal(requiredPageForAction("settings:call-credentials-access"), "");
});

test("Quality transfer requests are scoped to owned teams and route through Settings", async () => {
  const qualityId = new ObjectId();
  const receiverId = new ObjectId();
  const teamId = new ObjectId();
  const inserted = [];
  const team = {
    _id: teamId,
    teamName: "Team A",
    qualityOwnerId: String(qualityId),
  };
  const db = {
    collection(name) {
      if (name === "teams") return { findOne: async () => team };
      if (name === "users") return {
        findOne: async () => ({ _id: receiverId, role: "Quality", isActive: true }),
      };
      if (name === "transfers") return {
        findOne: async () => null,
        insertOne: async (transfer) => { inserted.push(transfer); },
      };
      if (name === "systemMonitoringEvents") return { updateOne: async () => ({}) };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const access = {
    user: { _id: qualityId, role: "Quality", name: "Quality User" },
    permissions: { pages: ["Settings"] },
    sessionId: "session-id",
  };
  const denied = await handleAction(db, {
    ...access,
    user: { ...access.user, _id: new ObjectId() },
  }, "settings:transfer-create", {
    kind: "team",
    sourceTeamId: String(teamId),
    toQualityId: String(receiverId),
  });
  assert.equal(denied.ok, false);
  assert.equal(inserted.length, 0);

  const created = await handleAction(db, access, "settings:transfer-create", {
    kind: "team",
    sourceTeamId: String(teamId),
    toQualityId: String(receiverId),
  });
  assert.deepEqual(created, { ok: true, immediate: false });
  assert.equal(inserted[0].status, "pending");
  assert.equal(inserted[0].fromQualityId, String(qualityId));
  assert.equal(requiredPageForAction("settings:transfers-list"), "Settings");
});

test("monthly sales import authorizes the caller, rejects duplicates, and maps active employees", async () => {
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  let bulkUpdates;
  const db = {
    collection(name) {
      if (name === "employees") return {
        find: () => ({
            toArray: async () => [
              { _id: employeeId, teamId, code3cxLower: "employee-1" },
              { _id: new ObjectId(), teamId, code3cxLower: "employee-2" },
            ],
        }),
      };
      if (name === "qualityEvaluations") return {
        createIndex: async () => {},
        bulkWrite: async (updates) => { bulkUpdates = updates; },
      };
      if (name === "teams") return { find: () => ({ toArray: async () => [] }) };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const denied = await handleAction(
    { collection() { throw new Error("Unauthorized import accessed database"); } },
    { user: { _id: new ObjectId(), role: "Quality" }, permissions: { canImportSales: false } },
    "quality-evaluation:import-sales",
    { month: "2026-03", entries: [] },
  );
  assert.equal(denied.ok, false);

  const result = await handleAction(
    db,
    { user: { _id: new ObjectId(), role: "Quality" }, permissions: { canImportSales: true } },
    "quality-evaluation:import-sales",
    {
      month: "2026-03",
      entries: [
        { code: "employee-1", sales: 42 },
        { code: "employee-1", sales: 50 },
        { code: "employee-2", sales: 70 },
        { code: "unknown", sales: 10 },
        { code: "invalid", sales: -1 },
      ],
      adhamEntries: [],
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.imported, 1);
  assert.equal(result.duplicates, 2);
  assert.equal(result.unmatched, 1);
  assert.equal(result.invalid, 1);
  assert.equal(bulkUpdates.length, 1);
  assert.equal(bulkUpdates[0].updateOne.update.$set.sales, 70);
});

test("talking-time imports require permission and upsert mapped daily totals", async () => {
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  const callUpdates = [];
  const talkingUpdates = [];
  const db = {
    collection(name) {
      if (name === "employees") return {
        find: () => ({
          toArray: async () => [{
            _id: employeeId,
            teamId,
            code3cx: "101",
            awfarCode: "Orient1",
          }],
        }),
      };
      if (name === "callsTrackingEntries") return {
        createIndex: async () => {},
        updateOne: async (...args) => { callUpdates.push(args); },
      };
      if (name === "talkingTimeEntries") return {
        createIndex: async () => {},
        updateOne: async (...args) => { talkingUpdates.push(args); },
      };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const denied = await handleAction(
    { collection() { throw new Error("Unauthorized import accessed database"); } },
    { user: { _id: new ObjectId(), role: "Quality" }, permissions: { canImportTalkingTime: false } },
    "settings:talking-time-import",
    { source: "3CX", reports: [] },
  );
  assert.equal(denied.ok, false);

  const result = await handleAction(
    db,
    { user: { _id: new ObjectId(), role: "Quality" }, permissions: { canImportTalkingTime: true } },
    "settings:talking-time-import",
    {
      source: "3CX",
      reports: [{ date: "2026-03-10", rows: [{ code: "101", calls: 3, missedCalls: 1, seconds: 540 }] }],
    },
  );
  assert.deepEqual(result, {
    ok: true,
    processedDays: 1,
    importedEmployees: 1,
    unmatchedExtensions: 0,
  });
  assert.equal(callUpdates[0][1].$inc.calls, 3);
  assert.equal(talkingUpdates[0][1][0].$set.seconds.$add[1], 540);
  assert.equal(callUpdates[0][2].upsert, true);

  const awfarResult = await handleAction(
    db,
    { user: { _id: new ObjectId(), role: "Quality" }, permissions: { canImportTalkingTime: true } },
    "settings:talking-time-import",
    {
      source: "Awfar",
      reports: [{ date: "2026-03-10", rows: [{ code: "101", calls: 1, missedCalls: 2, seconds: 61 }] }],
    },
  );
  assert.equal(awfarResult.ok, true);
  assert.equal(awfarResult.unmatchedAgents, 0);
  assert.equal(callUpdates[1][1].$inc.missedCalls, 2);
});

test("Team Leader management is limited to Admin and Manager roles", async () => {
  const denied = await handleTeamLeaderAction(
    {},
    { user: { role: "Quality" }, permissions: {} },
    "team-leader:summary",
    { month: "2026-06" },
  );
  assert.equal(denied.ok, false);
  assert.match(denied.message, /Admin and Manager/);

  const invalidMonth = await handleTeamLeaderAction(
    {},
    { user: { role: "Manager" }, permissions: {} },
    "team-leader:summary",
    { month: "2026-13" },
  );
  assert.equal(invalidMonth.ok, false);
  assert.match(invalidMonth.message, /month/i);
});

test("Response Time requires page permission and validates the requested period", async () => {
  const denied = await getResponseTimeSummary(
    { user: { role: "Manager" }, permissions: { pages: [] } },
    { mode: "month", month: "2026-06" },
  );
  assert.equal(denied.ok, false);
  assert.match(denied.message, /permission/i);

  const invalid = await getResponseTimeSummary(
    { user: { role: "Manager" }, permissions: { pages: ["Response Time"] } },
    { mode: "range", from: "2026-06-20", to: "2026-06-01" },
  );
  assert.equal(invalid.ok, false);
  assert.match(invalid.message, /date range/i);

  const originalFetch = global.fetch;
  let requestedUrl;
  global.fetch = async (url) => {
    requestedUrl = String(url);
    return {
      ok: true,
      json: async () => ({ report: { totalCalls: 7 }, month: "2026-06", generatedAt: "now" }),
    };
  };
  try {
    const loaded = await getResponseTimeSummary(
      { user: { role: "Manager" }, permissions: { pages: ["Response Time"] } },
      { mode: "month", month: "2026-06" },
    );
    assert.equal(loaded.ok, true);
    assert.deepEqual(loaded.report, { totalCalls: 7 });
    assert.equal(new URL(requestedUrl).origin, "https://desktop-bglqjuk.tail014070.ts.net");
    assert.equal(new URL(requestedUrl).searchParams.get("month"), "2026-06");
  } finally {
    global.fetch = originalFetch;
  }
});

test("Workspace maintenance changes are restricted to active Admin sessions", async () => {
  const denied = await handleWorkspaceSettingsAction(
    {},
    { user: { role: "Manager" } },
    "settings:maintenance-set",
    { enabled: true, reason: "Maintenance" },
  );
  assert.equal(denied.ok, false);
  assert.match(denied.message, /Admin/i);

  const invalid = await handleWorkspaceSettingsAction(
    {},
    { user: { role: "Admin" } },
    "settings:maintenance-set",
    { enabled: true, reason: "" },
  );
  assert.equal(invalid.ok, false);
  assert.match(invalid.message, /reason/i);
});

test("Daily Quality report recipient settings are Admin-only and stored centrally", async () => {
  const denied = await handleQualityDailyReportSettings(
    { collection: () => { throw new Error("Non-Admin access must not read workspace settings."); } },
    { user: { role: "Manager" } },
    "settings:quality-daily-report-recipients-get",
  );
  assert.equal(denied.ok, false);
  assert.match(denied.message, /Admin/i);

  let savedUpdate;
  const database = {
    collection(name) {
      assert.equal(name, "workspaceSettings");
      return {
        findOne: async () => ({ qualityDailyTaskReportRecipients: ["admin@example.com"] }),
        updateOne: async (filter, update, options) => {
          savedUpdate = { filter, update, options };
          return { acknowledged: true };
        },
      };
    },
  };
  const admin = { user: { role: "Admin", _id: "admin-1" } };
  const current = await handleQualityDailyReportSettings(
    database,
    admin,
    "settings:quality-daily-report-recipients-get",
  );
  assert.deepEqual(current, { ok: true, recipients: ["admin@example.com"] });

  const invalid = await handleQualityDailyReportSettings(
    database,
    admin,
    "settings:quality-daily-report-recipients-save",
    { recipients: ["not-an-email"] },
  );
  assert.equal(invalid.ok, false);
  assert.equal(savedUpdate, undefined);

  const saved = await handleQualityDailyReportSettings(
    database,
    admin,
    "settings:quality-daily-report-recipients-save",
    { recipients: [" Manager@Example.com ", "manager@example.com", "admin@example.com"] },
  );
  assert.deepEqual(saved, { ok: true, recipients: ["manager@example.com", "admin@example.com"] });
  assert.deepEqual(savedUpdate.update.$set.qualityDailyTaskReportRecipients, saved.recipients);
  assert.equal(savedUpdate.options.upsert, true);
});

test("manual Daily Quality report sends are Admin-only and use the selected date", async () => {
  let taskOptions;
  let reportRequest;
  const createReportTask = (options) => {
    taskOptions = options;
    return async (request) => {
      reportRequest = request;
      return {
        status: 200,
        body: { ok: true, date: request.date, recipientCount: 2 },
      };
    };
  };
  const database = { collection: () => ({}) };
  const input = {
    date: "2020-05-04",
    requestId: "7a8a6643-fef2-4e8a-a877-5d06e6a51a02",
  };
  const denied = await handleQualityDailyReportSettings(
    { collection: () => { throw new Error("Non-Admin access must not send reports."); } },
    { user: { role: "Manager" } },
    "settings:quality-daily-report-send",
    input,
    { createReportTask: () => { throw new Error("Non-Admin access must not create a report task."); } },
  );
  assert.equal(denied.ok, false);

  const invalidDate = await handleQualityDailyReportSettings(
    database,
    { user: { role: "Admin" } },
    "settings:quality-daily-report-send",
    { ...input, date: "2020-02-30" },
    { createReportTask },
  );
  assert.equal(invalidDate.ok, false);
  assert.equal(taskOptions, undefined);

  const sent = await handleQualityDailyReportSettings(
    database,
    { user: { role: "Admin" } },
    "settings:quality-daily-report-send",
    input,
    { createReportTask },
  );
  assert.deepEqual(sent, { ok: true, date: input.date, recipientCount: 2 });
  assert.equal(typeof taskOptions.getDatabase, "function");
  assert.deepEqual(reportRequest, {
    date: input.date,
    runId: `manual:${input.date}:${input.requestId}`,
  });
});

test("Database Browser is Admin-only, validates pagination, and redacts secrets", async () => {
  const denied = await handleDatabaseBrowserAction(
    {},
    { user: { role: "Manager" } },
    "settings:database-browser-collections",
  );
  assert.equal(denied.ok, false);

  const invalidPage = await handleDatabaseBrowserAction(
    {},
    { user: { role: "Admin" } },
    "settings:database-browser-read",
    { collection: "users", page: 2001 },
  );
  assert.equal(invalidPage.ok, false);
  assert.match(invalidPage.message, /page/i);

  let skipValue;
  const database = {
    collection(name) {
      assert.equal(name, "users");
      return {
        find: () => ({
          skip(value) {
            skipValue = value;
            return this;
          },
          limit: () => ({
            toArray: async () => [{
              _id: new ObjectId(),
              createdAt: new Date("2026-06-01T12:00:00.000Z"),
              username: "agent",
              passwordHash: "hash",
              aiSupportKeys: { gemini: "encrypted" },
              profile: { apiKey: "secret", title: "Agent" },
            }],
          }),
        }),
      };
    },
  };
  const result = await handleDatabaseBrowserAction(
    database,
    { user: { role: "Admin" } },
    "settings:database-browser-read",
    { collection: "users", page: 2 },
  );
  assert.equal(result.ok, true);
  assert.equal(skipValue, 100);
  assert.equal(result.documents[0].passwordHash, "[REDACTED]");
  assert.equal(result.documents[0].aiSupportKeys, "[REDACTED]");
  assert.equal(result.documents[0].profile.apiKey, "[REDACTED]");
  assert.equal(result.documents[0].profile.title, "Agent");
  assert.equal(typeof result.documents[0]._id, "string");
  assert.equal(result.documents[0].createdAt.toISOString(), "2026-06-01T12:00:00.000Z");
});

test("Admin account listing is denied to non-Admin sessions before reading collections", async () => {
  const result = await listAdminAccounts(
    {},
    { user: { role: "Manager" } },
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /Admin/i);
});

test("Target settings enforce target-management permissions before accessing MongoDB", async () => {
  const result = await handleTargetsAction(
    {},
    { user: { role: "Manager" }, permissions: { canManageTargets: false, canManageTeamKpiTargets: false } },
    "settings:targets-list",
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /permission/i);

  const allowedTeam = new ObjectId();
  const otherTeam = new ObjectId();
  const scoped = await handleTargetsAction(
    {},
    {
      user: { role: "Team Leader", teamIds: [String(allowedTeam)] },
      permissions: { canManageTargets: true, canManageTeamKpiTargets: true },
    },
    "settings:targets-save",
    { scope: "team", id: String(otherTeam), targets: {} },
  );
  assert.equal(scoped.ok, false);
  assert.match(scoped.message, /assigned/i);
});

test("Quality target updates stay within assigned teams and only change KPI targets", async () => {
  const teamId = new ObjectId();
  let savedUpdate;
  const database = {
    collection(name) {
      assert.equal(name, "teams");
      return {
        find: (query) => ({
          toArray: async () => (query.qualityOwnerId === "quality-1" ? [{ _id: teamId }] : []),
        }),
        updateOne: async (filter, update) => {
          assert.equal(String(filter._id), String(teamId));
          savedUpdate = update;
          return { matchedCount: 1 };
        },
      };
    },
  };
  const disabledGroup = {
    evaluatedCalls: { enabled: false },
    talkingTimeHours: { enabled: false },
    dailyCalls: { enabled: false },
    custom: [],
  };
  const result = await handleTargetsAction(
    database,
    {
      user: { role: "Quality", _id: "quality-1" },
      permissions: { canManageTargets: false, canManageTeamKpiTargets: true },
    },
    "settings:targets-save",
    { scope: "team", id: String(teamId), targets: { kpis: { agent: disabledGroup, senior: disabledGroup } } },
  );
  assert.equal(result.ok, true);
  assert.equal(savedUpdate.$set["kpis.agent"].evaluatedCalls.enabled, false);
  assert.equal(savedUpdate.$set.performance, undefined);
});

test("Admin team target settings persist the monthly Chat Evaluation target", async () => {
  const teamId = new ObjectId();
  let savedUpdate;
  const database = {
    collection(name) {
      assert.equal(name, "teams");
      return {
        updateOne: async (filter, update) => {
          assert.equal(String(filter._id), String(teamId));
          savedUpdate = update;
          return { matchedCount: 1 };
        },
      };
    },
  };
  const emptyGroup = {
    evaluatedCalls: { enabled: false },
    talkingTimeHours: { enabled: false },
    dailyCalls: { enabled: false },
    custom: [],
  };
  const result = await handleTargetsAction(
    database,
    {
      user: { role: "Admin" },
      permissions: { canManageTargets: true, canManageTeamKpiTargets: true },
    },
    "settings:targets-save",
    {
      scope: "team",
      id: String(teamId),
      targets: {
        kpis: { agent: emptyGroup, senior: emptyGroup },
        chatEvaluationTarget: "24",
        performance: { enabled: false },
      },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(savedUpdate.$set.chatEvaluationTarget, 24);
  assert.equal(result.team.chatEvaluationTarget, 24);
});

test("call evaluation details require quality evaluation permission", async () => {
  const result = await listQualityCallEvaluations(
    {},
    { user: { role: "Manager" }, permissions: { canEvaluate: false, canViewQualityEvaluation: false } },
    { employeeId: String(new ObjectId()), month: "2026-06" },
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /permission/i);
});

test("HR KPI closures are restricted to the HR Report or Quality Evaluation page", async () => {
  const result = await listHrKpiClosures(
    {},
    { user: { role: "HR" }, permissions: { pages: [] } },
    "2026-06",
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /permission/i);
});

test("notification actions use the signed-in user instead of a renderer-supplied user id", async () => {
  const userId = new ObjectId();
  let filter;
  const database = {
    collection(name) {
      assert.equal(name, "notifications");
      return {
        find: (query) => {
          filter = query;
          return {
            sort: () => ({ limit: () => ({ toArray: async () => [] }) }),
          };
        },
      };
    },
  };
  const result = await handleNotificationAction(
    database,
    { user: { _id: userId } },
    "notifications:list",
    { userId: String(new ObjectId()) },
  );
  assert.equal(result.ok, true);
  assert.equal(filter.recipientIds, String(userId));
});

test("call evaluation saves calculate the score from the assigned team's form", async () => {
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  const storedEvaluations = [];
  let summaryUpdate;
  const employee = {
    _id: employeeId,
    teamId,
    fullName: "Example Agent",
    email: "agent@example.com",
    employeeType: "Agent",
    employmentStatus: "Active",
  };
  const team = {
    _id: teamId,
    teamName: "Example Team",
    teamLeader: { email: "leader@example.com" },
    qualityOwnerId: "admin",
    kpis: { agent: { evaluatedCalls: { enabled: true, target: 10 } } },
  };
  const form = {
    _id: new ObjectId(),
    name: "Call Review",
    questions: [{
      id: "greeting",
      label: "Did the agent greet the customer?",
      type: "single",
      required: true,
      scored: true,
      options: ["Yes", "No"],
      optionScores: [100, 0],
    }],
  };
  const database = {
    collection(name) {
      if (name === "trainees") return { findOne: async () => null };
      if (name === "employees") return { findOne: async () => employee };
      if (name === "teams") return { findOne: async () => team };
      if (name === "qualityForms") return { findOne: async () => form };
      if (name === "qualityCallEvaluations") {
        return {
          createIndex: async () => "quality_call_slot_unique",
          findOne: async () => null,
          insertOne: async (document) => {
            storedEvaluations.push({ _id: new ObjectId(), ...document });
            return { insertedId: storedEvaluations[0]._id };
          },
          find: () => ({ toArray: async () => storedEvaluations }),
        };
      }
      if (name === "qualityEvaluations") {
        return { updateOne: async (_filter, update) => { summaryUpdate = update; } };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const originalFetch = global.fetch;
  let email;
  global.fetch = async (_url, options) => {
    email = JSON.parse(options.body).mail;
    return { ok: true, json: async () => ({ ok: true }) };
  };
  let result;
  try {
    result = await saveQualityCallEvaluation(database, {
      user: { _id: new ObjectId("000000000000000000000001"), name: "Admin", role: "Admin", email: "" },
      permissions: { canEvaluate: true, pages: [] },
      session: { timeZone: "UTC" },
      sessionId: "session",
    }, {
      employeeId: String(employeeId),
      month: "2026-06",
      callIndex: 1,
      talkingDurationSeconds: 240,
      callReference: "recording-1",
      feedback: "Clear and helpful.",
      answers: { greeting: "Yes" },
      cc: [],
    });
  } finally {
    global.fetch = originalFetch;
  }
  assert.equal(result.ok, true);
  assert.equal(result.qualityScore, 100);
  assert.equal(result.evaluatedCalls, 1);
  assert.equal(storedEvaluations[0].score, 100);
  assert.equal(summaryUpdate.$set.evaluatedCalls, 1);
  assert.match(email.html, /NORTHSTAR QUALITY OPERATIONS/);
  assert.match(email.html, /max-width:720px/);
  assert.match(email.html, /QUALITY SCORE/);
  assert.match(email.html, /border-bottom:1px solid #e8eee9/);
  assert.match(email.html, /Clear and helpful\./);
});

test("coaching and support enforce page access before reading data", async () => {
  const coachingResult = await handleCoachingAction(
    {},
    { role: "Manager", permissions: { pages: [] } },
    "coaching:list",
    {},
  );
  const supportResult = await listSupportTickets(
    {},
    { role: "HR", _id: new ObjectId(), permissions: { pages: [] } },
  );
  assert.equal(coachingResult.ok, false);
  assert.match(coachingResult.message, /permission/i);
  assert.equal(supportResult.ok, false);
  assert.match(supportResult.message, /permission/i);
});

test("daily tracking writes are constrained to a Team Leader's assigned teams", async () => {
  const allowedTeam = new ObjectId();
  const otherTeam = new ObjectId();
  const employeeId = new ObjectId();
  let writeCount = 0;
  const database = {
    collection(name) {
      if (name === "employees") {
        return {
          findOne: async (query) => {
            assert.equal(String(query._id), String(employeeId));
            return { _id: employeeId, teamId: otherTeam };
          },
        };
      }
      if (name === "talkingTimeEntries") {
        return { updateOne: async () => { writeCount += 1; } };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const result = await saveTalkingTime(database, {
    user: { role: "Team Leader", teamIds: [String(allowedTeam)] },
    permissions: { canEditTalkingTime: true },
  }, {
    employeeId: String(employeeId),
    date: "2026-06-15",
    seconds: 3600,
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /outside your assigned teams/i);
  assert.equal(writeCount, 0);
});

test("coaching reports persist only for employees in the caller's assigned teams", async () => {
  const assignedTeam = new ObjectId();
  const employeeId = new ObjectId();
  let inserted = false;
  const database = {
    collection(name) {
      if (name === "employees") {
        return {
          findOne: async (query) => {
            assert.equal(String(query.$and[0]._id), String(employeeId));
            assert.ok(query.$and[1].teamId.$in.some((id) => String(id) === String(assignedTeam)));
            return null;
          },
        };
      }
      if (name === "coachingReports") {
        return { insertOne: async () => { inserted = true; return { insertedId: new ObjectId() }; } };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const result = await saveCoachingReport(database, {
    user: {
      _id: new ObjectId(),
      role: "Team Leader",
      teamIds: [String(assignedTeam)],
      permissions: { pages: ["Coaching"] },
    },
    sessionId: "session",
  }, {
    employeeId: String(employeeId),
    coachingDone: "Reviewed the recent calls.",
    nextSteps: "Continue the improvement plan.",
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /outside your coaching access/i);
  assert.equal(inserted, false);
});

test("Chat Evaluation actions require the dedicated page", () => {
  assert.equal(requiredPageForAction("chat-evaluation:load"), "Chat Evaluation");
  assert.equal(requiredPageForAction("chat-evaluation:save"), "Chat Evaluation");
});

test("Chat Evaluation monthly quota excludes configured holidays", () => {
  const schedule = getChatEvaluationQuotaSchedule(
    new Date("2026-04-30T12:00:00.000Z"),
    "UTC",
    [0],
    ["2026-04-15"],
    125,
  );
  assert.equal(schedule.monthlyTarget, 125);
  assert.equal(schedule.dueThroughToday, 125);
});

test("Chat Evaluation loads only forms and evaluations for visible teams", async () => {
  const teamId = new ObjectId();
  const employeeId = new ObjectId();
  const secondEmployeeId = new ObjectId();
  const formId = new ObjectId();
  const evaluationId = new ObjectId();
  const cursor = (documents) => ({
    sort() { return this; },
    limit() { return this; },
    toArray: async () => documents,
  });
  const database = {
    collection(name) {
      if (name === "teams") return { find: () => cursor([{ _id: teamId, teamName: "Support", chatEvaluationTarget: 30 }]) };
      if (name === "employees") return { find: () => cursor([
        {
          _id: employeeId,
          fullName: "Alex Agent",
          employeeType: "Agent",
          teamId,
        },
        {
          _id: secondEmployeeId,
          fullName: "Jamie Agent",
          employeeType: "Agent",
          teamId,
        },
      ]) };
      if (name === "trainees") return { find: () => cursor([]) };
      if (name === "chatEvaluationForms") return { find: () => cursor([{
        _id: formId,
        name: "Chat form",
        teamIds: [teamId],
        questions: [],
      }]) };
      if (name === "chatQualityEvaluations") return { find: () => cursor([{
        _id: evaluationId,
        teamId,
        employeeId,
        employeeName: "Alex Agent",
        teamName: "Support",
        chatReference: "CHAT-1",
        chatDate: "2026-04-15",
        formSnapshot: { name: "Chat form" },
        score: 90,
        evaluatedAt: new Date("2026-04-15T10:00:00.000Z"),
      }]) };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const result = await listChatEvaluationData(database, {
    user: { _id: new ObjectId(), role: "Admin" },
    permissions: {},
    session: { timeZone: "UTC" },
  });
  assert.equal(result.ok, true);
  assert.equal(result.teams[0].monthlyTarget, 60);
  assert.equal(result.teams[0].evaluatedCount, 1);
  assert.equal(result.employees[0].id, String(employeeId));
  assert.equal(result.employees[0].teamChatEvaluationTarget, 30);
  assert.equal(result.employees[0].chatEvaluationsCount, 1);
  assert.equal(result.employees[0].chatQualityScore, 90);
  assert.equal(result.forms[0].id, String(formId));
  assert.equal(result.evaluations[0].chatReference, "CHAT-1");
  assert.equal(result.evaluations[0].employeeName, "Alex Agent");
  assert.equal(result.quota, null);
});

test("Quality Chat Evaluation quota sums active employee targets and skips trainees", async () => {
  const teamId = new ObjectId();
  const evaluatorId = new ObjectId();
  const employeeIds = [new ObjectId(), new ObjectId(), new ObjectId()];
  const traineeId = employeeIds[2];
  const month = new Date().toISOString().slice(0, 7);
  const team = {
    _id: teamId,
    teamName: "Support",
    qualityOwnerId: String(evaluatorId),
    chatEvaluationTarget: 10,
  };
  const employees = employeeIds.map((employeeId, index) => ({
    _id: employeeId,
    fullName: `Agent ${index + 1}`,
    employeeType: "Agent",
    teamId,
  }));
  const evaluations = [
    { teamId, employeeId: employeeIds[0], evaluatorId, month, score: 90 },
    { teamId, employeeId: employeeIds[0], evaluatorId, month, score: 80 },
    { teamId, employeeId: employeeIds[1], evaluatorId, month, score: 70 },
    ...Array.from({ length: 5 }, () => ({ teamId, employeeId: traineeId, evaluatorId, month, score: 60 })),
  ];
  const cursor = (documents) => ({
    sort() { return this; },
    limit() { return this; },
    toArray: async () => documents,
  });
  const database = {
    collection(name) {
      if (name === "teams") return { find: () => cursor([team]) };
      if (name === "employees") return { find: () => cursor(employees) };
      if (name === "trainees") return { find: () => cursor([{ employeeId: traineeId }]) };
      if (name === "chatEvaluationForms") return { find: () => cursor([]) };
      if (name === "chatQualityEvaluations") return { find: () => cursor(evaluations) };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const result = await listChatEvaluationData(database, {
    user: { _id: evaluatorId, role: "Quality" },
    permissions: { qualityWeeklyDaysOff: [], qualityHolidayDates: [] },
    session: { timeZone: "UTC" },
  });

  assert.equal(result.teams[0].monthlyTarget, 20);
  assert.equal(result.teams[0].evaluatedCount, 3);
  assert.equal(result.employees.length, 2);
  assert.equal(result.quota.monthlyTarget, 20);
  assert.equal(result.quota.completedCount, 3);
});

test("Chat Evaluation forms and results use separate storage and calculate scores", async () => {
  const teamId = new ObjectId();
  const formId = new ObjectId();
  const questionId = "chat-service";
  let savedForm;
  const teams = {
    countDocuments: async () => 1,
    findOne: async () => ({ _id: teamId, teamName: "Support" }),
  };
  const employeeId = new ObjectId();
  const employees = {
    findOne: async () => ({ _id: employeeId, fullName: "Alex Agent" }),
  };
  const chatForms = {
    createIndex: async () => {},
    findOne: async () => null,
    insertOne: async (document) => { savedForm = document; return { insertedId: formId }; },
  };
  let savedEvaluation;
  const evaluations = {
    createIndex: async () => {},
    insertOne: async (document) => { savedEvaluation = document; return { insertedId: new ObjectId() }; },
  };
  const database = {
    collection(name) {
      if (name === "teams") return teams;
      if (name === "employees") return employees;
      if (name === "chatEvaluationForms") return chatForms;
      if (name === "chatQualityEvaluations") return evaluations;
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const adminAccess = {
    user: { _id: new ObjectId(), role: "Admin", name: "Admin" },
    permissions: { canManageQualityForms: true, canEvaluate: true },
    session: { timeZone: "UTC" },
  };
  const formResult = await saveChatEvaluationForm(database, adminAccess, {
    name: "Chat form",
    teamIds: [String(teamId)],
    questions: [{
      id: questionId,
      label: "Was the response helpful?",
      type: "single",
      required: true,
      scored: true,
      options: ["Yes", "No"],
      optionScores: [10, 0],
    }],
  });
  assert.equal(formResult.ok, true);
  assert.equal(savedForm.name, "Chat form");
  assert.ok(Array.isArray(savedForm.teamIds));

  chatForms.findOne = async () => ({ _id: formId, name: savedForm.name, questions: savedForm.questions });
  teams.findOne = async () => ({ _id: teamId, teamName: "Support" });
  const evaluationResult = await saveChatEvaluation(database, adminAccess, {
    teamId: String(teamId),
    employeeId: String(employeeId),
    chatReference: "CHAT-100",
    chatDate: "2026-04-15",
    feedback: "Clear and timely response.",
    answers: { [questionId]: "Yes" },
  });
  assert.equal(evaluationResult.ok, true);
  assert.equal(savedEvaluation.chatReferenceLower, "chat-100");
  assert.equal(String(savedEvaluation.employeeId), String(employeeId));
  assert.equal(savedEvaluation.employeeName, "Alex Agent");
  assert.equal(savedEvaluation.score, 100);
  assert.equal(savedEvaluation.formSnapshot.name, "Chat form");

  employees.findOne = async () => null;
  const invalidEmployeeResult = await saveChatEvaluation(database, adminAccess, {
    teamId: String(teamId),
    employeeId: String(new ObjectId()),
    chatReference: "CHAT-101",
    chatDate: "2026-04-15",
    feedback: "Clear and timely response.",
    answers: { [questionId]: "Yes" },
  });
  assert.equal(invalidEmployeeResult.ok, false);
  assert.match(invalidEmployeeResult.message, /employee is no longer active/i);
});
