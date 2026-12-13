const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const {
  handleAction,
  requiredPageForAction,
  snapshot,
  trackPage,
  updateDeviceAccess,
} = require("../awfar-service/lib/desktop-api-handlers/desktop-monitoring.cjs").helpers;

function matches(document, query) {
  return Object.entries(query).every(([key, expected]) => {
    if (key === "$or") return expected.some((condition) => matches(document, condition));
    const actual = document[key];
    if (expected && typeof expected === "object" && !(expected instanceof Date) && !expected._bsontype) {
      if ("$gt" in expected) return actual != null && new Date(actual) > expected.$gt;
      if ("$gte" in expected) return actual != null && new Date(actual) >= expected.$gte;
      if ("$lte" in expected) return actual != null && new Date(actual) <= expected.$lte;
      if ("$ne" in expected) return actual !== expected.$ne;
      if ("$type" in expected) return typeof actual === expected.$type;
    }
    if (key === "_id" && expected?._bsontype === "ObjectId") return String(actual) === String(expected);
    return actual === expected;
  });
}

function applyUpdate(document, update, inserting = false) {
  if (inserting) Object.assign(document, structuredClone(update.$setOnInsert || {}));
  Object.assign(document, update.$set || {});
  for (const key of Object.keys(update.$unset || {})) delete document[key];
}

function createDatabase(seed = {}) {
  const collections = Object.fromEntries(
    Object.entries(seed).map(([name, documents]) => [name, documents.map((document) => ({ ...document }))]),
  );
  const database = {
    databaseName: "qa_sys",
    async command(command) {
      assert.deepEqual(command, { ping: 1 });
    },
    collection(name) {
      const documents = collections[name] || (collections[name] = []);
      return {
        async createIndex() {},
        async updateMany(query, update) {
          let modifiedCount = 0;
          for (const document of documents) {
            if (!matches(document, query)) continue;
            applyUpdate(document, update);
            modifiedCount += 1;
          }
          return { modifiedCount };
        },
        async updateOne(query, update, options = {}) {
          let document = documents.find((candidate) => matches(candidate, query));
          if (!document && options.upsert) {
            document = {};
            applyUpdate(document, update, true);
            documents.push(document);
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
          }
          if (!document) return { matchedCount: 0, modifiedCount: 0 };
          applyUpdate(document, update);
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async findOne(query) {
          return documents.find((document) => matches(document, query)) || null;
        },
        find(query = {}) {
          let result = documents.filter((document) => matches(document, query));
          const cursor = {
            sort(order) {
              const [[key, direction]] = Object.entries(order);
              result = result.slice().sort((left, right) => {
                const a = left[key] == null ? 0 : new Date(left[key]).getTime();
                const b = right[key] == null ? 0 : new Date(right[key]).getTime();
                return (a - b) * direction;
              });
              return cursor;
            },
            limit(limit) {
              result = result.slice(0, limit);
              return cursor;
            },
            async toArray() {
              return result;
            },
          };
          return cursor;
        },
        async countDocuments(query = {}) {
          return documents.filter((document) => matches(document, query)).length;
        },
      };
    },
    collections,
  };
  return database;
}

function accessFor({ userId = new ObjectId(), role = "Admin", pages = ["Monitoring"] } = {}) {
  const user = { _id: userId, name: "Trusted User", username: "trusted", role };
  const sessionId = "6a88be87-7233-4bed-a74d-4203846d3570";
  return {
    user,
    sessionId,
    permissions: { pages },
    session: {
      sessionId,
      userId: String(userId),
      deviceId: "6a88be87-7233-4bed-a74d-4203846d3569",
      deviceName: "Trusted device",
    },
  };
}

test("monitoring actions require the Monitoring page only for Admin-only operations", () => {
  assert.equal(requiredPageForAction("monitoring:snapshot"), "Monitoring");
  assert.equal(requiredPageForAction("monitoring:device-access-update"), "Monitoring");
  assert.equal(requiredPageForAction("monitoring:track-page"), "");
  assert.equal(requiredPageForAction("monitoring:report"), "");
});

test("track-page validates permitted pages and writes against the authenticated session", async () => {
  const sessionId = "6a88be87-7233-4bed-a74d-4203846d3570";
  const database = createDatabase({
    systemMonitoringSessions: [{ sessionId, status: "online" }],
  });
  const access = accessFor({ role: "Quality", pages: ["Dashboard", "Monitoring"] });

  const denied = await trackPage(database, access, { page: "Settings", userId: "spoofed" });
  assert.equal(denied.ok, false);
  assert.equal(database.collections.systemMonitoringSessions[0].currentPage, undefined);

  const allowed = await trackPage(database, access, { page: "Dashboard", userId: "spoofed" });
  assert.deepEqual(allowed, { ok: true });
  assert.equal(database.collections.systemMonitoringSessions[0].currentPage, "Dashboard");
  assert.equal(database.collections.systemMonitoringSessions[0].userId, undefined);
  assert.ok(database.collections.systemMonitoringSessions[0].pageOpenedAt instanceof Date);
});

test("reports record the authenticated actor, not renderer-supplied identity", async () => {
  const database = createDatabase();
  const access = accessFor();
  const result = await handleAction(database, access, "monitoring:report", {
    message: " Renderer   exception ",
    userId: "spoofed-user",
    userName: "Spoofed Name",
    role: "Admin",
  });

  assert.deepEqual(result, { ok: true });
  const [event] = database.collections.systemMonitoringEvents;
  assert.equal(event.message, "Renderer exception");
  assert.equal(event.userId, String(access.user._id));
  assert.equal(event.userName, "Trusted User");
  assert.equal(event.userRole, "Admin");
  assert.equal(event.sessionId, access.sessionId);
  assert.equal(event.deviceId, access.session.deviceId);
});

test("device access approval, rejection, and revocation enforce status transitions", async () => {
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const database = createDatabase({
    systemDeviceAccess: [
      { deviceId, requestId: "request-1", status: "pending", deviceName: "Workstation" },
    ],
  });
  const adminAccess = accessFor();
  const nonAdminAccess = accessFor({ role: "Manager" });

  const forbidden = await updateDeviceAccess(database, nonAdminAccess, { deviceId, action: "approve" });
  assert.equal(forbidden.ok, false);
  assert.match(forbidden.message, /Admin/);

  const approved = await updateDeviceAccess(database, adminAccess, { deviceId, action: "approve" });
  assert.deepEqual(approved, { ok: true, status: "approved" });
  const request = database.collections.systemDeviceAccess[0];
  assert.equal(request.decidedBy.userId, String(adminAccess.user._id));
  assert.equal(request.status, "approved");

  assert.deepEqual(
    await updateDeviceAccess(database, adminAccess, { deviceId, action: "approve" }),
    { ok: true, status: "approved" },
  );
  const rejected = await updateDeviceAccess(database, adminAccess, { deviceId, action: "reject" });
  assert.equal(rejected.ok, false);
  assert.match(rejected.message, /pending/i);

  const revoked = await updateDeviceAccess(database, adminAccess, { deviceId, action: "revoke" });
  assert.deepEqual(revoked, { ok: true, status: "revoked" });
  assert.equal(database.collections.systemMonitoringEvents[0].userId, String(adminAccess.user._id));
});

test("central device access updates keep the requested action separate from the IPC operation", async () => {
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const database = createDatabase({
    systemDeviceAccess: [{ deviceId, requestId: "request-1", status: "pending" }],
  });

  const result = await handleAction(database, accessFor(), "monitoring:device-access-update", {
    action: "monitoring:device-access-update",
    deviceAction: "approve",
    deviceId,
  });

  assert.deepEqual(result, { ok: true, status: "approved" });
  assert.equal(database.collections.systemDeviceAccess[0].status, "approved");
});

test("pending device email retries use the central request/device relay contract", async (t) => {
  const deviceId = "6a88be87-7233-4bed-a74d-4203846d3569";
  const requestId = "6a88be87-7233-4bed-a74d-4203846d3571";
  const database = createDatabase({
    systemDeviceAccess: [{ deviceId, requestId, status: "pending" }],
  });
  const originalFetch = global.fetch;
  let relayRequest;
  global.fetch = async (url, options) => {
    relayRequest = { url, options };
    return { ok: true, json: async () => ({ ok: true }) };
  };
  t.after(() => { global.fetch = originalFetch; });

  const result = await updateDeviceAccess(database, accessFor(), {
    deviceId,
    action: "resend-email",
  });

  assert.deepEqual(result, { ok: true, status: "pending", emailSent: true });
  assert.match(relayRequest.url, /\/api\/device-access-email$/);
  assert.deepEqual(JSON.parse(relayRequest.options.body), { requestId, deviceId });
  assert.equal(database.collections.systemDeviceAccess[0].emailNotificationStatus, "sent");
});

test("snapshot preserves the response contract and reports shared account/session state", async () => {
  const adminId = new ObjectId();
  const employeeId = new ObjectId();
  const onlineUntil = new Date(Date.now() + 60_000);
  const database = createDatabase({
    users: [
      { _id: adminId, name: "Admin", role: "Admin", isActive: true, isLocked: false },
      { _id: employeeId, name: "Agent", username: "agent", role: "Quality", isActive: true, isLocked: true },
    ],
    systemMonitoringSessions: [{
      sessionId: "device-session",
      userId: String(employeeId),
      userName: "Old name",
      userRole: "Old role",
      deviceName: "Agent PC",
      status: "online",
      onlineUntil,
      lastSeenAt: new Date(),
    }],
    systemDeviceAccess: [{
      deviceId: "device-id",
      requestId: "request-1",
      status: "pending",
      updatedAt: new Date(),
    }],
    systemMonitoringEvents: [{
      id: "event-1",
      category: "security",
      severity: "warning",
      message: "Blocked sign-in",
      timestamp: new Date(),
    }],
  });

  const denied = await snapshot(database, accessFor({ role: "Manager" }));
  assert.equal(denied.ok, false);

  const result = await snapshot(database, accessFor({ userId: adminId }), {
    telemetry: {
      app: { cpuPercent: 1200, memoryBytes: 512, uptimeSeconds: 30 },
      system: { totalMemoryBytes: 4096, usedMemoryBytes: 1024, uptimeSeconds: 60 },
      runtime: { appVersion: "1.2.3", platform: "Windows" },
      userId: "spoofed",
    },
  });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.snapshot), [
    "database", "app", "system", "runtime", "eventCounts", "accountCounts",
  ]);
  assert.equal(result.snapshot.database.status, "connected");
  assert.equal(result.snapshot.runtime.databaseFingerprint, "CENTRAL");
  assert.equal(result.snapshot.app.cpuPercent, 1000);
  assert.equal(result.snapshot.eventCounts.security, 1);
  assert.deepEqual(result.snapshot.accountCounts, {
    total: 2, active: 2, online: 1, locked: 1, inactive: 0,
  });
  assert.equal(result.accounts.find((account) => account.id === String(employeeId)).status, "locked");
  assert.equal(result.sessions[0].userName, "Agent");
  assert.equal(result.deviceAccessRequests[0].status, "pending");
  assert.equal(result.events[0].message, "Blocked sign-in");
});
