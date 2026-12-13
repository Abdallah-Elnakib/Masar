const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { ObjectId } = require("mongodb");
const desktopPackage = require("../package.json");
const { helpers: authHelpers } = require("../awfar-service/api/desktop-auth.js");
const { authorizeSession, isDayOff, localDateKey } = require("../awfar-service/lib/desktop-api.cjs");
const { helpers: taskHelpers } = require("../awfar-service/api/desktop-quality-daily-tasks.js");

function createMemoryDatabase(user, approvedDeviceId, extraCollections = {}) {
  const collections = {
    users: [user],
    systemMonitoringSessions: [],
    systemDeviceAccess: [{ deviceId: approvedDeviceId, status: "approved" }],
    workspaceSettings: [],
    qualityDailyTasks: [],
    ...extraCollections,
  };
  const matches = (document, query) => Object.entries(query).every(([key, value]) => {
    if (key === "$or") return value.some((condition) => matches(document, condition));
    if (key === "_id" && value?._bsontype === "ObjectId") return String(document._id) === String(value);
    if (value && typeof value === "object" && "$gt" in value) return new Date(document[key]) > value.$gt;
    if (value && typeof value === "object" && "$ne" in value) return !document[key]?.includes?.(value.$ne) && document[key] !== value.$ne;
    if (value && typeof value === "object" && "$nin" in value) return !value.$nin.some((item) => document[key]?.includes?.(item));
    return document[key] === value;
  });
  return {
    collection(name) {
      const documents = collections[name] || (collections[name] = []);
      return {
        async createIndex() {},
        async findOne(query) {
          return documents.find((document) => matches(document, query)) || null;
        },
        find(query = {}) {
          let result = documents.filter((document) => matches(document, query));
          const cursor = {
            sort(order) {
              const [[key, direction]] = Object.entries(order);
              result = result.slice().sort((left, right) => (
                String(left[key] || "").localeCompare(String(right[key] || "")) * direction
              ));
              return cursor;
            },
            async toArray() {
              return result;
            },
          };
          return cursor;
        },
        async distinct(field) {
          return [...new Set(documents.map((document) => document[field]).filter((value) => value !== undefined))];
        },
        async insertOne(document) {
          documents.push(document);
          return { insertedId: document._id };
        },
        async updateOne(query, update, options = {}) {
          let document = documents.find((candidate) => matches(candidate, query));
          if (!document && options.upsert) {
            document = {};
            if (update.$setOnInsert) Object.assign(document, structuredClone(update.$setOnInsert));
            documents.push(document);
          }
          if (!document) return { matchedCount: 0, modifiedCount: 0 };
          for (const [key, value] of Object.entries(update.$set || {})) document[key] = value;
          if (update.$addToSet) {
            for (const [key, value] of Object.entries(update.$addToSet)) {
              const items = value?.$each || [value];
              document[key] ||= [];
              for (const item of items) {
                if (!document[key].some((existing) => JSON.stringify(existing) === JSON.stringify(item))) document[key].push(item);
              }
            }
          }
          if (update.$push) {
            for (const [key, value] of Object.entries(update.$push)) {
              document[key] ||= [];
              document[key].push(value);
            }
          }
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async findOneAndUpdate(query, update) {
          const document = documents.find((candidate) => matches(candidate, query));
          if (!document) return { value: null };
          const previous = { ...document };
          Object.assign(document, update.$set || {});
          return { value: previous };
        },
        async countDocuments(query = {}) {
          return documents.filter((document) => matches(document, query)).length;
        },
      };
    },
    collections,
  };
}

test("login theme preview returns only validated appearance preferences", async () => {
  const user = {
    _id: new ObjectId(),
    username: "quality.user",
    usernameLower: "quality.user",
    role: "Quality",
    isActive: true,
    themeAppearance: { color: "#123abc", shade: 8, opacity: 0.8 },
  };
  const database = createMemoryDatabase(user, "6a88be87-7233-4bed-a74d-4203846d3569");
  const result = await authHelpers.themeAppearance(database, { identifier: "quality.user" });
  assert.deepEqual(result, {
    status: 200,
    body: { ok: true, appearance: { color: "#123abc", shade: 8, opacity: 0.8 } },
  });
  const missing = await authHelpers.themeAppearance(database, { identifier: "not-found" });
  assert.deepEqual(missing.body.appearance, { color: "#3f685b", shade: 0, opacity: 1 });
});

test("central sign-in creates a server session used to authorize a scoped daily-task write", async () => {
  const date = localDateKey(new Date(), "UTC");
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  const user = {
    _id: new ObjectId(),
    name: "Quality User",
    username: "quality.user",
    usernameLower: "quality.user",
    email: "quality@example.invalid",
    role: "Quality",
    passwordHash: bcrypt.hashSync("test-password", 4),
    isActive: true,
    isLocked: false,
    permissions: {
      pages: ["Quality Daily Tasks"],
      qualityDailyTasksPageConfigured: true,
      qualityWeeklyDaysOff: [],
      qualityBranchVisitWeekdays: [weekday],
      qualityHolidayDates: [],
    },
  };
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const database = createMemoryDatabase(user, deviceId);
  const login = await authHelpers.login(database, {
    identifier: user.username,
    password: "test-password",
    deviceId,
    timeZone: "UTC",
    appVersion: "test",
  });

  assert.equal(login.status, 200);
  assert.equal(login.body.ok, true);
  assert.equal(login.body.user.id, String(user._id));
  assert.ok(login.body.sessionId);

  const access = await authorizeSession(
    { headers: { authorization: `Bearer ${login.body.sessionId}` } },
    database,
    "Quality Daily Tasks",
  );
  assert.equal(access.ok, true);
  assert.deepEqual(access.permissions.qualityBranchVisitWeekdays, [weekday]);
  const input = { date, system: "3cx", callId: "recording-1", requireFeedback: true };
  const legacyClientCall = await taskHelpers.completeCall(database, access, {
    date,
    system: "3cx",
    callId: "legacy-recording",
  });
  assert.equal(legacyClientCall.status, 200);

  const missingFeedback = await taskHelpers.completeCall(database, access, input);
  assert.equal(missingFeedback.status, 400);
  assert.match(missingFeedback.body.message, /save feedback/i);

  const savedFeedback = await taskHelpers.saveCallFeedback(database, access, {
    ...input,
    feedback: "Clear greeting and accurate information.",
  });
  assert.equal(savedFeedback.status, 200);
  assert.equal(savedFeedback.body.callFeedback.feedback, "Clear greeting and accurate information.");

  const first = await taskHelpers.completeCall(database, access, input);
  const second = await taskHelpers.completeCall(database, access, input);

  assert.equal(first.status, 200);
  assert.equal(first.body.alreadyCounted, false);
  assert.equal(second.body.alreadyCounted, true);
  assert.deepEqual(second.body.completedCallIds, ["3cx:legacy-recording", "3cx:recording-1"]);

  const updatedFeedback = await taskHelpers.saveCallFeedback(database, access, {
    ...input,
    feedback: "Updated: clear greeting and accurate information.",
  });
  assert.equal(updatedFeedback.body.callFeedback.feedback, "Updated: clear greeting and accurate information.");
  assert.equal(database.collections.qualityDailyTaskCallFeedback.length, 1);
  const savedVisit = await taskHelpers.saveBranchVisit(database, access, {
    date,
    visitTime: "10:30",
    durationMinutes: 45,
    feedback: "Reviewed the branch handover and coaching notes.",
  });
  assert.equal(savedVisit.status, 200);
  assert.equal(savedVisit.body.branchVisit.durationMinutes, 45);
  const updatedVisit = await taskHelpers.saveBranchVisit(database, access, {
    date,
    visitTime: "11:00",
    durationMinutes: 60,
    feedback: "Updated branch visit notes.",
  });
  assert.equal(updatedVisit.status, 200);
  assert.equal(database.collections.qualityDailyTasks.length, 1);
  const uncheckedOdooValidation = await taskHelpers.saveOdooValidation(database, access, {
    date,
    completed: false,
    feedback: "Validation completed.",
  });
  assert.equal(uncheckedOdooValidation.status, 400);
  const savedOdooValidation = await taskHelpers.saveOdooValidation(database, access, {
    date,
    completed: true,
    feedback: "Checked the daily Odoo records.",
  });
  assert.equal(savedOdooValidation.status, 200);
  const updatedOdooValidation = await taskHelpers.saveOdooValidation(database, access, {
    date,
    completed: true,
    feedback: "Reviewed the daily Odoo records and corrected one entry.",
  });
  assert.equal(updatedOdooValidation.status, 200);
  assert.equal(
    updatedOdooValidation.body.odooValidation.completedAt.getTime(),
    savedOdooValidation.body.odooValidation.completedAt.getTime(),
  );
  assert.equal(database.collections.qualityDailyTasks.length, 1);
  const loaded = await taskHelpers.loadDailyTasks(database, access);
  assert.equal(loaded.callFeedback.length, 1);
  assert.equal(loaded.callFeedback[0].feedback, "Updated: clear greeting and accurate information.");
  assert.equal(loaded.branchVisit.feedback, "Updated branch visit notes.");
  assert.equal(loaded.branchVisitDue, true);
  assert.equal(loaded.odooValidation.feedback, "Reviewed the daily Odoo records and corrected one entry.");

  const invalidDuration = await taskHelpers.saveBranchVisit(database, access, {
    date,
    visitTime: "11:00",
    durationMinutes: 0,
    feedback: "Invalid duration.",
  });
  assert.equal(invalidDuration.status, 400);
  const unscheduled = await taskHelpers.saveBranchVisit(database, {
    ...access,
    user: { ...user, _id: new ObjectId() },
    permissions: { ...access.permissions, qualityBranchVisitWeekdays: [] },
  }, {
    date,
    visitTime: "11:00",
    durationMinutes: 30,
    feedback: "Not scheduled.",
  });
  assert.equal(unscheduled.status, 403);
  const unavailableOdooValidation = await taskHelpers.saveOdooValidation(database, {
    ...access,
    permissions: { ...access.permissions, qualityWeeklyDaysOff: [weekday] },
  }, {
    date,
    completed: true,
    feedback: "This should not be saved.",
  });
  assert.equal(unavailableOdooValidation.status, 403);
});

test("heartbeat recovery handles missed leases without reviving a signed-out session", async () => {
  const user = {
    _id: new ObjectId(),
    role: "Quality",
    name: "Quality User",
    isActive: true,
    isLocked: false,
    permissions: { pages: ["Dashboard"] },
  };
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const activeExpiredSessionId = "6a88be87-7233-4bed-a74d-4203846d3571";
  const sweptSessionId = "6a88be87-7233-4bed-a74d-4203846d3572";
  const logoutSessionId = "6a88be87-7233-4bed-a74d-4203846d3573";
  const database = createMemoryDatabase(user, deviceId);
  database.collections.systemMonitoringSessions.push(
    {
      sessionId: activeExpiredSessionId,
      userId: String(user._id),
      deviceId,
      status: "online",
      onlineUntil: new Date(Date.now() - 120_000),
    },
    {
      sessionId: sweptSessionId,
      userId: String(user._id),
      deviceId,
      status: "offline",
      onlineUntil: new Date(Date.now() - 120_000),
      endReason: "Heartbeat expired",
    },
    {
      sessionId: logoutSessionId,
      userId: String(user._id),
      deviceId,
      status: "offline",
      onlineUntil: new Date(Date.now() - 120_000),
      endReason: "Heartbeat expired",
    },
  );

  const activeExpired = await authHelpers.heartbeat(database, activeExpiredSessionId);
  assert.equal(activeExpired.status, 200);
  assert.equal(database.collections.systemMonitoringSessions[0].status, "online");
  assert.ok(database.collections.systemMonitoringSessions[0].onlineUntil > new Date());

  const sweptExpired = await authHelpers.heartbeat(database, sweptSessionId);
  assert.equal(sweptExpired.status, 200);
  assert.equal(database.collections.systemMonitoringSessions[1].status, "online");

  const logout = await authHelpers.logout(database, logoutSessionId);
  assert.equal(logout.body.ok, true);
  assert.equal(database.collections.systemMonitoringSessions[2].endReason, "Signed out");
  const heartbeatAfterLogout = await authHelpers.heartbeat(database, logoutSessionId);
  assert.equal(heartbeatAfterLogout.status, 401);
  assert.equal(heartbeatAfterLogout.body.inactive, true);
  assert.equal(heartbeatAfterLogout.body.sessionExpired, true);
  assert.equal(heartbeatAfterLogout.body.accountInactive, undefined);
});

test("heartbeat reports a deactivated account separately from an expired session", async () => {
  const user = {
    _id: new ObjectId(),
    role: "Quality",
    isActive: false,
    isLocked: false,
  };
  const sessionId = "6a88be87-7233-4bed-a74d-4203846d3574";
  const database = createMemoryDatabase(user, "6a88be87-7233-4bed-a74d-4203846d3569");
  database.collections.systemMonitoringSessions.push({
    sessionId,
    userId: String(user._id),
    status: "online",
    onlineUntil: new Date(Date.now() + 60_000),
  });

  const result = await authHelpers.heartbeat(database, sessionId);

  assert.equal(result.status, 401);
  assert.equal(result.body.accountInactive, true);
  assert.equal(result.body.sessionExpired, undefined);
});

test("central task authorization rejects a Quality account without the page permission", async () => {
  const userId = new ObjectId();
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const sessionId = "6a88be87-7233-4bed-a74d-4203846d3570";
  const user = {
    _id: userId,
    role: "Quality",
    isActive: true,
    permissions: { pages: ["Dashboard"], qualityDailyTasksPageConfigured: true },
  };
  const database = createMemoryDatabase(user, deviceId);
  database.collections.systemMonitoringSessions.push({
    sessionId,
    userId: String(userId),
    deviceId,
    status: "online",
    onlineUntil: new Date(Date.now() + 60_000),
  });

  const access = await authorizeSession(
    { headers: { authorization: `Bearer ${sessionId}` } },
    database,
    "Quality Daily Tasks",
  );
  assert.equal(access.ok, false);
  assert.equal(access.status, 403);
});

test("chat review writes are limited to the Quality account's assigned teams and deduplicate references", async () => {
  const userId = new ObjectId();
  const employeeId = new ObjectId();
  const teamId = new ObjectId();
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const sessionId = "6a88be87-7233-4bed-a74d-4203846d3570";
  const user = {
    _id: userId,
    role: "Quality",
    isActive: true,
    permissions: {
      pages: ["Quality Daily Tasks"],
      qualityDailyTasksPageConfigured: true,
      qualityWeeklyDaysOff: [],
      qualityHolidayDates: [],
    },
  };
  const database = createMemoryDatabase(user, deviceId, {
    employees: [{ _id: employeeId, fullName: "Assigned Agent", teamId, employmentStatus: "Active" }],
    teams: [{ _id: teamId, qualityOwnerId: String(userId) }],
  });
  database.collections.systemMonitoringSessions.push({
    sessionId,
    userId: String(userId),
    deviceId,
    timeZone: "UTC",
    status: "online",
    onlineUntil: new Date(Date.now() + 60_000),
  });
  const access = await authorizeSession(
    { headers: { authorization: `Bearer ${sessionId}` } },
    database,
    "Quality Daily Tasks",
  );
  const date = localDateKey(new Date(), "UTC");
  const review = {
    date,
    employeeId: String(employeeId),
    customerPhone: "+1 (555) 010-2000",
    conversationStartDate: date,
    campaign: "North",
  };
  const denied = await taskHelpers.completeChatReview(database, access, { ...review, employeeId: new ObjectId().toString() });
  assert.equal(denied.status, 400);

  const first = await taskHelpers.completeChatReview(database, access, review);
  const duplicate = await taskHelpers.completeChatReview(database, access, review);
  assert.equal(first.status, 200);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.duplicate, true);
  assert.equal(duplicate.body.chatReviews.length, 1);
});

test("chat review validation requires a reference, a non-future date, and a campaign", () => {
  const today = "2026-12-12";
  assert.equal(taskHelpers.normalizeChatReview({ campaign: "North" }, today).ok, false);
  assert.equal(taskHelpers.normalizeChatReview({
    chatId: "chat-1",
    conversationStartDate: "2026-12-13",
    campaign: "North",
  }, today).ok, false);
  const valid = taskHelpers.normalizeChatReview({
    whatsappUsername: "@AgentChat",
    conversationStartDate: "2026-12-12",
    campaign: "North",
  }, today);
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.value.referenceKeys, ["whatsapp:agentchat"]);
});

test("daily tasks respect recurring days off and holiday dates", () => {
  assert.equal(isDayOff("2026-12-13", { qualityWeeklyDaysOff: [0] }), true);
  assert.equal(isDayOff("2026-12-12", { qualityHolidayDates: ["2026-12-12"] }), true);
  assert.equal(isDayOff("2026-12-12", {}), false);
});

test("Windows package rules never bundle runtime database credentials", () => {
  const files = desktopPackage.build.files;
  const resources = desktopPackage.build.extraResources || [];
  assert.ok(!resources.some((resource) => resource.from === ".env" || resource.to === ".env"));
  assert.ok(!files.includes(".env"));
  assert.ok(!files.includes(".env.example"));
});
