const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const {
  buildEmployeeFilter,
  escapeEmailHtml,
  normalizedMonthKeys,
  getVisibleTeamIds,
  saveRedZoneNotes,
} = require("../awfar-service/lib/desktop-api-handlers/desktop-alerts.cjs").helpers;

test("Alerts month keys are bounded and ordered from newest to oldest", () => {
  assert.deepEqual(normalizedMonthKeys(3, "2026-03"), [
    "2026-03",
    "2026-02",
    "2026-01",
  ]);
  assert.equal(normalizedMonthKeys(99, "2026-03").length, 6);
});

test("Team Leader employee filter stays limited to assigned teams", async () => {
  const teamId = new ObjectId();
  const requestedTeamId = new ObjectId();
  const database = {
    collection() {
      return {};
    },
  };
  const filter = await buildEmployeeFilter(
    database,
    { role: "Team Leader", teamIds: [String(teamId)] },
    String(requestedTeamId),
  );
  assert.deepEqual(filter.$and[1].teamId.$in, []);
});

test("Team filter is intersected with Quality assigned teams", async () => {
  const assigned = new ObjectId();
  const requested = new ObjectId();
  const database = {
    collection(name) {
      assert.equal(name, "teams");
      return {
        find() {
          return { toArray: async () => [{ _id: assigned }] };
        },
      };
    },
  };
  const filter = await buildEmployeeFilter(
    database,
    { _id: new ObjectId(), role: "Quality" },
    String(requested),
  );
  assert.deepEqual(filter.$and[1].teamId.$in, []);
});

test("Red Zone notes cannot be saved outside Team Leader scope", async () => {
  const employeeTeam = new ObjectId();
  const otherTeam = new ObjectId();
  const employeeId = new ObjectId();
  const database = {
    collection(name) {
      if (name === "employees") {
        return { findOne: async () => ({ _id: employeeId, teamId: employeeTeam }) };
      }
      if (name === "teams") {
        return {};
      }
      return {};
    },
  };
  const result = await saveRedZoneNotes(
    database,
    {
      user: { _id: new ObjectId(), role: "Team Leader", teamIds: [String(otherTeam)] },
      permissions: { canEditRedZoneLeader: true },
    },
    { employeeId: String(employeeId), month: "2026-03", leaderComment: "Follow up" },
  );
  assert.equal(result.ok, false);
  assert.match(result.message, /cannot update notes/i);
});

test("email HTML escaping protects recipient names and action-plan text", () => {
  assert.equal(
    escapeEmailHtml(`<script>& "Name"</script>`),
    "&lt;script&gt;&amp; &quot;Name&quot;&lt;/script&gt;",
  );
});
