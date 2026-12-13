function getQualityEvaluationQuotaSchedule(date = new Date(), weeklyDaysOff = [], monthlyTarget = 0) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("A valid evaluation date is required.");
  }

  const year = date.getFullYear();
  const monthIndex = date.getMonth();
  const today = date.getDate();
  const target = Math.max(0, Math.ceil(Number(monthlyTarget) || 0));
  const offDays = new Set(weeklyDaysOff
    .map(Number)
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  let workingDaysInMonth = 0;
  let workingDaysBeforeToday = 0;
  let workingDaysThroughToday = 0;

  for (let day = 1; day <= daysInMonth; day += 1) {
    const weekday = new Date(year, monthIndex, day, 12).getDay();
    if (offDays.has(weekday)) continue;
    workingDaysInMonth += 1;
    if (day < today) workingDaysBeforeToday += 1;
    if (day <= today) workingDaysThroughToday += 1;
  }
  const dueByWorkingDay = (workingDays) => workingDaysInMonth
    ? Math.ceil((target * workingDays) / workingDaysInMonth)
    : 0;
  const dueBeforeToday = dueByWorkingDay(workingDaysBeforeToday);
  const dueThroughToday = dueByWorkingDay(workingDaysThroughToday);

  const nextMonthDate = new Date(year, monthIndex + 1, 1);
  const month = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  const nextMonth = `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, "0")}`;

  return {
    month,
    nextMonth,
    monthStart: new Date(year, monthIndex, 1),
    nextMonthStart: nextMonthDate,
    monthlyTarget: target,
    workingDaysInMonth,
    dueBeforeToday,
    todayTarget: dueThroughToday - dueBeforeToday,
    dueThroughToday,
  };
}

function summarizeQualityEvaluationQuota(schedule, completedCount) {
  const completed = Math.max(0, Number(completedCount) || 0);
  return {
    monthlyTarget: schedule.monthlyTarget,
    completedCount: completed,
    overdueBeforeToday: Math.max(0, schedule.dueBeforeToday - completed),
    todayTarget: schedule.todayTarget,
    availableToday: Math.max(0, schedule.dueThroughToday - completed),
    remainingInMonth: Math.max(0, schedule.monthlyTarget - completed),
  };
}

function isQualityEvaluationDayOff(date, weeklyDaysOff = [], holidayDates = []) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("A valid evaluation date is required.");
  }
  const offDays = new Set(weeklyDaysOff.map(Number));
  const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return offDays.has(date.getDay()) || holidayDates.includes(dateKey);
}

function getQualityEvaluationMonthlyTotals(employees, teams, evaluations) {
  const teamsById = new Map(teams.map((team) => [String(team._id), team]));
  const evaluationsByEmployee = new Map(
    evaluations.map((evaluation) => [String(evaluation.employeeId), Number(evaluation.evaluatedCalls) || 0]),
  );
  return employees.reduce((totals, employee) => {
    const team = teamsById.get(String(employee.teamId));
    if (!team) return totals;
    const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
    const metric = team.kpis?.[level]?.evaluatedCalls;
    const target = metric?.enabled !== false ? Number(metric?.target) || 0 : 0;
    return {
      monthlyTarget: totals.monthlyTarget + Math.max(0, target),
      completedCount: totals.completedCount + Math.max(0, evaluationsByEmployee.get(String(employee._id)) || 0),
    };
  }, { monthlyTarget: 0, completedCount: 0 });
}

module.exports = {
  getQualityEvaluationQuotaSchedule,
  getQualityEvaluationMonthlyTotals,
  isQualityEvaluationDayOff,
  summarizeQualityEvaluationQuota,
};
