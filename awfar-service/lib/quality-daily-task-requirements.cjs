const QUALITY_DAILY_TASK_KEYS = Object.freeze([
  "listenCalls",
  "evaluateCalls",
  "reviewChats",
  "evaluateChats",
  "branchVisit",
  "odooValidation",
]);

function normalizeQualityDailyTaskRequirements(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return Object.fromEntries(QUALITY_DAILY_TASK_KEYS.map((key) => [key, source[key] !== false]));
}

module.exports = {
  QUALITY_DAILY_TASK_KEYS,
  normalizeQualityDailyTaskRequirements,
};
