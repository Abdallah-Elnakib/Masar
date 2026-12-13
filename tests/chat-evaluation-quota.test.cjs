const test = require("node:test");
const assert = require("node:assert/strict");
const {
  getChatEvaluationMonthlyTargetsByTeam,
  getChatEvaluationMonthlyTotals,
  getChatEvaluationQuotaForDate,
  getChatEvaluationQuotaSchedule,
  isChatEvaluationDayOff,
  summarizeChatEvaluationQuota,
} = require("../electron/chat-evaluation-quota.cjs");

test("monthly chat quota is distributed across working days excluding holidays", () => {
  const holiday = "2026-04-15";
  const schedule = getChatEvaluationQuotaSchedule(new Date(2026, 3, 30, 12), [0], [holiday], 125);

  assert.equal(schedule.workingDaysInMonth, 25);
  assert.equal(schedule.dueThroughToday, 125);
  assert.equal(schedule.monthlyTarget, 125);
});

test("chat evaluations due today include overdue monthly work", () => {
  const schedule = getChatEvaluationQuotaSchedule(new Date(2026, 3, 16, 12), [0], [], 26);
  const progress = summarizeChatEvaluationQuota(schedule, 10);

  assert.equal(schedule.todayTarget, 1);
  assert.equal(progress.overdueBeforeToday, 3);
  assert.equal(progress.availableToday, 4);
});

test("weekly days off and one-time holidays block chat evaluations", () => {
  assert.equal(isChatEvaluationDayOff(new Date(2026, 3, 12, 12), [0], []), true);
  assert.equal(isChatEvaluationDayOff(new Date(2026, 3, 15, 12), [], ["2026-04-15"]), true);
});

test("daily chat evaluation quota matches the monthly schedule and blocks holidays", () => {
  const progress = getChatEvaluationQuotaForDate("2026-04-16", [0], ["2026-04-15"], 26, 10);
  assert.equal(progress.monthlyTarget, 26);
  assert.equal(progress.completedCount, 10);
  assert.equal(progress.todayTarget, 1);
  assert.equal(progress.overdueBeforeToday, 3);
  assert.equal(progress.availableToday, 4);

  const holiday = getChatEvaluationQuotaForDate("2026-04-15", [], ["2026-04-15"], 30, 2);
  assert.equal(holiday.isDayOff, true);
  assert.equal(holiday.todayTarget, 0);
  assert.equal(holiday.availableToday, 0);
});

test("monthly chat target and completions are summed per eligible employee", () => {
  const firstTeamId = "team-1";
  const secondTeamId = "team-2";
  const employees = [
    { _id: "employee-1", teamId: firstTeamId },
    { _id: "employee-2", teamId: firstTeamId },
    { _id: "employee-3", teamId: firstTeamId },
    { _id: "employee-4", teamId: secondTeamId },
    { _id: "employee-5", teamId: secondTeamId },
  ];
  const teams = [
    { _id: firstTeamId, chatEvaluationTarget: 8 },
    { _id: secondTeamId, chatEvaluationTarget: 8 },
  ];
  const targetsByTeam = getChatEvaluationMonthlyTargetsByTeam(employees, teams);
  const totals = getChatEvaluationMonthlyTotals(employees, teams, [
    { employeeId: "employee-1" },
    { employeeId: "employee-1" },
    { employeeId: "employee-2" },
    { employeeId: "employee-4" },
  ]);

  assert.equal(targetsByTeam.get(firstTeamId), 24);
  assert.equal(targetsByTeam.get(secondTeamId), 16);
  assert.deepEqual(totals, { monthlyTarget: 40, completedCount: 4 });
});
