const { ObjectId } = require("mongodb");
const { randomUUID } = require("node:crypto");
const {
  authorizeSession,
  getDatabase,
  isDayOff,
  isValidDateKey,
  localDateKey,
  methodNotAllowed,
  sendJson,
} = require("../lib/desktop-api.cjs");
const {
  getQualityEvaluationMonthlyTotals,
  getQualityEvaluationQuotaSchedule,
  summarizeQualityEvaluationQuota,
} = require("../lib/quality-evaluation-quota.cjs");
const {
  getChatEvaluationMonthlyTotals,
  getChatEvaluationQuotaForDate,
} = require("../lib/chat-evaluation-quota.cjs");
const { normalizeQualityDailyTaskRequirements } = require("../lib/quality-daily-task-requirements.cjs");

function normalizeChatReview(input, today) {
  const source = input && typeof input === "object" && !Array.isArray(input) ? input : {};
  const customerPhone = String(source.customerPhone || "").trim().slice(0, 80);
  const whatsappUsername = String(source.whatsappUsername || "").trim().slice(0, 120);
  const chatId = String(source.chatId || "").trim().slice(0, 160);
  const conversationStartDate = String(source.conversationStartDate || "").trim();
  const campaign = String(source.campaign || "").trim().slice(0, 160);
  const normalizedWhatsappUsername = whatsappUsername.replace(/^@/, "").trim();
  if (!customerPhone && !whatsappUsername && !chatId) {
    return { ok: false, message: "Enter a customer phone number, WhatsApp username, or chat ID." };
  }
  if (customerPhone && !customerPhone.replace(/\D/g, "")) {
    return { ok: false, message: "Enter a valid customer phone number." };
  }
  if (whatsappUsername && !normalizedWhatsappUsername) {
    return { ok: false, message: "Enter a valid WhatsApp username." };
  }
  if (!isValidDateKey(conversationStartDate)) {
    return { ok: false, message: "Enter a valid conversation start date." };
  }
  if (conversationStartDate > today) {
    return { ok: false, message: "Conversation start date cannot be in the future." };
  }
  if (!campaign) return { ok: false, message: "Choose a campaign for this conversation." };
  const referenceKeys = [
    ...(customerPhone ? [`phone:${customerPhone.replace(/\D/g, "")}`] : []),
    ...(normalizedWhatsappUsername ? [`whatsapp:${normalizedWhatsappUsername.toLowerCase()}`] : []),
    ...(chatId ? [`chat:${chatId.toLowerCase()}`] : []),
  ];
  return {
    ok: true,
    value: { customerPhone, whatsappUsername, chatId, conversationStartDate, campaign, referenceKeys },
  };
}

function dailyHistoryRange(input = {}) {
  if (input.period === "month") {
    const month = String(input.month || "").trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !isValidDateKey(`${month}-01`)) return null;
    const [year, monthNumber] = month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    return { period: "month", startDate: `${month}-01`, endDate: `${month}-${String(lastDay).padStart(2, "0")}` };
  }
  const date = String(input.date || "").trim();
  return isValidDateKey(date) ? { period: "day", startDate: date, endDate: date } : null;
}

function listDatesBetween(startDate, endDate) {
  const dates = [];
  const current = new Date(`${startDate}T00:00:00.000Z`);
  const end = new Date(`${endDate}T00:00:00.000Z`);
  while (current <= end) {
    dates.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
  }
  return dates;
}

async function loadDailyTaskHistory(database, access, input = {}) {
  const { user } = access;
  if (!["Admin", "Manager", "Quality"].includes(user.role)) {
    return { ok: false, status: 403, message: "Only Admin, Manager, and Quality accounts can view Daily Quality Task reports." };
  }
  const range = dailyHistoryRange(input);
  if (!range) return { ok: false, status: 400, message: "Choose a valid day or month for the report." };
  const qualityUsers = user.role === "Quality"
    ? [user]
    : await database.collection("users").find(
      { role: "Quality" },
      { projection: { _id: 1, name: 1, username: 1, email: 1, permissions: 1 } },
    ).sort({ name: 1 }).toArray();
  const userObjectIds = qualityUsers.map((qualityUser) => qualityUser._id);
  const userIds = userObjectIds.map(String);
  const dateFilter = range.period === "day"
    ? range.startDate
    : { $gte: range.startDate, $lte: range.endDate };
  if (!userIds.length) return { ok: true, ...range, employees: [] };
  const evaluationDateFilter = range.period === "day" ? range.startDate : dateFilter;
  const evaluatorFilter = { $in: [...userObjectIds, ...userIds] };
  const [records, callFeedback, callEvaluations, chatEvaluations] = await Promise.all([
    database.collection("qualityDailyTasks").find(
      { userId: { $in: userIds }, date: dateFilter },
      { projection: { _id: 0, userId: 1, date: 1, listenedCalls: 1, chatReviews: 1, branchVisit: 1, odooValidation: 1 } },
    ).toArray(),
    database.collection("qualityDailyTaskCallFeedback").find(
      { userId: { $in: userIds }, date: dateFilter },
      { projection: { _id: 0, userId: 1, date: 1, reference: 1, system: 1, callId: 1, feedback: 1, updatedAt: 1 } },
    ).toArray(),
    database.collection("qualityCallEvaluations").find(
      { evaluatorId: evaluatorFilter, evaluationDate: evaluationDateFilter },
      {
        projection: {
          _id: 0, evaluatorId: 1, evaluationDate: 1, employeeName: 1, teamId: 1, callIndex: 1,
          callReference: 1, callNumber: 1, score: 1, feedback: 1, evaluationMode: 1, isCritical: 1,
          criticalCategory: 1, criticalType: 1, evaluatorName: 1, formSnapshot: 1, answers: 1, createdAt: 1,
        },
      },
    ).toArray(),
    database.collection("chatQualityEvaluations").find(
      { evaluatorId: evaluatorFilter, evaluationDate: evaluationDateFilter },
      {
        projection: {
          _id: 0, evaluatorId: 1, evaluationDate: 1, employeeName: 1, teamName: 1, chatReference: 1,
          customerName: 1, customerContact: 1, chatDate: 1, campaign: 1, score: 1, feedback: 1,
          evaluatorName: 1, formSnapshot: 1, answers: 1, evaluatedAt: 1,
        },
      },
    ).toArray(),
  ]);
  const callTeamIds = [...new Map(callEvaluations
    .map((evaluation) => evaluation.teamId)
    .filter((teamId) => teamId && ObjectId.isValid(String(teamId)))
    .map((teamId) => [String(teamId), new ObjectId(String(teamId))])).values()];
  const callTeams = callTeamIds.length
    ? await database.collection("teams").find(
      { _id: { $in: callTeamIds } },
      { projection: { _id: 1, teamName: 1 } },
    ).toArray()
    : [];
  const callTeamNames = new Map(callTeams.map((team) => [String(team._id), String(team.teamName || "")]));
  const recordsByUserDate = new Map(records.map((record) => [`${record.userId}:${record.date}`, record]));
  const feedbackByUserDate = new Map();
  for (const entry of callFeedback) {
    const key = `${entry.userId}:${entry.date}`;
    if (!feedbackByUserDate.has(key)) feedbackByUserDate.set(key, []);
    feedbackByUserDate.get(key).push(entry);
  }
  const callEvaluationsByUserDate = new Map();
  for (const evaluation of callEvaluations) {
    const key = `${String(evaluation.evaluatorId)}:${evaluation.evaluationDate}`;
    if (!callEvaluationsByUserDate.has(key)) callEvaluationsByUserDate.set(key, []);
    callEvaluationsByUserDate.get(key).push(evaluation);
  }
  const chatEvaluationsByUserDate = new Map();
  for (const evaluation of chatEvaluations) {
    const key = `${String(evaluation.evaluatorId)}:${evaluation.evaluationDate}`;
    if (!chatEvaluationsByUserDate.has(key)) chatEvaluationsByUserDate.set(key, []);
    chatEvaluationsByUserDate.get(key).push(evaluation);
  }
  const dates = listDatesBetween(range.startDate, range.endDate);
  return {
    ok: true,
    ...range,
    employees: qualityUsers.map((qualityUser) => ({
      id: String(qualityUser._id),
      name: String(qualityUser.name || qualityUser.username || qualityUser.email || "Quality"),
      taskRequirements: normalizeQualityDailyTaskRequirements(qualityUser.permissions?.qualityDailyTaskRequirements),
      days: dates.map((date) => {
        const key = `${qualityUser._id}:${date}`;
        const record = recordsByUserDate.get(key);
        const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
        const permissions = qualityUser.permissions || {};
        const weeklyDaysOff = Array.isArray(permissions.qualityWeeklyDaysOff) ? permissions.qualityWeeklyDaysOff : [];
        const holidayDates = Array.isArray(permissions.qualityHolidayDates) ? permissions.qualityHolidayDates : [];
        const branchVisitWeekdays = Array.isArray(permissions.qualityBranchVisitWeekdays) ? permissions.qualityBranchVisitWeekdays : [];
        return {
          date,
          isDayOff: isDayOff(date, { qualityWeeklyDaysOff: weeklyDaysOff, qualityHolidayDates: holidayDates }),
          branchVisitDue: branchVisitWeekdays.includes(weekday),
          listenedCalls: Array.isArray(record?.listenedCalls) ? record.listenedCalls : [],
          chatReviews: Array.isArray(record?.chatReviews) ? record.chatReviews : [],
          branchVisit: record?.branchVisit || null,
          odooValidation: record?.odooValidation || null,
          callFeedback: feedbackByUserDate.get(key) || [],
          callEvaluations: (callEvaluationsByUserDate.get(key) || []).map((evaluation) => ({
            ...evaluation,
            teamName: evaluation.teamName || callTeamNames.get(String(evaluation.teamId)) || "",
          })),
          chatEvaluations: chatEvaluationsByUserDate.get(key) || [],
        };
      }),
    })),
  };
}

async function getDailyQuota(database, actor, permissions, date) {
  if (actor.role === "Admin"
    || !permissions.canEvaluate
    || (actor.role !== "Quality" && !permissions.pages.includes("Quality Daily Tasks"))) return null;
  const month = date.slice(0, 7);
  const teams = await database.collection("teams").find(
    { qualityOwnerId: String(actor._id) },
    { projection: { _id: 1, kpis: 1 } },
  ).toArray();
  const teamIds = teams.map((team) => team._id);
  if (!teamIds.length) {
    const schedule = getQualityEvaluationQuotaSchedule(new Date(`${date}T12:00:00.000Z`), permissions.qualityWeeklyDaysOff, 0);
    return {
      month: schedule.month,
      ...summarizeQualityEvaluationQuota(schedule, 0),
      todayTarget: isDayOff(date, permissions) ? 0 : schedule.todayTarget,
      availableToday: isDayOff(date, permissions) ? 0 : schedule.dueThroughToday,
      isDayOff: isDayOff(date, permissions),
    };
  }
  const [employees, trainees] = await Promise.all([
    database.collection("employees").find(
      { employmentStatus: "Active", teamId: { $in: teamIds } },
      { projection: { _id: 1, teamId: 1, employeeType: 1 } },
    ).toArray(),
    database.collection("trainees").find({}, { projection: { employeeId: 1 } }).toArray(),
  ]);
  const traineeIds = new Set(trainees.map((record) => String(record.employeeId || "")));
  const eligible = employees.filter((employee) => !traineeIds.has(String(employee._id)));
  const employeeIds = eligible.map((employee) => employee._id);
  const evaluations = employeeIds.length
    ? await database.collection("qualityEvaluations").find(
      { employeeId: { $in: employeeIds }, month },
      { projection: { employeeId: 1, evaluatedCalls: 1 } },
    ).toArray()
    : [];
  const totals = getQualityEvaluationMonthlyTotals(eligible, teams, evaluations);
  const schedule = getQualityEvaluationQuotaSchedule(new Date(`${date}T12:00:00.000Z`), permissions.qualityWeeklyDaysOff, totals.monthlyTarget);
  const dayOff = isDayOff(date, permissions);
  return {
    month: schedule.month,
    ...summarizeQualityEvaluationQuota(schedule, totals.completedCount),
    todayTarget: dayOff ? 0 : schedule.todayTarget,
    availableToday: dayOff ? 0 : Math.max(0, schedule.dueThroughToday - totals.completedCount),
    isDayOff: dayOff,
  };
}

async function getDailyChatEvaluationQuota(database, user, permissions, date, teams, employees, traineeIds) {
  if (user.role !== "Quality"
    || !permissions.canEvaluate
    || !permissions.pages.includes("Chat Evaluation")) return null;
  const excludedIds = new Set(traineeIds.map(String));
  const eligibleEmployees = employees.filter((employee) => !excludedIds.has(String(employee._id)));
  const employeeIds = eligibleEmployees.map((employee) => employee._id);
  const evaluations = employeeIds.length
    ? await database.collection("chatQualityEvaluations").find(
      { employeeId: { $in: [...employeeIds, ...employeeIds.map(String)] }, month: date.slice(0, 7) },
      { projection: { employeeId: 1 } },
    ).toArray()
    : [];
  const totals = getChatEvaluationMonthlyTotals(eligibleEmployees, teams, evaluations);
  return getChatEvaluationQuotaForDate(
    date,
    permissions.qualityWeeklyDaysOff,
    permissions.qualityHolidayDates,
    totals.monthlyTarget,
    totals.completedCount,
  );
}

async function getEmployee(database, employeeId, actor) {
  if (!ObjectId.isValid(employeeId)) return null;
  const employee = await database.collection("employees").findOne(
    { _id: new ObjectId(employeeId), employmentStatus: "Active" },
    { projection: { _id: 1, fullName: 1, teamId: 1 } },
  );
  if (!employee) return null;
  if (actor.role === "Quality") {
    const assignedTeam = await database.collection("teams").findOne(
      { _id: employee.teamId, qualityOwnerId: String(actor._id) },
      { projection: { _id: 1 } },
    );
    if (!assignedTeam) return null;
  }
  return employee;
}

async function getCallListeningMinimum(database, user, teamId) {
  const teamFilter = user.role === "Quality"
    ? { qualityOwnerId: String(user._id) }
    : user.role === "Admin"
      ? {}
      : { _id: { $in: [] } };
  const teams = await database.collection("teams").find(
    teamFilter,
    { projection: { _id: 1, minimumListeningTalkTimeSeconds: 1 } },
  ).toArray();
  const selectedTeam = teamId
    ? teams.find((team) => String(team._id) === teamId)
    : null;
  if (teamId && !selectedTeam) {
    return { ok: false, status: 400, message: "The call's team is not assigned to your Quality account." };
  }
  const minimumSeconds = selectedTeam
    ? Number(selectedTeam.minimumListeningTalkTimeSeconds) || 0
    : teams.reduce((minimum, team) => Math.max(minimum, Number(team.minimumListeningTalkTimeSeconds) || 0), 0);
  return { ok: true, minimumSeconds };
}

async function loadDailyTasks(database, access) {
  const { user, permissions, session } = access;
  const branchVisitWeekdays = Array.isArray(permissions.qualityBranchVisitWeekdays)
    ? permissions.qualityBranchVisitWeekdays
    : [];
  const date = localDateKey(new Date(), session.timeZone);
  const collection = database.collection("qualityDailyTasks");
  const feedbackCollection = database.collection("qualityDailyTaskCallFeedback");
  await collection.createIndex({ userId: 1, date: 1 }, { unique: true, name: "quality_daily_tasks_user_date" });
  await feedbackCollection.createIndex(
    { userId: 1, date: 1, reference: 1 },
    { unique: true, name: "quality_daily_call_feedback_user_date_reference" },
  );
  const record = await collection.findOne(
    { userId: String(user._id), date },
    { projection: { listenedCalls: 1, chatReviews: 1, branchVisit: 1, odooValidation: 1 } },
  );
  const callFeedback = await feedbackCollection.find(
    { userId: String(user._id), date },
    { projection: { _id: 0, reference: 1, system: 1, callId: 1, feedback: 1, updatedAt: 1 } },
  ).sort({ updatedAt: -1 }).toArray();
  const teamFilter = user.role === "Quality"
    ? { qualityOwnerId: String(user._id) }
    : user.role === "Admin"
      ? {}
      : { _id: { $in: [] } };
  const teams = await database.collection("teams").find(
    teamFilter,
    { projection: { _id: 1, minimumListeningTalkTimeSeconds: 1, chatEvaluationTarget: 1 } },
  ).toArray();
  const traineeIds = await database.collection("trainees").distinct("employeeId");
  const employeeFilter = {
    employmentStatus: "Active",
    ...(user.role === "Quality" ? { teamId: { $in: teams.map((team) => team._id) } } : {}),
    ...(traineeIds.length ? { _id: { $nin: traineeIds } } : {}),
  };
  const [employees, evaluationQuota] = await Promise.all([
    database.collection("employees").find(
      employeeFilter,
      { projection: { _id: 1, fullName: 1, teamId: 1, code3cx: 1, awfarCode: 1, awfarUser: 1 } },
    ).sort({ fullName: 1 }).toArray(),
    getDailyQuota(database, user, permissions, date),
  ]);
  const chatEvaluationQuota = await getDailyChatEvaluationQuota(
    database,
    user,
    permissions,
    date,
    teams,
    employees,
    traineeIds,
  );
  const employeesByTeam = new Map();
  for (const employee of employees) {
    const teamId = String(employee.teamId || "");
    if (!employeesByTeam.has(teamId)) employeesByTeam.set(teamId, []);
    employeesByTeam.get(teamId).push({
      name: String(employee.fullName || ""),
      code3cx: String(employee.code3cx || ""),
      awfarCode: String(employee.awfarCode || ""),
      awfarUser: String(employee.awfarUser || ""),
    });
  }
  return {
    ok: true,
    date,
    isDayOff: isDayOff(date, permissions),
    branchVisitDue: user.role === "Quality"
      && !isDayOff(date, permissions)
      && (branchVisitWeekdays.includes(new Date(`${date}T12:00:00.000Z`).getUTCDay())
        || Boolean(record?.branchVisit)),
    branchVisit: record?.branchVisit || null,
    odooValidation: record?.odooValidation || null,
    qualityBranchVisitWeekdays: branchVisitWeekdays,
    qualityDailyTaskRequirements: permissions.qualityDailyTaskRequirements,
    completedCallIds: Array.isArray(record?.listenedCalls) ? record.listenedCalls : [],
    callFeedback,
    chatReviews: Array.isArray(record?.chatReviews) ? record.chatReviews : [],
    employees: employees.map((employee) => ({ id: String(employee._id), name: employee.fullName || "Unnamed employee" })),
    callListeningTeams: teams.map((team) => ({
      id: String(team._id),
      minimumListeningTalkTimeSeconds: Number(team.minimumListeningTalkTimeSeconds) || 0,
      employees: employeesByTeam.get(String(team._id)) || [],
    })),
    target: 25,
    evaluationQuota,
    chatEvaluationQuota,
  };
}

async function saveBranchVisit(database, access, input = {}) {
  const { user, permissions, session } = access;
  if (user.role !== "Quality") {
    return { status: 403, body: { ok: false, message: "Only Quality accounts can record branch visits." } };
  }
  const date = localDateKey(new Date(), session.timeZone);
  if (String(input.date || "") !== date) {
    return { status: 409, body: { ok: false, message: "The daily task date has changed. Refresh the page and try again." } };
  }
  if (isDayOff(date, permissions)) {
    return { status: 403, body: { ok: false, message: "Daily tasks are unavailable on this employee's day off." } };
  }
  const visitTime = String(input.visitTime || "").trim();
  const durationMinutes = input.durationMinutes;
  const feedback = String(input.feedback || "").trim();
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(visitTime)) {
    return { status: 400, body: { ok: false, message: "Enter a valid branch visit time." } };
  }
  if (typeof durationMinutes !== "number" || !Number.isSafeInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) {
    return { status: 400, body: { ok: false, message: "Visit duration must be from 1 to 1,440 minutes." } };
  }
  if (!feedback || feedback.length > 2000) {
    return { status: 400, body: { ok: false, message: "Visit feedback is required and must be 2,000 characters or fewer." } };
  }
  const collection = database.collection("qualityDailyTasks");
  await collection.createIndex({ userId: 1, date: 1 }, { unique: true, name: "quality_daily_tasks_user_date" });
  const userId = String(user._id);
  const filter = { userId, date };
  const existing = await collection.findOne(filter, { projection: { branchVisit: 1 } });
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  const branchVisitWeekdays = Array.isArray(permissions.qualityBranchVisitWeekdays)
    ? permissions.qualityBranchVisitWeekdays
    : [];
  if (!branchVisitWeekdays.includes(weekday) && !existing?.branchVisit) {
    return { status: 403, body: { ok: false, message: "A branch visit is not scheduled for today." } };
  }
  const now = new Date();
  const branchVisit = { visitTime, durationMinutes, feedback, recordedAt: now };
  try {
    await collection.updateOne(
      filter,
      {
        $setOnInsert: { userId, date, listenedCalls: [], createdAt: now },
        $set: { branchVisit, updatedAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    await collection.updateOne(filter, { $set: { branchVisit, updatedAt: now } });
  }
  return { status: 200, body: { ok: true, branchVisit } };
}

async function saveOdooValidation(database, access, input = {}) {
  const { user, permissions, session } = access;
  if (user.role !== "Quality") {
    return { status: 403, body: { ok: false, message: "Only Quality accounts can complete Odoo Validation." } };
  }
  const date = localDateKey(new Date(), session.timeZone);
  if (String(input.date || "") !== date) {
    return { status: 409, body: { ok: false, message: "The daily task date has changed. Refresh the page and try again." } };
  }
  if (isDayOff(date, permissions)) {
    return { status: 403, body: { ok: false, message: "Daily tasks are unavailable on this employee's day off." } };
  }
  if (input.completed !== true) {
    return { status: 400, body: { ok: false, message: "Check Odoo Validation before saving." } };
  }
  const feedback = String(input.feedback || "").trim();
  if (!feedback || feedback.length > 2000) {
    return { status: 400, body: { ok: false, message: "Odoo Validation feedback is required and must be 2,000 characters or fewer." } };
  }

  const collection = database.collection("qualityDailyTasks");
  await collection.createIndex({ userId: 1, date: 1 }, { unique: true, name: "quality_daily_tasks_user_date" });
  const userId = String(user._id);
  const filter = { userId, date };
  const existing = await collection.findOne(filter, { projection: { odooValidation: 1 } });
  const now = new Date();
  const odooValidation = {
    completed: true,
    feedback,
    completedAt: existing?.odooValidation?.completedAt || now,
    updatedAt: now,
  };
  try {
    await collection.updateOne(
      filter,
      {
        $setOnInsert: { userId, date, listenedCalls: [], createdAt: now },
        $set: { odooValidation, updatedAt: now },
      },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    await collection.updateOne(filter, { $set: { odooValidation, updatedAt: now } });
  }
  return { status: 200, body: { ok: true, odooValidation } };
}

async function completeCall(database, access, input) {
  const { user, permissions, session } = access;
  const date = localDateKey(new Date(), session.timeZone);
  if (String(input.date || "") !== date) {
    return { status: 409, body: { ok: false, message: "The daily task date has changed. Refresh the page and try again." } };
  }
  if (isDayOff(date, permissions)) {
    return { status: 403, body: { ok: false, message: "Daily tasks are unavailable on this employee's day off." } };
  }
  const system = input.system === "3cx" || input.system === "awfar" ? input.system : "";
  const callId = String(input.callId || "").trim();
  if (!system || !callId || callId.length > 300) {
    return { status: 400, body: { ok: false, message: "Choose a valid call before completing this task." } };
  }
  const teamId = String(input.teamId || "");
  const durationSeconds = typeof input.talkDurationSeconds === "number"
    && Number.isFinite(input.talkDurationSeconds)
    && input.talkDurationSeconds >= 0
    ? input.talkDurationSeconds
    : null;
  const listeningMinimum = await getCallListeningMinimum(database, user, teamId);
  if (!listeningMinimum.ok) {
    return { status: listeningMinimum.status, body: { ok: false, message: listeningMinimum.message } };
  }
  if (listeningMinimum.minimumSeconds > 0
    && (durationSeconds === null || durationSeconds < listeningMinimum.minimumSeconds)) {
    return {
      status: 400,
      body: { ok: false, message: "Calls below the team's minimum listening duration cannot be counted." },
    };
  }
  const collection = database.collection("qualityDailyTasks");
  const feedbackCollection = database.collection("qualityDailyTaskCallFeedback");
  await collection.createIndex({ userId: 1, date: 1 }, { unique: true, name: "quality_daily_tasks_user_date" });
  await feedbackCollection.createIndex(
    { userId: 1, date: 1, reference: 1 },
    { unique: true, name: "quality_daily_call_feedback_user_date_reference" },
  );
  const userId = String(user._id);
  const reference = `${system}:${callId}`;
  if (input.requireFeedback === true) {
    const savedFeedback = await feedbackCollection.findOne(
      { userId, date, reference },
      { projection: { feedback: 1 } },
    );
    if (!String(savedFeedback?.feedback || "").trim()) {
      return {
        status: 400,
        body: { ok: false, message: "Save feedback for this call before counting it as complete." },
      };
    }
  }
  try {
    await collection.updateOne(
      { userId, date },
      { $setOnInsert: { userId, date, listenedCalls: [], createdAt: new Date() } },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const result = await collection.updateOne(
    { userId, date, listenedCalls: { $ne: reference } },
    { $addToSet: { listenedCalls: reference }, $set: { updatedAt: new Date() } },
  );
  const record = await collection.findOne({ userId, date }, { projection: { listenedCalls: 1 } });
  return {
    status: 200,
    body: {
      ok: true,
      alreadyCounted: result.modifiedCount === 0,
      completedCallIds: Array.isArray(record?.listenedCalls) ? record.listenedCalls : [],
      target: 25,
    },
  };
}

async function saveCallFeedback(database, access, input) {
  const { user, permissions, session } = access;
  const date = localDateKey(new Date(), session.timeZone);
  if (String(input.date || "") !== date) {
    return { status: 409, body: { ok: false, message: "The daily task date has changed. Refresh the page and try again." } };
  }
  if (isDayOff(date, permissions)) {
    return { status: 403, body: { ok: false, message: "Daily tasks are unavailable on this employee's day off." } };
  }
  const system = input.system === "3cx" || input.system === "awfar" ? input.system : "";
  const callId = String(input.callId || "").trim();
  const feedback = String(input.feedback || "").trim();
  if (!system || !callId || callId.length > 300) {
    return { status: 400, body: { ok: false, message: "Choose a valid call before saving feedback." } };
  }
  if (!feedback || feedback.length > 2000) {
    return {
      status: 400,
      body: { ok: false, message: "Feedback is required and must be 2,000 characters or fewer." },
    };
  }

  const userId = String(user._id);
  const reference = `${system}:${callId}`;
  const now = new Date();
  const collection = database.collection("qualityDailyTaskCallFeedback");
  await collection.createIndex(
    { userId: 1, date: 1, reference: 1 },
    { unique: true, name: "quality_daily_call_feedback_user_date_reference" },
  );
  const filter = { userId, date, reference };
  const update = {
    $set: { system, callId, feedback, updatedAt: now },
    $setOnInsert: { userId, date, reference, createdAt: now },
  };
  try {
    await collection.updateOne(filter, update, { upsert: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    await collection.updateOne(filter, { $set: update.$set });
  }
  const callFeedback = await collection.findOne(filter, {
    projection: { _id: 0, reference: 1, system: 1, callId: 1, feedback: 1, updatedAt: 1 },
  });
  return { status: 200, body: { ok: true, callFeedback } };
}

async function completeChatReview(database, access, input) {
  const { user, permissions, session } = access;
  const date = localDateKey(new Date(), session.timeZone);
  if (String(input.date || "") !== date) {
    return { status: 409, body: { ok: false, message: "The daily task date has changed. Refresh the page and try again." } };
  }
  if (isDayOff(date, permissions)) {
    return { status: 403, body: { ok: false, message: "Daily tasks are unavailable on this employee's day off." } };
  }
  const employeeId = String(input.employeeId || "").trim();
  const employee = await getEmployee(database, employeeId, user);
  if (!employee) {
    return {
      status: 400,
      body: {
        ok: false,
        message: "Choose an active employee from a team assigned to your Quality account.",
      },
    };
  }
  const normalized = normalizeChatReview(input, date);
  if (!normalized.ok) return { status: 400, body: normalized };
  const {
    customerPhone,
    whatsappUsername,
    chatId,
    conversationStartDate,
    campaign,
    referenceKeys,
  } = normalized.value;
  const collection = database.collection("qualityDailyTasks");
  await collection.createIndex({ userId: 1, date: 1 }, { unique: true, name: "quality_daily_tasks_user_date" });
  const userId = String(user._id);
  const now = new Date();
  try {
    await collection.updateOne(
      { userId, date },
      { $setOnInsert: { userId, date, listenedCalls: [], createdAt: now } },
      { upsert: true },
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  const review = {
    id: randomUUID(),
    employeeId,
    employeeName: String(employee.fullName || "Unnamed employee"),
    customerPhone,
    whatsappUsername,
    chatId,
    conversationStartDate,
    campaign,
    reviewedAt: now,
  };
  const result = await collection.updateOne(
    { userId, date, chatReviewKeys: { $nin: referenceKeys } },
    {
      $addToSet: { chatReviewKeys: { $each: referenceKeys } },
      $push: { chatReviews: review },
      $set: { updatedAt: now },
    },
  );
  const record = await collection.findOne({ userId, date }, { projection: { chatReviews: 1 } });
  const chatReviews = Array.isArray(record?.chatReviews) ? record.chatReviews : [];
  if (result.modifiedCount !== 1) {
    return {
      status: 409,
      body: { ok: false, duplicate: true, message: "This conversation has already been recorded today.", chatReviews },
    };
  }
  return { status: 200, body: { ok: true, chatReviews } };
}

module.exports = async function desktopQualityDailyTasks(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const access = await authorizeSession(request, database, "Quality Daily Tasks");
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const action = String(request.body?.action || "");
    if (action === "load") return sendJson(response, 200, await loadDailyTasks(database, access));
    if (action === "load-history") {
      const result = await loadDailyTaskHistory(database, access, request.body || {});
      return sendJson(response, result.ok ? 200 : result.status, result);
    }
    if (action === "save-branch-visit") {
      const result = await saveBranchVisit(database, access, request.body || {});
      return sendJson(response, result.status, result.body);
    }
    if (action === "save-odoo-validation") {
      const result = await saveOdooValidation(database, access, request.body || {});
      return sendJson(response, result.status, result.body);
    }
    if (action === "complete-call") {
      const result = await completeCall(database, access, request.body || {});
      return sendJson(response, result.status, result.body);
    }
    if (action === "save-call-feedback") {
      const result = await saveCallFeedback(database, access, request.body || {});
      return sendJson(response, result.status, result.body);
    }
    if (action === "complete-chat-review") {
      const result = await completeChatReview(database, access, request.body || {});
      return sendJson(response, result.status, result.body);
    }
    return sendJson(response, 400, { ok: false, message: "Unsupported Daily Quality Tasks operation." });
  } catch (error) {
    console.error("Central Daily Quality Tasks request failed:", error.name || "TasksError", error.code || "");
    return sendJson(response, 503, { ok: false, message: "Daily Quality Tasks could not be completed by the central service." });
  }
};

module.exports.helpers = {
  completeCall,
  completeChatReview,
  dailyHistoryRange,
  getChatEvaluationQuotaForDate,
  getCallListeningMinimum,
  getDailyQuota,
  getDailyChatEvaluationQuota,
  isDayOff,
  listDatesBetween,
  loadDailyTaskHistory,
  loadDailyTasks,
  normalizeChatReview,
  saveOdooValidation,
  saveBranchVisit,
  saveCallFeedback,
};
