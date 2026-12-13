const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const desktopHesm = require("../awfar-service/lib/desktop-api-handlers/desktop-hesm.cjs");

const {
  getHesmAccess,
  handleAction,
  normalizeCriteria,
  settlementFilter,
} = desktopHesm.helpers;

function collection(overrides = {}) {
  return {
    findOne: async () => null,
    find: () => ({ toArray: async () => [] }),
    aggregate: () => ({ toArray: async () => [] }),
    updateOne: async () => ({ matchedCount: 0, modifiedCount: 0 }),
    deleteOne: async () => ({ deletedCount: 0 }),
    insertOne: async () => ({ insertedId: new ObjectId() }),
    countDocuments: async () => 0,
    ...overrides,
  };
}

function database(collections) {
  return { collection: (name) => collections[name] || collection() };
}

test("HESM access requires a bearer session and scopes Team Leader teams", async () => {
  const missing = await getHesmAccess({ headers: {} }, database({}));
  assert.equal(missing.ok, false);
  assert.equal(missing.status, 401);

  const teamId = new ObjectId();
  const userId = new ObjectId();
  const collections = {
    systemMonitoringSessions: collection({
      findOne: async () => ({ userId: String(userId), deviceId: "device" }),
    }),
    users: collection({
      findOne: async () => ({
        _id: userId,
        role: "Team Leader",
        teamIds: [String(teamId)],
        permissions: { pages: ["حسم"] },
      }),
    }),
    workspaceSettings: collection(),
    systemDeviceAccess: collection({ findOne: async () => ({ status: "approved" }) }),
    teams: collection({
      find: (filter) => {
        assert.deepEqual(filter._id.$in.map(String), [String(teamId)]);
        return { toArray: async () => [{ _id: teamId, teamName: "Team A" }] };
      },
    }),
  };
  const access = await getHesmAccess({
    headers: { authorization: `Bearer 11111111-1111-4111-8111-111111111111` },
  }, database(collections));
  assert.equal(access.ok, true);
  assert.deepEqual(access.teamIds, [String(teamId)]);
  assert.deepEqual(settlementFilter(access, String(new ObjectId())).teamIds.$in, [String(teamId)]);
});

test("HESM criteria validation rejects duplicate labels case-insensitively", () => {
  assert.throws(() => normalizeCriteria([
    { id: "one", label: "Evidence", weight: 20 },
    { id: "two", label: " evidence ", weight: 30 },
  ]), /unique/i);
  assert.deepEqual(normalizeCriteria([{ id: "valid-id", label: "Evidence", weight: 20 }]), [
    { id: "valid-id", label: "Evidence", weight: 20, supporterIds: [] },
  ]);
});

test("criteria updates preserve existing evidence supporters", async () => {
  const settlementId = new ObjectId();
  const updatedAt = new Date("2026-12-01T00:00:00Z");
  let update;
  const db = database({
    hesmSettlements: collection({
      findOne: async () => ({
        _id: settlementId,
        status: "Open",
        finalDecision: null,
        updatedAt,
        criteria: [{ id: "criterion", supporterIds: ["employee-id"] }],
      }),
      updateOne: async (_filter, change) => {
        update = change;
        return { modifiedCount: 1 };
      },
    }),
  });
  const result = await handleAction(db, { actor: { role: "Admin" }, teamIds: [] }, "hesm:criteria-update", {
    settlementId: String(settlementId),
    criteria: [{ id: "criterion", label: "Evidence", weight: 50 }],
  });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(update.$set.criteria[0].supporterIds, ["employee-id"]);
});

test("Quality evidence support is restricted to its settlement team", async () => {
  const settlementId = new ObjectId();
  const teamId = String(new ObjectId());
  const participantId = String(new ObjectId());
  let settlementFilterUsed;
  const settlement = {
    _id: settlementId,
    title: "Settlement",
    status: "Open",
    teamIds: [teamId],
    participants: [{ id: participantId }],
    criteria: [{ id: "criterion" }],
  };
  const db = database({
    hesmSettlements: collection({
      findOne: async (filter) => {
        settlementFilterUsed = filter;
        return settlement;
      },
      updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 }),
    }),
  });
  const access = {
    actor: { _id: new ObjectId(), role: "Quality" },
    teamIds: [teamId],
  };
  const result = await handleAction(db, access, "hesm:support-set", {
    settlementId: String(settlementId),
    criterionId: "criterion",
    participantId,
    supported: true,
  });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(settlementFilterUsed.teamIds.$in, [teamId]);
});

test("Admin decision finalizes immediately and preserves the settlement response shape", async () => {
  const settlementId = new ObjectId();
  const participant = { id: String(new ObjectId()), name: "Agent" };
  let update;
  const db = database({
    hesmSettlements: collection({
      findOne: async () => ({
        _id: settlementId,
        title: "Monthly settlement",
        status: "Open",
        teamIds: [],
        participants: [participant],
        requiredQualityApprovers: [{ id: String(new ObjectId()) }],
      }),
      updateOne: async (_filter, change) => {
        update = change;
        return { modifiedCount: 1 };
      },
    }),
  });
  const result = await handleAction(db, {
    actor: { _id: new ObjectId(), role: "Admin", name: "Admin" },
    teamIds: [],
  }, "hesm:decision-set", {
    settlementId: String(settlementId),
    participantId: participant.id,
    note: "Reviewed",
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(update.$set.status, "Finalized");
  assert.equal(update.$set.finalDecision.note, "Reviewed");
  assert.deepEqual(update.$push.history.$each.map((entry) => entry.type), ["decision_recorded", "closed"]);
});

test("Team Leader settlement responses omit archive metadata without handling file transfer", async () => {
  const teamId = String(new ObjectId());
  const employeeId = String(new ObjectId());
  const settlement = {
    _id: new ObjectId(),
    title: "Settlement",
    status: "Open",
    teamIds: [teamId],
    participants: [{ id: employeeId, name: "Agent" }],
  };
  let queriedFilter;
  const db = database({
    hesmSettlements: collection({
      find: (filter) => {
        queriedFilter = filter;
        return {
          sort: () => ({ toArray: async () => [settlement] }),
        };
      },
    }),
  });
  const result = await handleAction(db, {
    actor: { role: "Team Leader" },
    teamIds: [teamId],
  }, "hesm:list");
  assert.deepEqual(queriedFilter.teamIds.$in, [teamId]);
  assert.equal(result.settlements[0].participants[0].archive, null);
});

test("archive metadata saves are limited to Back Office roles and validated", async () => {
  const employeeId = new ObjectId();
  let update;
  const db = database({
    employees: collection({
      updateOne: async (filter, change) => {
        update = { filter, change };
        return { matchedCount: 1 };
      },
    }),
  });
  const input = {
    employeeId: String(employeeId),
    archive: {
      fileId: "11111111-1111-4111-8111-111111111111",
      name: "settlement.zip",
      contentType: "application/zip",
      size: 1024,
      employeeNumber: "EMP-1",
      uploadedAt: "2026-03-01T10:00:00.000Z",
      expiresAt: null,
    },
  };
  const denied = await handleAction(db, { actor: { role: "Quality" }, teamIds: [] }, "hesm:archive-save", input);
  assert.equal(denied.ok, false);
  assert.equal(update, undefined);

  const invalid = await handleAction(db, { actor: { role: "Admin" }, teamIds: [] }, "hesm:archive-save", {
    ...input,
    archive: { ...input.archive, size: 0 },
  });
  assert.equal(invalid.ok, false);
  assert.equal(update, undefined);

  const saved = await handleAction(db, { actor: { role: "Admin" }, teamIds: [] }, "hesm:archive-save", input);
  assert.equal(saved.ok, true);
  assert.equal(update.filter._id.toString(), String(employeeId));
  assert.equal(update.change.$set.hesmArchive.fileId, input.archive.fileId);
});

test("archive reads reject Team Leaders and restrict Quality to assigned teams", async () => {
  const employeeId = new ObjectId();
  const teamId = String(new ObjectId());
  const archive = { fileId: "11111111-1111-4111-8111-111111111111" };
  const db = database({
    employees: collection({
      findOne: async () => ({ teamId, hesmArchive: archive }),
    }),
  });
  const input = { employeeId: String(employeeId) };
  const teamLeader = await handleAction(db, { actor: { role: "Team Leader" }, teamIds: [teamId] }, "hesm:archive-get", input);
  assert.equal(teamLeader.ok, false);

  const quality = await handleAction(db, { actor: { role: "Quality" }, teamIds: [] }, "hesm:archive-get", input);
  assert.equal(quality.ok, false);
  const assignedQuality = await handleAction(db, { actor: { role: "Quality" }, teamIds: [teamId] }, "hesm:archive-get", input);
  assert.deepEqual(assignedQuality, { ok: true, archive });
});

test("the API rejects non-POST requests", async () => {
  const headers = {};
  let responseStatus;
  const response = {
    setHeader(name, value) { headers[name] = value; },
    status(status) { responseStatus = status; return this; },
    json(payload) { this.payload = payload; return this; },
  };
  await desktopHesm({ method: "GET", headers: {} }, response);
  assert.equal(responseStatus, 405);
  assert.equal(headers.Allow, "POST");
  assert.deepEqual(response.payload, { ok: false, message: "Method not allowed." });
});
