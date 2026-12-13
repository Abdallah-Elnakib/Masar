const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getQualityEvaluationQuotaSchedule,
  getQualityEvaluationMonthlyTotals,
  isQualityEvaluationDayOff,
  summarizeQualityEvaluationQuota,
} = require("../electron/quality-evaluation-quota.cjs");

test("monthly work quotas use a cumulative share of the dynamic target", () => {
  const schedule = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 15, 12), [0], 200);

  assert.equal(schedule.monthlyTarget, 200);
  assert.equal(schedule.workingDaysInMonth, 26);
  assert.equal(schedule.dueBeforeToday, 93);
  assert.equal(schedule.dueThroughToday, 100);
  assert.equal(schedule.todayTarget, 7);
});

test("a recurring day off has no new evaluation due today", () => {
  const schedule = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 12, 12), [0], 200);

  assert.equal(schedule.todayTarget, 0);
  assert.equal(schedule.dueThroughToday, schedule.dueBeforeToday);
});

test("invalid weekly days off are ignored", () => {
  const withoutInvalidDays = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 15, 12), [0], 200);
  const withInvalidDays = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 15, 12), [0, -1, 7, "x"], 200);

  assert.equal(withInvalidDays.monthlyTarget, withoutInvalidDays.monthlyTarget);
  assert.equal(withInvalidDays.dueThroughToday, withoutInvalidDays.dueThroughToday);
});

test("daily allowance includes today's share and any overdue evaluations", () => {
  const schedule = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 16, 12), [0], 200);
  const progress = summarizeQualityEvaluationQuota(schedule, 97);

  assert.equal(schedule.dueBeforeToday, 100);
  assert.equal(progress.overdueBeforeToday, 3);
  assert.equal(progress.todayTarget, 8);
  assert.equal(progress.availableToday, 11);
});

test("a 26-call target across 26 workdays allows one new call plus three overdue", () => {
  const schedule = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 16, 12), [0], 26);
  const progress = summarizeQualityEvaluationQuota(schedule, 10);

  assert.equal(schedule.monthlyTarget, 26);
  assert.equal(schedule.todayTarget, 1);
  assert.equal(progress.overdueBeforeToday, 3);
  assert.equal(progress.availableToday, 4);
});

test("one-time holidays block work without reducing the monthly target", () => {
  const date = new Date(2026, 3, 15, 12);
  const schedule = getQualityEvaluationQuotaSchedule(date, [0], 200);

  assert.equal(isQualityEvaluationDayOff(date, [0], ["2026-04-15"]), true);
  assert.equal(schedule.monthlyTarget, 200);
  assert.equal(schedule.todayTarget, 7);
});

test("the distributed daily shares add up exactly to the monthly target", () => {
  const schedule = getQualityEvaluationQuotaSchedule(new Date(2026, 3, 30, 12), [0], 200);

  assert.equal(schedule.dueThroughToday, 200);
  assert.equal(schedule.todayTarget, 7);
});

test("monthly target and completed total follow assigned team employees", () => {
  const totals = getQualityEvaluationMonthlyTotals(
    [
      { _id: "employee-1", teamId: "team-1", employeeType: "Agent" },
      { _id: "employee-2", teamId: "team-1", employeeType: "Senior" },
    ],
    [{
      _id: "team-1",
      kpis: {
        agent: { evaluatedCalls: { enabled: true, target: 120 } },
        senior: { evaluatedCalls: { enabled: true, target: 80 } },
      },
    }],
    [
      { employeeId: "employee-1", evaluatedCalls: 9 },
      { employeeId: "employee-2", evaluatedCalls: 7 },
    ],
  );

  assert.deepEqual(totals, { monthlyTarget: 200, completedCount: 16 });
});
