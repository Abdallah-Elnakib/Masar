const { ObjectId } = require("mongodb");
const { getDashboardSummary } = require("../dashboard-summary.cjs");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../desktop-api.cjs");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_RECIPIENTS = 500;

function currentMonthKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function normalizedMonthKeys(monthCount, selectedMonth = currentMonthKey()) {
  const count = Number.isInteger(Number(monthCount))
    ? Math.max(1, Math.min(6, Number(monthCount)))
    : 3;
  const [year, month] = String(selectedMonth).split("-").map(Number);
  return Array.from({ length: count }, (_, index) => {
    const date = new Date(year, month - 1 - index, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

async function getVisibleTeamIds(database, user) {
  if (user.role === "Quality") {
    const teams = await database.collection("teams").find(
      { qualityOwnerId: String(user._id) },
      { projection: { _id: 1 } },
    ).toArray();
    return teams.map((team) => team._id);
  }
  if (user.role === "Team Leader") {
    return (Array.isArray(user.teamIds) ? user.teamIds : [])
      .filter((id) => ObjectId.isValid(String(id)))
      .map((id) => new ObjectId(String(id)));
  }
  return null;
}

async function buildEmployeeFilter(database, user, teamFilter = "") {
  const base = { employmentStatus: { $ne: "Resigned" } };
  const scopedTeamIds = await getVisibleTeamIds(database, user);
  let allowed = scopedTeamIds;
  const requested = String(teamFilter || "");
  if (requested && ObjectId.isValid(requested)) {
    const requestedId = new ObjectId(requested);
    if (allowed) {
      allowed = allowed.filter((id) => String(id) === String(requestedId));
    } else {
      allowed = [requestedId];
    }
  } else if (allowed) {
    // Keep the role scope when no valid team filter is supplied.
  } else if (requested) {
    allowed = [];
  }
  if (allowed) {
    return allowed.length
      ? { $and: [base, { teamId: { $in: allowed.flatMap((id) => [id, String(id)]) } }] }
      : { $and: [base, { teamId: { $in: [] } }] };
  }
  return base;
}

async function employeeIsVisible(database, user, employee) {
  if (!employee) return false;
  if (user.role === "Quality") {
    return Boolean(await database.collection("teams").findOne({
      $and: [
        { $or: [{ _id: employee.teamId }, { _id: String(employee.teamId) }] },
        { qualityOwnerId: String(user._id) },
      ],
    }, { projection: { _id: 1 } }));
  }
  if (user.role === "Team Leader") {
    return (Array.isArray(user.teamIds) ? user.teamIds : []).map(String).includes(String(employee.teamId));
  }
  return true;
}

function formatTalkTime(seconds) {
  const total = Math.max(0, Number(seconds) || 0);
  return `${Math.floor(total / 3600)}h ${Math.floor((total % 3600) / 60)}m`;
}

async function loadAlerts(database, access, input = {}) {
  const actor = access.user;
  const requestedMonths = Number(input.months);
  const months = Number.isInteger(requestedMonths) && requestedMonths >= 1 && requestedMonths <= 6
    ? requestedMonths
    : 3;
  const monthKeys = normalizedMonthKeys(months);
  const employeeFilter = await buildEmployeeFilter(database, actor, input.teamId);
  const summaries = [];
  for (let offset = 0; offset < monthKeys.length; offset += 6) {
    const batch = await Promise.all(monthKeys.slice(offset, offset + 6).map((month) =>
      getDashboardSummary(database, { month }, { employeeFilter }),
    ));
    summaries.push(...batch);
  }

  const firstSummary = summaries[0]?.employees || [];
  const actionPlans = firstSummary.length
    ? await database.collection("employees").find(
      { _id: { $in: firstSummary.map((employee) => new ObjectId(employee.id)) } },
      { projection: { _id: 1, actionPlan: 1 } },
    ).toArray()
    : [];
  const actionPlanById = new Map(actionPlans.map((employee) => [String(employee._id), employee.actionPlan || null]));

  const employeesWithAlerts = [];
  for (const first of firstSummary) {
    const monthlyData = [];
    let monthsInRedZone = 0;
    for (let index = 0; index < monthKeys.length; index += 1) {
      const month = monthKeys[index];
      const summary = summaries[index];
      const data = summary?.employees?.find((item) => item.id === first.id);
      if (!data) continue;
      const inRedZone = data.salesEnabled ? data.salesZone === "Red" : data.totalKpi < 80;
      if (inRedZone) monthsInRedZone += 1;
      monthlyData.push({
        month: new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
        monthKey: month,
        sales: Number(data.sales || 0),
        calls: Number(data.monthlyCalls || 0),
        qualityWeightedPercent: data.qualityWeight > 0 ? Number(data.qualityPercent || 0) : undefined,
        talkingTime: formatTalkTime(data.monthlyTalkingTime),
        kpi: Number(data.totalKpi || 0),
        inRedZone,
      });
    }
    const shouldInclude = input.includeCurrentRed === true
      ? monthlyData[0]?.inRedZone === true
      : monthsInRedZone >= (input.includeCurrentRed ? 1 : months);
    if (!shouldInclude) continue;
    employeesWithAlerts.push({
      id: first.id,
      fullName: first.fullName,
      code3cx: first.code3cx || "",
      awfarCode: first.awfarCode || "",
      email: first.email || "",
      teamName: first.teamName,
      teamId: first.teamId || "",
      teamLeaderEmail: first.teamLeaderEmail || "",
      teamLeaderName: first.teamLeaderName || "",
      hireDate: first.hireDate || null,
      employeeType: first.employeeType || "Agent",
      monthsInRedZone,
      performanceData: monthlyData,
      actionPlan: actionPlanById.get(first.id) || null,
    });
  }

  const visibleTeamIds = [...new Set(employeesWithAlerts.map((employee) => employee.teamId).filter(Boolean))];
  const teams = visibleTeamIds.length
    ? await database.collection("teams").find({
      _id: { $in: visibleTeamIds.map((id) => ObjectId.isValid(String(id)) ? new ObjectId(String(id)) : String(id)) },
    }).toArray()
    : [];
  return {
    ok: true,
    employees: employeesWithAlerts,
    months,
    teams: teams.map((team) => ({ id: String(team._id), teamName: team.teamName || "" })),
  };
}

async function loadRedZoneList(database, access, input = {}) {
  const actor = access.user;
  const today = new Date();
  const currentMonth = currentMonthKey(today);
  const requestedMonth = String(input.month || "");
  const selectedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth) && requestedMonth <= currentMonth
    ? requestedMonth
    : currentMonth;
  const requestedMonths = Number(input.months);
  const months = Number.isInteger(requestedMonths) && requestedMonths >= 1 && requestedMonths <= 6
    ? requestedMonths
    : 3;
  const monthKeys = normalizedMonthKeys(months, selectedMonth);
  const employeeFilter = await buildEmployeeFilter(database, actor, input.teamId);
  const summaries = [];
  for (const month of monthKeys) {
    const summary = await getDashboardSummary(database, { month }, { employeeFilter });
    summaries.push({ month, employees: summary.employees || [] });
  }
  const first = summaries[0]?.employees || [];
  const teamIds = await getVisibleTeamIds(database, actor);
  let teams;
  if (teamIds) {
    teams = await database.collection("teams").find({ _id: { $in: teamIds } }).toArray();
  } else {
    const filterTeamIds = [...new Set(first.map((employee) => String(employee.teamId)).filter(Boolean))]
      .map((id) => ObjectId.isValid(id) ? new ObjectId(id) : id);
    teams = filterTeamIds.length
      ? await database.collection("teams").find({ _id: { $in: filterTeamIds } }).toArray()
      : await database.collection("teams").find({}).toArray();
  }
  const teamById = new Map(teams.map((team) => [String(team._id), team]));
  const employees = first.map((data) => ({
    id: data.id,
    fullName: data.fullName || "",
    code3cx: data.code3cx || "",
    awfarCode: data.awfarCode || "",
    teamName: data.teamName || teamById.get(String(data.teamId))?.teamName || "Unassigned",
    teamId: String(data.teamId || ""),
    hireDate: data.hireDate || null,
    employeeType: data.employeeType || "Agent",
    sales: Number(data.sales || 0),
    salesZone: data.salesZone || "Yellow",
    monthsInRedZone: 1,
    performanceData: monthKeys.map((month, index) => {
      const row = summaries[index]?.employees?.find((item) => item.id === data.id);
      return {
        month: new Date(`${month}-01T00:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" }),
        monthKey: month,
        sales: Number(row?.sales || 0),
        salesZone: index === 0 ? (row?.salesZone || "Yellow") : null,
        inRedZone: index === 0 && row?.salesZone === "Red",
      };
    }),
  }));
  return {
    ok: true,
    employees,
    months,
    teams: teams.map((team) => ({ id: String(team._id), teamName: team.teamName || "" })),
  };
}

async function loadRedZoneProfile(database, access, input = {}) {
  const employeeId = String(input.employeeId || "");
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "Choose a valid employee profile." };
  const employee = await database.collection("employees").findOne({
    _id: new ObjectId(employeeId),
    employmentStatus: { $ne: "Resigned" },
  });
  if (!employee) return { ok: false, message: "This employee profile is no longer available." };
  if (!await employeeIsVisible(database, access.user, employee)) {
    return { ok: false, message: "This employee is outside your report access." };
  }
  const today = currentMonthKey();
  const monthValue = String(input.month || "");
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthValue) && monthValue <= today ? monthValue : today;
  const requestedMonths = Number(input.months);
  const monthCount = Number.isInteger(requestedMonths) && requestedMonths >= 1 && requestedMonths <= 6
    ? requestedMonths
    : 3;
  const hireValue = String(employee.hireDate || "");
  const hireMonth = /^\d{4}-(0[1-9]|1[0-2])/.test(hireValue) ? hireValue.slice(0, 7) : "";
  if (input.allHistory === true && !hireMonth) {
    return { ok: false, message: "A valid hire date is required to load the employee's full history." };
  }
  const monthKeys = normalizedMonthKeys(monthCount, month);
  if (input.allHistory === true && hireMonth <= month) {
    const [year, monthNumber] = month.split("-").map(Number);
    const [hireYear, hireMonthNumber] = hireMonth.split("-").map(Number);
    const count = Math.max(1, (year - hireYear) * 12 + monthNumber - hireMonthNumber + 1);
    const allKeys = normalizedMonthKeys(count, month);
    monthKeys.splice(0, monthKeys.length, ...allKeys);
  }

  const summaries = [];
  for (let offset = 0; offset < monthKeys.length; offset += 6) {
    const batch = await Promise.all(monthKeys.slice(offset, offset + 6).map(async (monthKey) => {
      const summary = await getDashboardSummary(database, { month: monthKey }, {
        employeeFilter: { _id: employee._id, employmentStatus: { $ne: "Resigned" } },
      });
      const data = summary.employees?.find((item) => String(item.id) === employeeId);
      return {
        monthKey,
        metrics: data ? {
          sales: Number(data.sales || 0),
          salesZone: data.salesZone || "—",
          talkingTime: Number(data.monthlyTalkingTime || 0),
          answeredCalls: Number(data.monthlyCalls || 0),
          missedCalls: Number(data.monthlyMissedCalls || 0),
          kpi: Number(data.totalKpi || 0),
          quality: data.evaluatedCalls > 0 ? Number(data.qualityScore || 0) : null,
          evaluatedCalls: Number(data.evaluatedCalls || 0),
          customKpis: Array.isArray(data.customKpis) ? data.customKpis.map((kpi) => ({
            name: String(kpi.name || ""),
            actual: Number(kpi.actual || 0),
            target: Number(kpi.target || 0),
            percent: Number(kpi.percent || 0),
          })) : [],
        } : null,
      };
    }));
    summaries.push(...batch);
  }

  const oldest = monthKeys[monthKeys.length - 1];
  const [oldYear, oldMonth] = oldest.split("-").map(Number);
  const [selectedYear, selectedMonth] = month.split("-").map(Number);
  const coachingStart = new Date(Date.UTC(oldYear, oldMonth - 1, 1));
  const coachingEnd = new Date(Date.UTC(selectedYear, selectedMonth, 1));
  const canViewCoaching = access.user.role === "Admin" || access.permissions.pages.includes("Coaching");
  const canViewCallEvaluations = access.user.role === "Admin"
    || access.permissions.canEvaluate
    || access.permissions.canViewQualityEvaluation;
  const [coachingReports, qualityEvaluations] = await Promise.all([
    canViewCoaching ? database.collection("coachingReports").find({
      employeeId: employee._id,
      createdAt: { $gte: coachingStart, $lt: coachingEnd },
    }).sort({ createdAt: -1 }).toArray() : [],
    canViewCallEvaluations ? database.collection("qualityCallEvaluations").find({
      employeeId: employee._id,
      month: { $in: monthKeys },
    }).sort({ month: -1, callIndex: 1 }).toArray() : [],
  ]);
  return {
    ok: true,
    months: summaries,
    coaching: coachingReports.map((report) => ({
      id: String(report._id),
      coachingDone: String(report.coachingDone || ""),
      nextSteps: String(report.nextSteps || ""),
      authorName: String(report.authorName || ""),
      createdAt: report.createdAt || null,
    })),
    callEvaluations: qualityEvaluations.map((evaluation) => ({
      id: String(evaluation._id),
      monthKey: String(evaluation.month || ""),
      callIndex: Number(evaluation.callIndex || 0),
      callReference: String(evaluation.callReference || ""),
      formName: String(evaluation.formSnapshot?.name || (evaluation.formId ? "Saved form" : "Direct evaluation")),
      score: Number(evaluation.score || 0),
      updatedAt: evaluation.updatedAt || null,
    })),
  };
}

async function loadRedZoneNotes(database, access) {
  const actor = access.user;
  const permissions = access.permissions;
  const canViewQuality = actor.role === "Admin" || permissions.canViewRedZoneQuality || permissions.canEditRedZoneQuality;
  const canViewLeader = actor.role === "Admin" || permissions.canViewRedZoneLeader || permissions.canEditRedZoneLeader;
  let employeeQuery = {};
  if (actor.role === "Quality") {
    const teams = await database.collection("teams").find(
      { qualityOwnerId: String(actor._id) },
      { projection: { _id: 1 } },
    ).toArray();
    employeeQuery.teamId = { $in: teams.flatMap((team) => [team._id, String(team._id)]) };
  } else if (actor.role === "Team Leader") {
    const teamIds = (Array.isArray(actor.teamIds) ? actor.teamIds : [])
      .filter((id) => ObjectId.isValid(String(id)));
    employeeQuery.teamId = { $in: teamIds.flatMap((id) => [new ObjectId(String(id)), String(id)]) };
  }
  const visibleEmployees = await database.collection("employees").find(employeeQuery, { projection: { _id: 1 } }).toArray();
  const visibleIds = new Set(visibleEmployees.map((employee) => String(employee._id)));
  const notes = await database.collection("redZoneReportNotes").find({}).toArray();
  return {
    ok: true,
    permissions: {
      canViewQuality,
      canEditQuality: actor.role === "Admin" || permissions.canEditRedZoneQuality,
      canViewLeader,
      canEditLeader: actor.role === "Admin" || permissions.canEditRedZoneLeader,
    },
    notes: notes.filter((note) => visibleIds.has(String(note.employeeId))).map((note) => ({
      employeeId: String(note.employeeId),
      month: String(note.month || ""),
      createdAt: note.createdAt || note._id?.getTimestamp?.() || null,
      updatedAt: note.updatedAt || null,
      qualityComment: canViewQuality ? String(note.qualityComment || "") : "",
      qualityRecommendation: canViewQuality ? String(note.qualityRecommendation || "") : "",
      leaderComment: canViewLeader ? String(note.leaderComment || "") : "",
      leaderRecommendation: canViewLeader ? String(note.leaderRecommendation || "") : "",
    })),
  };
}

async function saveRedZoneNotes(database, access, input = {}) {
  const actor = access.user;
  const permissions = access.permissions;
  const employeeId = String(input.employeeId || "");
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "Invalid employee." };
  const employee = await database.collection("employees").findOne(
    { _id: new ObjectId(employeeId) },
    { projection: { teamId: 1 } },
  );
  if (!employee) return { ok: false, message: "Employee not found." };
  const month = String(input.month || "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return { ok: false, message: "Choose a valid month for these notes." };
  }
  if (!await employeeIsVisible(database, actor, employee)) {
    return { ok: false, message: "You cannot update notes for this employee." };
  }
  let allowed = actor.role === "Admin"
    || permissions.canEditRedZoneQuality
    || permissions.canEditRedZoneLeader;
  if (!allowed) return { ok: false, message: "You cannot update notes for this employee." };

  const savedAt = new Date();
  const update = { updatedAt: savedAt, updatedBy: String(actor._id) };
  if (actor.role === "Admin" || permissions.canEditRedZoneQuality) {
    update.qualityComment = String(input.qualityComment || "").trim();
    update.qualityRecommendation = String(input.qualityRecommendation || "").trim();
  }
  if (actor.role === "Admin" || permissions.canEditRedZoneLeader) {
    update.leaderComment = String(input.leaderComment || "").trim();
    update.leaderRecommendation = String(input.leaderRecommendation || "").trim();
  }
  await database.collection("redZoneReportNotes").updateOne(
    { employeeId, month },
    { $set: update, $setOnInsert: { createdAt: savedAt } },
    { upsert: true },
  );
  return { ok: true, updatedAt: savedAt };
}

async function saveActionPlan(database, access, input = {}) {
  const employeeId = String(input.employeeId || "");
  if (!ObjectId.isValid(employeeId)) return { ok: false, message: "Invalid employee ID." };
  const employee = await database.collection("employees").findOne(
    { _id: new ObjectId(employeeId) },
    { projection: { _id: 1, fullName: 1, teamId: 1 } },
  );
  if (!employee) return { ok: false, message: "Employee not found." };
  if (!await employeeIsVisible(database, access.user, employee)) {
    return { ok: false, message: "This employee is outside your access." };
  }
  const now = new Date();
  await database.collection("employees").updateOne(
    { _id: employee._id },
    {
      $set: {
        actionPlan: {
          strengths: String(input.strengths || "").trim(),
          weaknesses: String(input.weaknesses || "").trim(),
          nextSteps: String(input.nextSteps || "").trim(),
          updatedAt: now,
        },
        updatedAt: now,
      },
    },
  );
  await createWorkspaceNotification(database, access, {
    type: "action_plan_created",
    title: "Employee action plan updated",
    message: `An action plan was saved for ${employee.fullName || "an employee"}.`,
    teamId: employee.teamId,
    employeeId: employee._id,
  });
  return { ok: true, message: "Action Plan saved successfully." };
}

async function getAlertCount(database, access, input = {}) {
  const result = await loadAlerts(database, access, {
    months: input.months,
    teamId: input.teamId,
  });
  return { ok: result.ok, count: result.employees?.length || 0 };
}

async function getAlertHistory(database, access, input = {}) {
  const targetMonth = String(input.month || "");
  if (!targetMonth || !/^\d{4}-\d{2}$/.test(targetMonth)
    || !/^(0[1-9]|1[0-2])$/.test(targetMonth.slice(5))) {
    return { ok: false, message: "Invalid month format. Use YYYY-MM." };
  }
  const employeeFilter = await buildEmployeeFilter(database, access.user, input.teamId);
  const summary = await getDashboardSummary(database, { month: targetMonth }, { employeeFilter });
  return {
    ok: true,
    month: targetMonth,
    employees: (summary.employees || []).map((employee) => ({
      employeeId: employee.id,
      fullName: employee.fullName,
      email: employee.email || "",
      teamName: employee.teamName,
      month: targetMonth,
      sales: Number(employee.sales || 0),
      calls: Number(employee.monthlyCalls || 0),
      qualityScore: Number(employee.qualityScore || 0),
      evaluatedCalls: Number(employee.evaluatedCalls || 0),
      kpi: Number(employee.totalKpi || 0),
      inRedZone: employee.salesEnabled ? employee.salesZone === "Red" : employee.totalKpi < 80,
    })),
  };
}

function escapeEmailHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatNumber(value, decimals = 0) {
  return Number(value || 0).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

async function sendWarningEmail(database, access, input = {}) {
  const recipients = Array.isArray(input.recipients) ? input.recipients : [];
  if (!recipients.length) return { ok: false, message: "No recipients selected." };
  const cc = Array.isArray(input.cc) ? input.cc : [];
  const dataOptions = input.dataOptions && typeof input.dataOptions === "object" ? input.dataOptions : {};
  const requestedIds = [...new Set(recipients.map((employee) => String(employee?.id || "")).filter(Boolean))];
  if (!requestedIds.length) return { ok: false, message: "No recipients selected." };
  const alertData = await loadAlerts(database, access, {
    months: input.months,
    teamId: input.teamId,
  });
  const allowed = new Map(alertData.employees.map((employee) => [employee.id, employee]));
  const selected = requestedIds.map((id) => allowed.get(id)).filter(Boolean);
  if (!selected.length) return { ok: false, message: "No authorized alert recipients were selected." };

  const allEmails = new Set();
  for (const employee of selected) {
    if (EMAIL_PATTERN.test(String(employee.email || ""))) allEmails.add(String(employee.email).trim());
    if (EMAIL_PATTERN.test(String(employee.teamLeaderEmail || ""))) allEmails.add(String(employee.teamLeaderEmail).trim());
  }
  for (const email of cc) {
    if (EMAIL_PATTERN.test(String(email || "").trim())) allEmails.add(String(email).trim());
  }
  const emailList = [...allEmails];
  if (!emailList.length) return { ok: false, message: "No valid email addresses found." };
  if (emailList.length > MAX_EMAIL_RECIPIENTS) return { ok: false, message: "Too many email recipients." };

  const months = Number(alertData.months) || 3;
  const employeeRows = selected.map((employee) => {
    let performanceTable = "";
    if (dataOptions.includePerformanceMetrics && Array.isArray(employee.performanceData)) {
      const headers = [
        '<th style="padding:8px">Month</th>',
        dataOptions.includeSales ? '<th style="padding:8px">Sales</th>' : "",
        dataOptions.includeCalls ? '<th style="padding:8px">Calls</th>' : "",
        dataOptions.includeQualityPercent ? '<th style="padding:8px">Quality %</th>' : "",
        dataOptions.includeTalkTime ? '<th style="padding:8px">Talk Time</th>' : "",
        dataOptions.includeKPI ? '<th style="padding:8px">Total KPI</th>' : "",
      ].join("");
      const rows = employee.performanceData.map((month) =>
        `<tr><td>${escapeEmailHtml(month.month)}${month.inRedZone ? " ⚠️" : ""}</td>`
        + (dataOptions.includeSales ? `<td>${formatNumber(month.sales)}</td>` : "")
        + (dataOptions.includeCalls ? `<td>${formatNumber(month.calls)}</td>` : "")
        + (dataOptions.includeQualityPercent ? `<td>${month.qualityWeightedPercent !== undefined ? `${formatNumber(month.qualityWeightedPercent)}%` : "—"}</td>` : "")
        + (dataOptions.includeTalkTime ? `<td>${escapeEmailHtml(month.talkingTime)}</td>` : "")
        + (dataOptions.includeKPI ? `<td>${formatNumber(month.kpi)}%</td>` : "")
        + "</tr>",
      ).join("");
      performanceTable = `<table style="width:100%;border-collapse:collapse"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
    }
    let actionPlan = "";
    if (dataOptions.includeActionPlan && employee.actionPlan) {
      actionPlan = `<div><strong>Strengths:</strong> ${escapeEmailHtml(employee.actionPlan.strengths)}`
        + `<br><strong>Weaknesses:</strong> ${escapeEmailHtml(employee.actionPlan.weaknesses)}`
        + `<br><strong>Next Steps:</strong> ${escapeEmailHtml(employee.actionPlan.nextSteps)}</div>`;
    }
    return `<div style="margin-bottom:24px;border:2px solid #dc2626;padding:16px;border-radius:8px">
      <h3>${escapeEmailHtml(employee.fullName)}</h3>
      ${dataOptions.includeEmployeeData ? `<p>${escapeEmailHtml(employee.teamName)} • ${escapeEmailHtml(employee.employeeType)} • 3CX: ${escapeEmailHtml(employee.code3cx || "—")} • Awfar: ${escapeEmailHtml(employee.awfarCode || "—")}</p>` : ""}
      ${performanceTable}${actionPlan}</div>`;
  }).join("");

  const subject = `⚠️ PERFORMANCE WARNING ALERT - ${selected.length} Employee${selected.length > 1 ? "s" : ""} at Risk`;
  const html = `<html><body style="font-family:Segoe UI,Arial,sans-serif"><h1>PERFORMANCE WARNING</h1><p>${selected.length} employee(s) require attention.</p>${employeeRows}</body></html>`;
  const text = `PERFORMANCE WARNING ALERT\n\n${selected.length} employee(s) have been in the RED ZONE for ${months} month(s) or more.\n\nImmediate action is required to improve performance.`;

  try {
    const response = await fetch("https://masar-awfar-service.vercel.app/api/send-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId: String(access.user._id),
        sessionId: access.sessionId,
        purpose: "warning-alert",
        mail: { to: emailList.join(", "), subject, text, html },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.message || `Central email service failed (HTTP ${response.status}).`);
  } catch (error) {
    return { ok: false, message: `Email could not be sent: ${error.message}` };
  }

  await createWorkspaceNotification(database, access, {
    type: "warning_email_sent",
    title: "Warning email sent",
    message: `A red-zone warning email was sent for ${selected.length} employee(s).`,
    metadata: { months, recipientCount: selected.length },
  });
  return { ok: true, message: `Warning email sent successfully to ${emailList.length} recipient(s).` };
}

async function createWorkspaceNotification(database, access, {
  type,
  title,
  message,
  teamId = null,
  employeeId = null,
  metadata = {},
}) {
  const recipientIds = new Set();
  const privileged = await database.collection("users").find(
    { isActive: { $ne: false }, role: { $in: ["Admin", "Manager"] } },
    { projection: { _id: 1 } },
  ).toArray();
  privileged.forEach((user) => recipientIds.add(String(user._id)));
  recipientIds.delete(String(access.user._id));
  if (!recipientIds.size) return null;
  const now = new Date();
  const notification = {
    type: String(type || "general").slice(0, 40),
    title: String(title || "New notification").slice(0, 160),
    message: String(message || "").slice(0, 500),
    page: "Alerts",
    teamId: teamId ? String(teamId) : null,
    employeeId: employeeId ? String(employeeId) : null,
    senderId: String(access.user._id),
    recipientIds: [...recipientIds],
    readBy: [],
    deletedBy: [],
    metadata,
    createdAt: now,
  };
  const result = await database.collection("notifications").insertOne(notification);
  notification.id = String(result.insertedId);
  return notification;
}

module.exports = async function desktopAlerts(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const input = request.body || {};
    const action = String(input.action || "");
    const redZoneActions = new Set([
      "red-zone-report:list",
      "red-zone-report:profile",
      "red-zone-report:notes-list",
      "red-zone-report:notes-save",
    ]);
    const requiredPage = redZoneActions.has(action) ? "Red Zone Report" : "Alerts";
    const access = await authorizeSession(request, database, requiredPage);
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });

    if (action === "red-zone-report:list") {
      return sendJson(response, 200, await loadRedZoneList(database, access, input));
    }
    if (action === "red-zone-report:profile") {
      return sendJson(response, 200, await loadRedZoneProfile(database, access, input));
    }
    if (action === "red-zone-report:notes-list") {
      return sendJson(response, 200, await loadRedZoneNotes(database, access));
    }
    if (action === "red-zone-report:notes-save") {
      return sendJson(response, 200, await saveRedZoneNotes(database, access, input));
    }
    if (action === "alerts:list") {
      return sendJson(response, 200, await loadAlerts(database, access, input));
    }
    if (action === "alerts:saveActionPlan") {
      return sendJson(response, 200, await saveActionPlan(database, access, input));
    }
    if (action === "alerts:sendWarningEmail") {
      return sendJson(response, 200, await sendWarningEmail(database, access, input));
    }
    if (action === "alerts:getCount") {
      return sendJson(response, 200, await getAlertCount(database, access, input));
    }
    if (action === "alerts:getHistory") {
      return sendJson(response, 200, await getAlertHistory(database, access, input));
    }
    return sendJson(response, 400, { ok: false, message: "Unsupported Alerts or Red Zone operation." });
  } catch (error) {
    console.error("Central Alerts request failed:", error?.name || "AlertsError", error?.code || "");
    return sendJson(response, 503, {
      ok: false,
      message: "Alerts and Red Zone data could not be loaded from the central service.",
    });
  }
};

module.exports.helpers = {
  buildEmployeeFilter,
  currentMonthKey,
  escapeEmailHtml,
  formatNumber,
  formatTalkTime,
  getAlertCount,
  getAlertHistory,
  getVisibleTeamIds,
  loadAlerts,
  loadRedZoneList,
  loadRedZoneNotes,
  loadRedZoneProfile,
  normalizedMonthKeys,
  saveActionPlan,
  saveRedZoneNotes,
  sendWarningEmail,
};
