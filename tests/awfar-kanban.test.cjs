const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizePlatformInformationResponse } = require("../electron/awfar-kanban.cjs");

test("central Awfar responses expose the normalized report at the IPC top level", () => {
  const result = normalizePlatformInformationResponse({
    ok: true,
    stale: true,
    warning: "Showing cached data.",
    payload: {
      campaigns: [{
        campaignId: "campaign-1",
        campaignName: "Support",
        agents: [{
          agentId: "agent-1",
          agentName: "Test Agent",
          agentUsername: "test.agent",
        }],
      }],
    },
  });

  assert.equal(result.campaigns.length, 1);
  assert.equal(result.employees.length, 1);
  assert.equal(result.stale, true);
  assert.equal(result.warning, "Showing cached data.");
  assert.equal(Object.hasOwn(result, "payload"), false);
});

test("central Awfar responses reject a missing payload", () => {
  assert.throws(
    () => normalizePlatformInformationResponse({ ok: true }),
    /invalid platform information response/i,
  );
});
