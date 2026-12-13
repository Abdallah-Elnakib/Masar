const {
  getChatEvaluationMonthlyTargetsByTeam,
  getChatEvaluationMonthlyTotals,
  getChatEvaluationQuotaForDate,
} = require("../awfar-service/lib/chat-evaluation-quota.cjs");

function getChatEvaluationQuotaSchedule(date = new Date(), weeklyDaysOff = [], holidayDates = [], monthlyTarget = 0) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("A valid evaluation date is required.");
  }
  const year = date.getFullYear();
  const monthIndex = date.getMonth();
  const today = date.getDate();
  const target = Math.max(0, Math.ceil(Number(monthlyTarget) || 0));
  const daysOff = new Set((Array.isArray(weeklyDaysOff) ? weeklyDaysOff : [])
    .map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));
  const holidays = new Set(Array.isArray(holidayDates) ? holidayDates : []);
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  let workingDaysInMonth = 0;
  let workingDaysBeforeToday = 0;
  let workingDaysThroughToday = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const weekday = new Date(year, monthIndex, day, 12).getDay();
    const dateKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (daysOff.has(weekday) || holidays.has(dateKey)) continue;
    workingDaysInMonth += 1;
    if (day < today) workingDaysBeforeToday += 1;
    if (day <= today) workingDaysThroughToday += 1;
  }
  const dueByWorkingDay = (workingDays) => workingDaysInMonth
    ? Math.ceil((target * workingDays) / workingDaysInMonth)
    : 0;
  const month = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  const nextMonthDate = new Date(year, monthIndex + 1, 1);
  return {
    month,
    nextMonth: `${nextMonthDate.getFullYear()}-${String(nextMonthDate.getMonth() + 1).padStart(2, "0")}`,
    monthlyTarget: target,
    workingDaysInMonth,
    dueBeforeToday: dueByWorkingDay(workingDaysBeforeToday),
    dueThroughToday: dueByWorkingDay(workingDaysThroughToday),
    todayTarget: dueByWorkingDay(workingDaysThroughToday) - dueByWorkingDay(workingDaysBeforeToday),
  };
}

function isChatEvaluationDayOff(date, weeklyDaysOff = [], holidayDates = []) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    throw new TypeError("A valid evaluation date is required.");
  }
  const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  return new Set((Array.isArray(weeklyDaysOff) ? weeklyDaysOff : []).map(Number)).has(date.getDay())
    || (Array.isArray(holidayDates) && holidayDates.includes(dateKey));
}

function summarizeChatEvaluationQuota(schedule, completedCount) {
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

module.exports = {
  getChatEvaluationMonthlyTargetsByTeam,
  getChatEvaluationMonthlyTotals,
  getChatEvaluationQuotaForDate,
  getChatEvaluationQuotaSchedule,
  isChatEvaluationDayOff,
  summarizeChatEvaluationQuota,
};
