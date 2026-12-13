function getChatEvaluationMonthlyTargetsByTeam(employees, teams) {
  const teamsById = new Map((Array.isArray(teams) ? teams : []).map((team) => [String(team._id), team]));
  const targetsByTeam = new Map([...teamsById.keys()].map((teamId) => [teamId, 0]));
  for (const employee of Array.isArray(employees) ? employees : []) {
    const teamId = String(employee.teamId);
    const team = teamsById.get(teamId);
    if (!team) continue;
    targetsByTeam.set(
      teamId,
      targetsByTeam.get(teamId) + Math.max(0, Number(team.chatEvaluationTarget) || 0),
    );
  }
  return targetsByTeam;
}

function getChatEvaluationMonthlyTotals(employees, teams, evaluations) {
  const targetsByTeam = getChatEvaluationMonthlyTargetsByTeam(employees, teams);
  const evaluationsByEmployee = new Map();
  for (const evaluation of Array.isArray(evaluations) ? evaluations : []) {
    const employeeId = String(evaluation.employeeId || "");
    if (employeeId) evaluationsByEmployee.set(employeeId, (evaluationsByEmployee.get(employeeId) || 0) + 1);
  }
  return {
    monthlyTarget: [...targetsByTeam.values()].reduce((total, target) => total + target, 0),
    completedCount: (Array.isArray(employees) ? employees : []).reduce((total, employee) => {
      if (!targetsByTeam.has(String(employee.teamId))) return total;
      return total + (evaluationsByEmployee.get(String(employee._id)) || 0);
    }, 0),
  };
}

function getChatEvaluationQuotaForDate(dateKey, weeklyDaysOff = [], holidayDates = [], monthlyTarget = 0, completedCount = 0) {
  if (typeof dateKey !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(dateKey)) {
    throw new TypeError("A valid evaluation date key is required.");
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== dateKey) {
    throw new TypeError("A valid evaluation date key is required.");
  }
  const daysOff = new Set((Array.isArray(weeklyDaysOff) ? weeklyDaysOff : [])
    .map(Number).filter((weekday) => Number.isInteger(weekday) && weekday >= 0 && weekday <= 6));
  const holidays = new Set(Array.isArray(holidayDates) ? holidayDates : []);
  const target = Math.max(0, Math.ceil(Number(monthlyTarget) || 0));
  const completed = Math.max(0, Number(completedCount) || 0);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let workingDays = 0;
  let workingDaysBeforeToday = 0;
  let workingDaysThroughToday = 0;
  for (let currentDay = 1; currentDay <= daysInMonth; currentDay += 1) {
    const weekday = new Date(Date.UTC(year, month - 1, currentDay)).getUTCDay();
    const currentDate = `${year}-${String(month).padStart(2, "0")}-${String(currentDay).padStart(2, "0")}`;
    if (daysOff.has(weekday) || holidays.has(currentDate)) continue;
    workingDays += 1;
    if (currentDay < day) workingDaysBeforeToday += 1;
    if (currentDay <= day) workingDaysThroughToday += 1;
  }
  const dueByWorkingDay = (count) => workingDays ? Math.ceil((target * count) / workingDays) : 0;
  const dueBeforeToday = dueByWorkingDay(workingDaysBeforeToday);
  const dueThroughToday = dueByWorkingDay(workingDaysThroughToday);
  const isDayOff = daysOff.has(date.getUTCDay()) || holidays.has(dateKey);
  return {
    month: dateKey.slice(0, 7),
    monthlyTarget: target,
    completedCount: completed,
    overdueBeforeToday: Math.max(0, dueBeforeToday - completed),
    todayTarget: isDayOff ? 0 : dueThroughToday - dueBeforeToday,
    availableToday: isDayOff ? 0 : Math.max(0, dueThroughToday - completed),
    remainingInMonth: Math.max(0, target - completed),
    dueThroughToday,
    isDayOff,
  };
}

module.exports = {
  getChatEvaluationMonthlyTargetsByTeam,
  getChatEvaluationMonthlyTotals,
  getChatEvaluationQuotaForDate,
};
