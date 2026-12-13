const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const { ObjectId } = require("mongodb");

function valueMatches(actual, expected) {
  if (expected instanceof RegExp) return expected.test(String(actual || ""));
  if (expected && typeof expected === "object" && !(expected instanceof ObjectId) && !(expected instanceof Date)) {
    if (Object.prototype.hasOwnProperty.call(expected, "$ne")) return String(actual) !== String(expected.$ne);
    return Object.entries(expected).every(([key, value]) => valueMatches(actual?.[key], value));
  }
  if (actual instanceof ObjectId || expected instanceof ObjectId) return String(actual) === String(expected);
  return actual === expected;
}

function matches(document, filter = {}) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$or") return expected.some((clause) => matches(document, clause));
    return valueMatches(document[key], expected);
  });
}

function createDatabase(initialUsers) {
  const collections = {
    users: initialUsers,
    teams: [],
    transfers: [],
    systemMonitoringEvents: [],
  };
  const database = {
    collection(name) {
      const documents = collections[name] || (collections[name] = []);
      return {
        async findOne(filter) {
          return documents.find((document) => matches(document, filter)) || null;
        },
        async countDocuments(filter) {
          return documents.filter((document) => matches(document, filter)).length;
        },
        async insertOne(document) {
          const inserted = { ...document, _id: document._id || new ObjectId() };
          documents.push(inserted);
          return { insertedId: inserted._id };
        },
        async updateOne(filter, update, options = {}) {
          const document = documents.find((entry) => matches(entry, filter));
          if (!document) {
            if (!options.upsert) return { matchedCount: 0, modifiedCount: 0 };
            documents.push({ ...(update.$setOnInsert || {}), ...(update.$set || {}) });
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
          }
          Object.assign(document, update.$set || {});
          Object.assign(document, update.$setOnInsert || {});
          for (const key of Object.keys(update.$unset || {})) delete document[key];
          return { matchedCount: 1, modifiedCount: 1 };
        },
        async updateMany(filter, update) {
          const found = documents.filter((entry) => matches(entry, filter));
          for (const document of found) Object.assign(document, update.$set || {});
          return { matchedCount: found.length, modifiedCount: found.length };
        },
        async deleteOne(filter) {
          const index = documents.findIndex((entry) => matches(entry, filter));
          if (index < 0) return { deletedCount: 0 };
          documents.splice(index, 1);
          return { deletedCount: 1 };
        },
      };
    },
    collections,
  };
  return database;
}

function responseCapture() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader() {},
  };
}

test("authenticated account settings actions use session actors and keep credentials private", async () => {
  const desktopApiPath = require.resolve("../awfar-service/lib/desktop-api.cjs");
  const endpointPath = require.resolve("../awfar-service/lib/desktop-api-handlers/desktop-account-settings.cjs");
  const realDesktopApi = require(desktopApiPath);
  const actorId = new ObjectId();
  const attackerId = new ObjectId();
  const targetId = new ObjectId();
  const admin = {
    _id: actorId,
    name: "Signed In Admin",
    username: "admin",
    usernameLower: "admin",
    email: "admin@example.com",
    role: "Admin",
    passwordHash: await bcrypt.hash("initial-password", 4),
    isActive: true,
  };
  const target = {
    _id: targetId,
    name: "Target User",
    username: "target",
    usernameLower: "target",
    email: "target@example.com",
    role: "HR",
    isActive: true,
    isLocked: true,
    failedLoginAttempts: 3,
  };
  const database = createDatabase([admin, target]);
  let access = {
    ok: true,
    user: { ...admin, role: "HR" },
    sessionId: "session-id",
    session: {},
  };
  const calls = [];
  require.cache[desktopApiPath].exports = {
    ...realDesktopApi,
    authorizeSession: async (_request, db, page) => {
      calls.push({ db, page });
      return access;
    },
    getDatabase: async () => database,
    methodNotAllowed: () => false,
    sendJson: (res, status, body) => res.status(status).json(body),
  };
  delete require.cache[endpointPath];
  const endpoint = require(endpointPath);
  const call = async (body) => {
    const response = responseCapture();
    await endpoint({ method: "POST", headers: { authorization: "Bearer session-token" }, body }, response);
    return response;
  };

  try {
    const unauthorized = await call({ action: "account-freeze", id: String(targetId), actorId: String(actorId), active: false });
    assert.equal(unauthorized.statusCode, 200);
    assert.equal(unauthorized.body.ok, false);

    access = { ...access, user: admin };
    const created = await call({
      action: "account-save",
      actorId: String(attackerId),
      name: "New Account",
      username: "new.account",
      email: "new@example.com",
      role: "Quality",
      permissions: {
        qualityBranchVisitWeekdays: [1, 3, 7, -1, "5"],
        qualityDailyTaskRequirements: { listenCalls: false, branchVisit: false, unexpectedTask: false },
      },
      password: "a-strong-password",
    });
    assert.equal(created.body.ok, true);
    assert.ok(created.body.id);
    const newAccount = database.collections.users.find((user) => String(user._id) === created.body.id);
    assert.equal(await bcrypt.compare("a-strong-password", newAccount.passwordHash), true);
    assert.deepEqual(newAccount.permissions.qualityBranchVisitWeekdays, [1, 3, 5]);
    assert.deepEqual(newAccount.permissions.qualityDailyTaskRequirements, {
      listenCalls: false,
      evaluateCalls: true,
      reviewChats: true,
      evaluateChats: true,
      branchVisit: false,
      odooValidation: true,
    });
    assert.doesNotMatch(JSON.stringify(created.body), /password|hash|secret/i);

    const frozen = await call({ action: "account-freeze", actorId: String(attackerId), id: String(targetId), active: false });
    assert.equal(frozen.body.ok, true);
    assert.equal(target.isActive, false);
    const unlocked = await call({ action: "account-unlock", actorId: String(attackerId), id: String(targetId) });
    assert.equal(unlocked.body.ok, true);
    assert.equal(target.isLocked, false);
    assert.equal(target.failedLoginAttempts, 0);

    const profile = await call({
      action: "profile-save",
      userId: String(attackerId),
      name: "Updated Admin",
      username: "updated.admin",
      email: "updated@example.com",
      currentPassword: "initial-password",
      newPassword: "replacement-password",
    });
    assert.equal(profile.body.ok, true);
    assert.equal(admin.name, "Updated Admin");
    assert.equal(await bcrypt.compare("replacement-password", admin.passwordHash), true);
    assert.equal(profile.body.user.id, String(actorId));
    assert.doesNotMatch(JSON.stringify(profile.body), /password|hash|secret/i);

    const appearance = await call({
      action: "appearance-save",
      userId: String(attackerId),
      appearance: { color: "#ABCDEF", shade: 2, opacity: 0.8 },
    });
    assert.deepEqual(appearance.body.appearance, { color: "#abcdef", shade: 2, opacity: 0.8 });
    const invalidAppearance = await call({
      action: "appearance-save",
      appearance: { color: "red", shade: 50, opacity: 1.5 },
    });
    assert.equal(invalidAppearance.body.ok, false);

    const removed = await call({ action: "account-delete", actorId: String(attackerId), id: String(targetId) });
    assert.equal(removed.body.ok, true);
    assert.equal(database.collections.users.some((user) => String(user._id) === String(targetId)), false);
    assert.ok(database.collections.systemMonitoringEvents.length >= 5);
    assert.ok(calls.every((entry) => entry.page === "Settings"));

    access = { ...access, user: { ...admin, role: "HR" } };
    const nonAdmin = await call({ action: "account-save", actorId: String(actorId), name: "Forged" });
    assert.equal(nonAdmin.body.ok, false);
    assert.equal(nonAdmin.body.message, "Only an active Admin can manage accounts.");
  } finally {
    require.cache[desktopApiPath].exports = realDesktopApi;
    delete require.cache[endpointPath];
  }
});
