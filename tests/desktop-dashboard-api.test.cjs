const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const {
  buildDashboardEmployeeFilter,
  normalizeDashboardFilterPreset,
} = require("../awfar-service/api/desktop-dashboard.js").helpers;

test("dashboard filter excludes resigned employees by default", () => {
  const filter = buildDashboardEmployeeFilter({ role: "Quality" }, {});

  assert.deepEqual(filter, { employmentStatus: { $ne: "Resigned" } });
});

test("dashboard filter can include employees who resigned during the selected month", () => {
  const filter = buildDashboardEmployeeFilter(
    { role: "Admin" },
    { month: "2026-02", includeMonthResigned: true },
  );

  assert.equal(filter.$or[0].employmentStatus.$ne, "Resigned");
  assert.equal(filter.$or[1].employmentStatus, "Resigned");
  assert.equal(filter.$or[1].$or[0].resignDate.$gte.toISOString(), "2026-02-01T00:00:00.000Z");
  assert.equal(filter.$or[1].$or[0].resignDate.$lt.toISOString(), "2026-03-01T00:00:00.000Z");
});

test("Team Leader dashboard data is restricted to assigned teams", () => {
  const assignedTeamId = new ObjectId();
  const filter = buildDashboardEmployeeFilter(
    { role: "Team Leader", teamIds: [String(assignedTeamId), "invalid"] },
    {},
  );

  assert.deepEqual(filter.$and[0], { employmentStatus: { $ne: "Resigned" } });
  assert.deepEqual(filter.$and[1].teamId.$in.map(String), [String(assignedTeamId)]);
});

test("saved dashboard filters validate date and normalize view settings", () => {
  const preset = normalizeDashboardFilterPreset({
    name: "  Monthly  ",
    config: {
      month: "2026-02",
      date: "2026-02-28",
      sortDirection: "asc",
      rowHeight: 200,
      visibleColumns: { calls: true, invalid: "yes" },
    },
  });

  assert.equal(preset.name, "Monthly");
  assert.equal(preset.config.rowHeight, 88);
  assert.equal(preset.config.visibleColumns.calls, true);
  assert.equal(preset.config.visibleColumns.invalid, false);
  assert.throws(() => normalizeDashboardFilterPreset({
    name: "Invalid",
    config: { month: "2026-02", date: "2026-02-30" },
  }), /valid dashboard month and date/i);
});
