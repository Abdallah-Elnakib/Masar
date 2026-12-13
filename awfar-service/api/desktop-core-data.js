const { BSON, ObjectId } = require("mongodb");
const { randomUUID } = require("node:crypto");
const { getDashboardSummary } = require("../lib/dashboard-summary.cjs");
const {
  authorizeSession,
  getDatabase,
  getMongoClient,
  isValidDateKey,
  localDateKey,
  methodNotAllowed,
  normalizePermissions,
  sendJson,
} = require("../lib/desktop-api.cjs");
const {
  getChatEvaluationMonthlyTargetsByTeam,
  getChatEvaluationMonthlyTotals,
} = require("../lib/chat-evaluation-quota.cjs");
const { normalizeQualityDailyReportRecipients } = require("../lib/quality-daily-report.cjs");

const DATABASE_BROWSE_COLLECTIONS = Object.freeze([
  "users",
  "coachingReports",
  "systemDeviceAccess",
  "callsTrackingEntries",
  "transfers",
  "teams",
  "trainees",
  "workspaceSettings",
  "employees",
  "qualityForms",
  "teamLeaderCoaching",
  "teamLeaderActionPlans",
  "qualityEvaluations",
  "systemMonitoringEvents",
  "supportTickets",
  "talkingTimeEntries",
  "systemMonitoringSessions",
  "hrKpiClosures",
  "qualityCallEvaluations",
  "chatEvaluationForms",
  "chatQualityEvaluations",
  "redZoneReportNotes",
  "trainingHistory",
  "hesmElements",
  "hesmSettlements",
  "notifications",
]);
const DATABASE_BACKUP_MAX_PAGE_BYTES = 2.5 * 1024 * 1024;
const DATABASE_BACKUP_MAX_PAGE_DOCUMENTS = 100;

function objectIds(values) {
  return (Array.isArray(values) ? values : [])
    .map(String)
    .filter(ObjectId.isValid)
    .map((id) => new ObjectId(id));
}

function visibleTeamFilter(user) {
  if (user.role === "Quality") return { qualityOwnerId: String(user._id) };
  if (user.role === "Team Leader") return { _id: { $in: objectIds(user.teamIds) } };
  return {};
}

async function getVisibleTeamIds(database, user) {
  if (user.role === "Quality") {
    const teams = await database.collection("teams")
      .find({ qualityOwnerId: String(user._id) }, { projection: { _id: 1 } })
      .toArray();
    return teams.map((team) => team._id);
  }
  if (user.role === "Team Leader") return objectIds(user.teamIds);
  return null;
}

function toEmployeeResponse(employee) {
  return {
    id: employee._id.toString(),
    fullName: employee.fullName,
    code3cx: employee.code3cx || "",
    awfarCode: employee.awfarCode || "",
    awfarUser: employee.awfarUser || "",
    email: employee.email || "",
    optionalFields: employee.optionalFields || { code3cx: false, awfarCode: false, awfarUser: !employee.awfarUser, email: false },
    employeeType: employee.employeeType,
    performanceTargets: employee.performanceTargets || {
      salesMode: "team",
      sales: {},
      talkingTimeMode: "team",
      talkingTimeHours: null,
    },
    teamId: employee.teamId?.toString() || "",
    teamName: employee.team?.teamName || "Unassigned",
    hireDate: employee.hireDate,
    employmentStatus: employee.employmentStatus || "Active",
    resignDate: employee.resignDate || null,
    returnDate: employee.returnDate || null,
    employmentHistory: employee.employmentHistory || [],
    customKpiAchievements: employee.customKpiAchievements || {},
    customKpiAchievementsByMonth: employee.customKpiAchievementsByMonth || {},
    customKpiTargetsByMonth: employee.customKpiTargetsByMonth || {},
    manualKpi: employee.manualKpi || 0,
    manualKpiByMonth: employee.manualKpiByMonth || {},
    createdAt: employee.createdAt,
    updatedAt: employee.updatedAt,
  };
}

function validMonth(value) {
  const month = String(value || "");
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : "";
}

function lastDayOfMonth(month) {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString().slice(0, 10);
}

function employeeTargetForMonth(employee, month) {
  return employee.performanceTargetsByMonth?.[month] || employee.performanceTargets || {};
}

function employeeSalesSettings(employee, team, month) {
  const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
  const employeeTargets = employeeTargetForMonth(employee, month);
  const custom = employeeTargets.salesMode === "custom";
  return {
    enabled: custom || Boolean(team?.performance?.enabled),
    zones: custom ? employeeTargets.sales || {} : team?.performance?.[level] || {},
  };
}

function employeeTalkingTimeTarget(employee, teamTarget, month) {
  const targets = employeeTargetForMonth(employee, month);
  if (targets.talkingTimeMode === "custom") return Number(targets.talkingTimeHours) || 0;
  return teamTarget?.enabled ? Number(teamTarget.target || 0) : 0;
}

async function listTeams(database, user, includeAll = false) {
  const teamsCollection = database.collection("teams");
  const usersCollection = database.collection("users");
  const employeesCollection = database.collection("employees");
  const teamFilter = includeAll ? {} : visibleTeamFilter(user);
  const [teams, qualityAccounts] = await Promise.all([
    teamsCollection.find(teamFilter).sort({ createdAt: -1 }).toArray(),
    usersCollection.find(
      { role: "Quality", isActive: { $ne: false } },
      { projection: { name: 1, username: 1, email: 1 } },
    ).sort({ name: 1 }).toArray(),
  ]);
  const teamIds = teams.map((team) => team._id);
  const activeTraineeEmployeeIds = await database.collection("trainees").distinct(
    "employeeId",
    { status: { $in: ["in_progress", "retry"] } },
  );
  const counts = teamIds.length ? await employeesCollection.aggregate([
    {
      $match: {
        $or: [{ teamId: { $in: teamIds } }, { teamId: { $in: teamIds.map(String) } }],
        employmentStatus: { $nin: ["Resigned", "Training"] },
        _id: { $nin: activeTraineeEmployeeIds },
      },
    },
    { $group: { _id: { $toString: "$teamId" }, count: { $sum: 1 } } },
  ]).toArray() : [];
  const countByTeam = new Map(counts.map((entry) => [entry._id, entry.count]));
  return {
    ok: true,
    teams: teams.map((team) => {
      const employeeCount = countByTeam.get(team._id.toString()) || 0;
      return {
        id: team._id.toString(),
        teamName: team.teamName,
        teamLeader: team.teamLeader,
        qualityOwnerId: team.qualityOwnerId || null,
        qualityOwnerName: team.qualityOwnerName || null,
        kpis: team.kpis,
        performance: team.performance,
        minimumEvaluatableTalkTimeSeconds: Number(team.minimumEvaluatableTalkTimeSeconds) || 0,
        minimumListeningTalkTimeSeconds: Number(team.minimumListeningTalkTimeSeconds) || 0,
        employeeCount,
        isActive: employeeCount > 0,
        createdAt: team.createdAt,
        updatedAt: team.updatedAt,
      };
    }),
    qualityAccounts: qualityAccounts.map((account) => ({
      id: account._id.toString(),
      name: String(account.name || account.username || account.email || "Quality"),
      email: String(account.email || ""),
    })),
  };
}

async function listEmployees(database, user, input = {}) {
  const visibleTeamIds = await getVisibleTeamIds(database, user);
  let employeeFilter = visibleTeamIds === null
    ? {}
    : { teamId: { $in: visibleTeamIds } };
  if (input.includeTraining !== true) {
    const activeTraineeEmployeeIds = await database.collection("trainees").distinct(
      "employeeId",
      { status: { $in: ["in_progress", "retry"] } },
    );
    employeeFilter = {
      $and: [
        employeeFilter,
        { employmentStatus: { $ne: "Training" } },
        { _id: { $nin: activeTraineeEmployeeIds } },
      ],
    };
  }
  const teamsFilter = visibleTeamIds === null ? {} : { _id: { $in: visibleTeamIds } };
  const [employees, teams] = await Promise.all([
    database.collection("employees").aggregate([
      { $match: employeeFilter },
      { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
      { $unwind: { path: "$team", preserveNullAndEmptyArrays: true } },
      { $sort: { "team.teamName": 1, fullNameLower: 1, fullName: 1 } },
    ]).toArray(),
    database.collection("teams").find(
      teamsFilter,
      { projection: { teamName: 1, kpis: 1, performance: 1 } },
    ).sort({ teamName: 1 }).toArray(),
  ]);
  return {
    ok: true,
    employees: employees.map(toEmployeeResponse),
    teams: teams.map((team) => ({
      id: team._id.toString(),
      name: team.teamName,
      kpis: team.kpis,
      performance: team.performance,
    })),
  };
}

async function listTalkingTime(database, user, monthInput, dateInput) {
  const month = validMonth(monthInput);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const date = String(dateInput || "");
  const parsedDate = new Date(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.slice(0, 7) !== month
    || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    return { ok: false, message: "Choose a valid day within the selected month." };
  }
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  const teamFilter = visibleTeamFilter(user);
  const employeeFilter = {
    employmentStatus: { $ne: "Resigned" },
    ...(allowedTeamIds === null ? {} : { teamId: { $in: allowedTeamIds } }),
  };
  const lastDay = lastDayOfMonth(month);
  const [teamDocuments, employeeDocuments] = await Promise.all([
    database.collection("teams").find(teamFilter).sort({ teamName: 1 }).toArray(),
    database.collection("employees").find(employeeFilter).sort({ fullNameLower: 1, fullName: 1 }).toArray(),
  ]);
  const employeeIds = employeeDocuments.map((employee) => employee._id);
  const monthlyEntries = employeeIds.length ? await database.collection("talkingTimeEntries").aggregate([
    { $match: { employeeId: { $in: employeeIds }, date: { $gte: `${month}-01`, $lte: lastDay } } },
    { $group: {
      _id: "$employeeId",
      monthTotalSeconds: { $sum: { $ifNull: ["$seconds", { $multiply: [{ $ifNull: ["$hours", 0] }, 3600] }] } },
      dailySeconds: { $sum: { $cond: [
        { $eq: ["$date", date] },
        { $ifNull: ["$seconds", { $multiply: [{ $ifNull: ["$hours", 0] }, 3600] }] },
        0,
      ] } },
      dailyEntryCount: { $sum: { $cond: [{ $eq: ["$date", date] }, 1, 0] } },
    } },
  ]).toArray() : [];
  const totalsByEmployee = new Map(monthlyEntries.map((entry) => [String(entry._id), entry]));
  const teamsById = new Map(teamDocuments.map((team) => [String(team._id), {
    id: String(team._id),
    name: team.teamName,
    targets: {
      Agent: team.kpis?.agent?.talkingTimeHours || null,
      Senior: team.kpis?.senior?.talkingTimeHours || null,
    },
    employees: [],
  }]));
  for (const employee of employeeDocuments) {
    const teamId = String(employee.teamId || "");
    const team = teamsById.get(teamId);
    if (!team) continue;
    const monthly = totalsByEmployee.get(String(employee._id));
    const employeeLevel = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "Senior" : "Agent";
    const teamTarget = team.targets[employeeLevel] || {};
    team.employees.push({
      id: String(employee._id),
      fullName: employee.fullName,
      employeeType: employeeLevel,
      talkingTimeTarget: {
        ...teamTarget,
        target: employeeTalkingTimeTarget(employee, teamTarget, month),
      },
      code3cx: employee.code3cx || "",
      awfarCode: employee.awfarCode || "",
      dailySeconds: monthly?.dailySeconds || 0,
      hasDailyEntry: Boolean(monthly?.dailyEntryCount),
      monthTotalSeconds: monthly?.monthTotalSeconds || 0,
    });
  }
  return { ok: true, month, date, teams: [...teamsById.values()] };
}

async function listCallsTracking(database, user, monthInput) {
  const month = validMonth(monthInput);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  const teamFilter = visibleTeamFilter(user);
  const employeeFilter = {
    employmentStatus: { $ne: "Resigned" },
    ...(allowedTeamIds === null ? {} : { teamId: { $in: allowedTeamIds } }),
  };
  const lastDay = lastDayOfMonth(month);
  const [teamDocuments, employeeDocuments, callEntries] = await Promise.all([
    database.collection("teams").find(teamFilter).sort({ teamName: 1 }).toArray(),
    database.collection("employees").find(employeeFilter).sort({ fullNameLower: 1, fullName: 1 }).toArray(),
    database.collection("callsTrackingEntries").find({ month }).toArray(),
  ]);
  const entryByEmployee = new Map();
  for (const entry of callEntries) {
    const employeeKey = String(entry.employeeId);
    if (!entryByEmployee.has(employeeKey)) entryByEmployee.set(employeeKey, {});
    entryByEmployee.get(employeeKey)[entry.date] = {
      calls: Number(entry.calls || 0),
      missedCalls: Number(entry.missedCalls || 0),
      status: entry.status || null,
    };
  }
  const teamsById = new Map(teamDocuments.map((team) => [String(team._id), {
    id: String(team._id),
    name: team.teamName,
    targets: {
      Agent: team.kpis?.agent?.dailyCalls || null,
      Senior: team.kpis?.senior?.dailyCalls || null,
    },
    employees: [],
  }]));
  for (const employee of employeeDocuments) {
    const team = teamsById.get(String(employee.teamId || ""));
    if (!team) continue;
    team.employees.push({
      id: String(employee._id),
      fullName: employee.fullName,
      employeeType: String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "Senior" : "Agent",
      code3cx: employee.code3cx || "",
      awfarCode: employee.awfarCode || "",
      days: entryByEmployee.get(String(employee._id)) || {},
    });
  }
  return { ok: true, month, daysInMonth: Number(lastDay.slice(-2)), teams: [...teamsById.values()] };
}

async function listQualityEvaluations(database, user, monthInput) {
  const month = validMonth(monthInput);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (user.role !== "Admin"
    && user.permissions?.canEvaluate !== true
    && user.permissions?.canViewQualityEvaluation !== true) {
    return { ok: false, message: "Your account does not have permission to view quality evaluations." };
  }
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  let employeeFilter = {
    employmentStatus: "Active",
    ...(allowedTeamIds === null ? {} : { teamId: { $in: allowedTeamIds } }),
  };
  const traineeRecords = await database.collection("trainees")
    .find({}, { projection: { employeeId: 1 } })
    .toArray();
  const traineeEmployeeIds = traineeRecords
    .map((record) => String(record.employeeId || ""))
    .filter(ObjectId.isValid)
    .map((id) => new ObjectId(id));
  if (traineeEmployeeIds.length) employeeFilter = { ...employeeFilter, _id: { $nin: traineeEmployeeIds } };
  const teamFilter = allowedTeamIds === null ? {} : { _id: { $in: allowedTeamIds } };
  const [employees, teams] = await Promise.all([
    database.collection("employees").aggregate([
      { $match: employeeFilter },
      { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
      { $unwind: { path: "$team", preserveNullAndEmptyArrays: false } },
      { $sort: { "team.teamName": 1, fullNameLower: 1, fullName: 1 } },
    ]).toArray(),
    database.collection("teams").find(
      teamFilter,
      { projection: { teamName: 1, kpis: 1, performance: 1 } },
    ).sort({ teamName: 1 }).toArray(),
  ]);
  const employeeIds = employees.map((employee) => employee._id);
  const evaluations = employeeIds.length
    ? await database.collection("qualityEvaluations").find({ employeeId: { $in: employeeIds }, month }).toArray()
    : [];
  const evaluationsByEmployee = new Map(evaluations.map((evaluation) => [String(evaluation.employeeId), evaluation]));
  const traineeIds = new Set(traineeRecords.map((record) => String(record.employeeId || "")));
  return {
    ok: true,
    month,
    employees: employees.filter((employee) => !traineeIds.has(String(employee._id))).map((employee) => {
      const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
      const monthly = evaluationsByEmployee.get(String(employee._id));
      const sales = employeeSalesSettings(employee, employee.team, month);
      return {
        id: String(employee._id),
        fullName: employee.fullName,
        employeeType: level === "senior" ? "Senior" : "Agent",
        code3cx: employee.code3cx || "",
        awfarCode: employee.awfarCode || "",
        email: employee.email || "",
        hireDate: employee.hireDate,
        teamId: String(employee.team._id),
        teamName: employee.team.teamName,
        minimumEvaluatableTalkTimeSeconds: Number(employee.team.minimumEvaluatableTalkTimeSeconds) || 0,
        kpiTarget: employee.team.kpis?.[level]?.evaluatedCalls?.enabled !== false
          ? employee.team.kpis?.[level]?.evaluatedCalls?.target ?? null
          : null,
        kpiWeight: employee.team.kpis?.[level]?.evaluatedCalls?.enabled !== false
          ? employee.team.kpis?.[level]?.evaluatedCalls?.weight ?? null
          : null,
        salesEnabled: sales.enabled,
        salesZones: sales.zones,
        sales: monthly?.sales ?? null,
        evaluatedCalls: monthly?.evaluatedCalls ?? null,
        qualityScore: monthly?.qualityScore ?? null,
        updatedAt: monthly?.updatedAt || null,
      };
    }),
    teams: teams.map((team) => ({ id: String(team._id), name: team.teamName })),
  };
}

async function getEvaluatableEmployee(database, user, employeeId) {
  const employeeIdText = String(employeeId || "");
  if (!ObjectId.isValid(employeeIdText)) return { error: "This employee is no longer available." };
  const id = new ObjectId(employeeIdText);
  const trainee = await database.collection("trainees").findOne({
    employeeId: { $in: [id, String(id)] },
    status: { $in: ["in_progress", "retry", "passed", "rejected"] },
  }, { projection: { _id: 1 } });
  if (trainee) return { error: "Employees in Training cannot receive regular quality evaluations." };
  const employee = await database.collection("employees").findOne({ _id: id, employmentStatus: "Active" });
  if (!employee) return { error: "Only active employees can be evaluated." };
  if (!(await employeeIsVisible(database, user, employee))) return { error: "This employee is outside your assigned teams." };
  const team = await database.collection("teams").findOne({ _id: employee.teamId });
  if (!team) return { error: "This employee's assigned team could not be found." };
  const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
  const metric = team.kpis?.[level]?.evaluatedCalls;
  const targetCount = metric?.enabled !== false ? Math.ceil(Number(metric?.target) || 0) : 0;
  if (targetCount <= 0) return { error: "Set an Evaluated Calls target for this employee's level in the assigned team first." };
  if (targetCount > 500) return { error: "The monthly call target cannot exceed 500 evaluations per employee." };
  return { employee, team, targetCount };
}

async function listQualityCallEvaluations(database, access, input = {}) {
  const user = access.user;
  if (user.role !== "Admin"
    && access.permissions.canEvaluate !== true
    && access.permissions.canViewQualityEvaluation !== true) {
    return { ok: false, message: "Your account does not have permission to view call evaluations." };
  }
  const month = validMonth(input.month);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const result = await getEvaluatableEmployee(database, user, input.employeeId);
  if (result.error) return { ok: false, message: result.error };
  const { employee, team, targetCount } = result;
  const [form, evaluations] = await Promise.all([
    database.collection("qualityForms").findOne(
      { isActive: { $ne: false }, teamIds: team._id },
      { projection: { name: 1, questions: 1 } },
    ),
    database.collection("qualityCallEvaluations").find({
      employeeId: employee._id,
      month,
    }).sort({ callIndex: 1 }).toArray(),
  ]);
  const savedCc = Array.isArray(user.qualityEvaluationCc)
    ? [...new Set(user.qualityEvaluationCc.map((email) => String(email).trim().toLowerCase()).filter(Boolean))]
    : [];
  return {
    ok: true,
    month,
    targetCount,
    savedCc,
    employee: {
      id: String(employee._id),
      fullName: employee.fullName,
      employeeType: employee.employeeType,
      teamName: team.teamName,
      teamId: String(team._id),
      minimumEvaluatableTalkTimeSeconds: Number(team.minimumEvaluatableTalkTimeSeconds) || 0,
      code3cx: employee.code3cx || "",
      awfarCode: employee.awfarCode || "",
    },
    forms: form ? [{ id: String(form._id), name: form.name, questions: form.questions }] : [],
    evaluations: evaluations.map((evaluation) => ({
      id: String(evaluation._id),
      callIndex: evaluation.callIndex,
      callReference: evaluation.callReference || "",
      callNumber: evaluation.callNumber || "",
      isCritical: evaluation.isCritical === true,
      criticalCategory: evaluation.criticalCategory || "",
      criticalType: evaluation.criticalType || "",
      formId: evaluation.formId?.toString() || null,
      formName: evaluation.formSnapshot?.name || (evaluation.formId ? "Saved form" : "Direct evaluation"),
      formSnapshot: evaluation.formSnapshot,
      evaluationMode: evaluation.evaluationMode || (evaluation.formId ? "form" : "direct"),
      answers: evaluation.answers,
      feedback: evaluation.feedback,
      score: evaluation.score,
      updatedAt: evaluation.updatedAt,
    })),
  };
}

function zonedDateParts(value, timeZone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function validTimeZone(value) {
  const timeZone = String(value || "UTC");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return timeZone;
  } catch {
    return "UTC";
  }
}

function qualityQuotaSchedule(now, timeZone, daysOff, monthlyTarget) {
  const parts = zonedDateParts(now, timeZone);
  const year = parts.year;
  const monthNumber = parts.month;
  const day = parts.day;
  const target = Math.max(0, Math.ceil(Number(monthlyTarget) || 0));
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const offDays = new Set((Array.isArray(daysOff) ? daysOff : []).map(Number));
  let totalWorkingDays = 0;
  let beforeToday = 0;
  let throughToday = 0;
  for (let calendarDay = 1; calendarDay <= daysInMonth; calendarDay += 1) {
    const weekday = new Date(Date.UTC(year, monthNumber - 1, calendarDay)).getUTCDay();
    if (offDays.has(weekday)) continue;
    totalWorkingDays += 1;
    if (calendarDay < day) beforeToday += 1;
    if (calendarDay <= day) throughToday += 1;
  }
  const due = (workdays) => totalWorkingDays ? Math.ceil((target * workdays) / totalWorkingDays) : 0;
  return {
    month: `${year}-${String(monthNumber).padStart(2, "0")}`,
    monthlyTarget: target,
    dueBeforeToday: due(beforeToday),
    dueThroughToday: due(throughToday),
    todayTarget: due(throughToday) - due(beforeToday),
  };
}

function isQualityDayOff(now, timeZone, daysOff, holidays) {
  const parts = zonedDateParts(now, timeZone);
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const date = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  return (Array.isArray(daysOff) && daysOff.map(Number).includes(weekday))
    || (Array.isArray(holidays) && holidays.map(String).includes(date));
}

async function getQualityQuotaTotals(database, user, month) {
  const teams = await database.collection("teams").find(
    { qualityOwnerId: String(user._id) },
    { projection: { _id: 1, kpis: 1 } },
  ).toArray();
  if (!teams.length) return { monthlyTarget: 0, completedCount: 0 };
  const teamIds = teams.map((team) => team._id);
  const teamIdValues = [...teamIds, ...teamIds.map(String)];
  const [employees, trainees] = await Promise.all([
    database.collection("employees").find(
      { employmentStatus: "Active", teamId: { $in: teamIdValues } },
      { projection: { _id: 1, teamId: 1, employeeType: 1 } },
    ).toArray(),
    database.collection("trainees").find({}, { projection: { employeeId: 1 } }).toArray(),
  ]);
  const traineeIds = new Set(trainees.map((record) => String(record.employeeId || "")));
  const eligible = employees.filter((employee) => !traineeIds.has(String(employee._id)));
  const eligibleIds = eligible.map((employee) => employee._id);
  const evaluations = eligibleIds.length
    ? await database.collection("qualityEvaluations").find(
      { employeeId: { $in: [...eligibleIds, ...eligibleIds.map(String)] }, month },
      { projection: { employeeId: 1, evaluatedCalls: 1 } },
    ).toArray()
    : [];
  const teamsById = new Map(teams.map((team) => [String(team._id), team]));
  const counts = new Map(evaluations.map((evaluation) => [
    String(evaluation.employeeId),
    Number(evaluation.evaluatedCalls) || 0,
  ]));
  return eligible.reduce((totals, employee) => {
    const team = teamsById.get(String(employee.teamId));
    const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
    const metric = team?.kpis?.[level]?.evaluatedCalls;
    return {
      monthlyTarget: totals.monthlyTarget + Math.max(0, Number(metric?.enabled !== false ? metric?.target : 0) || 0),
      completedCount: totals.completedCount + Math.max(0, counts.get(String(employee._id)) || 0),
    };
  }, { monthlyTarget: 0, completedCount: 0 });
}

async function syncQualityQuotaCounter(database, user, schedule, totals, now) {
  const quotas = database.collection("qualityCallEvaluationQuotas");
  await quotas.createIndex(
    { evaluatorId: 1, month: 1 },
    { unique: true, name: "quality_call_evaluation_quota_user_month" },
  );
  try {
    await quotas.updateOne(
      { evaluatorId: user._id, month: schedule.month, schemaVersion: { $ne: 2 } },
      {
        $set: {
          schemaVersion: 2,
          evaluatorId: user._id,
          month: schedule.month,
          completedCount: totals.completedCount,
          monthlyTarget: totals.monthlyTarget,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  await quotas.updateOne(
    {
      evaluatorId: user._id,
      month: schedule.month,
      schemaVersion: 2,
      completedCount: { $lt: totals.completedCount },
    },
    { $set: { completedCount: totals.completedCount, updatedAt: now } },
  );
  await quotas.updateOne(
    { evaluatorId: user._id, month: schedule.month, schemaVersion: 2 },
    { $set: { monthlyTarget: totals.monthlyTarget, updatedAt: now } },
  );
}

function normalizeEvaluationEmails(value) {
  const source = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  const emails = [...new Set(source.map((entry) => String(entry || "").trim().toLowerCase()).filter(Boolean))];
  if (emails.some((email) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    return { error: "Enter valid email addresses in the CC field." };
  }
  return { emails };
}

function normalizeEvaluationAnswers(form, input) {
  const source = input.answers && typeof input.answers === "object" ? input.answers : {};
  const answers = {};
  for (const question of form.questions || []) {
    const value = source[question.id];
    if (question.type === "multi") {
      const selected = Array.isArray(value) ? [...new Set(value.map(String))] : [];
      if (question.required && !selected.length) return { error: `Answer: ${question.label}` };
      if (selected.some((answer) => !question.options.includes(answer))) return { error: `Choose valid options for: ${question.label}` };
      answers[question.id] = selected;
      continue;
    }
    const answer = String(value ?? "").trim();
    if (question.required && !answer) return { error: `Answer: ${question.label}` };
    if (question.type === "single" && answer && !question.options.includes(answer)) {
      return { error: `Choose a valid option for: ${question.label}` };
    }
    if (question.type === "date" && answer && !validDateInMonth(answer, answer.slice(0, 7))) {
      return { error: `Enter a valid date for: ${question.label}` };
    }
    if (question.type === "text" && answer.length > 5000) return { error: `Answers cannot exceed 5,000 characters: ${question.label}` };
    answers[question.id] = answer;
  }
  return { answers };
}

function calculateEvaluationScore(form, answers) {
  let earned = 0;
  let possible = 0;
  for (const question of form.questions || []) {
    if (!question.scored || !["single", "multi"].includes(question.type)) continue;
    const scores = question.options.map((_, index) => Number(question.optionScores?.[index] || 0));
    const selected = question.type === "multi"
      ? (Array.isArray(answers[question.id]) ? answers[question.id] : [])
      : [answers[question.id]];
    if (!selected.length || (question.type === "single" && !String(selected[0] || "").trim())) continue;
    possible += question.type === "single" ? Math.max(...scores) : scores.reduce((sum, score) => sum + score, 0);
    earned += question.options.reduce((sum, option, index) => sum + (selected.includes(option) ? scores[index] : 0), 0);
  }
  return possible > 0 ? Math.round((earned / possible) * 10000) / 100 : null;
}

async function sendQualityEvaluationEmail(access, employee, team, evaluation, form, answers) {
  const recipients = [...new Set([employee.email, team.teamLeader?.email]
    .map((email) => String(email || "").trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
  if (evaluation.isCritical && !recipients.length) {
    const evaluatorEmail = String(access.user.email || "").trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(evaluatorEmail)) recipients.push(evaluatorEmail);
  }
  if (!recipients.length) return { state: "no_recipients", message: "No employee, team leader, or evaluator email is configured." };
  const cc = [...new Set((evaluation.cc || []).filter((email) => !recipients.includes(email)))];
  if (evaluation.isCritical) {
    const hrUsers = await access.database.collection("users").find(
      { role: "HR", isActive: { $ne: false }, isLocked: { $ne: true }, email: { $type: "string", $ne: "" } },
      { projection: { email: 1 } },
    ).toArray();
    for (const hr of hrUsers) {
      const email = String(hr.email || "").trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && !recipients.includes(email) && !cc.includes(email)) cc.push(email);
    }
  }
  const rows = Object.entries({
    Employee: employee.fullName,
    Team: team.teamName,
    "Evaluated by": String(access.user.name || access.user.username || access.user.email || "User"),
    "Call number": `Call ${evaluation.callIndex}`,
    "Call reference": evaluation.callReference || `Call ${evaluation.callIndex}`,
    "Customer phone": evaluation.callNumber || "Not available",
    "Critical type": evaluation.criticalType || "",
    "Quality score": `${evaluation.score}/100`,
  }).filter(([, value]) => value).map(([label, value]) => `
    <tr>
      <td style="padding:9px 12px;color:#708077;font-size:13px;font-weight:700;vertical-align:top;width:34%;border-bottom:1px solid #e8eee9;">${escapeHtml(label)}</td>
      <td style="padding:9px 12px;color:#263d31;font-size:13px;font-weight:600;vertical-align:top;border-bottom:1px solid #e8eee9;">${escapeHtml(value)}</td>
    </tr>`).join("");
  const questions = (form?.questions || []).map((question) => {
    const answer = answers?.[question.id];
    const display = Array.isArray(answer) ? answer.join(", ") : String(answer || "—");
    return `<tr>
      <td style="padding:12px 14px;color:#53695c;font-size:13px;font-weight:700;vertical-align:top;width:42%;border-bottom:1px solid #e8eee9;">${escapeHtml(question.label)}</td>
      <td style="padding:12px 14px;color:#263d31;font-size:13px;line-height:1.6;vertical-align:top;border-bottom:1px solid #e8eee9;">${escapeHtml(display)}</td>
    </tr>`;
  }).join("");
  const criticalLabel = evaluation.isCritical ? "CRITICAL CALL ALERT" : "Call evaluation completed";
  const accentColor = evaluation.isCritical ? "#9f1d1d" : "#347052";
  const headerBackground = evaluation.isCritical ? "#fff0ee" : "#eaf4ed";
  const scoreBackground = evaluation.isCritical ? "#fff0ee" : "#e8f6ec";
  const scoreColor = evaluation.isCritical ? "#9f1d1d" : "#21613d";
  const feedbackBorder = evaluation.isCritical ? "#c12b2b" : "#63a778";
  const feedbackBackground = evaluation.isCritical ? "#fff7f6" : "#f5faf6";
  const callTitle = evaluation.isCritical ? "Critical call requires review" : "A new quality review is ready";
  const mail = {
    to: recipients,
    cc,
    subject: `${evaluation.isCritical ? "URGENT | CRITICAL CALL" : "Quality call evaluation"} | ${employee.fullName} | Call ${evaluation.callIndex}`,
    text: `${criticalLabel}\nEmployee: ${employee.fullName}\nTeam: ${team.teamName}\nCall: ${evaluation.callIndex}\nScore: ${evaluation.score}/100\nFeedback: ${evaluation.feedback}`,
    html: `<!doctype html>
      <html lang="en">
        <body style="margin:0;padding:24px 12px;background:#f3f7f4;color:#24392d;font-family:Segoe UI,Arial,sans-serif;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;background:#f3f7f4;">
            <tr><td align="center" style="padding:0;">
              <table role="presentation" width="720" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:720px;background:#ffffff;border:1px solid #dce9df;border-radius:16px;border-collapse:separate;overflow:hidden;">
                <tr><td bgcolor="${headerBackground}" style="padding:26px 30px;background:${headerBackground};border-bottom:1px solid #d5e6da;">
                  <div style="font-size:11px;letter-spacing:1.5px;font-weight:800;color:${accentColor};">NORTHSTAR QUALITY OPERATIONS</div>
                  <h1 style="margin:10px 0 6px;font-size:24px;line-height:1.3;color:${accentColor};">${criticalLabel}</h1>
                  <p style="margin:0;color:#587064;font-size:14px;line-height:1.5;">${callTitle}: ${escapeHtml(employee.fullName)} · Call ${escapeHtml(evaluation.callIndex)}</p>
                </td></tr>
                <tr><td style="padding:24px 30px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;font-size:13px;">
                    ${rows}
                  </table>
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 24px;border-collapse:separate;">
                    <tr><td bgcolor="${scoreBackground}" style="padding:12px 18px;background:${scoreBackground};border-radius:12px;color:${scoreColor};">
                      <div style="font-size:10px;font-weight:800;letter-spacing:1px;">QUALITY SCORE</div>
                      <div style="padding-top:3px;font-size:28px;font-weight:800;line-height:1.2;">${escapeHtml(evaluation.score)}<span style="font-size:14px;font-weight:600;"> / 100</span></div>
                    </td></tr>
                  </table>
                  <h2 style="margin:0 0 12px;color:#294534;font-size:17px;line-height:1.4;">${escapeHtml(form?.name || "Evaluation")}</h2>
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #e8eee9;border-collapse:collapse;">
                    ${questions || `<tr><td style="padding:14px;color:#708077;font-size:13px;">No evaluation questions were recorded.</td></tr>`}
                  </table>
                  <h2 style="margin:24px 0 10px;color:#294534;font-size:17px;line-height:1.4;">Evaluator feedback</h2>
                  <div style="padding:15px 16px;border-left:4px solid ${feedbackBorder};border-radius:7px;background:${feedbackBackground};color:#3f5548;font-size:13px;line-height:1.7;white-space:pre-wrap;">${escapeHtml(evaluation.feedback)}</div>
                </td></tr>
                <tr><td bgcolor="#f8fbf8" style="padding:15px 30px;background:#f8fbf8;color:#829087;font-size:11px;line-height:1.5;">This email was generated automatically by Quality Operations.</td></tr>
              </table>
            </td></tr>
          </table>
        </body>
      </html>`,
  };
  try {
    const response = await fetch("https://masar-awfar-service.vercel.app/api/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId: String(access.user._id),
        sessionId: access.sessionId,
        purpose: "quality-evaluation",
        mail,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      return { state: "failed", message: String(result?.message || "Evaluation saved, but the email could not be sent.") };
    }
    return { state: "sent", message: `Sent to ${recipients.join(", ")}.` };
  } catch {
    return { state: "failed", message: "Evaluation saved, but the email could not be sent." };
  }
}

async function saveQualityCallEvaluation(database, access, input = {}) {
  if (access.user.role !== "Admin" && !access.permissions.canEvaluate) {
    return { ok: false, message: "Your account does not have permission to evaluate calls." };
  }
  const month = validMonth(input.month);
  const callIndex = Number(input.callIndex);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const result = await getEvaluatableEmployee(database, access.user, input.employeeId);
  if (result.error) return { ok: false, message: result.error };
  const { employee, team, targetCount } = result;
  const talkingDurationSeconds = input.talkingDurationSeconds == null ? null : Number(input.talkingDurationSeconds);
  if (talkingDurationSeconds !== null && (!Number.isFinite(talkingDurationSeconds) || talkingDurationSeconds < 0)) {
    return { ok: false, message: "The call's talking time is invalid." };
  }
  const minimumSeconds = Number(team.minimumEvaluatableTalkTimeSeconds) || 0;
  if (minimumSeconds > 0 && (talkingDurationSeconds === null || talkingDurationSeconds < minimumSeconds)) {
    return { ok: false, message: talkingDurationSeconds === null
      ? "The call's talking time could not be verified, so it cannot be evaluated for this team."
      : `The call's talking time is below this team's ${minimumSeconds / 60}-minute minimum.` };
  }
  if (!Number.isInteger(callIndex) || callIndex < 1 || callIndex > targetCount) {
    return { ok: false, message: `Call number must be between 1 and ${targetCount}.` };
  }
  if (input.mode === "direct") return { ok: false, message: "Choose a saved form so the quality score can be calculated from the answers." };
  const form = await database.collection("qualityForms").findOne({
    isActive: { $ne: false },
    teamIds: team._id,
  });
  if (!form) return { ok: false, message: "No evaluation form is assigned to this employee's team. Ask an administrator to assign one." };
  const feedback = String(input.feedback || "").trim();
  const callReference = String(input.callReference || "").trim();
  const callNumber = String(input.callNumber || "").trim();
  if (!feedback) return { ok: false, message: "Enter the call feedback." };
  if (feedback.length > 10000) return { ok: false, message: "Feedback cannot exceed 10,000 characters." };
  if (callReference.length > 160) return { ok: false, message: "Call reference cannot exceed 160 characters." };
  if (callNumber.length > 100) return { ok: false, message: "Call phone numbers cannot exceed 100 characters." };
  const ccResult = normalizeEvaluationEmails(input.cc);
  if (ccResult.error) return { ok: false, message: ccResult.error };
  const isCritical = input.isCritical === true;
  const criticalTypes = isCritical
    ? await listCriticalTypes(database, access.user)
    : { ok: true, criticalTypes: [] };
  if (!criticalTypes.ok) return criticalTypes;
  const criticalCategory = String(input.criticalCategory || "");
  const criticalType = isCritical
    ? criticalTypes.criticalTypes.find((type) => type.id === criticalCategory)?.label
    : "";
  if (isCritical && !criticalType) return { ok: false, message: "Choose a valid critical call type." };
  const answersResult = isCritical ? { answers: {} } : normalizeEvaluationAnswers(form, input);
  if (answersResult.error) return { ok: false, message: answersResult.error };
  const score = isCritical ? 0 : calculateEvaluationScore(form, answersResult.answers);
  if (score === null) return { ok: false, message: "This form has no scored choices. Ask an administrator to configure its scoring." };
  const now = new Date();
  const timezone = validTimeZone(access.session.timeZone);
  const currentMonth = (() => {
    const parts = zonedDateParts(now, timezone);
    return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
  })();
  const evaluatorPermissions = access.permissions;
  const applyQuota = access.user.role !== "Admin"
    && evaluatorPermissions.canEvaluate
    && (access.user.role === "Quality" || evaluatorPermissions.pages.includes("Quality Daily Tasks"));
  const quotaForCurrentMonth = applyQuota && month === currentMonth;
  let schedule;
  let totals;
  if (quotaForCurrentMonth) {
    if (isQualityDayOff(now, timezone, evaluatorPermissions.qualityWeeklyDaysOff, evaluatorPermissions.qualityHolidayDates)) {
      return { ok: false, message: "Call evaluations cannot be completed on a scheduled day off. Any due evaluations will carry forward." };
    }
    if (String(team.qualityOwnerId || "") !== String(access.user._id)) {
      return { ok: false, message: "You can only evaluate calls for teams assigned to your Quality account." };
    }
    totals = await getQualityQuotaTotals(database, access.user, month);
    schedule = qualityQuotaSchedule(now, timezone, evaluatorPermissions.qualityWeeklyDaysOff, totals.monthlyTarget);
    await syncQualityQuotaCounter(database, access.user, schedule, totals, now);
  }
  if (typeof input.rememberCc === "boolean") {
    await database.collection("users").updateOne(
      { _id: access.user._id, isActive: { $ne: false } },
      input.rememberCc
        ? { $set: { qualityEvaluationCc: ccResult.emails, updatedAt: now } }
        : { $unset: { qualityEvaluationCc: "" }, $set: { updatedAt: now } },
    );
  }
  const evaluations = database.collection("qualityCallEvaluations");
  await evaluations.createIndex(
    { employeeId: 1, month: 1, callIndex: 1 },
    { unique: true, name: "quality_call_slot_unique" },
  );
  const filter = { employeeId: employee._id, month, callIndex };
  if (await evaluations.findOne(filter, { projection: { _id: 1 } })) {
    return { ok: false, message: "This call has already been evaluated. Saved evaluations cannot be changed." };
  }
  const evaluation = {
    employeeId: employee._id,
    teamId: team._id,
    month,
    callIndex,
    evaluatorId: access.user._id,
    evaluationDate: (() => {
      const parts = zonedDateParts(now, timezone);
      return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
    })(),
    callReference,
    callNumber,
    talkingDurationSeconds,
    evaluationMode: isCritical ? "critical" : "form",
    isCritical,
    ...(isCritical ? { criticalCategory, criticalType } : {}),
    formId: form._id,
    formSnapshot: { name: form.name, questions: form.questions },
    answers: answersResult.answers,
    feedback,
    score,
    evaluatorName: String(access.user.name || access.user.username || access.user.email || "User"),
    cc: ccResult.emails,
    createdAt: now,
    updatedAt: now,
  };
  if (quotaForCurrentMonth) {
    const client = await getMongoClient();
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        if (await evaluations.findOne(filter, { session })) {
          throw new Error("DUPLICATE_QUALITY_EVALUATION");
        }
        const reservation = await database.collection("qualityCallEvaluationQuotas").updateOne(
          {
            evaluatorId: access.user._id,
            month: schedule.month,
            completedCount: { $lt: schedule.dueThroughToday },
          },
          {
            $inc: { completedCount: 1 },
            $set: { monthlyTarget: totals.monthlyTarget, updatedAt: now },
          },
          { session },
        );
        if (reservation.matchedCount !== 1) throw new Error("QUALITY_EVALUATION_QUOTA_REACHED");
        await evaluations.insertOne(evaluation, { session });
      });
    } catch (error) {
      if (error.message === "QUALITY_EVALUATION_QUOTA_REACHED") {
        return { ok: false, message: "You have reached the call evaluation limit currently due for this month." };
      }
      if (error.message === "DUPLICATE_QUALITY_EVALUATION" || error.code === 11000) {
        return { ok: false, message: "This call has already been evaluated. Saved evaluations cannot be changed." };
      }
      throw error;
    } finally {
      await session.endSession();
    }
  } else {
    await evaluations.insertOne(evaluation);
  }
  const saved = await evaluations.find({ employeeId: employee._id, month }).toArray();
  const averageScore = saved.length ? saved.reduce((sum, entry) => sum + Number(entry.score || 0), 0) / saved.length : null;
  await database.collection("qualityEvaluations").updateOne(
    { employeeId: employee._id, month },
    {
      $set: { employeeId: employee._id, teamId: team._id, month, evaluatedCalls: saved.length, qualityScore: averageScore, updatedAt: now },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  const mailAccess = { ...access, database };
  let emailStatus;
  try {
    emailStatus = await sendQualityEvaluationEmail(mailAccess, employee, team, evaluation, form, answersResult.answers);
  } catch (error) {
    console.error("Could not send central quality evaluation email:", error?.name || "EmailError");
    emailStatus = { state: "failed", message: "Evaluation saved, but the email could not be sent." };
  }
  return { ok: true, updatedAt: now, evaluatedCalls: saved.length, qualityScore: averageScore, emailStatus };
}

async function resendQualityEvaluationEmail(database, access, input = {}) {
  if (access.user.role !== "Admin" && !access.permissions.canEvaluate) {
    return { ok: false, message: "Your account does not have permission to resend evaluation emails." };
  }
  const month = validMonth(input.month);
  const callIndex = Number(input.callIndex);
  if (!month || !Number.isInteger(callIndex) || callIndex < 1) {
    return { ok: false, message: "Choose a valid evaluated call." };
  }
  const result = await getEvaluatableEmployee(database, access.user, input.employeeId);
  if (result.error) return { ok: false, message: result.error };
  const { employee, team } = result;
  const evaluation = await database.collection("qualityCallEvaluations").findOne({
    employeeId: employee._id,
    month,
    callIndex,
  });
  if (!evaluation) return { ok: false, message: "The saved evaluation could not be found. Refresh the call list and try again." };
  const form = evaluation.formSnapshot;
  if (!form || !Array.isArray(form.questions)) {
    return { ok: false, message: "This saved evaluation does not contain its form snapshot and cannot be emailed." };
  }
  const emailStatus = await sendQualityEvaluationEmail(
    { ...access, database },
    employee,
    team,
    evaluation,
    form,
    evaluation.answers || {},
  );
  return { ok: true, emailStatus };
}

async function listQualityForms(database, user) {
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  const teamFilter = allowedTeamIds === null ? {} : { _id: { $in: allowedTeamIds } };
  const [forms, teams] = await Promise.all([
    database.collection("qualityForms").find({ isActive: { $ne: false } }).sort({ updatedAt: -1, name: 1 }).toArray(),
    database.collection("teams").find(teamFilter, { projection: { teamName: 1 } }).sort({ teamName: 1 }).toArray(),
  ]);
  const visibleTeamNames = new Map(teams.map((team) => [String(team._id), team.teamName]));
  const visibleTeamIdSet = new Set(visibleTeamNames.keys());
  const scopedForms = allowedTeamIds === null ? forms : forms.filter((form) =>
    (form.teamIds || []).some((id) => visibleTeamIdSet.has(String(id))));
  return {
    ok: true,
    teams: teams.map((team) => ({ id: String(team._id), name: team.teamName })),
    forms: scopedForms.map((form) => {
      const formTeamIds = (form.teamIds || []).map(String)
        .filter((id) => allowedTeamIds === null || visibleTeamIdSet.has(id));
      return {
        id: String(form._id),
        name: form.name,
        teamIds: formTeamIds,
        teamNames: formTeamIds.map((id) => visibleTeamNames.get(id) || "Deleted team"),
        questions: form.questions,
        createdAt: form.createdAt,
        updatedAt: form.updatedAt,
      };
    }),
  };
}

function getChatEvaluationQuotaSchedule(now, timeZone, weeklyDaysOff, holidayDates, monthlyTarget) {
  const parts = zonedDateParts(now, timeZone);
  const year = parts.year;
  const monthNumber = parts.month;
  const today = parts.day;
  const target = Math.max(0, Math.ceil(Number(monthlyTarget) || 0));
  const daysOff = new Set((Array.isArray(weeklyDaysOff) ? weeklyDaysOff : []).map(Number));
  const holidays = new Set(Array.isArray(holidayDates) ? holidayDates : []);
  const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  let totalWorkingDays = 0;
  let beforeToday = 0;
  let throughToday = 0;
  for (let day = 1; day <= daysInMonth; day += 1) {
    const weekday = new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay();
    const dateKey = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    if (daysOff.has(weekday) || holidays.has(dateKey)) continue;
    totalWorkingDays += 1;
    if (day < today) beforeToday += 1;
    if (day <= today) throughToday += 1;
  }
  const due = (workingDays) => totalWorkingDays ? Math.ceil((target * workingDays) / totalWorkingDays) : 0;
  return {
    month: `${year}-${String(monthNumber).padStart(2, "0")}`,
    monthlyTarget: target,
    dueBeforeToday: due(beforeToday),
    dueThroughToday: due(throughToday),
    todayTarget: due(throughToday) - due(beforeToday),
  };
}

function getChatEvaluationDateKey(now, timeZone) {
  const parts = zonedDateParts(now, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

async function getChatEvaluationQuota(database, user, permissions, now, teams, employeesInput = null, traineesInput = null, timeZoneValue = "") {
  if (user.role !== "Quality") return null;
  const timeZone = validTimeZone(timeZoneValue || user.timeZone || "UTC");
  const date = getChatEvaluationDateKey(now, timeZone);
  const month = date.slice(0, 7);
  const teamIds = teams.map((team) => team._id);
  const [employees, trainees] = await Promise.all([
    Array.isArray(employeesInput)
      ? Promise.resolve(employeesInput)
      : teamIds.length
        ? database.collection("employees").find(
          { employmentStatus: "Active", teamId: { $in: teamIds } },
          { projection: { _id: 1, teamId: 1 } },
        ).toArray()
        : Promise.resolve([]),
    Array.isArray(traineesInput)
      ? Promise.resolve(traineesInput)
      : database.collection("trainees").find({}, { projection: { employeeId: 1 } }).toArray(),
  ]);
  const traineeIds = new Set(trainees.map((record) => String(record.employeeId || "")));
  const eligibleEmployees = employees.filter((employee) => !traineeIds.has(String(employee._id)));
  const employeeIds = eligibleEmployees.map((employee) => employee._id);
  const evaluations = employeeIds.length
    ? await database.collection("chatQualityEvaluations").find(
      { employeeId: { $in: [...employeeIds, ...employeeIds.map(String)] }, month },
      { projection: { employeeId: 1 } },
    ).toArray()
    : [];
  const { monthlyTarget, completedCount } = getChatEvaluationMonthlyTotals(eligibleEmployees, teams, evaluations);
  const schedule = getChatEvaluationQuotaSchedule(
    now,
    timeZone,
    permissions.qualityWeeklyDaysOff,
    permissions.qualityHolidayDates,
    monthlyTarget,
  );
  const isDayOff = (permissions.qualityWeeklyDaysOff || []).includes(
    new Date(`${date}T00:00:00.000Z`).getUTCDay(),
  ) || (permissions.qualityHolidayDates || []).includes(date);
  return {
    month,
    monthlyTarget,
    completedCount,
    overdueBeforeToday: Math.max(0, schedule.dueBeforeToday - completedCount),
    todayTarget: isDayOff ? 0 : schedule.todayTarget,
    availableToday: isDayOff ? 0 : Math.max(0, schedule.dueThroughToday - completedCount),
    remainingInMonth: Math.max(0, monthlyTarget - completedCount),
    isDayOff,
  };
}

async function listChatEvaluationData(database, access, monthInput) {
  const { user, permissions } = access;
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  const teamQuery = allowedTeamIds === null ? {} : { _id: { $in: allowedTeamIds } };
  const teams = await database.collection("teams")
    .find(teamQuery, { projection: { teamName: 1, chatEvaluationTarget: 1, qualityOwnerId: 1 } })
    .sort({ teamName: 1 }).toArray();
  const teamIds = teams.map((team) => team._id);
  const now = new Date();
  const timeZone = validTimeZone(access.session?.timeZone || user.timeZone || "UTC");
  const today = getChatEvaluationDateKey(now, timeZone);
  const month = monthInput ? validMonth(monthInput) : today.slice(0, 7);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const [forms, employees, trainees, teamEvaluations, evaluations] = await Promise.all([
    teamIds.length
      ? database.collection("chatEvaluationForms").find({
        isActive: { $ne: false },
        teamIds: { $in: teamIds },
      }).sort({ updatedAt: -1, name: 1 }).toArray()
      : Promise.resolve([]),
    teamIds.length
      ? database.collection("employees").find(
        { employmentStatus: "Active", teamId: { $in: teamIds } },
        { projection: { fullName: 1, fullNameLower: 1, employeeType: 1, code3cx: 1, awfarCode: 1, email: 1, hireDate: 1, teamId: 1 } },
      ).sort({ fullNameLower: 1, fullName: 1 }).toArray()
      : Promise.resolve([]),
    database.collection("trainees").find({}, { projection: { employeeId: 1 } }).toArray(),
    teamIds.length
      ? database.collection("chatQualityEvaluations").find({
        teamId: { $in: teamIds },
        month,
      }).toArray()
      : Promise.resolve([]),
    database.collection("chatQualityEvaluations").find({
      evaluatorId: user._id,
      month,
    }).sort({ evaluatedAt: -1 }).limit(50).toArray(),
  ]);
  const teamById = new Map(teams.map((team) => [String(team._id), team]));
  const traineeIds = new Set(trainees.map((record) => String(record.employeeId || "")));
  const visibleEmployees = employees.filter((employee) =>
    !traineeIds.has(String(employee._id)) && teamById.has(String(employee.teamId)));
  const eligibleEmployeesById = new Map(visibleEmployees.map((employee) => [String(employee._id), employee]));
  const monthlyTargetsByTeam = getChatEvaluationMonthlyTargetsByTeam(visibleEmployees, teams);
  const employeeStats = new Map();
  const teamStats = new Map();
  const employeeNames = new Map(employees.map((employee) => [String(employee._id), employee.fullName]));
  for (const evaluation of teamEvaluations) {
    if (!evaluation.employeeId) continue;
    const employeeId = String(evaluation.employeeId);
    const employee = eligibleEmployeesById.get(employeeId);
    if (!employee) continue;
    const evaluationTeamId = String(employee.teamId);
    teamStats.set(evaluationTeamId, (teamStats.get(evaluationTeamId) || 0) + 1);
    const stats = employeeStats.get(employeeId) || { count: 0, scoredCount: 0, scoreTotal: 0, lastEvaluatedAt: null };
    stats.count += 1;
    if (evaluation.score != null && Number.isFinite(Number(evaluation.score))) {
      stats.scoredCount += 1;
      stats.scoreTotal += Number(evaluation.score);
    }
    if (!stats.lastEvaluatedAt || evaluation.evaluatedAt > stats.lastEvaluatedAt) {
      stats.lastEvaluatedAt = evaluation.evaluatedAt;
    }
    employeeStats.set(employeeId, stats);
  }
  const quota = await getChatEvaluationQuota(
    database,
    user,
    permissions,
    now,
    teams,
    employees,
    trainees,
    access.session?.timeZone,
  );
  return {
    ok: true,
    month,
    date: today,
    teams: teams.map((team) => ({
      id: String(team._id),
      name: team.teamName,
      monthlyTarget: monthlyTargetsByTeam.get(String(team._id)) || 0,
      evaluatedCount: teamStats.get(String(team._id)) || 0,
    })),
    employees: visibleEmployees.map((employee) => {
      const stats = employeeStats.get(String(employee._id)) || { count: 0, scoredCount: 0, scoreTotal: 0, lastEvaluatedAt: null };
      return {
        id: String(employee._id),
        fullName: employee.fullName,
        employeeType: String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "Senior" : "Agent",
        code3cx: employee.code3cx || "",
        awfarCode: employee.awfarCode || "",
        email: employee.email || "",
        hireDate: employee.hireDate || null,
        teamId: String(employee.teamId),
        teamName: teamById.get(String(employee.teamId)).teamName,
        teamChatEvaluationTarget: Math.max(0, Number(teamById.get(String(employee.teamId)).chatEvaluationTarget) || 0),
        chatEvaluationsCount: stats.count,
        chatEvaluationsScoredCount: stats.scoredCount,
        chatQualityScore: stats.scoredCount ? stats.scoreTotal / stats.scoredCount : null,
        lastChatEvaluationAt: stats.lastEvaluatedAt,
      };
    }),
    forms: forms.map((form) => ({
      id: String(form._id),
      name: form.name,
      teamIds: (form.teamIds || []).map(String),
      questions: form.questions,
    })),
    evaluations: evaluations.map((evaluation) => ({
      id: String(evaluation._id),
      teamId: String(evaluation.teamId),
      teamName: evaluation.teamName || "",
      employeeId: evaluation.employeeId ? String(evaluation.employeeId) : "",
      employeeName: evaluation.employeeName || employeeNames.get(String(evaluation.employeeId)) || "",
      chatReference: evaluation.chatReference,
      customerName: evaluation.customerName || "",
      chatDate: evaluation.chatDate,
      campaign: evaluation.campaign || "",
      formName: evaluation.formSnapshot?.name || "Saved form",
      score: evaluation.score,
      evaluatedAt: evaluation.evaluatedAt,
    })),
    quota,
  };
}

async function listChatEvaluationForms(database, access) {
  const { user } = access;
  const allowedTeamIds = await getVisibleTeamIds(database, user);
  const teamQuery = allowedTeamIds === null ? {} : { _id: { $in: allowedTeamIds } };
  const [teams, forms] = await Promise.all([
    database.collection("teams").find(teamQuery, { projection: { teamName: 1 } }).sort({ teamName: 1 }).toArray(),
    database.collection("chatEvaluationForms").find({ isActive: { $ne: false } }).sort({ updatedAt: -1, name: 1 }).toArray(),
  ]);
  const teamNames = new Map(teams.map((team) => [String(team._id), team.teamName]));
  const visibleTeamIds = new Set(teamNames.keys());
  const visibleForms = allowedTeamIds === null
    ? forms
    : forms.filter((form) => (form.teamIds || []).some((id) => visibleTeamIds.has(String(id))));
  return {
    ok: true,
    teams: teams.map((team) => ({ id: String(team._id), name: team.teamName })),
    forms: visibleForms.map((form) => {
      const teamIds = (form.teamIds || []).map(String).filter((id) => visibleTeamIds.has(id));
      return {
        id: String(form._id),
        name: form.name,
        teamIds,
        teamNames: teamIds.map((id) => teamNames.get(id) || "Deleted team"),
        questions: form.questions,
        createdAt: form.createdAt,
        updatedAt: form.updatedAt,
      };
    }),
  };
}

async function saveChatEvaluationForm(database, access, input = {}) {
  if (access.user.role !== "Admin" || access.permissions.canManageQualityForms !== true) {
    return { ok: false, message: "Only Admin accounts with form-management permission can manage Chat Evaluation forms." };
  }
  const teamIdsInput = [...new Set((Array.isArray(input.teamIds) ? input.teamIds : []).map(String))];
  if (!teamIdsInput.length || teamIdsInput.some((id) => !ObjectId.isValid(id))) {
    return { ok: false, message: "Assign this form to at least one valid team." };
  }
  if (input.id && !ObjectId.isValid(String(input.id))) return { ok: false, message: "This form is no longer available." };
  const teamIds = teamIdsInput.map((id) => new ObjectId(id));
  const teamCount = await database.collection("teams").countDocuments({ _id: { $in: teamIds } });
  if (teamCount !== teamIds.length) return { ok: false, message: "One or more selected teams no longer exist. Refresh and try again." };
  const normalized = normalizeQualityFormInput(input);
  if (normalized.error) return { ok: false, message: normalized.error };
  normalized.teamIds = teamIds;
  const forms = database.collection("chatEvaluationForms");
  await Promise.all([
    forms.createIndex({ nameLower: 1 }, {
      unique: true,
      name: "chat_evaluation_form_name_active_unique",
      partialFilterExpression: { isActive: true },
    }),
    forms.createIndex({ teamIds: 1 }, {
      unique: true,
      name: "chat_evaluation_form_team_active_unique",
      partialFilterExpression: { isActive: true, "teamIds.0": { $exists: true } },
    }),
  ]);
  const id = input.id ? new ObjectId(String(input.id)) : null;
  if (await forms.findOne({
    nameLower: normalized.nameLower,
    isActive: { $ne: false },
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } })) return { ok: false, message: "A Chat Evaluation form with this name already exists." };
  if (await forms.findOne({
    teamIds: { $in: teamIds },
    isActive: { $ne: false },
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } })) return { ok: false, message: "A team can be assigned to only one active Chat Evaluation form." };
  const now = new Date();
  if (id) {
    const result = await forms.updateOne({ _id: id, isActive: { $ne: false } }, { $set: { ...normalized, updatedAt: now } });
    return result.matchedCount
      ? { ok: true, id: String(id) }
      : { ok: false, message: "This form no longer exists. Refresh and try again." };
  }
  const result = await forms.insertOne({ ...normalized, isActive: true, createdAt: now, updatedAt: now });
  return { ok: true, id: String(result.insertedId) };
}

async function deleteChatEvaluationForm(database, access, input = {}) {
  if (access.user.role !== "Admin" || access.permissions.canManageQualityForms !== true) {
    return { ok: false, message: "Only Admin accounts with form-management permission can manage Chat Evaluation forms." };
  }
  const id = String(input.formId || "");
  if (!ObjectId.isValid(id)) return { ok: false, message: "This form is no longer available." };
  const result = await database.collection("chatEvaluationForms").updateOne(
    { _id: new ObjectId(id), isActive: { $ne: false } },
    { $set: { isActive: false, updatedAt: new Date() } },
  );
  return result.matchedCount
    ? { ok: true, id }
    : { ok: false, message: "This form no longer exists. Refresh and try again." };
}

async function saveChatEvaluation(database, access, input = {}) {
  const { user, permissions } = access;
  if (user.role !== "Admin" && permissions.canEvaluate !== true) {
    return { ok: false, message: "Your account does not have permission to evaluate chats." };
  }
  if (user.role !== "Admin" && user.role !== "Quality") {
    return { ok: false, message: "Only Quality accounts can submit team Chat Evaluations." };
  }
  const teamId = String(input.teamId || "");
  if (!ObjectId.isValid(teamId)) return { ok: false, message: "Choose a valid team." };
  const teamFilter = { _id: new ObjectId(teamId) };
  if (user.role === "Quality") teamFilter.qualityOwnerId = String(user._id);
  const team = await database.collection("teams").findOne(teamFilter, { projection: { teamName: 1, qualityOwnerId: 1, chatEvaluationTarget: 1 } });
  if (!team) return { ok: false, message: "This team is not assigned to your Quality account." };
  const employeeId = String(input.employeeId || "");
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "Choose an employee before starting the chat evaluation." };
  const employee = await database.collection("employees").findOne({
    _id: new ObjectId(employeeId),
    teamId: team._id,
    employmentStatus: "Active",
  }, { projection: { fullName: 1 } });
  if (!employee) return { ok: false, message: "This employee is no longer active in the selected team." };
  const chatReference = String(input.chatReference || "").trim();
  const chatReferenceLower = chatReference.toLowerCase();
  const customerName = String(input.customerName || "").trim();
  const customerContact = String(input.customerContact || "").trim();
  const campaign = String(input.campaign || "").trim();
  const chatDate = String(input.chatDate || "");
  const feedback = String(input.feedback || "").trim();
  if (!chatReference || chatReference.length > 200) return { ok: false, message: "Enter a chat reference of 1 to 200 characters." };
  if (customerName.length > 160 || customerContact.length > 120 || campaign.length > 160) {
    return { ok: false, message: "Customer name, contact, or campaign exceeds the allowed length." };
  }
  if (!validDateInMonth(chatDate, chatDate.slice(0, 7))) return { ok: false, message: "Enter a valid chat date." };
  if (!feedback || feedback.length > 10000) return { ok: false, message: "Enter chat feedback of 1 to 10,000 characters." };
  const form = await database.collection("chatEvaluationForms").findOne({
    isActive: { $ne: false },
    teamIds: team._id,
  });
  if (!form) return { ok: false, message: "No Chat Evaluation form is assigned to this team. Ask an administrator to assign one." };
  const answersResult = normalizeEvaluationAnswers(form, input);
  if (answersResult.error) return { ok: false, message: answersResult.error };
  const score = calculateEvaluationScore(form, answersResult.answers);
  if (score === null) return { ok: false, message: "This form has no scored choices. Ask an administrator to configure its scoring." };
  const evaluations = database.collection("chatQualityEvaluations");
  await evaluations.createIndex(
    { teamId: 1, chatReferenceLower: 1 },
    { unique: true, name: "chat_quality_evaluation_reference_unique" },
  );
  const now = new Date();
  const timeZone = validTimeZone(access.session?.timeZone || user.timeZone || "UTC");
  const date = getChatEvaluationDateKey(now, timeZone);
  const month = date.slice(0, 7);
  const evaluation = {
    _id: new ObjectId(),
    teamId: team._id,
    teamName: team.teamName,
    employeeId: employee._id,
    employeeName: employee.fullName,
    month,
    evaluatorId: user._id,
    evaluatorName: String(user.name || user.username || user.email || "User"),
    chatReference,
    chatReferenceLower,
    customerName,
    customerContact,
    chatDate,
    campaign,
    feedback,
    formId: form._id,
    formSnapshot: { name: form.name, questions: form.questions },
    answers: answersResult.answers,
    score,
    evaluationDate: date,
    evaluatedAt: now,
    createdAt: now,
  };
  const quota = user.role === "Admin" ? null : await getChatEvaluationQuota(
    database,
    user,
    permissions,
    now,
    await database.collection("teams").find(
      { qualityOwnerId: String(user._id) },
      { projection: { chatEvaluationTarget: 1 } },
    ).toArray(),
    null,
    null,
    access.session?.timeZone,
  );
  if (quota?.isDayOff) return { ok: false, message: "Chat evaluations cannot be completed on a scheduled day off." };
  if (quota && quota.availableToday < 1) return { ok: false, message: "You have reached the Chat Evaluation target currently due for this month." };
  try {
    if (quota) {
      const client = await getMongoClient();
      const session = client.startSession();
      try {
        await evaluations.createIndex(
          { teamId: 1, chatReferenceLower: 1 },
          { unique: true, name: "chat_quality_evaluation_reference_unique" },
        );
        const quotaCollection = database.collection("chatEvaluationQuotas");
        await quotaCollection.createIndex(
          { evaluatorId: 1, month: 1 },
          { unique: true, name: "chat_evaluation_quota_user_month_unique" },
        );
        const schedule = getChatEvaluationQuotaSchedule(
          now,
          access.session?.timeZone || "UTC",
          permissions.qualityWeeklyDaysOff,
          permissions.qualityHolidayDates,
          quota.monthlyTarget,
        );
        await session.withTransaction(async () => {
          if (await evaluations.findOne(
            { teamId: team._id, chatReferenceLower },
            { projection: { _id: 1 }, session },
          )) throw new Error("DUPLICATE_CHAT_EVALUATION");
          await quotaCollection.updateOne(
            { evaluatorId: user._id, month },
            { $setOnInsert: { evaluatorId: user._id, month, completedCount: quota.completedCount, createdAt: now } },
            { upsert: true, session },
          );
          await quotaCollection.updateOne(
            { evaluatorId: user._id, month, completedCount: { $lt: quota.completedCount } },
            { $set: { completedCount: quota.completedCount, updatedAt: now } },
            { session },
          );
          const reservation = await quotaCollection.updateOne(
            { evaluatorId: user._id, month, completedCount: { $lt: schedule.dueThroughToday } },
            { $inc: { completedCount: 1 }, $set: { monthlyTarget: quota.monthlyTarget, updatedAt: now } },
            { session },
          );
          if (reservation.matchedCount !== 1) throw new Error("CHAT_EVALUATION_QUOTA_REACHED");
          await evaluations.insertOne(evaluation, { session });
        });
      } finally {
        await session.endSession();
      }
    } else {
      await evaluations.insertOne(evaluation);
    }
  } catch (error) {
    if (error.message === "CHAT_EVALUATION_QUOTA_REACHED") {
      return { ok: false, message: "You have reached the Chat Evaluation target currently due for this month." };
    }
    if (error.message === "DUPLICATE_CHAT_EVALUATION") {
      return { ok: false, message: "This chat has already been evaluated for this team." };
    }
    if (error.code === 11000) return { ok: false, message: "This chat has already been evaluated for this team." };
    throw error;
  }
  return { ok: true, evaluation: {
    id: String(evaluation._id),
    teamId: String(team._id),
    teamName: team.teamName,
    employeeId: String(employee._id),
    employeeName: employee.fullName,
    chatReference,
    score,
    evaluatedAt: now,
  } };
}

async function listCriticalTypes(database, user) {
  if (user.role !== "Admin"
    && user.permissions?.canEvaluate !== true
    && user.permissions?.canViewQualityEvaluation !== true) {
    return { ok: false, message: "Your account does not have permission to view critical call types." };
  }
  const settings = await database.collection("workspaceSettings").findOne(
    { _id: "workspace" },
    { projection: { criticalCallTypes: 1 } },
  );
  const criticalTypes = settings?.criticalCallTypes === undefined
    ? [
      { id: "ethical-violation", label: "Ethical violation" },
      { id: "incorrect-information", label: "Misleading or incorrect information" },
      { id: "false-promises", label: "False promises" },
    ]
    : Array.isArray(settings.criticalCallTypes) ? settings.criticalCallTypes : [];
  return { ok: true, criticalTypes };
}

function coachingMonthBounds(value) {
  const month = String(value || "");
  if (!validMonth(month)) return null;
  const [year, monthNumber] = month.split("-").map(Number);
  return {
    month,
    start: new Date(year, monthNumber - 1, 1),
    end: new Date(year, monthNumber, 1),
  };
}

async function getCoachingAccess(database, user) {
  if (!user.permissions?.pages?.includes("Coaching") && user.role !== "Admin") {
    return { ok: false, message: "Your account does not have permission to access coaching." };
  }
  if (user.role === "Admin" || user.role === "Manager") {
    return { ok: true, employeeFilter: { employmentStatus: { $ne: "Resigned" } } };
  }
  let teamIds = [];
  if (user.role === "Quality") {
    const teams = await database.collection("teams").find(
      { qualityOwnerId: String(user._id) },
      { projection: { _id: 1 } },
    ).toArray();
    teamIds = teams.map((team) => team._id);
  } else if (user.role === "Team Leader") {
    teamIds = objectIds(user.teamIds);
  } else {
    return { ok: false, message: "This account role cannot access coaching." };
  }
  return {
    ok: true,
    employeeFilter: {
      employmentStatus: { $ne: "Resigned" },
      teamId: { $in: teamIds.flatMap((id) => [id, String(id)]) },
    },
  };
}

async function loadCoachingEmployees(database, employeeFilter, month) {
  const bounds = coachingMonthBounds(month);
  const employees = await database.collection("employees").aggregate([
    { $match: employeeFilter },
    { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
    { $unwind: { path: "$team", preserveNullAndEmptyArrays: true } },
    { $sort: { "team.teamName": 1, fullNameLower: 1, fullName: 1 } },
  ]).toArray();
  const employeeIds = employees.map((employee) => employee._id);
  const employeeIdValues = [...employeeIds, ...employeeIds.map(String)];
  const [salesEntries, reports] = await Promise.all([
    database.collection("qualityEvaluations").find({
      employeeId: { $in: employeeIdValues },
      month,
    }, { projection: { employeeId: 1, sales: 1 } }).toArray(),
    employeeIds.length
      ? database.collection("coachingReports").find({
        employeeId: { $in: employeeIdValues },
        $or: [
          { month },
          { createdAt: { $gte: bounds.start, $lt: bounds.end } },
        ],
      }, { projection: { employeeId: 1 } }).toArray()
      : Promise.resolve([]),
  ]);
  const salesByEmployee = new Map(salesEntries.map((entry) => [String(entry.employeeId), entry.sales]));
  const coachingCounts = new Map();
  for (const report of reports) {
    const employeeId = String(report.employeeId);
    coachingCounts.set(employeeId, (coachingCounts.get(employeeId) || 0) + 1);
  }
  return employees.map((employee) => {
    const employeeId = String(employee._id);
    return {
      id: employeeId,
      fullName: String(employee.fullName || ""),
      code3cx: String(employee.code3cx || ""),
      awfarCode: String(employee.awfarCode || ""),
      hireDate: employee.hireDate || null,
      teamId: employee.team?._id?.toString() || String(employee.teamId || ""),
      teamName: String(employee.team?.teamName || "Unassigned"),
      teamLeaderName: String(employee.team?.teamLeader?.name || ""),
      teamLeaderEmail: String(employee.team?.teamLeader?.email || ""),
      sales: salesByEmployee.has(employeeId) ? salesByEmployee.get(employeeId) : null,
      coachingCount: coachingCounts.get(employeeId) || 0,
    };
  });
}

async function handleCoachingAction(database, user, action, input = {}) {
  const access = await getCoachingAccess(database, user);
  if (!access.ok) return access;
  if (action === "coaching:reports-list") {
    const employeeId = String(input.employeeId || "");
    if (!ObjectId.isValid(employeeId)) {
      return { ok: false, message: "Choose a valid employee to view coaching reports." };
    }
    const employee = await database.collection("employees").findOne({
      $and: [{ _id: new ObjectId(employeeId) }, access.employeeFilter],
    }, { projection: { _id: 1 } });
    if (!employee) return { ok: false, message: "This employee is outside your coaching access." };
    const reports = await database.collection("coachingReports").find(
      { employeeId: employee._id },
    ).sort({ createdAt: -1 }).toArray();
    return {
      ok: true,
      reports: reports.map((report) => ({
        id: String(report._id),
        coachingDone: report.coachingDone,
        nextSteps: report.nextSteps,
        authorName: report.authorName,
        createdAt: report.createdAt,
        emailStatus: report.emailStatus,
        emailError: report.emailError || "",
      })),
    };
  }
  const monthNow = new Date();
  const currentMonth = `${monthNow.getFullYear()}-${String(monthNow.getMonth() + 1).padStart(2, "0")}`;
  const month = action === "coaching:list"
    ? String(input.month || currentMonth)
    : String(input.month || "");
  if (!coachingMonthBounds(month)) return { ok: false, message: "Choose a valid coaching month." };
  const employees = await loadCoachingEmployees(database, access.employeeFilter, month);
  if (action === "coaching:list") return { ok: true, month, employees };
  const teamId = input.teamId ? String(input.teamId) : "";
  if (teamId && !ObjectId.isValid(teamId)) return { ok: false, message: "Choose a valid team." };
  return {
    ok: true,
    employees: employees.filter((employee) => employee.coachingCount > 0
      && (!teamId || employee.teamId === teamId)),
  };
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

async function sendCoachingReportEmail(access, employee, team, report, now) {
  const to = String(employee.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { status: "failed", error: "The employee does not have a valid email address, so the report was saved but not emailed." };
  }
  const leaderEmail = String(team?.teamLeader?.email || "").trim().toLowerCase();
  const cc = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leaderEmail) && leaderEmail !== to ? leaderEmail : "";
  const subject = `Coaching report | ${employee.fullName} | ${now.toLocaleDateString("en-US", { dateStyle: "medium" })}`;
  const html = `<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#24392d">
    <h1>Coaching session summary</h1>
    <p>A coaching report has been prepared for ${escapeHtml(employee.fullName)}.</p>
    <p><strong>Team:</strong> ${escapeHtml(team?.teamName || "Unassigned")}</p>
    <p><strong>Coached by:</strong> ${escapeHtml(report.authorName)}</p>
    <h2>What we covered</h2><p style="white-space:pre-wrap">${escapeHtml(report.coachingDone)}</p>
    <h2>Next steps</h2><p style="white-space:pre-wrap">${escapeHtml(report.nextSteps)}</p>
  </body></html>`;
  try {
    const response = await fetch("https://masar-awfar-service.vercel.app/api/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId: String(access.user._id),
        sessionId: access.sessionId,
        purpose: "coaching-report",
        mail: {
          to,
          ...(cc ? { cc } : {}),
          subject,
          text: `Coaching session summary for ${employee.fullName}\n\nWhat we covered:\n${report.coachingDone}\n\nNext steps:\n${report.nextSteps}`,
          html,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) {
      return {
        status: "failed",
        error: String(result?.message || "The report was saved, but its email could not be sent by the central mail service. Try again later."),
      };
    }
    return { status: "sent", error: "" };
  } catch {
    return {
      status: "failed",
      error: "The report was saved, but its email could not be sent by the central mail service. Try again later.",
    };
  }
}

async function saveCoachingReport(database, access, input = {}) {
  const employeeId = String(input.employeeId || "");
  const coachingDone = String(input.coachingDone || "").trim();
  const nextSteps = String(input.nextSteps || "").trim();
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "Choose a valid employee." };
  if (!coachingDone || !nextSteps) {
    return { ok: false, message: "Complete both the coaching discussion and next steps before saving." };
  }
  if (coachingDone.length > 10000 || nextSteps.length > 10000) {
    return { ok: false, message: "Each report section must be 10,000 characters or fewer." };
  }
  const coachingAccess = await getCoachingAccess(database, access.user);
  if (!coachingAccess.ok) return coachingAccess;
  const employee = await database.collection("employees").findOne({
    $and: [{ _id: new ObjectId(employeeId) }, coachingAccess.employeeFilter],
  });
  if (!employee) return { ok: false, message: "This employee is outside your coaching access or is no longer active." };
  const teamId = ObjectId.isValid(String(employee.teamId || "")) ? new ObjectId(String(employee.teamId)) : null;
  const team = teamId ? await database.collection("teams").findOne({ _id: teamId }) : null;
  const now = new Date();
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const report = {
    employeeId: employee._id,
    teamId: employee.teamId,
    employeeName: String(employee.fullName || ""),
    teamName: String(team?.teamName || "Unassigned"),
    month,
    coachingDone,
    nextSteps,
    authorId: access.user._id,
    authorName: String(access.user.name || access.user.username || access.user.email || "Workspace user"),
    createdAt: now,
    emailStatus: "pending",
    emailError: "",
  };
  const reports = database.collection("coachingReports");
  const { insertedId } = await reports.insertOne(report);
  const delivery = await sendCoachingReportEmail(access, employee, team, report, now);
  await reports.updateOne(
    { _id: insertedId },
    {
      $set: {
        emailStatus: delivery.status,
        emailError: delivery.error,
        ...(delivery.status === "sent" ? { emailedAt: new Date() } : {}),
      },
    },
  );
  return {
    ok: true,
    report: { id: String(insertedId), ...report, emailStatus: delivery.status, emailError: delivery.error },
    emailSent: delivery.status === "sent",
    message: delivery.status === "sent" ? "Coaching report saved and emailed to the employee." : delivery.error,
  };
}

function serializeSupportTicket(ticket) {
  return {
    id: String(ticket._id),
    title: ticket.title,
    category: ticket.category,
    description: ticket.description,
    status: ticket.status,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    userId: String(ticket.userId),
    userName: ticket.userName,
    userRole: ticket.userRole,
    history: Array.isArray(ticket.history) ? ticket.history : [],
  };
}

async function listSupportTickets(database, user) {
  if (!user.permissions?.pages?.includes("Support") && user.role !== "Admin") {
    return { ok: false, message: "Your account does not have permission to access Support." };
  }
  const query = user.role === "Admin" ? {} : { userId: user._id };
  const tickets = await database.collection("supportTickets")
    .find(query)
    .sort({ updatedAt: -1, createdAt: -1 })
    .limit(user.role === "Admin" ? 500 : 100)
    .toArray();
  return {
    ok: true,
    tickets: tickets.map(serializeSupportTicket),
    isAdmin: user.role === "Admin",
  };
}

async function sendSupportTicketEmails(database, access, ticket, eventType, note = "") {
  const requesterEmail = String(ticket.userEmail || "").trim().toLowerCase();
  const adminDocuments = await database.collection("users").find({
    role: "Admin",
    isActive: { $ne: false },
    isLocked: { $ne: true },
    email: { $type: "string", $ne: "" },
  }, { projection: { email: 1 } }).toArray();
  const adminEmails = [...new Set(adminDocuments
    .map((admin) => String(admin.email || "").trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email !== requesterEmail))];
  const validRequesterEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(requesterEmail) ? requesterEmail : "";
  const recipients = [];
  if (adminEmails.length) recipients.push({ kind: "admins", to: adminEmails[0], bcc: adminEmails.slice(1) });
  if (validRequesterEmail) recipients.push({ kind: "requester", to: validRequesterEmail });
  const result = {
    admins: { sent: false, message: adminEmails.length ? "Email was not sent." : "No active Admin email addresses are configured." },
    requester: { sent: false, message: validRequesterEmail ? "Email was not sent." : "The ticket submitter has no valid email address on their account." },
  };
  if (!recipients.length) {
    result.message = "Ticket saved, but no valid email recipients are configured.";
    return result;
  }
  const ticketId = String(ticket._id || ticket.id).slice(-6).toUpperCase();
  const newTicket = eventType === "created";
  const subject = `${newTicket ? "New support ticket" : "Support ticket update"} #${ticketId}: ${String(ticket.title).replace(/[\r\n]+/g, " ")}`;
  const text = [
    newTicket ? "A new support ticket has been submitted." : "A support ticket has been updated.",
    `Ticket: #${ticketId}`,
    `Subject: ${ticket.title}`,
    `Category: ${ticket.category}`,
    `Status: ${ticket.status}`,
    `Submitted by: ${ticket.userName} (${ticket.userRole})`,
    `Description: ${ticket.description}`,
    note ? `Support update: ${note}` : "",
  ].filter(Boolean).join("\n\n");
  const html = `<div style="font-family:Segoe UI,Arial,sans-serif;color:#24392d">
    <h1>${newTicket ? "New support ticket" : "Support ticket update"} #${ticketId}</h1>
    <p><strong>Subject:</strong> ${escapeHtml(ticket.title)}</p>
    <p><strong>Category:</strong> ${escapeHtml(ticket.category)}</p>
    <p><strong>Status:</strong> ${escapeHtml(ticket.status)}</p>
    <p><strong>Submitted by:</strong> ${escapeHtml(ticket.userName)} (${escapeHtml(ticket.userRole)})</p>
    <h2>Description</h2><p style="white-space:pre-wrap">${escapeHtml(ticket.description)}</p>
    ${note ? `<h2>Support update</h2><p style="white-space:pre-wrap">${escapeHtml(note)}</p>` : ""}
  </div>`;
  const deliveries = await Promise.allSettled(recipients.map(async (recipient) => {
    const response = await fetch("https://masar-awfar-service.vercel.app/api/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId: String(access.user._id),
        sessionId: access.sessionId,
        purpose: "support-ticket",
        mail: {
          ticketId: String(ticket._id || ticket.id),
          to: recipient.to,
          ...(recipient.bcc?.length ? { bcc: recipient.bcc } : {}),
          subject,
          text,
          html,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.ok) throw new Error(body?.message || "Email delivery failed.");
  }));
  deliveries.forEach((delivery, index) => {
    const recipient = recipients[index];
    if (delivery.status === "fulfilled") {
      result[recipient.kind] = { sent: true, message: "Email sent." };
    } else {
      const message = String(delivery.reason?.message || "Email delivery failed.").slice(0, 300);
      result[recipient.kind] = { sent: false, message };
      console.error(`Central support email failed for ${recipient.kind}:`, delivery.reason?.name || "EmailError");
    }
  });
  const failed = Object.entries(result)
    .filter(([, delivery]) => !delivery.sent)
    .map(([recipient, delivery]) => `${recipient}: ${delivery.message}`);
  result.message = failed.length
    ? `Ticket saved. Email notification issue — ${failed.join("; ")}`
    : "Email notifications sent to the Admin team and ticket submitter.";
  return result;
}

async function createSupportTicket(database, access, input = {}) {
  const user = access.user;
  const title = String(input.title || "").trim();
  const category = String(input.category || "").trim();
  const description = String(input.description || "").trim();
  const categories = ["Technical issue", "Performance", "Account access", "Data issue", "Suggestion", "Other"];
  if (title.length < 4 || title.length > 120) return { ok: false, message: "Enter a title between 4 and 120 characters." };
  if (!categories.includes(category)) return { ok: false, message: "Choose a valid support category." };
  if (description.length < 10 || description.length > 5000) return { ok: false, message: "Describe the issue in 10 to 5000 characters." };
  const now = new Date();
  const actorName = String(user.name || user.username || "User");
  const ticket = {
    userId: user._id,
    userName: actorName,
    userRole: user.role,
    userEmail: String(user.email || "").trim().toLowerCase(),
    title,
    category,
    description,
    status: "pending",
    createdAt: now,
    updatedAt: now,
    history: [{ status: "pending", note: "", actorId: user._id, actorName, createdAt: now }],
  };
  const result = await database.collection("supportTickets").insertOne(ticket);
  const savedTicket = { ...ticket, _id: result.insertedId };
  return {
    ok: true,
    ticket: serializeSupportTicket(savedTicket),
    emailNotifications: await sendSupportTicketEmails(database, access, savedTicket, "created"),
  };
}

async function updateSupportTicket(database, access, input = {}) {
  const user = access.user;
  const ticketId = String(input.ticketId || "");
  const status = String(input.status || "");
  const note = String(input.note || "").trim();
  const statuses = ["pending", "received", "in_progress", "resolved", "unable_to_resolve"];
  if (user.role !== "Admin") return { ok: false, message: "Only an active Admin account can update support tickets." };
  if (!ObjectId.isValid(ticketId)) return { ok: false, message: "This support ticket is not available." };
  if (!statuses.includes(status)) return { ok: false, message: "Choose a valid ticket status." };
  if (note.length > 2000) return { ok: false, message: "The update message must be 2000 characters or fewer." };
  const tickets = database.collection("supportTickets");
  const ticket = await tickets.findOne({ _id: new ObjectId(ticketId) });
  if (!ticket) return { ok: false, message: "This support ticket is no longer available." };
  const now = new Date();
  await tickets.updateOne({ _id: ticket._id }, {
    $set: { status, updatedAt: now },
    $push: {
      history: {
        $each: [{
          status,
          note,
          actorId: user._id,
          actorName: String(user.name || user.username || "Admin"),
          createdAt: now,
        }],
        $slice: -100,
      },
    },
  });
  const updatedTicket = await tickets.findOne({ _id: ticket._id });
  return {
    ok: true,
    ticket: serializeSupportTicket(updatedTicket),
    emailNotifications: await sendSupportTicketEmails(database, access, updatedTicket, "updated", note),
  };
}

function validDateInMonth(value, month) {
  const date = String(value || "");
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(date)
    && date.slice(0, 7) === month
    && !Number.isNaN(parsed.getTime())
    && parsed.toISOString().slice(0, 10) === date;
}

async function employeeIsVisible(database, user, employee) {
  const teamIds = await getVisibleTeamIds(database, user);
  return teamIds === null || teamIds.some((id) => String(id) === String(employee.teamId));
}

async function saveCallsTracking(database, access, input = {}) {
  if (!access.permissions.canEditCalls) return { ok: false, message: "Your account cannot edit call tracking." };
  const employeeId = String(input.employeeId || "");
  const date = String(input.date || "");
  const month = validMonth(date.slice(0, 7));
  const statusValue = String(input.status || "").trim().toLowerCase();
  const status = ["leave", "outage"].includes(statusValue) ? statusValue : null;
  const calls = input.calls === "" || input.calls == null ? 0 : Number(input.calls);
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available." };
  if (!month || !validDateInMonth(date, month)) return { ok: false, message: "Choose a valid day within the selected month." };
  if (!status && (!Number.isSafeInteger(calls) || calls < 0)) {
    return { ok: false, message: "Enter a valid non-negative whole number of calls." };
  }
  const employees = database.collection("employees");
  const employee = await employees.findOne({
    _id: new ObjectId(employeeId),
    employmentStatus: { $ne: "Resigned" },
  }, { projection: { _id: 1, teamId: 1 } });
  if (!employee || !(await employeeIsVisible(database, access.user, employee))) {
    return { ok: false, message: "This employee is outside your assigned teams or is not active." };
  }
  const entries = database.collection("callsTrackingEntries");
  const now = new Date();
  const existing = await entries.findOne({ employeeId: employee._id, date }, { projection: { missedCalls: 1 } });
  if (!status && calls === 0) {
    const deleted = await entries.deleteOne({ employeeId: employee._id, date });
    return { ok: true, calls: 0, status: null, deleted: deleted.deletedCount > 0 };
  }
  await entries.updateOne(
    { employeeId: employee._id, date },
    {
      $set: {
        employeeId: employee._id,
        teamId: employee.teamId,
        date,
        month,
        calls: status ? 0 : calls,
        missedCalls: Number(existing?.missedCalls || 0),
        status,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  return { ok: true, calls: status ? 0 : calls, missedCalls: Number(existing?.missedCalls || 0), status };
}

async function deleteTrackingEntries(database, access, input = {}, collectionName, permissionName) {
  if (!access.permissions[permissionName]) return { ok: false, message: "Your account cannot delete these entries." };
  const allTeams = input.allTeams === true;
  const teamId = String(input.teamId || "");
  const month = validMonth(input.month);
  const scope = String(input.scope || "");
  if (!month) return { ok: false, message: "Choose a valid month." };
  if (!["day", "month"].includes(scope)) return { ok: false, message: "Choose a valid deletion period." };
  if (!allTeams && !ObjectId.isValid(teamId)) return { ok: false, message: "Choose a valid team for deletion." };
  if (allTeams && access.user.role !== "Admin") {
    return { ok: false, message: "Only Admin accounts can delete entries across all teams." };
  }
  if (!allTeams) {
    const visibleIds = await getVisibleTeamIds(database, access.user);
    if (visibleIds !== null && !visibleIds.some((id) => String(id) === teamId)) {
      return { ok: false, message: "This team is outside your assigned teams." };
    }
  }
  const dateFilter = scope === "day"
    ? (validDateInMonth(input.date, month)
      ? { date: String(input.date) }
      : null)
    : { date: { $gte: `${month}-01`, $lte: lastDayOfMonth(month) } };
  if (!dateFilter) return { ok: false, message: "Choose a valid day within the selected month." };
  const employeeQuery = {
    employmentStatus: { $ne: "Resigned" },
    ...(allTeams ? {} : { $or: [{ teamId: new ObjectId(teamId) }, { teamId }] }),
  };
  const employees = await database.collection("employees").find(
    employeeQuery,
    { projection: { _id: 1 } },
  ).toArray();
  const employeeIds = employees.map((employee) => employee._id);
  if (collectionName === "talkingTimeEntries" && !allTeams && input.employeeIds !== undefined) {
    const selected = [...new Set((Array.isArray(input.employeeIds) ? input.employeeIds : []).map(String))];
    if (!selected.length || selected.length > 500 || selected.some((id) => !ObjectId.isValid(id))) {
      return { ok: false, message: "Select valid employees from this team before deleting talking time." };
    }
    const activeIds = new Set(employeeIds.map(String));
    if (selected.some((id) => !activeIds.has(id))) {
      return { ok: false, message: "One or more selected employees are no longer active members of this team." };
    }
    employeeIds.splice(0, employeeIds.length, ...selected.map((id) => new ObjectId(id)));
  }
  const result = await database.collection(collectionName).deleteMany({
    employeeId: { $in: employeeIds },
    ...dateFilter,
  });
  return { ok: true, deletedCount: result.deletedCount, scope, month, allTeams, teamId: allTeams ? null : teamId };
}

async function saveTalkingTime(database, access, input = {}) {
  if (!access.permissions.canEditTalkingTime) return { ok: false, message: "Your account cannot edit talking time." };
  const employeeId = String(input.employeeId || "");
  const date = String(input.date || "");
  const month = validMonth(date.slice(0, 7));
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available." };
  if (!month || !validDateInMonth(date, month)) return { ok: false, message: "Choose a valid day within the selected month." };
  const seconds = input.seconds !== undefined
    ? (input.seconds === "" || input.seconds == null ? null : Number(input.seconds))
    : (input.hours === "" || input.hours == null ? null : Math.round(Number(input.hours) * 3600));
  if (seconds !== null && (!Number.isSafeInteger(seconds) || seconds < 0)) {
    return { ok: false, message: "Daily time must be a valid non-negative duration." };
  }
  const employee = await database.collection("employees").findOne({
    _id: new ObjectId(employeeId),
    employmentStatus: { $ne: "Resigned" },
  }, { projection: { _id: 1, teamId: 1 } });
  if (!employee || !(await employeeIsVisible(database, access.user, employee))) {
    return { ok: false, message: "This employee is outside your assigned teams or is not active." };
  }
  const entries = database.collection("talkingTimeEntries");
  if (seconds === null) {
    const result = await entries.deleteOne({ employeeId: employee._id, date });
    return { ok: true, dailySeconds: null, deleted: result.deletedCount > 0 };
  }
  const now = new Date();
  await entries.updateOne(
    { employeeId: employee._id, date },
    {
      $set: { employeeId: employee._id, teamId: employee.teamId, date, month, seconds, updatedAt: now },
      $unset: { hours: "" },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  return { ok: true, dailySeconds: seconds, updatedAt: now };
}

async function saveQualityEvaluation(database, access, input = {}) {
  if (!access.permissions.canEditSales) return { ok: false, message: "Your account cannot edit monthly sales." };
  const employeeId = String(input.employeeId || "");
  const month = validMonth(input.month);
  const sales = input.sales === "" || input.sales == null ? null : Number(input.sales);
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available." };
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (sales !== null && (!Number.isFinite(sales) || sales < 0)) {
    return { ok: false, message: "Sales must be a valid non-negative number." };
  }
  const employee = await database.collection("employees").findOne({
    _id: new ObjectId(employeeId),
    employmentStatus: "Active",
  }, { projection: { _id: 1, teamId: 1 } });
  if (!employee || !(await employeeIsVisible(database, access.user, employee))) {
    return { ok: false, message: "This employee is outside your assigned teams or is not active." };
  }
  const now = new Date();
  await database.collection("qualityEvaluations").updateOne(
    { employeeId: employee._id, month },
    {
      $set: { employeeId: employee._id, teamId: employee.teamId, month, sales, updatedAt: now },
      $setOnInsert: { createdAt: now, evaluatedCalls: 0, qualityScore: null },
    },
    { upsert: true },
  );
  return { ok: true, updatedAt: now };
}

function normalizeQualityFormInput(input = {}) {
  const name = String(input.name || "").trim();
  if (!name || name.length > 120) return { error: "Enter a form name of 120 characters or fewer." };
  if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 200) {
    return { error: "Add between 1 and 200 questions to the form." };
  }
  const ids = new Set();
  const questions = [];
  for (let index = 0; index < input.questions.length; index += 1) {
    const question = input.questions[index] || {};
    const id = String(question.id || randomUUID());
    const label = String(question.label || "").trim();
    const type = String(question.type || "");
    if (ids.has(id)) return { error: "Question identifiers must be unique." };
    ids.add(id);
    if (!label || label.length > 500) return { error: `Enter a question of 500 characters or fewer for item ${index + 1}.` };
    if (!["single", "multi", "date", "text"].includes(type)) {
      return { error: `Choose a supported question type for item ${index + 1}.` };
    }
    const normalized = { id, label, type, required: question.required !== false, scored: false };
    if (type === "single" || type === "multi") {
      const sourceOptions = Array.isArray(question.options) ? question.options : [];
      const seen = new Set();
      const options = [];
      const scores = [];
      for (let optionIndex = 0; optionIndex < sourceOptions.length; optionIndex += 1) {
        const option = String(sourceOptions[optionIndex] || "").trim();
        if (!option || seen.has(option)) continue;
        if (option.length > 200) return { error: "Choice text cannot exceed 200 characters." };
        seen.add(option);
        options.push(option);
        const points = Number(question.optionScores?.[optionIndex]);
        if (!Number.isFinite(points) || points < 0 || points > 1000000) {
          return { error: `Enter valid points for every choice in question ${index + 1}.` };
        }
        scores.push(points);
      }
      if (options.length < 2) return { error: `Add at least two choices for item ${index + 1}.` };
      normalized.options = options;
      normalized.scored = question.scored !== false;
      normalized.optionScores = scores;
    }
    questions.push(normalized);
  }
  const maximumPoints = questions.reduce((sum, question) => {
    if (!question.scored) return sum;
    return sum + (question.type === "single"
      ? Math.max(...question.optionScores)
      : question.optionScores.reduce((total, points) => total + points, 0));
  }, 0);
  if (maximumPoints <= 0) return { error: "Assign points to at least one choice before saving the form." };
  return { name, nameLower: name.toLocaleLowerCase(), questions };
}

async function saveQualityForm(database, access, input = {}) {
  if (access.user.role !== "Admin" || !access.permissions.canManageQualityForms) {
    return { ok: false, message: "Only Admin accounts can create or change evaluation forms." };
  }
  const requestedTeamIds = Array.isArray(input.teamIds) ? [...new Set(input.teamIds.map(String))] : [];
  if (!requestedTeamIds.length || requestedTeamIds.some((id) => !ObjectId.isValid(id))) {
    return { ok: false, message: "Assign this form to at least one valid team." };
  }
  if (input.id && !ObjectId.isValid(String(input.id))) return { ok: false, message: "This form is no longer available." };
  const teamIds = requestedTeamIds.map((id) => new ObjectId(id));
  const teamCount = await database.collection("teams").countDocuments({ _id: { $in: teamIds } });
  if (teamCount !== teamIds.length) return { ok: false, message: "One or more selected teams no longer exist. Refresh and try again." };
  const normalized = normalizeQualityFormInput(input);
  if (normalized.error) return { ok: false, message: normalized.error };
  normalized.teamIds = teamIds;
  const id = input.id ? new ObjectId(String(input.id)) : null;
  const forms = database.collection("qualityForms");
  if (await forms.findOne({
    nameLower: normalized.nameLower,
    isActive: { $ne: false },
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } })) {
    return { ok: false, message: "A form with this name already exists." };
  }
  if (await forms.findOne({
    teamIds: { $in: teamIds },
    isActive: { $ne: false },
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } })) {
    return { ok: false, message: "A team can be assigned to only one active evaluation form." };
  }
  const now = new Date();
  if (id) {
    const result = await forms.updateOne(
      { _id: id, isActive: { $ne: false } },
      { $set: { ...normalized, updatedAt: now } },
    );
    if (!result.matchedCount) return { ok: false, message: "This form no longer exists. Refresh and try again." };
    return { ok: true, id: String(id) };
  }
  const result = await forms.insertOne({ ...normalized, isActive: true, createdAt: now, updatedAt: now });
  return { ok: true, id: String(result.insertedId) };
}

async function archiveQualityForm(database, access, formId) {
  if (access.user.role !== "Admin" || !access.permissions.canManageQualityForms) {
    return { ok: false, message: "Only Admin accounts can delete evaluation forms." };
  }
  const id = String(formId || "");
  if (!ObjectId.isValid(id)) return { ok: false, message: "This form is no longer available." };
  const result = await database.collection("qualityForms").updateOne(
    { _id: new ObjectId(id), isActive: { $ne: false } },
    { $set: { isActive: false, updatedAt: new Date() } },
  );
  return result.matchedCount
    ? { ok: true, id }
    : { ok: false, message: "This form no longer exists. Refresh the library and try again." };
}

function normalizeCriticalTypes(input) {
  if (!Array.isArray(input) || !input.length || input.length > 50) return null;
  const ids = new Set();
  const labels = new Set();
  const types = [];
  for (const entry of input) {
    const id = String(entry?.id || "").trim();
    const label = String(entry?.label || "").trim();
    const normalizedLabel = label.toLocaleLowerCase();
    if (!/^[\w-]{1,80}$/.test(id) || !label || label.length > 160
      || ids.has(id) || labels.has(normalizedLabel)) return null;
    ids.add(id);
    labels.add(normalizedLabel);
    types.push({ id, label });
  }
  return types;
}

async function saveCriticalTypes(database, access, input) {
  if (access.user.role !== "Admin") return { ok: false, message: "Only Admin accounts can manage critical call types." };
  const types = normalizeCriticalTypes(input.criticalTypes);
  if (!types) return { ok: false, message: "Provide between 1 and 50 unique critical call types." };
  await database.collection("workspaceSettings").updateOne(
    { _id: "workspace" },
    { $set: { criticalCallTypes: types, updatedAt: new Date() } },
    { upsert: true },
  );
  return { ok: true, criticalTypes: types };
}

async function saveTeamMinimumTalkTimes(database, access, input = {}) {
  if (!access.permissions.canManageTeams) return { ok: false, message: "Your account cannot manage team settings." };
  if (access.user.role !== "Admin") return { ok: false, message: "Only Admin accounts can change team minimum talk times." };
  const updates = input.updates;
  if (!Array.isArray(updates)) return { ok: false, message: "Choose valid minimum talk times for the teams." };
  if (!updates.length) return { ok: true, updatedCount: 0 };
  const normalized = [];
  for (const entry of updates) {
    const teamId = String(entry?.teamId || "");
    const minutes = entry?.minimumEvaluatableTalkTimeMinutes;
    const listeningMinutes = entry?.minimumListeningTalkTimeMinutes;
    if (!ObjectId.isValid(teamId)) return { ok: false, message: "One or more teams are no longer available. Refresh and try again." };
    if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 0
      || minutes > Math.floor(Number.MAX_SAFE_INTEGER / 60)) {
      return { ok: false, message: "Minimum talk time must be a non-negative whole number of minutes." };
    }
    const hasListeningMinimum = listeningMinutes !== undefined;
    if (hasListeningMinimum
      && (typeof listeningMinutes !== "number" || !Number.isSafeInteger(listeningMinutes) || listeningMinutes < 0
        || listeningMinutes > Math.floor(Number.MAX_SAFE_INTEGER / 60))) {
      return { ok: false, message: "Minimum listening time must be a non-negative whole number of minutes." };
    }
    normalized.push({
      teamId,
      id: new ObjectId(teamId),
      seconds: minutes * 60,
      listeningSeconds: hasListeningMinimum ? listeningMinutes * 60 : undefined,
    });
  }
  if (new Set(normalized.map((entry) => entry.teamId)).size !== normalized.length) {
    return { ok: false, message: "The team list contains duplicate entries. Refresh and try again." };
  }
  const teams = database.collection("teams");
  const existing = await teams.find(
    { _id: { $in: normalized.map((entry) => entry.id) } },
    { projection: { _id: 1 } },
  ).toArray();
  if (existing.length !== normalized.length) {
    return { ok: false, message: "One or more teams are no longer available. Refresh and try again." };
  }
  const now = new Date();
  await teams.bulkWrite(normalized.map((entry) => ({
    updateOne: {
      filter: { _id: entry.id },
      update: {
        $set: {
          minimumEvaluatableTalkTimeSeconds: entry.seconds,
          ...(entry.listeningSeconds === undefined ? {} : { minimumListeningTalkTimeSeconds: entry.listeningSeconds }),
          updatedAt: now,
        },
      },
    },
  })), { ordered: true });
  return { ok: true, updatedCount: normalized.length };
}

async function deleteTeam(database, access, input = {}) {
  if (!access.permissions.canManageTeams) return { ok: false, message: "Your account cannot manage teams." };
  const teamId = String(input.teamId || "");
  if (!ObjectId.isValid(teamId)) return { ok: false, message: "This team is no longer available. Refresh the list and try again." };
  const teamObjectId = new ObjectId(teamId);
  const teamIds = await getVisibleTeamIds(database, access.user);
  if (teamIds !== null && !teamIds.some((id) => String(id) === teamId)) {
    return { ok: false, message: "This team is outside your assigned teams." };
  }
  const employeeCount = await database.collection("employees").countDocuments({
    $or: [{ teamId: teamObjectId }, { teamId }],
  });
  if (employeeCount > 0) {
    return {
      ok: false,
      message: `This team has ${employeeCount} employee${employeeCount === 1 ? "" : "s"}. Reassign them before deleting the team.`,
    };
  }
  const result = await database.collection("teams").deleteOne({ _id: teamObjectId });
  return result.deletedCount
    ? { ok: true }
    : { ok: false, message: "This team no longer exists. Refresh the list and try again." };
}

function normalizeTeam(input = {}) {
  const teamName = String(input.teamName || "").trim();
  const leaderName = String(input.teamLeader?.name || "").trim();
  const leaderEmail = String(input.teamLeader?.email || "").trim().toLowerCase();
  if (!teamName || teamName.length > 120) return { error: "Enter a team name of 120 characters or fewer." };
  if (!leaderName || leaderName.length > 120) return { error: "Enter the team leader's name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leaderEmail)) return { error: "Enter a valid team leader email." };
  const metric = (value = {}, label, custom = false) => {
    const enabled = value.enabled !== false;
    const name = custom ? String(value.name || "").trim() : "";
    const target = value.target === "" || value.target == null ? null : Number(value.target);
    const weight = value.weight === "" || value.weight == null ? null : Number(value.weight);
    if (custom && !name) throw new Error(`Enter a name for ${label}.`);
    if (target !== null && (!Number.isFinite(target) || target < 0)) throw new Error(`${label} target must be a valid non-negative number.`);
    if (weight !== null && (!Number.isFinite(weight) || weight < 0 || weight > 100)) throw new Error(`${label} weight must be between 0 and 100%.`);
    if (enabled && (!weight || (!custom && !target))) throw new Error(`Enter a target and weight for ${label}, or turn it off.`);
    return custom
      ? { id: String(value.id || randomUUID()), name, enabled, weight }
      : { enabled, target, weight };
  };
  const kpiGroup = (group = {}, label) => {
    const normalized = {
      evaluatedCalls: metric(group.evaluatedCalls, `${label} evaluated calls`),
      talkingTimeHours: metric(group.talkingTimeHours, `${label} talking time`),
      dailyCalls: metric(group.dailyCalls, `${label} daily calls`),
      custom: (Array.isArray(group.custom) ? group.custom : [])
        .map((item, index) => metric(item, `${label} additional KPI ${index + 1}`, true)),
    };
    const total = [normalized.evaluatedCalls, normalized.talkingTimeHours, normalized.dailyCalls, ...normalized.custom]
      .reduce((sum, item) => sum + (item.enabled ? item.weight || 0 : 0), 0);
    if (total > 100) throw new Error(`${label} KPI weights total ${total}%. The total cannot exceed 100%.`);
    return normalized;
  };
  const performanceEnabled = Boolean(input.performance?.enabled);
  const salesProfile = (profile = {}, label) => {
    const read = (value) => value === "" || value == null ? null : Number(value);
    const ranges = {
      red: { from: read(profile.red?.from), to: read(profile.red?.to) },
      yellow: { from: read(profile.yellow?.from), to: read(profile.yellow?.to) },
      green: { from: read(profile.green?.from) },
    };
    if (Object.values(ranges).some((zone) => Object.values(zone).some((value) =>
      value !== null && (!Number.isFinite(value) || value < 0)))) {
      throw new Error(`${label} sales ranges must contain valid non-negative numbers.`);
    }
    if (performanceEnabled) {
      const { red, yellow, green } = ranges;
      if (red.from === null || red.to === null || yellow.from === null || yellow.to === null || green.from === null) {
        throw new Error(`Complete all Red, Yellow, and Green sales ranges for ${label}.`);
      }
      if (red.from > red.to || yellow.from > yellow.to || red.to >= yellow.from || yellow.to >= green.from) {
        throw new Error(`${label} sales zones must be ordered Red, Yellow, then Green without overlap.`);
      }
    }
    return {
      ...ranges,
      greenZoneOverride: Boolean(profile.greenZoneOverride),
      redZoneOverride: Boolean(profile.redZoneOverride),
    };
  };
  try {
    return {
      teamName,
      teamNameLower: teamName.toLocaleLowerCase(),
      teamLeader: { name: leaderName, email: leaderEmail },
      qualityOwnerId: input.qualityOwnerId ? String(input.qualityOwnerId) : null,
      kpis: {
        agent: kpiGroup(input.kpis?.agent, "Agent"),
        senior: kpiGroup(input.kpis?.senior, "Senior"),
      },
      performance: {
        enabled: performanceEnabled,
        agent: salesProfile(input.performance?.agent, "Agent"),
        senior: salesProfile(input.performance?.senior, "Senior"),
      },
    };
  } catch (error) {
    return { error: error.message };
  }
}

async function saveTeam(database, access, input = {}) {
  if (!access.permissions.canManageTeams) return { ok: false, message: "Your account cannot manage teams." };
  if (input.id && !ObjectId.isValid(String(input.id))) return { ok: false, message: "This team is no longer available. Refresh and try again." };
  if (!input.id && access.user.role !== "Admin") return { ok: false, message: "Only Admin accounts can create teams." };
  const normalized = normalizeTeam(input);
  if (normalized.error) return { ok: false, message: normalized.error };
  const id = input.id ? new ObjectId(String(input.id)) : null;
  const teams = database.collection("teams");
  if (id) {
    const currentTeam = await teams.findOne({ _id: id }, { projection: { _id: 1 } });
    if (!currentTeam) return { ok: false, message: "This team no longer exists. Refresh and try again." };
    const visibleIds = await getVisibleTeamIds(database, access.user);
    if (visibleIds !== null && !visibleIds.some((teamId) => String(teamId) === String(id))) {
      return { ok: false, message: "This team is outside your assigned teams." };
    }
  }
  const duplicate = await teams.findOne({
    teamNameLower: normalized.teamNameLower,
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } });
  if (duplicate) return { ok: false, message: "A team with this name already exists." };
  if (normalized.qualityOwnerId) {
    if (!ObjectId.isValid(normalized.qualityOwnerId)) {
      return { ok: false, message: "Choose a valid Quality account or leave the team unassigned." };
    }
    const owner = await database.collection("users").findOne({
      _id: new ObjectId(normalized.qualityOwnerId),
      role: "Quality",
      isActive: { $ne: false },
    }, { projection: { name: 1, username: 1, email: 1 } });
    if (!owner) return { ok: false, message: "Choose an active Quality account or leave the team unassigned." };
    normalized.qualityOwnerName = String(owner.name || owner.username || owner.email || "Quality");
    normalized.qualityOwnerEmail = String(owner.email || "");
  } else {
    normalized.qualityOwnerName = null;
    normalized.qualityOwnerEmail = null;
  }
  const now = new Date();
  if (id) {
    const result = await teams.updateOne(
      { _id: id },
      { $set: { ...normalized, updatedAt: now } },
    );
    return result.matchedCount ? { ok: true, id: String(id) } : { ok: false, message: "This team no longer exists. Refresh and try again." };
  }
  const hasCustomKpis = (group) => Array.isArray(group?.custom) && group.custom.length > 0;
  if (!hasCustomKpis(normalized.kpis.agent) || !hasCustomKpis(normalized.kpis.senior)) {
    const reference = await teams.findOne(
      { "kpis.agent.custom.0": { $exists: true } },
      { projection: { kpis: 1 } },
    );
    if (reference) {
      for (const level of ["agent", "senior"]) {
        if (!hasCustomKpis(normalized.kpis[level]) && hasCustomKpis(reference.kpis?.[level])) {
          normalized.kpis[level].custom = reference.kpis[level].custom.map((item) => ({
            ...item,
            id: randomUUID(),
          }));
        }
      }
    }
  }
  const result = await teams.insertOne({ ...normalized, createdAt: now, updatedAt: now });
  return { ok: true, id: String(result.insertedId) };
}

function normalizeEmployeeTargets(input = {}) {
  const salesMode = input.salesMode === "custom" ? "custom" : "team";
  const talkingTimeMode = input.talkingTimeMode === "custom" ? "custom" : "team";
  const readValue = (value, label, required = false) => {
    if (value === "" || value == null) return required ? NaN : null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : NaN;
  };
  const sales = {
    red: {
      from: readValue(input.sales?.red?.from, "custom red-zone minimum", salesMode === "custom"),
      to: readValue(input.sales?.red?.to, "custom red-zone maximum", salesMode === "custom"),
    },
    yellow: {
      from: readValue(input.sales?.yellow?.from, "custom yellow-zone minimum", salesMode === "custom"),
      to: readValue(input.sales?.yellow?.to, "custom yellow-zone maximum", salesMode === "custom"),
    },
    green: { from: readValue(input.sales?.green?.from, "custom green-zone minimum", salesMode === "custom") },
    redZoneOverride: Boolean(input.sales?.redZoneOverride),
    greenZoneOverride: Boolean(input.sales?.greenZoneOverride),
  };
  if (Object.values(sales).some((zone) => typeof zone === "object"
    && Object.values(zone).some((value) => typeof value === "number" && Number.isNaN(value)))) {
    return { error: "Custom sales targets must be valid non-negative numbers." };
  }
  if (salesMode === "custom" && (sales.red.from > sales.red.to
    || sales.yellow.from > sales.yellow.to
    || sales.red.to >= sales.yellow.from
    || sales.yellow.to >= sales.green.from)) {
    return { error: "Custom sales zones must be ordered Red, Yellow, then Green without overlap." };
  }
  const talkingTimeHours = readValue(input.talkingTimeHours, "custom talking-time target", talkingTimeMode === "custom");
  if (Number.isNaN(talkingTimeHours)) return { error: "Enter a valid non-negative custom talking-time target." };
  if (talkingTimeMode === "custom" && talkingTimeHours === 0) {
    return { error: "The custom talking-time target must be greater than zero." };
  }
  return { salesMode, sales, talkingTimeMode, talkingTimeHours };
}

function normalizeEmployee(input = {}) {
  const fullName = String(input.fullName || "").trim().replace(/\s+/g, " ");
  if (fullName.split(" ").filter(Boolean).length < 2) {
    return { error: "Enter at least the employee's first and family names." };
  }
  const employeeType = String(input.employeeType || "");
  if (!["Agent", "Senior"].includes(employeeType)) return { error: "Choose Agent or Senior as the employee type." };
  const dateText = String(input.hireDate || "");
  const hireDate = new Date(`${dateText}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || Number.isNaN(hireDate.getTime())
    || hireDate.toISOString().slice(0, 10) !== dateText) {
    return { error: "Enter a valid hire date." };
  }
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  if (hireDate > today) return { error: "Hire date cannot be in the future." };
  const teamId = String(input.teamId || "");
  if (!ObjectId.isValid(teamId)) return { error: "Choose an assigned team." };
  const optionalFields = {
    code3cx: Boolean(input.optionalFields?.code3cx),
    awfarCode: Boolean(input.optionalFields?.awfarCode),
    awfarUser: Boolean(input.optionalFields?.awfarUser),
    email: Boolean(input.optionalFields?.email),
  };
  const code3cx = String(input.code3cx || "").trim();
  const awfarCode = String(input.awfarCode || "").trim();
  const awfarUser = String(input.awfarUser || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  for (const [key, value, label] of [
    ["code3cx", code3cx, "3CX code"],
    ["awfarCode", awfarCode, "Awfar code"],
    ["awfarUser", awfarUser, "Awfar User"],
    ["email", email, "email"],
  ]) {
    if (!value && !optionalFields[key]) return { error: `${label} is required or mark it as not required.` };
  }
  if (awfarUser.length > 120) return { error: "Awfar User cannot exceed 120 characters." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid employee email." };
  const performanceTargets = normalizeEmployeeTargets(input.performanceTargets || {});
  if (performanceTargets.error) return performanceTargets;
  return {
    fullName,
    fullNameLower: fullName.toLocaleLowerCase(),
    code3cx: code3cx || null,
    awfarCode: awfarCode || null,
    awfarUser: awfarUser || null,
    email: email || null,
    optionalFields,
    employeeType,
    performanceTargets,
    hireDate,
    teamId: new ObjectId(teamId),
    ...(code3cx ? { code3cxLower: code3cx.toLocaleLowerCase() } : {}),
    ...(awfarCode ? { awfarCodeLower: awfarCode.toLocaleLowerCase() } : {}),
    ...(email ? { emailLower: email } : {}),
  };
}

async function saveEmployee(database, access, input = {}) {
  if (!access.permissions.canManageEmployees) return { ok: false, message: "Your account cannot manage employees." };
  if (input.id && !ObjectId.isValid(String(input.id))) return { ok: false, message: "This employee is no longer available. Refresh and try again." };
  const normalized = normalizeEmployee(input);
  if (normalized.error) return { ok: false, message: normalized.error };
  const team = await database.collection("teams").findOne({ _id: normalized.teamId }, { projection: { _id: 1 } });
  if (!team) return { ok: false, message: "Choose a team that still exists." };
  if (!(await employeeIsVisible(database, access.user, { teamId: normalized.teamId }))) {
    return { ok: false, message: "This team is outside your assigned teams." };
  }
  const employees = database.collection("employees");
  const id = input.id ? new ObjectId(String(input.id)) : null;
  const duplicateConditions = [
    { fullNameLower: normalized.fullNameLower },
    normalized.code3cxLower && { code3cxLower: normalized.code3cxLower },
    normalized.awfarCodeLower && { awfarCodeLower: normalized.awfarCodeLower },
    normalized.emailLower && { emailLower: normalized.emailLower },
  ].filter(Boolean);
  if (await employees.findOne({
    employmentStatus: "Active",
    $or: duplicateConditions,
    ...(id ? { _id: { $ne: id } } : {}),
  }, { projection: { _id: 1 } })) {
    return { ok: false, message: "An active employee already uses this name, 3CX code, Awfar code, or email." };
  }
  const now = new Date();
  if (id) {
    const unsetFields = Object.fromEntries(["code3cxLower", "awfarCodeLower", "emailLower"]
      .filter((field) => !(field in normalized)).map((field) => [field, ""]));
    const update = { $set: { ...normalized, updatedAt: now } };
    if (Object.keys(unsetFields).length) update.$unset = unsetFields;
    const result = await employees.updateOne({ _id: id }, update);
    if (!result.matchedCount) return { ok: false, message: "This employee no longer exists. Refresh and try again." };
    return { ok: true, id: String(id), performanceTargets: normalized.performanceTargets };
  }
  const result = await employees.insertOne({
    ...normalized,
    employmentStatus: "Active",
    resignDate: null,
    returnDate: null,
    employmentHistory: [{ action: "hired", date: normalized.hireDate, recordedAt: now }],
    createdAt: now,
    updatedAt: now,
  });
  return { ok: true, id: String(result.insertedId), performanceTargets: normalized.performanceTargets };
}

function validDateOnly(value) {
  const dateText = String(value || "");
  const date = new Date(`${dateText}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateText) || Number.isNaN(date.getTime())
    || date.toISOString().slice(0, 10) !== dateText) return null;
  return date;
}

async function updateEmployeeStatus(database, access, action, input = {}) {
  if (!access.permissions.canManageEmployees) return { ok: false, message: "Your account cannot manage employees." };
  const employeeId = String(input.employeeId || "");
  const dateText = String(action === "employees:resign" ? input.resignDateText : input.returnDateText || "");
  const date = validDateOnly(dateText);
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available. Refresh and try again." };
  if (!date) return { ok: false, message: `Enter a valid ${action === "employees:resign" ? "resignation" : "return"} date.` };
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  if (date > today) return { ok: false, message: `${action === "employees:resign" ? "Resignation" : "Return"} date cannot be in the future.` };
  const employees = database.collection("employees");
  const currentStatus = action === "employees:resign" ? "Active" : "Resigned";
  const employee = await employees.findOne({
    _id: new ObjectId(employeeId),
    employmentStatus: currentStatus,
  });
  if (!employee) return { ok: false, message: `Only a ${action === "employees:resign" ? "active" : "resigned"} employee can be ${action === "employees:resign" ? "resigned" : "returned"}.` };
  if (!(await employeeIsVisible(database, access.user, employee))) {
    return { ok: false, message: "This employee is outside your assigned teams." };
  }
  if (action === "employees:resign") {
    const lastStartDate = employee.returnDate || employee.hireDate;
    if (lastStartDate && date < new Date(lastStartDate)) {
      return { ok: false, message: "Resignation date cannot be before the employee's latest hire or return date." };
    }
  } else {
    if (employee.resignDate && date < new Date(employee.resignDate)) {
      return { ok: false, message: "Return date cannot be before the latest resignation date." };
    }
    const identityConditions = [
      employee.fullNameLower && { fullNameLower: employee.fullNameLower },
      employee.code3cxLower && { code3cxLower: employee.code3cxLower },
      employee.awfarCodeLower && { awfarCodeLower: employee.awfarCodeLower },
      employee.emailLower && { emailLower: employee.emailLower },
    ].filter(Boolean);
    if (identityConditions.length && await employees.findOne({
      employmentStatus: "Active",
      _id: { $ne: employee._id },
      $or: identityConditions,
    }, { projection: { _id: 1 } })) {
      return { ok: false, message: "An active employee is already using this name or one of these identifiers. Update the archived record before returning it." };
    }
  }
  const now = new Date();
  const nextStatus = action === "employees:resign" ? "Resigned" : "Active";
  const dateField = action === "employees:resign" ? "resignDate" : "returnDate";
  const event = action === "employees:resign" ? "resigned" : "returned";
  const result = await employees.updateOne(
    { _id: employee._id, employmentStatus: currentStatus },
    {
      $set: { employmentStatus: nextStatus, [dateField]: date, updatedAt: now },
      $push: { employmentHistory: { action: event, date, recordedAt: now } },
    },
  );
  return result.matchedCount
    ? { ok: true }
    : { ok: false, message: "This employee's status changed. Refresh and try again." };
}

async function deleteEmployee(database, access, input = {}) {
  if (!access.permissions.canManageEmployees) return { ok: false, message: "Your account cannot manage employees." };
  const employeeId = String(input.employeeId || "");
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available. Refresh and try again." };
  const employees = database.collection("employees");
  const employee = await employees.findOne({ _id: new ObjectId(employeeId) });
  if (!employee) return { ok: false, message: "This employee no longer exists. Refresh and try again." };
  if (!(await employeeIsVisible(database, access.user, employee))) {
    return { ok: false, message: "This employee is outside your assigned teams." };
  }
  const result = await employees.deleteOne({ _id: employee._id });
  return result.deletedCount ? { ok: true } : { ok: false, message: "This employee no longer exists. Refresh and try again." };
}

function customKpiAccessAllowed(access) {
  return access.user.role === "Admin"
    || access.user.role === "Quality"
    || access.permissions.canManageEmployees;
}

async function updateEmployeeCustomKpi(database, access, action, input = {}) {
  if (!customKpiAccessAllowed(access)) return { ok: false, message: "Your account does not have permission to edit KPI values." };
  const employeeId = String(input.employeeId || "");
  const month = validMonth(input.month);
  const kpiName = String(input.kpiName || "").trim();
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "This employee is no longer available. Refresh and try again." };
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (!kpiName) return { ok: false, message: "KPI name is required." };
  const employee = await database.collection("employees").findOne({
    _id: new ObjectId(employeeId),
    ...(action === "employees:updateCustomKpiTarget" ? { employmentStatus: { $ne: "Resigned" } } : {}),
  }, { projection: { _id: 1, teamId: 1, employeeType: 1 } });
  if (!employee) return { ok: false, message: "Employee not found or is not active." };
  const teamId = ObjectId.isValid(String(employee.teamId || "")) ? new ObjectId(String(employee.teamId)) : null;
  const team = teamId
    ? await database.collection("teams").findOne({ _id: teamId }, { projection: { kpis: 1, qualityOwnerId: 1 } })
    : null;
  if (!(await employeeIsVisible(database, access.user, employee))
    || (access.user.role === "Quality" && team?.qualityOwnerId !== String(access.user._id))) {
    return { ok: false, message: "This employee is outside the teams assigned to your account." };
  }
  const valueField = action === "employees:updateCustomKpiActual" ? "actual" : "target";
  const rawValue = input[valueField];
  const value = rawValue === "" || rawValue == null ? null : Number(rawValue);
  if (value !== null && (!Number.isFinite(value) || value < 0
    || (valueField === "target" && value === 0))) {
    return { ok: false, message: valueField === "target"
      ? "Target must be a valid positive number."
      : "Actual value must be a valid non-negative number." };
  }
  if (valueField === "target") {
    const level = String(employee.employeeType || "").toLowerCase() === "senior" ? "senior" : "agent";
    const metrics = team?.kpis?.[level]?.custom || team?.kpis?.[level]?.customKPIs || [];
    if (!metrics.some((metric) => metric.enabled !== false && String(metric.name || "").trim() === kpiName)) {
      return { ok: false, message: "This KPI is not enabled for the employee's team." };
    }
  }
  const storageKey = encodeURIComponent(kpiName).replaceAll(".", "%2E");
  const path = valueField === "actual"
    ? `customKpiAchievementsByMonth.${month}.${storageKey}`
    : `customKpiTargetsByMonth.${month}.${storageKey}`;
  const result = await database.collection("employees").updateOne(
    { _id: employee._id },
    { $set: { [path]: value, updatedAt: new Date() } },
  );
  return result.matchedCount ? { ok: true } : { ok: false, message: "Employee could not be updated." };
}

async function updateManualKpis(database, access, input = {}) {
  if (!customKpiAccessAllowed(access)) return { ok: false, message: "Your account does not have permission to edit KPI values." };
  const month = validMonth(input.month);
  const updates = input.updates;
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (!updates || typeof updates !== "object" || Array.isArray(updates)) return { ok: false, message: "Invalid updates data." };
  const entries = Object.entries(updates);
  if (!entries.length || entries.length > 500 || entries.some(([id]) => !ObjectId.isValid(id))) {
    return { ok: false, message: "Provide valid employee KPI updates." };
  }
  const ids = entries.map(([id]) => new ObjectId(id));
  const employees = await database.collection("employees").find(
    { _id: { $in: ids } },
    { projection: { _id: 1, teamId: 1 } },
  ).toArray();
  if (employees.length !== ids.length) return { ok: false, message: "One or more employees are no longer available. Refresh and try again." };
  for (const employee of employees) {
    if (!(await employeeIsVisible(database, access.user, employee))) {
      return { ok: false, message: "One or more employees are outside the teams assigned to your account." };
    }
  }
  const operations = [];
  for (const [employeeId, rawValue] of entries) {
    const value = rawValue === "" || rawValue == null ? null : Number(rawValue);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 100)) {
      return { ok: false, message: `Manual KPI for employee ${employeeId} must be between 0 and 100.` };
    }
    operations.push({
      updateOne: {
        filter: { _id: new ObjectId(employeeId) },
        update: { $set: { [`manualKpiByMonth.${month}`]: value, updatedAt: new Date() } },
      },
    });
  }
  const result = await database.collection("employees").bulkWrite(operations, { ordered: false });
  return { ok: true, updatedCount: result.modifiedCount };
}

async function listHrKpiClosures(database, access, monthValue) {
  if (access.user.role !== "Admin"
    && !access.permissions.pages.includes("HR Report")
    && !access.permissions.pages.includes("Quality Evaluation")) {
    return { ok: false, message: "Your account does not have permission to access HR reports." };
  }
  const month = validMonth(monthValue);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  const [closures, teams, users] = await Promise.all([
    database.collection("hrKpiClosures").find({ month }).sort({ closedAt: -1 }).toArray(),
    database.collection("teams").find(
      {},
      { projection: { teamName: 1, qualityOwnerId: 1, qualityOwnerName: 1, qualityOwner: 1 } },
    ).sort({ teamName: 1 }).toArray(),
    database.collection("users").find(
      { isActive: { $ne: false } },
      { projection: { name: 1, username: 1, email: 1, role: 1 } },
    ).sort({ name: 1 }).toArray(),
  ]);
  const qualityAccounts = users.filter((account) =>
    /^(quality|quality employee)$/i.test(String(account.role || "").trim().replace(/[_-]+/g, " ")));
  const ownerIds = [...new Set(teams.map((team) =>
    String(team.qualityOwnerId || team.qualityOwner?._id || "").trim()).filter(Boolean))];
  const ownerObjectIds = ownerIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const assignedOwners = ownerObjectIds.length
    ? await database.collection("users").find(
      { _id: { $in: ownerObjectIds } },
      { projection: { name: 1, username: 1, email: 1, role: 1 } },
    ).toArray()
    : [];
  const ownersById = new Map();
  for (const account of [...qualityAccounts, ...assignedOwners]) {
    const id = String(account._id);
    if (!ownersById.has(id)) {
      ownersById.set(id, { id, name: String(account.name || account.username || account.email || "Quality") });
    }
  }
  const names = new Map([...ownersById.entries()].map(([id, owner]) => [id, owner.name]));
  return {
    ok: true,
    closures: closures.map((closure) => {
      const lastAction = closure.actions?.length ? closure.actions[closure.actions.length - 1] : null;
      return {
        teamId: String(closure.teamId),
        month: closure.month,
        closed: closure.closed !== false,
        closedAt: closure.closedAt,
        closedByName: closure.closedByName || "",
        lastAction: lastAction ? { closed: lastAction.closed, at: lastAction.at, byName: lastAction.byName } : null,
      };
    }),
    teams: teams.map((team) => {
      const ownerId = String(team.qualityOwnerId || team.qualityOwner?._id || "");
      return {
        id: String(team._id),
        name: team.teamName || "Unassigned team",
        qualityOwnerId: ownerId,
        qualityOwnerName: names.get(ownerId) || String(team.qualityOwnerName || team.qualityOwner?.name || "").trim() || "Unassigned",
      };
    }),
    qualityOwners: [...ownersById.values()].sort((left, right) => left.name.localeCompare(right.name)),
  };
}

async function setHrKpiClosure(database, access, input = {}) {
  if (access.user.role !== "Admin"
    && (!access.permissions.canEvaluate
      || (!access.permissions.pages.includes("Quality Evaluation") && !access.permissions.pages.includes("HR Report")))) {
    return { ok: false, message: "Your account cannot update KPI closure status." };
  }
  const month = validMonth(input.month);
  const teamId = String(input.teamId || "");
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (!ObjectId.isValid(teamId)) return { ok: false, message: "Choose a valid team." };
  const teamObjectId = new ObjectId(teamId);
  const team = await database.collection("teams").findOne({ _id: teamObjectId });
  if (!team) return { ok: false, message: "This team is no longer available." };
  if (access.user.role === "Quality" && String(team.qualityOwnerId || "") !== String(access.user._id)) {
    return { ok: false, message: "This team is outside the teams assigned to your Quality account." };
  }
  const closed = input.closed !== false;
  if (closed) {
    const employees = await database.collection("employees").find(
      { teamId: teamObjectId, employmentStatus: "Active" },
      { projection: { _id: 1, fullName: 1, employeeType: 1 } },
    ).toArray();
    const expected = employees.map((employee) => {
      const level = String(employee.employeeType || "Agent").toLowerCase() === "senior" ? "senior" : "agent";
      const metric = team.kpis?.[level]?.evaluatedCalls;
      return { employee, target: metric?.enabled !== false ? Math.ceil(Number(metric?.target) || 0) : 0 };
    }).filter((entry) => entry.target > 0);
    if (expected.length) {
      const evaluations = await database.collection("qualityCallEvaluations").aggregate([
        { $match: { employeeId: { $in: expected.map(({ employee }) => employee._id) }, month } },
        { $group: { _id: "$employeeId", count: { $sum: 1 } } },
      ]).toArray();
      const countById = new Map(evaluations.map((entry) => [String(entry._id), Number(entry.count) || 0]));
      const incomplete = expected.filter(({ employee, target }) => (countById.get(String(employee._id)) || 0) < target);
      if (incomplete.length) {
        const names = incomplete.slice(0, 5).map(({ employee }) => employee.fullName || "Unnamed employee");
        const remainder = incomplete.length - names.length;
        const suffix = remainder ? ` and ${remainder} more` : "";
        return {
          ok: false,
          message: `Cannot close this team's KPI yet. ${incomplete.length} employee(s) still have incomplete call evaluations: ${names.join(", ")}${suffix}.`,
        };
      }
    }
  }
  const now = new Date();
  const actorName = String(access.user.name || access.user.username || "Quality");
  const closures = database.collection("hrKpiClosures");
  await closures.createIndex({ teamId: 1, month: 1 }, { unique: true, name: "hr_kpi_team_month_unique" });
  await closures.updateOne(
    { teamId: teamObjectId, month },
    {
      $set: {
        teamId: teamObjectId,
        month,
        closed,
        closedAt: closed ? now : null,
        closedById: closed ? access.user._id : null,
        closedByName: closed ? actorName : "",
      },
      $push: {
        actions: {
          $each: [{ closed, at: now, byId: String(access.user._id), byName: actorName }],
          $slice: -20,
        },
      },
    },
    { upsert: true },
  );
  return { ok: true, closed };
}

function serializeNotification(record, userId) {
  return {
    id: String(record._id),
    type: record.type,
    title: record.title,
    message: record.message,
    page: record.page,
    teamId: record.teamId,
    employeeId: record.employeeId,
    metadata: record.metadata || {},
    createdAt: record.createdAt,
    read: record.readBy?.includes(userId) === true,
  };
}

function currentMonthValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function teamLeaderKeyFor(account, team) {
  if (account?._id) return `account:${account._id.toString()}`;
  const email = String(team?.teamLeader?.email || "").trim().toLowerCase();
  return email ? `email:${email}` : `team:${team._id.toString()}`;
}

function serializeTeamLeaderRecord(record) {
  return {
    ...record,
    _id: record._id?.toString?.() || "",
    authorId: record.authorId?.toString?.() || "",
  };
}

async function resolveTeamLeaderRecipient(database, leaderKey) {
  const key = String(leaderKey || "");
  const users = database.collection("users");
  const teams = database.collection("teams");
  let account = null;
  let team = null;
  if (key.startsWith("account:") && ObjectId.isValid(key.slice(8))) {
    account = await users.findOne({
      _id: new ObjectId(key.slice(8)),
      role: "Team Leader",
      isActive: { $ne: false },
      isLocked: { $ne: true },
    });
    if (!account) return null;
    const teamIds = objectIds(account.teamIds);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(account.email || "").trim())) {
      const names = [account.name, account.username].map((value) => String(value || "").trim()).filter(Boolean);
      team = await teams.findOne(teamIds.length
        ? { _id: { $in: teamIds } }
        : { "teamLeader.name": { $in: names } });
    }
  } else if (key.startsWith("email:")) {
    const email = key.slice(6).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
    account = await users.findOne({
      role: "Team Leader",
      email: { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      isActive: { $ne: false },
      isLocked: { $ne: true },
    });
    if (!account) {
      team = await teams.findOne({
        "teamLeader.email": { $regex: `^${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" },
      });
    }
  } else if (key.startsWith("team:") && ObjectId.isValid(key.slice(5))) {
    team = await teams.findOne({ _id: new ObjectId(key.slice(5)) });
  } else {
    return null;
  }
  const email = String(account?.email || team?.teamLeader?.email || "").trim().toLowerCase();
  const name = String(account?.name || account?.username || team?.teamLeader?.name || "Team Leader").trim();
  return { key, name, email };
}

async function buildTeamLeaderSummary(database, monthValue) {
  const month = validMonth(monthValue || currentMonthValue());
  if (!month) return { ok: false, message: "Choose a valid reporting month." };
  const [accounts, teams, dashboard] = await Promise.all([
    database.collection("users").find({ role: "Team Leader" }, {
      projection: { name: 1, username: 1, email: 1, teamIds: 1, isActive: 1, isLocked: 1 },
    }).sort({ name: 1 }).toArray(),
    database.collection("teams").find({}, {
      projection: { teamName: 1, teamLeader: 1 },
    }).sort({ teamName: 1 }).toArray(),
    getDashboardSummary(database, { month }),
  ]);
  const accountByEmail = new Map(accounts.filter((item) => item.email)
    .map((item) => [String(item.email).trim().toLowerCase(), item]));
  const accountByTeam = new Map();
  for (const account of accounts) {
    for (const id of account.teamIds || []) accountByTeam.set(String(id), account);
  }
  const leaders = new Map();
  const ensureLeader = (key, account, team) => {
    if (!leaders.has(key)) {
      leaders.set(key, {
        key,
        accountId: account?._id?.toString?.() || "",
        name: String(account?.name || account?.username || team?.teamLeader?.name || "Team Leader").trim(),
        email: String(account?.email || team?.teamLeader?.email || "").trim().toLowerCase(),
        isActive: account ? account.isActive !== false && account.isLocked !== true : true,
        teams: [],
        totalSales: 0,
        totalTalkingTimeSeconds: 0,
        averageTalkingTimeSeconds: 0,
        employeeCount: 0,
        zoneCounts: { red: 0, yellow: 0, green: 0 },
      });
    }
    return leaders.get(key);
  };
  for (const account of accounts) ensureLeader(`account:${account._id}`, account, null);
  const teamMap = new Map();
  for (const team of teams) {
    const email = String(team.teamLeader?.email || "").trim().toLowerCase();
    const name = String(team.teamLeader?.name || "").trim().toLowerCase();
    const account = (email && accountByEmail.get(email))
      || (name && accounts.find((item) => String(item.name || item.username || "").trim().toLowerCase() === name))
      || (!email && !name && accountByTeam.get(String(team._id)));
    if (!account && !email && !name) continue;
    const leader = ensureLeader(account ? `account:${account._id}` : teamLeaderKeyFor(null, team), account, team);
    const teamSummary = {
      id: String(team._id),
      name: String(team.teamName || "Unnamed team"),
      totalSales: 0,
      totalTalkingTimeSeconds: 0,
      averageTalkingTimeSeconds: 0,
      employeeCount: 0,
      zoneCounts: { red: 0, yellow: 0, green: 0 },
      employees: [],
    };
    leader.teams.push(teamSummary);
    teamMap.set(String(team._id), { leader, teamSummary });
  }
  for (const employee of dashboard.employees || []) {
    const entry = teamMap.get(String(employee.teamId || ""));
    if (!entry) continue;
    const { leader, teamSummary } = entry;
    const sales = Math.max(0, Number(employee.sales) || 0);
    const talkingTimeSeconds = Math.max(0, Number(employee.monthlyTalkingTime) || 0);
    const rawZone = String(employee.salesZone || "").toLowerCase();
    const salesZone = ["red", "yellow", "green"].includes(rawZone) ? rawZone : "yellow";
    teamSummary.employees.push({
      id: String(employee.id),
      name: String(employee.fullName || "Employee"),
      teamName: teamSummary.name,
      sales,
      salesZone,
      talkingTimeSeconds,
    });
    for (const summary of [teamSummary, leader]) {
      summary.employeeCount += 1;
      summary.totalSales += sales;
      summary.totalTalkingTimeSeconds += talkingTimeSeconds;
      summary.zoneCounts[salesZone] += 1;
    }
  }
  for (const leader of leaders.values()) {
    for (const team of leader.teams) {
      team.employees.sort((a, b) => a.name.localeCompare(b.name));
      team.averageTalkingTimeSeconds = team.employeeCount ? team.totalTalkingTimeSeconds / team.employeeCount : 0;
    }
    leader.teams.sort((a, b) => a.name.localeCompare(b.name));
    leader.averageTalkingTimeSeconds = leader.employeeCount ? leader.totalTalkingTimeSeconds / leader.employeeCount : 0;
  }
  return { ok: true, month, leaders: [...leaders.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

async function sendTeamLeaderEmail(access, to, subject, heading, content) {
  const email = String(to || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("This Team Leader does not have a valid email address.");
  const response = await fetch("https://masar-awfar-service.vercel.app/api/send-email", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      userId: String(access.user._id),
      sessionId: access.sessionId,
      purpose: "team-leader",
      mail: {
        to: email,
        subject,
        text: `${heading}\n\n${content.text}`,
        html: `<html lang="en"><body style="font-family:Arial,sans-serif;color:#24392d"><h1>${escapeHtml(heading)}</h1>${content.html}</body></html>`,
      },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) throw new Error(result?.message || "The central email service could not send this email.");
}

async function notifyTeamLeaderUpdate(database, access, title, message, metadata = {}) {
  try {
    const users = await database.collection("users").find({
      role: { $in: ["Admin", "Manager", "Team Leader"] },
      isActive: { $ne: false },
      isLocked: { $ne: true },
    }, { projection: { _id: 1 } }).toArray();
    const recipientIds = users.map((user) => String(user._id));
    if (!recipientIds.length) return;
    await database.collection("notifications").insertOne({
      type: "team_leader_update",
      title,
      message,
      senderId: access.user._id,
      page: "Team Leader",
      metadata,
      recipientIds,
      readBy: [],
      deletedBy: [],
      createdAt: new Date(),
    });
  } catch (error) {
    console.error("Could not create Team Leader notification:", error?.name || "NotificationError");
  }
}

async function handleTeamLeaderAction(database, access, action, input = {}) {
  if (!["Admin", "Manager"].includes(access.user.role)) {
    return { ok: false, message: "Only active Admin and Manager accounts can access Team Leader management." };
  }
  if (action === "team-leader:summary") return buildTeamLeaderSummary(database, input.month);
  if (action === "team-leader:coaching-list" || action === "team-leader:action-plans-list") {
    const leader = await resolveTeamLeaderRecipient(database, input.leaderKey);
    if (!leader) return { ok: false, message: "Choose an active Team Leader with a valid account or team contact." };
    const collectionName = action.endsWith("coaching-list") ? "teamLeaderCoaching" : "teamLeaderActionPlans";
    const field = collectionName === "teamLeaderCoaching" ? "reports" : "plans";
    const records = await database.collection(collectionName).find({ leaderKey: leader.key })
      .sort({ createdAt: -1 }).limit(100).toArray();
    return { ok: true, [field]: records.map(serializeTeamLeaderRecord) };
  }
  if (action === "team-leader:coaching-save" || action === "team-leader:action-plan-save") {
    const isCoaching = action.endsWith("coaching-save");
    const first = String(isCoaching ? input.coaching : input.title || "").trim();
    const second = String(isCoaching ? input.nextSteps || "" : input.plan || "").trim();
    const comment = String(input.comment || "").trim();
    if (isCoaching ? (first.length < 5 || first.length > 5000) : (first.length < 4 || first.length > 160)) {
      return { ok: false, message: isCoaching ? "Enter coaching details between 5 and 5,000 characters." : "Enter an action plan title between 4 and 160 characters." };
    }
    if (isCoaching ? second.length > 3000 : (second.length < 5 || second.length > 5000)) {
      return { ok: false, message: isCoaching ? "Next steps must be 3,000 characters or fewer." : "Enter action plan details between 5 and 5,000 characters." };
    }
    if (comment.length < 3 || comment.length > 2000) return { ok: false, message: "A comment is required (3 to 2,000 characters) for every Team Leader email." };
    const leader = await resolveTeamLeaderRecipient(database, input.leaderKey);
    if (!leader) return { ok: false, message: "Choose an active Team Leader." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leader.email)) return { ok: false, message: "This Team Leader does not have a valid email address." };
    const now = new Date();
    const record = {
      leaderKey: leader.key,
      leaderName: leader.name,
      leaderEmail: leader.email,
      ...(isCoaching ? { coaching: first, nextSteps: second } : { title: first, plan: second }),
      comment,
      authorId: access.user._id,
      authorName: String(access.user.name || access.user.username || "Manager"),
      createdAt: now,
    };
    const collectionName = isCoaching ? "teamLeaderCoaching" : "teamLeaderActionPlans";
    const inserted = await database.collection(collectionName).insertOne(record);
    const heading = isCoaching ? "Team Leader Coaching" : "Team Leader Action Plan";
    const subject = isCoaching ? `Coaching conversation with ${leader.name}` : `Action plan: ${first}`;
    const text = isCoaching
      ? `Coaching discussion:\n${first}\n\nAgreed next steps:\n${second || "None provided"}\n\nComment:\n${comment}`
      : `Plan objective: ${first}\n\nAction plan:\n${second}\n\nComment:\n${comment}`;
    const html = isCoaching
      ? `<p><strong>Coaching discussion</strong></p><p style="white-space:pre-wrap">${escapeHtml(first)}</p><p><strong>Agreed next steps</strong></p><p style="white-space:pre-wrap">${escapeHtml(second || "None provided")}</p><p><strong>Comment</strong></p><p style="white-space:pre-wrap">${escapeHtml(comment)}</p>`
      : `<p><strong>Plan objective</strong></p><p>${escapeHtml(first)}</p><p><strong>Action plan</strong></p><p style="white-space:pre-wrap">${escapeHtml(second)}</p><p><strong>Comment</strong></p><p style="white-space:pre-wrap">${escapeHtml(comment)}</p>`;
    let emailSent = false;
    let emailMessage;
    try {
      await sendTeamLeaderEmail(access, leader.email, subject, heading, { text, html });
      emailSent = true;
      emailMessage = `${heading} was saved and emailed to the Team Leader.`;
    } catch (error) {
      emailMessage = `${heading} was saved, but the email could not be sent: ${error.message}`;
      console.error("Could not email Team Leader update:", error?.name || "EmailError");
    }
    await notifyTeamLeaderUpdate(
      database,
      access,
      isCoaching ? "Team Leader coaching recorded" : "Team Leader action plan created",
      isCoaching ? `A coaching conversation was recorded for ${leader.name}.` : `${first} was created for ${leader.name}.`,
      { leaderName: leader.name, emailSent, ...(isCoaching ? {} : { title: first }) },
    );
    const serialized = serializeTeamLeaderRecord({ ...record, _id: inserted.insertedId });
    return { ok: true, [isCoaching ? "report" : "actionPlan"]: serialized, emailSent, message: emailMessage };
  }
  if (action === "team-leader:send-metrics") {
    const comment = String(input.comment || "").trim();
    const zone = String(input.zone || "all").trim().toLowerCase();
    if (comment.length < 3 || comment.length > 2000) return { ok: false, message: "A comment is required (3 to 2,000 characters) for every Team Leader email." };
    if (!["all", "red", "yellow", "green"].includes(zone)) return { ok: false, message: "Choose a valid sales zone for the performance report." };
    const summary = await buildTeamLeaderSummary(database, input.month);
    if (!summary.ok) return summary;
    const leader = summary.leaders.find((item) => item.key === String(input.leaderKey || ""));
    if (!leader) return { ok: false, message: "The selected Team Leader is no longer available. Refresh and try again." };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leader.email)) return { ok: false, message: "This Team Leader does not have a valid email address." };
    const teams = leader.teams.map((team) => {
      const employees = zone === "all" ? team.employees : team.employees.filter((employee) => employee.salesZone === zone);
      if (zone !== "all" && !employees.length) return null;
      const sales = employees.reduce((total, employee) => total + employee.sales, 0);
      const talking = employees.reduce((total, employee) => total + employee.talkingTimeSeconds, 0);
      return { ...team, employees, employeeCount: employees.length, totalSales: sales, totalTalkingTimeSeconds: talking };
    }).filter(Boolean);
    const employees = teams.flatMap((team) => team.employees);
    if (!employees.length) return { ok: false, message: `There are no employees in the ${zone} zone for this reporting month.` };
    const zoneLabel = zone === "all" ? "All zones" : `${zone[0].toUpperCase()}${zone.slice(1)} zone`;
    const rows = employees.map((employee) => `<tr><td>${escapeHtml(employee.name)}</td><td>${employee.sales}</td><td>${escapeHtml(employee.salesZone)}</td><td>${Math.round(employee.talkingTimeSeconds / 60)} min</td></tr>`).join("");
    const content = {
      text: `Reporting month: ${summary.month}\nSales zone: ${zoneLabel}\nTeams: ${teams.length}\nEmployees: ${employees.length}\nTotal sales: ${employees.reduce((sum, employee) => sum + employee.sales, 0)}\n\n${employees.map((employee) => `${employee.name}: ${employee.sales} sales, ${employee.salesZone}, ${Math.round(employee.talkingTimeSeconds / 60)} min talking time`).join("\n")}\n\nComment: ${comment}`,
      html: `<p>Monthly performance overview for ${escapeHtml(leader.name)}. Reporting month: <strong>${summary.month}</strong>. Filter: <strong>${zoneLabel}</strong>.</p><table border="1" cellpadding="6" cellspacing="0"><thead><tr><th>Employee</th><th>Sales</th><th>Zone</th><th>Talking time</th></tr></thead><tbody>${rows}</tbody></table><p><strong>Comment</strong><br>${escapeHtml(comment)}</p>`,
    };
    try {
      await sendTeamLeaderEmail(access, leader.email, `Performance report | ${zoneLabel} | ${summary.month}`, "Team Leader Performance Report", content);
      return { ok: true, emailSent: true, message: `Performance report for ${zoneLabel.toLowerCase()} was emailed to the Team Leader.` };
    } catch (error) {
      return { ok: false, emailSent: false, message: `Performance report could not be emailed: ${error.message}` };
    }
  }
  return null;
}

async function getResponseTimeSummary(access, input = {}) {
  const { user, permissions } = access;
  if (user.role !== "Admin" && !permissions.pages?.includes("Response Time")) {
    return { ok: false, message: "Your account does not have permission to view Response Time." };
  }
  const mode = String(input.mode || "month");
  const url = new URL("/api/response-time", "https://desktop-bglqjuk.tail014070.ts.net");
  const isValidDate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  if (mode === "date") {
    const date = String(input.date || "").trim();
    if (!isValidDate(date)) return { ok: false, message: "Choose a valid report date." };
    url.searchParams.set("date", date);
  } else if (mode === "range") {
    const from = String(input.from || "").trim();
    const to = String(input.to || "").trim();
    if (!isValidDate(from) || !isValidDate(to) || from > to) {
      return { ok: false, message: "Choose a valid report date range. The start date must be on or before the end date." };
    }
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
  } else if (mode === "month") {
    const month = String(input.month || currentMonthValue()).trim();
    if (!validMonth(month)) return { ok: false, message: "Choose a valid report month." };
    url.searchParams.set("month", month);
  } else {
    return { ok: false, message: "Choose a valid Response Time report period." };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      console.error("Response Time API returned HTTP", response.status, "for", mode);
      return { ok: false, message: "Response Time data could not be loaded from the server." };
    }
    const payload = await response.json();
    if (!payload || typeof payload !== "object" || !payload.report) {
      return { ok: false, message: "The server returned an invalid Response Time report." };
    }
    return {
      ok: true,
      report: payload.report,
      month: payload.month || null,
      date: payload.date || null,
      from: payload.from || null,
      to: payload.to || null,
      generatedAt: payload.generatedAt || null,
    };
  } catch (error) {
    if (error?.name === "AbortError") return { ok: false, message: "Response Time data took too long to load." };
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function handleWorkspaceSettingsAction(database, access, action, input = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin can manage workspace access." };
  }
  if (action === "settings:maintenance-get") {
    const state = await database.collection("workspaceSettings").findOne(
      { _id: "workspace" },
      { projection: { maintenanceEnabled: 1, maintenanceReason: 1, updatedAt: 1 } },
    );
    return {
      ok: true,
      enabled: Boolean(state?.maintenanceEnabled),
      reason: String(state?.maintenanceReason || ""),
      updatedAt: state?.updatedAt || null,
    };
  }
  if (action === "settings:maintenance-set") {
    const enabled = input.enabled === true;
    const reason = String(input.reason || "").trim();
    if (enabled && !reason) return { ok: false, message: "Enter a reason before pausing workspace access." };
    if (reason.length > 300) return { ok: false, message: "The maintenance reason must be 300 characters or fewer." };
    const now = new Date();
    const update = {
      $set: { maintenanceEnabled: enabled, updatedAt: now, updatedBy: String(access.user._id) },
      $setOnInsert: { createdAt: now },
    };
    if (enabled) update.$set.maintenanceReason = reason;
    else update.$unset = { maintenanceReason: "" };
    await database.collection("workspaceSettings").updateOne({ _id: "workspace" }, update, { upsert: true });
    if (enabled) {
      await database.collection("users").updateMany(
        { role: { $ne: "Admin" } },
        { $set: { onlineUntil: new Date(0) } },
      );
    }
    return { ok: true, enabled, reason: enabled ? reason : "" };
  }
  return null;
}

async function handleQualityDailyReportSettings(database, access, action, input = {}, options = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only Admin accounts can manage Daily Quality report recipients." };
  }
  const settings = database.collection("workspaceSettings");
  if (action === "settings:quality-daily-report-recipients-get") {
    const workspace = await settings.findOne(
      { _id: "workspace" },
      { projection: { qualityDailyTaskReportRecipients: 1 } },
    );
    return {
      ok: true,
      recipients: Array.isArray(workspace?.qualityDailyTaskReportRecipients)
        ? workspace.qualityDailyTaskReportRecipients
        : [],
    };
  }
  if (action === "settings:quality-daily-report-send") {
    const date = String(input.date || "");
    const requestId = String(input.requestId || "");
    if (!isValidDateKey(date)) return { ok: false, message: "Choose a valid report date." };
    if (date > localDateKey(new Date(), "Africa/Cairo")) {
        return { ok: false, message: "The report date cannot be in the future." };
    }
    if (!/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(requestId)) {
        return { ok: false, message: "The report send request is invalid. Try again." };
    }
    const createReportTask = options.createReportTask
        || require("./quality-daily-report.js").helpers.createQualityDailyReportTask;
    const runReport = createReportTask({ getDatabase: async () => database });
    const result = await runReport({ date, runId: `manual:${date}:${requestId}` });
    if (result.status !== 200 || result.body?.ok !== true) {
        return { ok: false, message: result.body?.message || "The Daily Quality report could not be sent." };
    }
    return result.body;
  }
  if (action !== "settings:quality-daily-report-recipients-save") return null;
  const normalized = normalizeQualityDailyReportRecipients(input.recipients);
  if (!normalized.ok) return { ok: false, message: normalized.message };
  const now = new Date();
  await settings.updateOne(
    { _id: "workspace" },
    {
      $set: {
        qualityDailyTaskReportRecipients: normalized.recipients,
        updatedAt: now,
        updatedBy: String(access.user._id),
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  return { ok: true, recipients: normalized.recipients };
}

function redactDatabaseBrowserValue(value, key = "") {
  if (/password|token|secret|credential|api.?key|authorization|private.?key|refresh.?token|aiSupportKeys|connection.?string|mongo.?uri/i.test(key)) {
    return "[REDACTED]";
  }
  if (value instanceof Date) return value;
  if (value instanceof ObjectId || value?._bsontype === "ObjectId") return value.toString();
  if (Array.isArray(value)) return value.map((item) => redactDatabaseBrowserValue(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [
      childKey,
      redactDatabaseBrowserValue(childValue, childKey),
    ]));
  }
  return value;
}

async function handleDatabaseBrowserAction(database, access, action, input = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin can view database records." };
  }
  if (action === "settings:database-browser-collections") {
    return { ok: true, collections: DATABASE_BROWSE_COLLECTIONS };
  }
  if (action !== "settings:database-browser-read") return null;
  const collectionName = String(input.collection || "");
  const page = Number(input.page);
  const pageSize = 50;
  if (!DATABASE_BROWSE_COLLECTIONS.includes(collectionName)) {
    return { ok: false, message: "Choose a valid database collection." };
  }
  if (!Number.isSafeInteger(page) || page < 0 || page > 2000) {
    return { ok: false, message: "Choose a valid database page." };
  }
  const documents = await database.collection(collectionName)
    .find({})
    .skip(page * pageSize)
    .limit(pageSize)
    .toArray();
  return {
    ok: true,
    collection: collectionName,
    page,
    pageSize,
    documents: documents.map((document) => redactDatabaseBrowserValue(document)),
    hasMore: page < 2000 && documents.length === pageSize,
  };
}

async function handleDatabaseBackupAction(database, access, action, input = {}) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin can export a database backup." };
  }
  if (action === "settings:database-backup-start") {
    const collectionInfos = await database.listCollections({}, { nameOnly: false }).toArray();
    const collections = [];
    for (const info of collectionInfos) {
      const indexes = info.type === "view"
        ? []
        : await database.collection(info.name).listIndexes().toArray();
      collections.push({
        name: info.name,
        type: info.type,
        metadataBson: BSON.serialize(info).toString("base64"),
        indexesBson: indexes.map((index) => BSON.serialize(index).toString("base64")),
      });
    }
    return {
      ok: true,
      database: database.databaseName,
      createdAt: new Date().toISOString(),
      collections,
    };
  }
  if (action !== "settings:database-backup-page") return null;

  const collectionName = String(input.collection || "");
  const afterIdText = String(input.afterId || "");
  if (!collectionName || collectionName.length > 120 || collectionName.includes("\0")) {
    return { ok: false, message: "Choose a valid database collection." };
  }
  let afterId;
  if (afterIdText) {
    if (afterIdText.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(afterIdText)) {
      return { ok: false, message: "The database backup cursor is invalid. Restart the backup." };
    }
    try {
      const decoded = BSON.deserialize(Buffer.from(afterIdText, "base64"));
      if (!Object.prototype.hasOwnProperty.call(decoded, "_id")) throw new Error("Missing cursor id");
      afterId = decoded._id;
    } catch {
      return { ok: false, message: "The database backup cursor is invalid. Restart the backup." };
    }
  }

  const collectionInfo = await database.listCollections(
    { name: collectionName },
    { nameOnly: false },
  ).next();
  if (!collectionInfo) return { ok: false, message: "A database collection changed during the backup. Restart it." };
  if (collectionInfo.type === "view") {
    return { ok: true, documents: [], afterId: afterIdText, hasMore: false };
  }

  const filter = afterId === undefined ? {} : { $expr: { $gt: ["$_id", afterId] } };
  const cursor = database.collection(collectionName)
    .find(filter)
    .sort({ _id: 1 })
    .batchSize(20);
  const documents = [];
  let serializedBytes = 0;
  let nextAfterId = afterIdText;
  let hasMore = false;
  try {
    for await (const document of cursor) {
      const encoded = BSON.serialize(document).toString("base64");
      const documentBytes = Buffer.byteLength(encoded, "utf8");
      if (documentBytes > DATABASE_BACKUP_MAX_PAGE_BYTES) {
        if (!documents.length) {
          return {
            ok: false,
            message: `A document in "${collectionName}" is too large to export safely. Contact support for a server-side backup.`,
          };
        }
        hasMore = true;
        break;
      }
      if (documents.length >= DATABASE_BACKUP_MAX_PAGE_DOCUMENTS
        || serializedBytes + documentBytes > DATABASE_BACKUP_MAX_PAGE_BYTES) {
        hasMore = true;
        break;
      }
      documents.push(encoded);
      serializedBytes += documentBytes;
      nextAfterId = BSON.serialize({ _id: document._id }).toString("base64");
    }
  } finally {
    await cursor.close();
  }
  if (documents.length === DATABASE_BACKUP_MAX_PAGE_DOCUMENTS) hasMore = true;
  return { ok: true, documents, afterId: nextAfterId, hasMore };
}

async function listAdminAccounts(database, access) {
  if (access.user.role !== "Admin") {
    return { ok: false, message: "Only an active Admin can manage accounts." };
  }
  const [accounts, teams] = await Promise.all([
    database.collection("users").find({}, {
      projection: {
        name: 1, username: 1, email: 1, role: 1, permissions: 1, teamIds: 1,
        teamIdsConfigured: 1, isActive: 1, createdAt: 1, lastSeenAt: 1,
        onlineUntil: 1, appVersion: 1, isLocked: 1, failedLoginAttempts: 1, lockedAt: 1,
      },
    }).sort({ role: 1, name: 1, username: 1 }).toArray(),
    database.collection("teams").find({}, { projection: { teamLeader: 1 } }).toArray(),
  ]);
  const latestSessions = accounts.length
    ? await database.collection("systemMonitoringSessions").aggregate([
      { $addFields: { accountId: { $toString: "$userId" } } },
      { $match: { accountId: { $in: accounts.map((account) => String(account._id)) } } },
      { $sort: { lastSeenAt: -1 } },
      { $group: { _id: "$accountId", appVersion: { $first: "$appVersion" } } },
    ]).toArray()
    : [];
  const appVersionByUserId = new Map(latestSessions.map((session) => [String(session._id), String(session.appVersion || "")]));
  const teamIdsByLeaderEmail = new Map();
  const teamIdsByLeaderName = new Map();
  for (const team of teams) {
    const email = String(team.teamLeader?.email || "").trim().toLowerCase();
    const name = String(team.teamLeader?.name || "").trim().replace(/\s+/g, " ").toLowerCase();
    if (email) teamIdsByLeaderEmail.set(email, [...(teamIdsByLeaderEmail.get(email) || []), String(team._id)]);
    if (name) teamIdsByLeaderName.set(name, [...(teamIdsByLeaderName.get(name) || []), String(team._id)]);
  }
  const now = new Date();
  return {
    ok: true,
    accounts: accounts.map((account) => {
      const storedTeamIds = Array.isArray(account.teamIds) ? account.teamIds.map(String) : [];
      const email = String(account.email || "").trim().toLowerCase();
      const names = [account.name, account.username]
        .map((name) => String(name || "").trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean);
      const matches = teamIdsByLeaderEmail.get(email) || names.flatMap((name) => teamIdsByLeaderName.get(name) || []);
      const legacyTeamIds = account.role === "Team Leader" && account.teamIdsConfigured !== true && !storedTeamIds.length
        ? [...new Set(matches)]
        : [];
      return {
        id: String(account._id),
        name: String(account.name || account.username || account.email || "User"),
        username: String(account.username || ""),
        email: String(account.email || ""),
        role: String(account.role || ""),
        appVersion: String(account.appVersion || appVersionByUserId.get(String(account._id)) || ""),
        permissions: normalizePermissions(account),
        teamIds: storedTeamIds.length ? storedTeamIds : legacyTeamIds,
        isActive: account.isActive !== false,
        online: account.isActive !== false && account.onlineUntil instanceof Date && account.onlineUntil > now,
        lastSeenAt: account.lastSeenAt || null,
        createdAt: account.createdAt || null,
        isLocked: account.isLocked || false,
        failedLoginAttempts: account.failedLoginAttempts || 0,
        lockedAt: account.lockedAt || null,
      };
    }),
  };
}

function normalizeTargetMetric(metric = {}, label, requireName = false) {
  const enabled = metric.enabled !== false;
  const name = requireName ? String(metric.name || "").trim() : undefined;
  const targetValue = metric.target === "" || metric.target == null ? null : Number(metric.target);
  const weightValue = metric.weight === "" || metric.weight == null ? null : Number(metric.weight);
  if (requireName && !name) throw new Error(`Enter a name for ${label}.`);
  if (targetValue !== null && (!Number.isFinite(targetValue) || targetValue < 0)) {
    throw new Error(`${label} target must be a valid non-negative number.`);
  }
  if (weightValue !== null && (!Number.isFinite(weightValue) || weightValue < 0 || weightValue > 100)) {
    throw new Error(`${label} weight must be between 0 and 100%.`);
  }
  if (enabled && (!weightValue || (!requireName && !targetValue))) {
    throw new Error(requireName
      ? `Enter a weight for ${label}, or turn it off.`
      : `Enter a target and weight for ${label}, or turn it off.`);
  }
  return {
    ...(requireName ? { id: String(metric.id || randomUUID()), name } : {}),
    enabled,
    ...(requireName ? {} : { target: targetValue }),
    weight: weightValue,
  };
}

function normalizeTargetKpiGroup(group = {}, label) {
  const evaluatedCalls = normalizeTargetMetric(group.evaluatedCalls, `${label} evaluated calls`);
  const talkingTimeHours = normalizeTargetMetric(group.talkingTimeHours, `${label} talking time`);
  const dailyCalls = normalizeTargetMetric(group.dailyCalls, `${label} daily calls`);
  const custom = (Array.isArray(group.custom) ? group.custom : [])
    .map((metric, index) => normalizeTargetMetric(metric, `${label} additional KPI ${index + 1}`, true));
  const totalWeight = [evaluatedCalls, talkingTimeHours, dailyCalls, ...custom]
    .reduce((sum, metric) => sum + (metric.enabled ? metric.weight || 0 : 0), 0);
  if (totalWeight > 100) throw new Error(`${label} KPI weights total ${totalWeight}%. The total cannot exceed 100%.`);
  return { evaluatedCalls, talkingTimeHours, dailyCalls, custom };
}

function normalizeTargetSalesProfile(profile = {}, label, enabled) {
  const read = (value) => value === "" || value == null ? null : Number(value);
  const ranges = {
    red: { from: read(profile.red?.from), to: read(profile.red?.to) },
    yellow: { from: read(profile.yellow?.from), to: read(profile.yellow?.to) },
    green: { from: read(profile.green?.from) },
  };
  for (const [zone, values] of Object.entries(ranges)) {
    for (const [bound, value] of Object.entries(values)) {
      if (value !== null && (!Number.isFinite(value) || value < 0)) {
        throw new Error(`${label} ${zone} zone ${bound} must be a valid non-negative number.`);
      }
    }
  }
  if (enabled) {
    const { red, yellow, green } = ranges;
    if (red.from === null || red.to === null || yellow.from === null || yellow.to === null || green.from === null) {
      throw new Error(`Complete all Red, Yellow, and Green sales ranges for ${label}.`);
    }
    if (red.from > red.to || yellow.from > yellow.to || red.to >= yellow.from || yellow.to >= green.from) {
      throw new Error(`${label} sales zones must be ordered Red, Yellow, then Green without overlap.`);
    }
  }
  return {
    ...ranges,
    greenZoneOverride: Boolean(profile.greenZoneOverride),
    redZoneOverride: Boolean(profile.redZoneOverride),
  };
}

async function getTargetSettingsAccess(database, access) {
  const user = access.user;
  const canManageTargets = user.role === "Admin" || access.permissions.canManageTargets === true;
  const canManageTeamKpiTargets = user.role === "Admin" || access.permissions.canManageTeamKpiTargets === true;
  if (!canManageTargets && !canManageTeamKpiTargets) {
    return { ok: false, message: "Your account does not have permission to access target settings." };
  }
  if (user.role === "Team Leader") {
    return {
      ok: true,
      canManageTargets,
      canManageTeamKpiTargets,
      allowedTeamIds: objectIds(user.teamIds),
    };
  }
  if (user.role === "Quality") {
    const assigned = await database.collection("teams")
      .find({ qualityOwnerId: String(user._id) }, { projection: { _id: 1 } })
      .toArray();
    return {
      ok: true,
      canManageTargets,
      canManageTeamKpiTargets,
      allowedTeamIds: assigned.map((team) => team._id),
    };
  }
  return { ok: true, canManageTargets, canManageTeamKpiTargets, allowedTeamIds: null };
}

async function handleTargetsAction(database, access, action, input = {}) {
  const settingsAccess = await getTargetSettingsAccess(database, access);
  if (!settingsAccess.ok) return settingsAccess;
  const { allowedTeamIds, canManageTargets, canManageTeamKpiTargets } = settingsAccess;
  if (action === "settings:targets-list") {
    const teamQuery = allowedTeamIds ? { _id: { $in: allowedTeamIds } } : {};
    const employeeMatch = allowedTeamIds ? { teamId: { $in: allowedTeamIds } } : {};
    const teamProjection = { teamName: 1 };
    if (canManageTargets) teamProjection.chatEvaluationTarget = 1;
    if (canManageTeamKpiTargets) teamProjection.kpis = 1;
    if (canManageTargets) teamProjection.performance = 1;
    const [teams, employees] = await Promise.all([
      database.collection("teams").find(teamQuery, { projection: teamProjection }).sort({ teamName: 1 }).toArray(),
      canManageTargets
        ? database.collection("employees").aggregate([
          { $match: employeeMatch },
          { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
          { $unwind: { path: "$team", preserveNullAndEmptyArrays: true } },
          { $sort: { "team.teamName": 1, fullNameLower: 1, fullName: 1 } },
          { $project: {
            fullName: 1, employeeType: 1, employmentStatus: 1, teamId: 1,
            performanceTargets: 1, performanceTargetsByMonth: 1, "team.teamName": 1,
          } },
        ]).toArray()
        : Promise.resolve([]),
    ]);
    return {
      ok: true,
      teams: teams.map((team) => ({
        id: String(team._id),
        teamName: team.teamName,
        kpis: team.kpis || {},
        chatEvaluationTarget: Number(team.chatEvaluationTarget) || 0,
        performance: canManageTargets ? team.performance || {} : {},
      })),
      employees: canManageTargets ? employees.map((employee) => ({
        id: String(employee._id),
        fullName: employee.fullName,
        employeeType: employee.employeeType,
        employmentStatus: employee.employmentStatus || "Active",
        teamId: employee.teamId?.toString?.() || "",
        teamName: employee.team?.teamName || "Unassigned",
        performanceTargets: employee.performanceTargets || {},
        performanceTargetsByMonth: employee.performanceTargetsByMonth || {},
      })) : [],
    };
  }

  if (action !== "settings:targets-save") return null;
  const id = String(input.id || "");
  if (!ObjectId.isValid(id)) return { ok: false, message: "Choose a valid team or employee." };
  const objectId = new ObjectId(id);
  const now = new Date();
  if (input.scope === "team") {
    if (allowedTeamIds && !allowedTeamIds.some((teamId) => teamId.equals(objectId))) {
      return { ok: false, message: "You can only manage targets for teams assigned to you." };
    }
    if (!canManageTargets) {
      try {
        const kpis = {
          agent: normalizeTargetKpiGroup(input.targets?.kpis?.agent, "Agent"),
          senior: normalizeTargetKpiGroup(input.targets?.kpis?.senior, "Senior"),
        };
        const result = await database.collection("teams").updateOne(
          { _id: objectId },
          { $set: { "kpis.agent": kpis.agent, "kpis.senior": kpis.senior, updatedAt: now } },
        );
        return result.matchedCount
          ? { ok: true, team: { id, kpis } }
          : { ok: false, message: "This team no longer exists. Refresh target settings and try again." };
      } catch (error) {
        return { ok: false, message: error.message };
      }
    }
    const existing = canManageTeamKpiTargets
      ? null
      : await database.collection("teams").findOne({ _id: objectId }, { projection: { kpis: 1 } });
    if (!canManageTeamKpiTargets && !existing) {
      return { ok: false, message: "This team no longer exists. Refresh target settings and try again." };
    }
    try {
      const source = input.targets || {};
      const kpis = canManageTeamKpiTargets
        ? {
          agent: normalizeTargetKpiGroup(source.kpis?.agent, "Agent"),
          senior: normalizeTargetKpiGroup(source.kpis?.senior, "Senior"),
        }
        : existing.kpis || {};
      const performanceEnabled = Boolean(source.performance?.enabled);
      const performance = {
        enabled: performanceEnabled,
        agent: normalizeTargetSalesProfile(source.performance?.agent, "Agent", performanceEnabled),
        senior: normalizeTargetSalesProfile(source.performance?.senior, "Senior", performanceEnabled),
      };
      let chatEvaluationTarget;
      const saveChatEvaluationTarget = canManageTargets && Object.hasOwn(source, "chatEvaluationTarget");
      if (saveChatEvaluationTarget) {
        chatEvaluationTarget = Number(source.chatEvaluationTarget);
        if (!Number.isSafeInteger(chatEvaluationTarget) || chatEvaluationTarget < 0) {
          return { ok: false, message: "Monthly chat evaluation target must be a whole non-negative number." };
        }
      }
      const result = await database.collection("teams").updateOne(
        { _id: objectId },
        { $set: { kpis, performance, ...(saveChatEvaluationTarget ? { chatEvaluationTarget } : {}), updatedAt: now } },
      );
      return result.matchedCount
        ? { ok: true, team: { id, kpis, performance, ...(saveChatEvaluationTarget ? { chatEvaluationTarget } : {}) } }
        : { ok: false, message: "This team no longer exists. Refresh target settings and try again." };
    } catch (error) {
      return { ok: false, message: error.message };
    }
  }
  if (input.scope === "employee") {
    if (!canManageTargets) return { ok: false, message: "Your account does not have permission to manage employee targets." };
    const month = validMonth(input.month);
    if (!month) return { ok: false, message: "Choose a valid evaluation month." };
    const employeeFilter = { _id: objectId };
    if (allowedTeamIds) employeeFilter.teamId = { $in: allowedTeamIds };
    const targets = normalizeEmployeeTargets(input.targets || {});
    if (targets.error) return { ok: false, message: targets.error };
    const result = await database.collection("employees").updateOne(
      employeeFilter,
      { $set: { [`performanceTargetsByMonth.${month}`]: targets, updatedAt: now } },
    );
    if (!result.matchedCount) return { ok: false, message: "This employee no longer exists. Refresh target settings and try again." };
    const saved = await database.collection("employees").findOne(employeeFilter, {
      projection: { performanceTargetsByMonth: 1 },
    });
    if (!saved?.performanceTargetsByMonth?.[month]) {
      return { ok: false, message: "Employee target settings could not be verified after saving. Please retry." };
    }
    return { ok: true, performanceTargetsByMonth: saved.performanceTargetsByMonth };
  }
  return { ok: false, message: "Choose whether to update a team or employee target." };
}

async function handleNotificationAction(database, access, action, input = {}) {
  const userId = String(access.user._id);
  const notifications = database.collection("notifications");
  if (action === "notifications:list") {
    const records = await notifications.find({
      recipientIds: userId,
      deletedBy: { $ne: userId },
    }).sort({ createdAt: -1 }).limit(100).toArray();
    return {
      ok: true,
      unreadCount: records.filter((record) => !record.readBy?.includes(userId)).length,
      notifications: records.map((record) => serializeNotification(record, userId)),
    };
  }
  if (action === "notifications:mark-read") {
    const notificationId = String(input.notificationId || "");
    const filter = ObjectId.isValid(notificationId)
      ? { _id: new ObjectId(notificationId), recipientIds: userId }
      : { recipientIds: userId, readBy: { $ne: userId }, deletedBy: { $ne: userId } };
    await notifications.updateMany(filter, { $addToSet: { readBy: userId } });
    return { ok: true };
  }
  if (action === "notifications:delete") {
    const notificationId = String(input.notificationId || "");
    if (!ObjectId.isValid(notificationId)) return { ok: false, message: "Invalid notification." };
    await notifications.updateOne(
      { _id: new ObjectId(notificationId), recipientIds: userId },
      { $addToSet: { deletedBy: userId } },
    );
    return { ok: true };
  }
  if (action === "notifications:delete-all") {
    await notifications.updateMany(
      { recipientIds: userId, deletedBy: { $ne: userId } },
      { $addToSet: { deletedBy: userId } },
    );
    return { ok: true };
  }
  if (action === "notifications:test") {
    const now = new Date();
    const document = {
      type: "system_test",
      title: "Notification test",
      message: "The live notification system is working.",
      senderId: null,
      page: "Dashboard",
      recipientIds: [userId],
      readBy: [],
      deletedBy: [],
      createdAt: now,
      metadata: {},
    };
    const result = await notifications.insertOne(document);
    return {
      ok: true,
      recipientCount: 1,
      notification: { id: String(result.insertedId), ...document },
    };
  }
  return null;
}

async function recordTransferActivity(database, access, message, transfer) {
  const event = {
    id: randomUUID(),
    category: "activity",
    severity: "info",
    message,
    timestamp: new Date(),
    userId: String(access.user._id),
    userName: String(access.user.name || access.user.username || access.user.email || "User").slice(0, 120),
    userRole: String(access.user.role || "").slice(0, 40),
    sessionId: String(access.sessionId || ""),
    deviceId: String(access.session?.deviceId || ""),
    deviceName: String(access.session?.deviceName || ""),
    details: {
      entity: "transfer",
      transferKind: String(transfer.kind || ""),
      ...(transfer.teamName ? { teamName: String(transfer.teamName).slice(0, 120) } : {}),
    },
  };
  await database.collection("systemMonitoringEvents").updateOne(
    { id: event.id },
    { $setOnInsert: event },
    { upsert: true },
  );
}

async function applyQualityTransfer(database, transfer) {
  const teams = database.collection("teams");
  const qualityOwner = await database.collection("users").findOne({
    _id: new ObjectId(transfer.toQualityId),
    role: "Quality",
    isActive: { $ne: false },
  });
  if (!qualityOwner) throw new Error("The receiving Quality account is no longer active.");

  if (transfer.kind === "team") {
    const team = await teams.findOne({ _id: new ObjectId(transfer.sourceTeamId) });
    if (!team || String(team.qualityOwnerId || "") !== transfer.fromQualityId) {
      throw new Error("This team assignment has changed. Refresh and create a new request.");
    }
    const result = await teams.updateOne(
      { _id: team._id, qualityOwnerId: team.qualityOwnerId || null },
      {
        $set: {
          qualityOwnerId: transfer.toQualityId,
          qualityOwnerName: String(qualityOwner.name || qualityOwner.username || qualityOwner.email || "Quality"),
          qualityOwnerEmail: String(qualityOwner.email || ""),
          updatedAt: new Date(),
        },
      },
    );
    if (!result.modifiedCount) throw new Error("This team assignment has changed. Refresh and try again.");
    return;
  }

  const targetTeam = await teams.findOne({
    _id: new ObjectId(transfer.targetTeamId),
    qualityOwnerId: transfer.toQualityId,
  }, { projection: { _id: 1 } });
  if (!targetTeam) throw new Error("Choose a team assigned to the receiving Quality account.");
  const employeeUpdate = await database.collection("employees").updateOne({
    _id: new ObjectId(transfer.employeeId),
    teamId: new ObjectId(transfer.sourceTeamId),
    employmentStatus: { $ne: "Resigned" },
  }, { $set: { teamId: targetTeam._id, updatedAt: new Date() } });
  if (!employeeUpdate.modifiedCount) throw new Error("This employee's team has changed or the employee is no longer active.");
}

async function handleTransferAction(database, access, action, input = {}) {
  if (!["Admin", "Quality"].includes(access.user.role)) {
    return { ok: false, message: "Only Admin and Quality accounts can manage transfers." };
  }
  const teams = database.collection("teams");
  const users = database.collection("users");
  const transfers = database.collection("transfers");

  if (action === "settings:transfer-options") {
    const teamFilter = access.user.role === "Quality"
      ? { qualityOwnerId: String(access.user._id) }
      : {};
    const [ownedTeams, qualityAccounts] = await Promise.all([
      teams.find(teamFilter, { projection: { teamName: 1, qualityOwnerId: 1 } }).sort({ teamName: 1 }).toArray(),
      users.find({ role: "Quality", isActive: { $ne: false } }, {
        projection: { name: 1, username: 1, email: 1 },
      }).sort({ name: 1 }).toArray(),
    ]);
    const qualityOwnerIds = qualityAccounts.flatMap((account) => [String(account._id), account._id]);
    const receivingTeams = qualityOwnerIds.length
      ? await teams.find({ qualityOwnerId: { $in: qualityOwnerIds } }, {
        projection: { teamName: 1, qualityOwnerId: 1 },
      }).sort({ teamName: 1 }).toArray()
      : [];
    const teamValues = ownedTeams.flatMap((team) => [team._id, String(team._id)]);
    const employees = teamValues.length
      ? await database.collection("employees").find({
        teamId: { $in: teamValues },
        employmentStatus: { $ne: "Resigned" },
      }, { projection: { fullName: 1, teamId: 1, employeeType: 1 } }).sort({ fullName: 1 }).toArray()
      : [];
    return {
      ok: true,
      teams: ownedTeams.map((team) => ({
        id: String(team._id),
        name: team.teamName,
        qualityOwnerId: String(team.qualityOwnerId || ""),
      })),
      receivingTeams: receivingTeams.map((team) => ({
        id: String(team._id),
        name: team.teamName,
        qualityOwnerId: String(team.qualityOwnerId || ""),
      })),
      employees: employees.map((employee) => ({
        id: String(employee._id),
        name: employee.fullName,
        teamId: String(employee.teamId || ""),
        employeeType: employee.employeeType || "Agent",
      })),
      qualityAccounts: qualityAccounts.map((account) => ({
        id: String(account._id),
        name: String(account.name || account.username || account.email || "Quality"),
        email: String(account.email || ""),
      })),
    };
  }

  if (action === "settings:transfers-list") {
    const query = access.user.role === "Admin"
      ? {}
      : { $or: [{ fromQualityId: String(access.user._id) }, { toQualityId: String(access.user._id) }] };
    const requests = await transfers.find(query).sort({ createdAt: -1 }).limit(100).toArray();
    const [allTeams, allEmployees, allUsers] = await Promise.all([
      teams.find({}, { projection: { teamName: 1 } }).toArray(),
      database.collection("employees").find({}, { projection: { fullName: 1 } }).toArray(),
      users.find({}, { projection: { name: 1, username: 1, email: 1 } }).toArray(),
    ]);
    const teamNames = new Map(allTeams.map((team) => [String(team._id), team.teamName]));
    const employeeNames = new Map(allEmployees.map((employee) => [String(employee._id), employee.fullName]));
    const userNames = new Map(allUsers.map((user) => [
      String(user._id),
      String(user.name || user.username || user.email || "Quality"),
    ]));
    return {
      ok: true,
      requests: requests.map((request) => ({
        id: String(request._id),
        kind: request.kind,
        status: request.status,
        sourceTeamId: request.sourceTeamId,
        sourceTeamName: teamNames.get(String(request.sourceTeamId)) || "Team",
        targetTeamId: request.targetTeamId || "",
        targetTeamName: teamNames.get(String(request.targetTeamId)) || "",
        employeeId: request.employeeId || "",
        employeeName: employeeNames.get(String(request.employeeId)) || "Employee",
        fromQualityId: request.fromQualityId,
        fromQualityName: userNames.get(String(request.fromQualityId)) || "Quality",
        toQualityId: request.toQualityId,
        toQualityName: userNames.get(String(request.toQualityId)) || "Quality",
        submittedBy: request.submittedBy,
        statusNote: request.statusNote || "",
        createdAt: request.createdAt || null,
      })),
    };
  }

  if (action === "settings:transfer-create") {
    const kind = String(input.kind || "");
    const sourceTeamId = String(input.sourceTeamId || "");
    const toQualityId = String(input.toQualityId || "");
    if (!["team", "employee"].includes(kind)
      || !ObjectId.isValid(sourceTeamId)
      || !ObjectId.isValid(toQualityId)) {
      return { ok: false, message: "Choose a valid source and receiving Quality account." };
    }
    const sourceTeam = await teams.findOne({ _id: new ObjectId(sourceTeamId) });
    const receiver = await users.findOne({
      _id: new ObjectId(toQualityId),
      role: "Quality",
      isActive: { $ne: false },
    });
    if (!sourceTeam || !receiver) {
      return { ok: false, message: "The selected team or receiving Quality account is no longer available." };
    }
    const fromQualityId = String(sourceTeam.qualityOwnerId || "");
    if (access.user.role === "Quality" && fromQualityId !== String(access.user._id)) {
      return { ok: false, message: "You can only transfer a team or employee assigned to your account." };
    }
    if (fromQualityId === toQualityId) return { ok: false, message: "Choose a different receiving Quality account." };
    const now = new Date();
    const transfer = {
      kind,
      sourceTeamId,
      fromQualityId,
      toQualityId,
      submittedBy: String(access.user._id),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    if (kind === "employee") {
      const employeeId = String(input.employeeId || "");
      const targetTeamId = String(input.targetTeamId || "");
      if (!ObjectId.isValid(employeeId) || !ObjectId.isValid(targetTeamId)) {
        return { ok: false, message: "Choose an active employee and a receiving team." };
      }
      const [employee, targetTeam] = await Promise.all([
        database.collection("employees").findOne({
          _id: new ObjectId(employeeId),
          teamId: sourceTeam._id,
          employmentStatus: { $ne: "Resigned" },
        }, { projection: { _id: 1 } }),
        teams.findOne({
          _id: new ObjectId(targetTeamId),
          qualityOwnerId: toQualityId,
        }, { projection: { _id: 1 } }),
      ]);
      if (!employee || !targetTeam) {
        return { ok: false, message: "Choose an employee in the selected source team and a team owned by the receiving Quality account." };
      }
      transfer.employeeId = employeeId;
      transfer.targetTeamId = targetTeamId;
    }

    if (access.user.role === "Admin") {
      await applyQualityTransfer(database, transfer);
      await transfers.insertOne({
        ...transfer,
        status: "approved",
        resolvedBy: String(access.user._id),
        statusNote: "Transferred by Admin",
        updatedAt: new Date(),
      });
      await recordTransferActivity(database, access, `Transferred ${kind}`, {
        ...transfer,
        teamName: sourceTeam.teamName,
      });
      return { ok: true, immediate: true };
    }

    const pending = await transfers.findOne({
      kind,
      sourceTeamId,
      toQualityId,
      status: "pending",
      ...(kind === "employee" ? { employeeId: transfer.employeeId, targetTeamId: transfer.targetTeamId } : {}),
    }, { projection: { _id: 1 } });
    if (pending) return { ok: false, message: "A matching transfer request is already waiting for a response." };
    await transfers.insertOne(transfer);
    await recordTransferActivity(database, access, `Requested ${kind} transfer`, {
      ...transfer,
      teamName: sourceTeam.teamName,
    });
    return { ok: true, immediate: false };
  }

  if (action === "settings:transfer-respond") {
    const requestId = String(input.requestId || "");
    if (!ObjectId.isValid(requestId)) return { ok: false, message: "This transfer request is no longer available." };
    const request = await transfers.findOne({ _id: new ObjectId(requestId), status: "pending" });
    if (!request) return { ok: false, message: "This request has already been handled or is no longer available." };
    if (access.user.role !== "Admin" && String(request.toQualityId) !== String(access.user._id)) {
      return { ok: false, message: "Only the receiving Quality account can respond to this request." };
    }
    const claimed = await transfers.updateOne(
      { _id: request._id, status: "pending" },
      { $set: { status: "processing", updatedAt: new Date() } },
    );
    if (!claimed.modifiedCount) return { ok: false, message: "This request has already been handled." };
    const resolvedStatus = input.approve === true ? "approved" : "rejected";
    try {
      if (resolvedStatus === "approved") await applyQualityTransfer(database, request);
      await transfers.updateOne({ _id: request._id, status: "processing" }, {
        $set: {
          status: resolvedStatus,
          statusNote: resolvedStatus === "approved" ? "Approved" : "Declined",
          resolvedBy: String(access.user._id),
          updatedAt: new Date(),
        },
      });
      await recordTransferActivity(database, access, `${resolvedStatus === "approved" ? "Approved" : "Rejected"} transfer request`, request);
      return { ok: true };
    } catch (error) {
      await transfers.updateOne({ _id: request._id, status: "processing" }, {
        $set: { status: "cancelled", statusNote: error.message, updatedAt: new Date() },
      });
      return { ok: false, message: error.message };
    }
  }
  return null;
}

async function importSales(database, access, input = {}) {
  if (access.user.role !== "Admin" && access.permissions.canImportSales !== true) {
    return { ok: false, message: "Your account does not have permission to import sales." };
  }
  const month = validMonth(input.month);
  if (!month) return { ok: false, message: "Choose a valid evaluation month." };
  if (!Array.isArray(input.entries) || input.entries.length > 5000) {
    return { ok: false, message: "The workbook contains too many sales rows." };
  }
  const entriesByCode = new Map();
  let invalid = 0;
  for (const entry of input.entries) {
    const code = String(entry?.code || "").trim().toLocaleLowerCase();
    const sales = entry?.sales === "" || entry?.sales == null ? NaN : Number(entry.sales);
    if (!code || code.length > 120 || !Number.isFinite(sales) || sales < 0) {
      invalid += 1;
      continue;
    }
    if (!entriesByCode.has(code)) entriesByCode.set(code, []);
    entriesByCode.get(code).push(sales);
  }

  const employees = await database.collection("employees").find(
    { employmentStatus: { $ne: "Resigned" } },
    { projection: { _id: 1, teamId: 1, code3cx: 1, awfarCode: 1, code3cxLower: 1, awfarCodeLower: 1 } },
  ).toArray();
  const employeesByCode = new Map();
  for (const employee of employees) {
    for (const code of [employee.code3cxLower || employee.code3cx, employee.awfarCodeLower || employee.awfarCode]) {
      const normalizedCode = String(code || "").trim().toLocaleLowerCase();
      if (!normalizedCode) continue;
      if (!employeesByCode.has(normalizedCode)) employeesByCode.set(normalizedCode, new Map());
      employeesByCode.get(normalizedCode).set(String(employee._id), employee);
    }
  }

  let unmatched = 0;
  let duplicates = 0;
  let ambiguous = 0;
  const updates = [];
  const now = new Date();
  for (const [code, salesRows] of entriesByCode) {
    if (salesRows.length !== 1) {
      duplicates += salesRows.length;
      continue;
    }
    const matches = employeesByCode.get(code);
    if (!matches?.size) {
      unmatched += 1;
      continue;
    }
    if (matches.size !== 1) {
      ambiguous += 1;
      continue;
    }
    const employee = matches.values().next().value;
    updates.push({
      updateOne: {
        filter: { employeeId: employee._id, month },
        update: {
          $set: { employeeId: employee._id, teamId: employee.teamId, month, sales: salesRows[0], updatedAt: now },
          $setOnInsert: { createdAt: now, evaluatedCalls: 0, qualityScore: null },
        },
        upsert: true,
      },
    });
  }
  if (updates.length) {
    const evaluations = database.collection("qualityEvaluations");
    await evaluations.createIndex({ employeeId: 1, month: 1 }, {
      unique: true,
      name: "quality_employee_month_unique",
    });
    await evaluations.bulkWrite(updates, { ordered: false });
  }

  let adhamUpdated = 0;
  let adhamErrors = input.adhamErrors === 1 ? 1 : 0;
  const adhamEntries = Array.isArray(input.adhamEntries) ? input.adhamEntries : [];
  if (adhamEntries.length > 5000) return { ok: false, message: "The Adham worksheet contains too many rows." };
  try {
    if (adhamErrors) throw new Error("The Adham worksheet could not be parsed.");
    const teams = await database.collection("teams").find({
      $or: [
        { "kpis.agent.custom.name": "Safer" },
        { "kpis.agent.customKPIs.name": "Safer" },
        { "kpis.senior.custom.name": "Safer" },
        { "kpis.senior.customKPIs.name": "Safer" },
      ],
    }, { projection: { _id: 1 } }).toArray();
    const saferTeamIds = new Set(teams.map((team) => String(team._id)));
    const employeeUpdates = [];
    for (const entry of adhamEntries) {
      const code = String(entry?.code || "").trim().toLocaleLowerCase();
      const target = Number(entry?.target);
      if (!code || code.length > 120 || !Number.isFinite(target) || target < 0) continue;
      const matches = employeesByCode.get(code);
      if (matches?.size !== 1) continue;
      const employee = matches.values().next().value;
      if (!saferTeamIds.has(String(employee.teamId || ""))) continue;
      const encodedKpiName = encodeURIComponent("Safer").replaceAll(".", "%2E");
      employeeUpdates.push({
        updateOne: {
          filter: { _id: employee._id },
          update: {
            $set: {
              [`customKpiAchievementsByMonth.${month}.${encodedKpiName}`]: target,
              updatedAt: now,
            },
          },
        },
      });
    }
    if (employeeUpdates.length) {
      await database.collection("employees").bulkWrite(employeeUpdates, { ordered: false });
      adhamUpdated = employeeUpdates.length;
    }
  } catch (error) {
    console.error("Could not import Adham KPI data:", error?.name || "SalesImportError");
    adhamErrors = 1;
  }
  return {
    ok: true,
    month,
    totalRows: input.entries.length,
    imported: updates.length,
    unmatched,
    duplicates,
    ambiguous,
    invalid,
    adhamUpdated,
    adhamErrors,
  };
}

function normalizeAfwarAgentCode(value) {
  const code = String(value || "").trim();
  if (code.startsWith("Orient")) {
    const number = Number.parseInt(code.slice(6), 10);
    if (!Number.isFinite(number)) return "";
    return String(number < 100 ? number + 100 : number);
  }
  const number = Number.parseInt(code, 10);
  return Number.isFinite(number) ? String(number) : "";
}

async function importTalkingTime(database, access, input = {}) {
  if (access.user.role !== "Admin" && access.permissions.canImportTalkingTime !== true) {
    return { ok: false, message: "Your account does not have permission to import talking time." };
  }
  const source = String(input.source || "");
  const isThreeCx = source === "3CX";
  if (!isThreeCx && source !== "Awfar") return { ok: false, message: "Choose a supported call system." };
  if (!Array.isArray(input.reports) || input.reports.length > 31) {
    return { ok: false, message: "The call report contains an invalid number of dates." };
  }
  let rowCount = 0;
  for (const report of input.reports) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(report?.date || "")) || !Array.isArray(report.rows)) {
      return { ok: false, message: "The call report contains an invalid date or row list." };
    }
    rowCount += report.rows.length;
    if (rowCount > 50000) return { ok: false, message: "The call report contains too many rows." };
  }
  const employees = await database.collection("employees").find(
    {
      employmentStatus: { $ne: "Resigned" },
      [isThreeCx ? "code3cx" : "awfarCode"]: { $exists: true, $nin: [null, ""] },
    },
    { projection: { _id: 1, teamId: 1, code3cx: 1, awfarCode: 1 } },
  ).toArray();
  const employeeByCode = new Map();
  for (const employee of employees) {
    const rawCode = String(isThreeCx ? employee.code3cx : employee.awfarCode || "").trim();
    if (!rawCode) continue;
    employeeByCode.set(rawCode.toLocaleLowerCase(), employee);
    if (!isThreeCx) {
      const normalizedCode = normalizeAfwarAgentCode(rawCode);
      if (normalizedCode) employeeByCode.set(normalizedCode.toLocaleLowerCase(), employee);
    }
  }
  const callEntries = database.collection("callsTrackingEntries");
  const talkingEntries = database.collection("talkingTimeEntries");
  await Promise.all([
    callEntries.createIndex({ employeeId: 1, date: 1 }, {
      unique: true,
      name: "calls_tracking_employee_date_unique",
    }),
    talkingEntries.createIndex({ employeeId: 1, date: 1 }, {
      unique: true,
      name: "talking_time_employee_date_unique",
    }),
  ]);
  let importedEmployees = 0;
  let unmatched = 0;
  for (const report of input.reports) {
    const totalsByEmployee = new Map();
    for (const row of report.rows) {
      const code = String(row?.code || "").trim().toLocaleLowerCase();
      const employee = employeeByCode.get(code);
      if (!employee) {
        if (code) unmatched += 1;
        continue;
      }
      const calls = Number(row.calls);
      const missedCalls = Number(row.missedCalls);
      const seconds = Number(row.seconds);
      if (!Number.isFinite(calls)
        || !Number.isFinite(missedCalls)
        || !Number.isFinite(seconds)
        || calls < 0
        || missedCalls < 0
        || seconds < 0
        || calls > 1000000
        || missedCalls > 1000000
        || seconds > 1000000000) {
        return { ok: false, message: "The call report contains invalid totals." };
      }
      const employeeKey = String(employee._id);
      if (!totalsByEmployee.has(employeeKey)) {
        totalsByEmployee.set(employeeKey, { employee, calls: 0, missedCalls: 0, seconds: 0 });
      }
      const totals = totalsByEmployee.get(employeeKey);
      totals.calls += calls;
      totals.missedCalls += missedCalls;
      totals.seconds += seconds;
    }
    const month = String(report.date).slice(0, 7);
    await Promise.all([...totalsByEmployee.values()].map(async ({ employee, calls, missedCalls, seconds }) => {
      const now = new Date();
      const operations = [];
      if (calls > 0 || missedCalls > 0) {
        operations.push(callEntries.updateOne(
          { employeeId: employee._id, date: report.date },
          {
            $inc: { calls, missedCalls },
            $set: { employeeId: employee._id, teamId: employee.teamId, date: report.date, month, status: null, updatedAt: now },
            $setOnInsert: { createdAt: now },
          },
          { upsert: true },
        ));
      }
      if (seconds > 0) {
        operations.push(talkingEntries.updateOne(
          { employeeId: employee._id, date: report.date },
          [{
            $set: {
              seconds: { $add: [{ $ifNull: ["$seconds", { $multiply: [{ $ifNull: ["$hours", 0] }, 3600] }] }, seconds] },
              employeeId: employee._id,
              teamId: employee.teamId,
              date: report.date,
              month,
              updatedAt: now,
              createdAt: { $ifNull: ["$createdAt", now] },
            },
          }, { $unset: "hours" }],
          { upsert: true },
        ));
      }
      if (operations.length) {
        await Promise.all(operations);
        importedEmployees += 1;
      }
    }));
  }
  return {
    ok: true,
    processedDays: input.reports.length,
    importedEmployees,
    [isThreeCx ? "unmatchedExtensions" : "unmatchedAgents"]: unmatched,
  };
}

async function handleAction(database, access, action, input = {}) {
  if (action === "database:check") {
    await database.command({ ping: 1 });
    return { ok: true };
  }
  if (action === "teams:list") {
    return listTeams(database, access.user);
  }
  if (action === "teams:minimum-talk-times-save") {
    return saveTeamMinimumTalkTimes(database, access, input);
  }
  if (action === "teams:listAll") {
    if (access.user.role !== "Admin" && access.permissions.canManageTeams !== true) {
      return { ok: false, message: "Your account does not have permission to manage teams." };
    }
    return listTeams(database, access.user, true);
  }
  if (action === "teams:delete") return deleteTeam(database, access, input);
  if (action === "teams:save") return saveTeam(database, access, input);
  if (action === "employees:save") return saveEmployee(database, access, input);
  if (action === "employees:resign" || action === "employees:restore") {
    return updateEmployeeStatus(database, access, action, input);
  }
  if (action === "employees:delete") return deleteEmployee(database, access, input);
  if (action === "employees:updateCustomKpiActual" || action === "employees:updateCustomKpiTarget") {
    return updateEmployeeCustomKpi(database, access, action, input);
  }
  if (action === "employees:updateManualKpi") return updateManualKpis(database, access, input);
  if (action === "employees:list") return listEmployees(database, access.user, input);
  if (action === "talking-time:list") return listTalkingTime(database, access.user, input.month, input.date);
  if (action === "calls-tracking:list") return listCallsTracking(database, access.user, input.month);
  if (action === "quality-evaluation:list") return listQualityEvaluations(database, access.user, input.month);
  if (action === "quality-call-evaluations:list") return listQualityCallEvaluations(database, access, input);
  if (action === "quality-forms:list") return listQualityForms(database, access.user);
  if (action === "chat-evaluation:load") return listChatEvaluationData(database, access, input.month);
  if (action === "chat-evaluation:forms-list") return listChatEvaluationForms(database, access);
  if (action === "chat-evaluation:form-save") return saveChatEvaluationForm(database, access, input);
  if (action === "chat-evaluation:form-delete") return deleteChatEvaluationForm(database, access, input);
  if (action === "chat-evaluation:save") return saveChatEvaluation(database, access, input);
  if (action === "quality-critical-types:list") return listCriticalTypes(database, access.user);
  if (action === "calls-tracking:save") return saveCallsTracking(database, access, input);
  if (action === "calls-tracking:delete") return deleteTrackingEntries(database, access, input, "callsTrackingEntries", "canEditCalls");
  if (action === "talking-time:save") return saveTalkingTime(database, access, input);
  if (action === "talking-time:delete") return deleteTrackingEntries(database, access, input, "talkingTimeEntries", "canEditTalkingTime");
  if (action === "quality-evaluation:save") return saveQualityEvaluation(database, access, input);
  if (action === "quality-evaluation:import-sales") return importSales(database, access, input);
  if (action === "settings:talking-time-import") return importTalkingTime(database, access, input);
  if (action === "quality-call-evaluations:save") return saveQualityCallEvaluation(database, access, input);
  if (action === "quality-call-evaluations:resend-email") return resendQualityEvaluationEmail(database, access, input);
  if (action === "quality-forms:save") return saveQualityForm(database, access, input);
  if (action === "quality-forms:delete") return archiveQualityForm(database, access, input.formId);
  if (action === "quality-critical-types:save") return saveCriticalTypes(database, access, input);
  if (action === "coaching:report-save") return saveCoachingReport(database, access, input);
  if (action.startsWith("coaching:")) return handleCoachingAction(database, access.user, action, input);
  if (action === "support:list") return listSupportTickets(database, access.user);
  if (action === "support:create") return createSupportTicket(database, access, input);
  if (action === "support:update") return updateSupportTicket(database, access, input);
  if (action === "response-time:summary") return getResponseTimeSummary(access, input);
  if (action.startsWith("settings:maintenance-")) {
    return handleWorkspaceSettingsAction(database, access, action, input);
  }
  if (action.startsWith("settings:quality-daily-report-")) {
    return handleQualityDailyReportSettings(database, access, action, input);
  }
  if (action.startsWith("settings:database-browser-")) {
    return handleDatabaseBrowserAction(database, access, action, input);
  }
  if (action.startsWith("settings:database-backup-")) {
    return handleDatabaseBackupAction(database, access, action, input);
  }
  if (action === "settings:call-credentials-access") {
    const permissions = access.permissions;
    if (access.user.role !== "Admin"
      && !permissions.canEvaluate
      && !permissions.canViewQualityEvaluation
      && !permissions.canImportTalkingTime
      && !permissions.pages.includes("Quality Daily Tasks")) {
      return { ok: false, message: "Call credentials are available to accounts with Quality Evaluation or talking-time import access." };
    }
    return {
      ok: true,
      userId: String(access.user._id),
      role: access.user.role,
      permissions,
    };
  }
  if (action === "settings:accounts-list") return listAdminAccounts(database, access);
  if (action.startsWith("settings:targets-")) return handleTargetsAction(database, access, action, input);
  if (action.startsWith("settings:transfer-") || action.startsWith("settings:transfers-")) {
    return handleTransferAction(database, access, action, input);
  }
  if (action === "hr-kpi:closures-list") return listHrKpiClosures(database, access, input.month);
  if (action === "hr-kpi:closure-set") return setHrKpiClosure(database, access, input);
  if (action.startsWith("team-leader:")) return handleTeamLeaderAction(database, access, action, input);
  if (action.startsWith("notifications:")) return handleNotificationAction(database, access, action, input);
  return null;
}

function requiredPageForAction(action) {
  if (action === "database:check") return "";
  if (action === "settings:call-credentials-access") return "";
  if (action === "settings:talking-time-import") return "";
  if (action.startsWith("teams:")) return action === "teams:listAll" ? "Settings" : "Teams";
  if (action.startsWith("employees:update")) return "Custom KPI";
  if (action.startsWith("employees:")) return "Employees";
  if (action.startsWith("talking-time:")) return "Talking Time";
  if (action.startsWith("calls-tracking:")) return "Calls Tracking";
  if (action.startsWith("chat-evaluation:")) return "Chat Evaluation";
  if (action.startsWith("quality-")) return "Quality Evaluation";
  if (action.startsWith("coaching:")) return "Coaching";
  if (action.startsWith("support:")) return "Support";
  if (action.startsWith("hr-kpi:") || action.startsWith("notifications:")) return "";
  if (action.startsWith("team-leader:")) return "Team Leader";
  if (action.startsWith("response-time:")) return "Response Time";
  if (action.startsWith("settings:maintenance-")) return "Settings";
  if (action.startsWith("settings:quality-daily-report-")) return "Settings";
  if (action.startsWith("settings:database-browser-")) return "Settings";
  if (action.startsWith("settings:database-backup-")) return "Settings";
  if (action === "settings:accounts-list") return "Settings";
  if (action.startsWith("settings:targets-")) return "Settings";
  if (action.startsWith("settings:transfer-") || action.startsWith("settings:transfers-")) return "Settings";
  return "Dashboard";
}

module.exports = async function desktopCoreData(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const action = String(request.body?.action || "");
    const access = await authorizeSession(request, database, requiredPageForAction(action));
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const result = await handleAction(database, access, action, request.body || {});
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported workspace data operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    console.error("Central workspace data request failed:", error?.name || "WorkspaceDataError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Workspace data could not be loaded from the central service." });
  }
};

module.exports.helpers = {
  getVisibleTeamIds,
  handleCoachingAction,
  handleNotificationAction,
  handleTeamLeaderAction,
  getResponseTimeSummary,
  handleWorkspaceSettingsAction,
  handleQualityDailyReportSettings,
  handleDatabaseBrowserAction,
  handleDatabaseBackupAction,
  listAdminAccounts,
  handleTargetsAction,
  handleAction,
  lastDayOfMonth,
  deleteTeam,
  listCallsTracking,
  listCriticalTypes,
  listEmployees,
  listHrKpiClosures,
  listSupportTickets,
  listQualityEvaluations,
  listQualityCallEvaluations,
  listQualityForms,
  listChatEvaluationData,
  listChatEvaluationForms,
  saveChatEvaluationForm,
  deleteChatEvaluationForm,
  saveChatEvaluation,
  getChatEvaluationQuotaSchedule,
  listTalkingTime,
  listTeams,
  objectIds,
  requiredPageForAction,
  saveCallsTracking,
  saveTeamMinimumTalkTimes,
  saveTeam,
  saveEmployee,
  updateEmployeeStatus,
  deleteEmployee,
  updateEmployeeCustomKpi,
  updateManualKpis,
  createSupportTicket,
  saveCoachingReport,
  saveQualityEvaluation,
  saveQualityCallEvaluation,
  saveTalkingTime,
  setHrKpiClosure,
  toEmployeeResponse,
  updateSupportTicket,
  createSupportTicket,
  validMonth,
  visibleTeamFilter,
};
