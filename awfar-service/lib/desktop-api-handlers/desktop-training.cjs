const { ObjectId } = require("mongodb");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../desktop-api.cjs");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMAIL_API_URL = "https://masar-awfar-service.vercel.app/api/send-email";

class TrainingValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "TrainingValidationError";
  }
}

function canAccessTrainingTeam(access, teamId) {
  return access.unrestricted || access.teamIds.includes(String(teamId || ""));
}

async function getTrainingAccess(database, authorization, requiredPermission = "") {
  const actor = authorization.user;
  const permissions = authorization.permissions;
  if (!actor || (actor.role !== "Admin" && !permissions.pages.includes("Training"))) {
    return { ok: false, message: "Your account does not have permission to access Training." };
  }
  if (requiredPermission && actor.role !== "Admin" && !permissions[requiredPermission]) {
    return {
      ok: false,
      message: requiredPermission === "canManageEmployees"
        ? "Your account does not have permission to manage employee data."
        : "Your account does not have permission to evaluate training.",
    };
  }

  let teamFilter;
  const unrestricted = actor.role === "Admin" || actor.role === "Manager";
  if (unrestricted) {
    teamFilter = {};
  } else if (actor.role === "Quality") {
    teamFilter = { qualityOwnerId: String(actor._id) };
  } else if (actor.role === "Team Leader") {
    const assignedTeamIds = (Array.isArray(actor.teamIds) ? actor.teamIds : [])
      .filter((id) => ObjectId.isValid(String(id)))
      .map((id) => new ObjectId(String(id)));
    teamFilter = { _id: { $in: assignedTeamIds } };
  } else if (permissions.canManageEmployees) {
    teamFilter = {};
  } else {
    return { ok: false, message: "Training access is not configured for this account." };
  }

  const teams = await database.collection("teams")
    .find(teamFilter, { projection: { teamName: 1, qualityOwnerId: 1 } })
    .sort({ teamName: 1 })
    .toArray();
  return {
    ok: true,
    actor,
    permissions,
    userId: String(actor._id),
    teams,
    teamIds: teams.map((team) => String(team._id)),
    unrestricted,
  };
}

function normalizeEmailList(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[\s,;]+/);
  const emails = [...new Set(values.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
  if (emails.some((email) => !EMAIL_PATTERN.test(email))) {
    throw new TrainingValidationError("Enter valid email addresses in the CC field.");
  }
  return emails;
}

function normalizeFormAnswers(form, input = {}) {
  const source = input.answers && typeof input.answers === "object" ? input.answers : {};
  const answers = {};
  for (const question of form.questions) {
    const value = source[question.id];
    if (question.type === "multi") {
      const selected = Array.isArray(value) ? [...new Set(value.map(String))] : [];
      if (question.required && selected.length === 0) throw new TrainingValidationError(`Answer: ${question.label}`);
      if (selected.some((answer) => !question.options.includes(answer))) {
        throw new TrainingValidationError(`Choose valid options for: ${question.label}`);
      }
      answers[question.id] = selected;
      continue;
    }

    const answer = String(value ?? "").trim();
    if (question.required && !answer) throw new TrainingValidationError(`Answer: ${question.label}`);
    if (question.type === "single" && answer && !question.options.includes(answer)) {
      throw new TrainingValidationError(`Choose a valid option for: ${question.label}`);
    }
    if (question.type === "date" && answer) {
      const parsed = new Date(`${answer}T00:00:00.000Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(answer)
        || Number.isNaN(parsed.getTime())
        || parsed.toISOString().slice(0, 10) !== answer) {
        throw new TrainingValidationError(`Enter a valid date for: ${question.label}`);
      }
    }
    if (question.type === "text" && answer.length > 5000) {
      throw new TrainingValidationError(`Answers cannot exceed 5,000 characters: ${question.label}`);
    }
    answers[question.id] = answer;
  }
  return answers;
}

function calculateQualityScore(form, answers) {
  let earnedPoints = 0;
  let maximumPoints = 0;
  for (const question of form.questions) {
    if (!question.scored || !["single", "multi"].includes(question.type)) continue;
    const points = question.options.map((_, index) => Number(question.optionScores?.[index] || 0));
    const selected = question.type === "multi"
      ? (Array.isArray(answers[question.id]) ? answers[question.id] : [])
      : [answers[question.id]];
    if (!selected.length || (question.type === "single" && !String(selected[0] || "").trim())) continue;
    maximumPoints += question.type === "single"
      ? Math.max(...points)
      : points.reduce((total, value) => total + value, 0);
    earnedPoints += question.options.reduce(
      (total, option, index) => total + (selected.includes(option) ? points[index] : 0),
      0,
    );
  }
  if (maximumPoints <= 0) {
    throw new TrainingValidationError("This form has no scored choices. Ask an administrator to configure its scoring.");
  }
  return Math.round((earnedPoints / maximumPoints) * 10000) / 100;
}

function escapeEmailHtml(value) {
  return String(value ?? "—")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;")
    .replaceAll("\n", "<br>");
}

async function sendCentralEmail(access, purpose, mail) {
  const response = await fetch(EMAIL_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      userId: String(access.user._id),
      sessionId: access.sessionId,
      purpose,
      mail,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result?.ok) {
    throw new Error(result?.message || `Central email service failed (HTTP ${response.status}).`);
  }
  return result;
}

async function sendTrainingEvaluationEmail(access, employee, team, evaluation) {
  const recipients = [...new Set([employee.email, team.teamLeader?.email]
    .map((email) => String(email || "").trim().toLowerCase())
    .filter((email) => EMAIL_PATTERN.test(email)))];
  if (!recipients.length) {
    return { state: "no_recipients", message: "No employee or team leader email is configured." };
  }
  const { form, answers } = evaluation;
  const questionRows = form.questions.map((question, index) => `
    <tr>
      <td>${index + 1}. ${escapeEmailHtml(question.label)}</td>
      <td>${escapeEmailHtml(Array.isArray(answers?.[question.id]) ? answers[question.id].join(", ") : answers?.[question.id] || "—")}</td>
    </tr>`).join("");
  const subject = `Quality call evaluation | ${employee.fullName} | Call ${evaluation.callIndex}`;
  await sendCentralEmail(access, "training-result", {
    to: recipients,
    cc: evaluation.cc.filter((email) => !recipients.includes(email)),
    subject,
    text: `Training call evaluation completed for ${employee.fullName}. Evaluated call: Call ${evaluation.callIndex}. Call reference: ${evaluation.callReference || `Call ${evaluation.callIndex}`}. Score: ${evaluation.score}/100.\n\n${evaluation.feedback}`,
    html: `<!doctype html><html><body style="font-family:Segoe UI,Arial,sans-serif;color:#24392d">
      <h1>Training call evaluation completed</h1>
      <p><strong>Employee:</strong> ${escapeEmailHtml(employee.fullName)}</p>
      <p><strong>Team:</strong> ${escapeEmailHtml(team.teamName)}</p>
      <p><strong>Call:</strong> ${evaluation.callIndex} · <strong>Score:</strong> ${evaluation.score}/100</p>
      <p><strong>Call reference:</strong> ${escapeEmailHtml(evaluation.callReference || `Call ${evaluation.callIndex}`)}</p>
      <h2>${escapeEmailHtml(form.name)}</h2><table>${questionRows}</table>
      <h2>Evaluator feedback</h2><p>${escapeEmailHtml(evaluation.feedback)}</p>
    </body></html>`,
  });
  return { state: "sent", message: `Sent to ${recipients.join(", ")}.` };
}

async function createTrainingNotification(database, details) {
  const recipients = new Set();
  const users = database.collection("users");
  const roles = details.recipientRoles || ["Admin", "Manager"];
  const privileged = await users.find(
    roles.includes("all") ? { isActive: { $ne: false } } : { isActive: { $ne: false }, role: { $in: roles } },
    { projection: { _id: 1 } },
  ).toArray();
  privileged.forEach((user) => recipients.add(String(user._id)));
  if (details.teamId && ObjectId.isValid(String(details.teamId))) {
    const team = await database.collection("teams").findOne(
      { _id: new ObjectId(String(details.teamId)) },
      { projection: { _id: 1, qualityOwnerId: 1, teamLeader: 1 } },
    );
    if (team?.qualityOwnerId) recipients.add(String(team.qualityOwnerId));
    if (team?.teamLeader?.email) {
      const leader = await users.findOne({
        isActive: { $ne: false },
        isLocked: { $ne: true },
        role: "Team Leader",
        $or: [
          { emailLower: String(team.teamLeader.email).toLowerCase() },
          { email: String(team.teamLeader.email).toLowerCase() },
        ],
      }, { projection: { _id: 1 } });
      if (leader) recipients.add(String(leader._id));
    }
    if (team?._id) {
      const leaders = await users.find({
        isActive: { $ne: false },
        isLocked: { $ne: true },
        role: "Team Leader",
        $or: [{ teamIds: String(team._id) }, { teamIds: team._id }],
      }, { projection: { _id: 1 } }).toArray();
      leaders.forEach((leader) => recipients.add(String(leader._id)));
    }
  }
  if (details.senderId) recipients.delete(String(details.senderId));
  if (!recipients.size) return null;
  const notification = {
    type: String(details.type || "general").slice(0, 40),
    title: String(details.title || "New notification").slice(0, 160),
    message: String(details.message || "").slice(0, 500),
    page: "Training",
    teamId: details.teamId ? String(details.teamId) : null,
    employeeId: details.employeeId ? String(details.employeeId) : null,
    senderId: details.senderId ? String(details.senderId) : null,
    recipientIds: [...recipients],
    readBy: [],
    deletedBy: [],
    metadata: details.metadata || {},
    createdAt: new Date(),
  };
  const notifications = database.collection("notifications");
  await ensureTrainingNotificationIndexes(notifications);
  let result;
  try {
    result = await notifications.insertOne(notification);
  } catch (error) {
    if (error.code !== 171 && !/cannot index parallel arrays/i.test(error.message || "")) throw error;
    await ensureTrainingNotificationIndexes(notifications);
    result = await notifications.insertOne(notification);
  }
  notification.id = String(result.insertedId);
  return notification;
}

async function ensureTrainingNotificationIndexes(notifications) {
  let indexes;
  try {
    indexes = await notifications.listIndexes().toArray();
  } catch (error) {
    if (error.code !== 26) throw error;
    await notifications.createIndex(
      { recipientIds: 1, createdAt: -1 },
      { name: "notifications_recipient_created" },
    );
    indexes = await notifications.listIndexes().toArray();
  }
  const incompatibleIndexes = indexes.filter((index) => {
    const keys = Object.keys(index.key || {});
    return keys.includes("recipientIds") && keys.includes("deletedBy");
  });
  for (const index of incompatibleIndexes) {
    await notifications.dropIndex(index.name);
    console.warn(`Removed incompatible notification index: ${index.name}`);
  }
  const hasRecipientDateIndex = indexes.some((index) => (
    index.key?.recipientIds === 1 && index.key?.createdAt === -1
    && Object.keys(index.key).length === 2
  ));
  if (!hasRecipientDateIndex) {
    await notifications.createIndex(
      { recipientIds: 1, createdAt: -1 },
      { name: "notifications_recipient_created" },
    );
  }
}

function serializeEvaluations(evaluations) {
  return (evaluations || []).map((evaluation) => ({
    ...evaluation,
    formId: evaluation.formId?.toString() || null,
  }));
}

async function listTrainees(database, access) {
  const teamRefs = access.teams.flatMap((team) => [team._id, String(team._id)]);
  const trainees = await database.collection("trainees").find({
    $or: [
      { status: { $ne: "passed" } },
      { status: "passed", approvalStatus: "pending" },
    ],
    ...(access.unrestricted ? {} : { teamId: { $in: teamRefs } }),
  }, {
    projection: {
      _id: 1, employeeId: 1, teamId: 1, status: 1, approvalStatus: 1,
      callsEvaluated: 1, scores: 1, averageScore: 1, evaluations: 1,
      createdAt: 1, completedAt: 1,
    },
  }).sort({ createdAt: -1 }).toArray();

  const employeeIds = [...new Set(trainees.map((trainee) => String(trainee.employeeId || ""))
    .filter((id) => ObjectId.isValid(id)))].map((id) => new ObjectId(id));
  const employees = await database.collection("employees").find({
    _id: { $in: employeeIds },
    ...(access.unrestricted ? {} : { teamId: { $in: teamRefs } }),
  }, {
    projection: { _id: 1, fullName: 1, teamId: 1, awfarCode: 1, code3cx: 1 },
  }).toArray();
  const visibleEmployeeIds = new Set(employees.map((employee) => String(employee._id)));
  const visibleTrainees = access.unrestricted
    ? trainees
    : trainees.filter((trainee) => visibleEmployeeIds.has(String(trainee.employeeId || "")));
  const teamMap = new Map(access.teams.map((team) => [String(team._id), team]));
  const employeeMap = new Map(employees.map((employee) => [String(employee._id), employee]));
  return {
    ok: true,
    trainees: visibleTrainees.map((trainee) => {
      const employee = employeeMap.get(String(trainee.employeeId || ""));
      const team = teamMap.get(String(trainee.teamId || ""));
      return {
        id: String(trainee._id),
        employeeId: trainee.employeeId?.toString(),
        teamId: trainee.teamId?.toString(),
        fullName: employee?.fullName || "Unknown (Employee not found)",
        teamName: team?.teamName || "Unknown",
        canApprove: access.actor.role === "Admin"
          || (access.actor.role === "Quality" && String(team?.qualityOwnerId || "") === String(access.actor._id)),
        awfarCode: employee?.awfarCode || "",
        code3cx: employee?.code3cx || "",
        status: trainee.status || "in_progress",
        approvalStatus: trainee.approvalStatus || "",
        callsEvaluated: trainee.callsEvaluated || 0,
        scores: trainee.scores || [],
        evaluations: serializeEvaluations(trainee.evaluations),
        averageScore: trainee.averageScore || 0,
        createdAt: trainee.createdAt,
        completedAt: trainee.completedAt,
      };
    }),
    teams: access.teams.map((team) => ({ id: String(team._id), teamName: team.teamName })),
  };
}

async function addTrainee(database, access, input) {
  const employeeIdText = String(input.employeeId || "");
  const teamIdText = String(input.teamId || "");
  if (!ObjectId.isValid(employeeIdText) || !ObjectId.isValid(teamIdText)) {
    return { ok: false, message: "Choose an employee and team that are still available." };
  }
  const employeeId = new ObjectId(employeeIdText);
  const team = access.teams.find((item) => String(item._id) === teamIdText);
  if (!team) return { ok: false, message: "Your account does not have access to the selected team." };
  const employee = await database.collection("employees").findOne({
    _id: employeeId,
    employmentStatus: "Active",
  });
  if (!employee) return { ok: false, message: "Employee not found." };
  if (String(employee.teamId || "") !== teamIdText) {
    return { ok: false, message: "The employee does not belong to the selected team." };
  }
  const now = new Date();
  const employeeUpdate = await database.collection("employees").updateOne(
    { _id: employeeId, teamId: team._id, employmentStatus: "Active" },
    { $set: { employmentStatus: "Training", updatedAt: now } },
  );
  if (!employeeUpdate.matchedCount) {
    return { ok: false, message: "The employee is no longer available for training." };
  }

  let result;
  try {
    result = await database.collection("trainees").insertOne({
      employeeId,
      teamId: team._id,
      status: "in_progress",
      callsEvaluated: 0,
      scores: [],
      averageScore: 0,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    const restored = await database.collection("employees").updateOne(
      { _id: employeeId, employmentStatus: "Training" },
      { $set: { employmentStatus: "Active", updatedAt: new Date() } },
    );
    if (!restored.matchedCount) {
      console.error("Could not restore employee status after trainee creation failed:", employeeId.toString());
    }
    throw error;
  }
  await createTrainingNotification(database, {
    type: "trainee_added",
    title: "Employee moved to training",
    message: `${employee.fullName || "An employee"} was added to training.`,
    teamId: team._id,
    employeeId: employeeId.toString(),
    senderId: access.userId,
    metadata: { employeeName: employee.fullName || "", teamName: team.teamName || "" },
  }).catch((error) => console.error("Could not create training notification:", error.message));
  return { ok: true, id: String(result.insertedId) };
}

async function saveCallEvaluation(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) throw new TrainingValidationError("This trainee is no longer available.");
  const traineeId = new ObjectId(traineeIdText);
  const trainee = await database.collection("trainees").findOne({ _id: traineeId });
  if (!trainee) return { ok: false, message: "Trainee not found." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  if (!["in_progress", "retry"].includes(trainee.status)) {
    return { ok: false, message: "This trainee's training cycle is already complete." };
  }
  const callIndex = Number(input.evaluation?.callIndex);
  if (!Number.isInteger(callIndex) || callIndex < 1 || callIndex > 3) {
    throw new TrainingValidationError("Training evaluation call number must be between 1 and 3.");
  }
  const savedEvaluations = Array.isArray(trainee.evaluations) ? trainee.evaluations : [];
  if (savedEvaluations.some((evaluation) => Number(evaluation.callIndex) === callIndex)) {
    return { ok: false, message: `Training call ${callIndex} has already been evaluated.` };
  }
  const nextCallIndex = savedEvaluations.length + 1;
  if (callIndex !== nextCallIndex) {
    throw new TrainingValidationError(`Evaluate training call ${nextCallIndex} next.`);
  }
  if (Number(trainee.callsEvaluated || 0) !== savedEvaluations.length) {
    throw new TrainingValidationError("Training progress is out of sync. Refresh the trainee list and try again.");
  }

  const employee = await database.collection("employees").findOne({ _id: trainee.employeeId });
  if (!employee) return { ok: false, message: "Employee not found." };
  const team = await database.collection("teams").findOne({ _id: trainee.teamId });
  if (!team) return { ok: false, message: "The trainee's team could not be found." };
  const formId = String(input.formId || "");
  if (!ObjectId.isValid(formId)) {
    throw new TrainingValidationError("The evaluation form could not be found. Refresh and try again.");
  }
  const form = await database.collection("qualityForms").findOne({
    _id: new ObjectId(formId),
    isActive: { $ne: false },
    teamIds: team._id,
  });
  if (!form) throw new TrainingValidationError("No active evaluation form is assigned to this trainee's team.");
  const evaluationInput = input.evaluation || {};
  const feedback = String(evaluationInput.feedback || "").trim();
  const callReference = String(evaluationInput.callReference || "").trim();
  const cc = normalizeEmailList(evaluationInput.cc);
  if (!feedback) throw new TrainingValidationError("Enter the call feedback.");
  if (feedback.length > 10000) throw new TrainingValidationError("Feedback cannot exceed 10,000 characters.");
  if (callReference.length > 160) throw new TrainingValidationError("Call reference cannot exceed 160 characters.");
  const answers = normalizeFormAnswers(form, evaluationInput);
  const score = calculateQualityScore(form, answers);
  const now = new Date();
  const evaluatorName = String(access.user.name || access.user.username || access.user.email);
  const evaluation = {
    callIndex,
    callReference,
    formId: form._id,
    formSnapshot: { name: form.name, questions: form.questions },
    answers,
    feedback,
    score,
    evaluatorName,
    createdAt: now,
  };
  const evaluations = [...savedEvaluations, evaluation];
  const scores = evaluations.map((item) => Number(item.score) || 0);
  const averageScore = scores.reduce((total, item) => total + item, 0) / scores.length;
  const currentCallCount = Number(trainee.callsEvaluated || 0);
  const progressFilter = trainee.callsEvaluated == null
    ? { $or: [{ callsEvaluated: 0 }, { callsEvaluated: { $exists: false } }] }
    : { callsEvaluated: currentCallCount };
  const updateResult = await database.collection("trainees").updateOne({
    _id: traineeId,
    status: { $in: ["in_progress", "retry"] },
    "evaluations.callIndex": { $ne: callIndex },
    ...progressFilter,
  }, {
    $set: { callsEvaluated: evaluations.length, averageScore, status: "in_progress", updatedAt: now },
    $push: { evaluations: evaluation, scores: score },
  });
  if (!updateResult.matchedCount) {
    return { ok: false, message: "This training call was already saved. Refresh the trainee list." };
  }

  let emailStatus;
  try {
    emailStatus = await sendTrainingEvaluationEmail(access, employee, team, {
      ...evaluation,
      form: evaluation.formSnapshot,
      answers,
      feedback,
      score,
      cc,
    });
  } catch (error) {
    console.error("Could not send training call evaluation email:", error.message);
    emailStatus = { state: "failed", message: "The evaluation was saved, but its email could not be sent." };
  }
  await createTrainingNotification(database, {
    type: "training_evaluation_saved",
    title: "Training call evaluated",
    message: `${employee.fullName || "A trainee"} completed call ${callIndex} with a ${Math.round(score)}% score.`,
    teamId: trainee.teamId,
    employeeId: employee._id,
    senderId: access.user._id,
    metadata: { callIndex, score, traineeId: traineeId.toString() },
  }).catch((error) => console.error("Could not create training evaluation notification:", error.message));
  return {
    ok: true,
    evaluatedCalls: evaluations.length,
    scores,
    averageScore,
    evaluation: { ...evaluation, formId: form._id.toString() },
    emailStatus,
  };
}

async function completeEvaluation(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) throw new TrainingValidationError("This trainee is no longer available.");
  const traineeId = new ObjectId(traineeIdText);
  const trainees = database.collection("trainees");
  const trainee = await trainees.findOne({ _id: traineeId });
  if (!trainee) return { ok: false, message: "Trainee not found." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  if (!["in_progress", "retry"].includes(trainee.status)) {
    return { ok: false, message: "This training cycle has already been completed." };
  }
  const scores = Array.isArray(trainee.scores) ? trainee.scores.map(Number) : [];
  if (scores.length !== 3 || scores.some((score) => !Number.isFinite(score))) {
    throw new TrainingValidationError("Complete all three training call evaluations before finishing training.");
  }
  const averageScore = scores.reduce((total, score) => total + score, 0) / scores.length;
  const passed = averageScore >= 80;
  const evaluationData = Array.isArray(trainee.evaluations) && trainee.evaluations.length
    ? trainee.evaluations
    : (Array.isArray(input.evaluationData) ? input.evaluationData : []);
  const completedAt = new Date();
  const result = await trainees.updateOne({
    _id: traineeId,
    status: { $in: ["in_progress", "retry"] },
    callsEvaluated: 3,
  }, {
    $set: {
      scores,
      averageScore,
      callsEvaluated: 3,
      evaluations: evaluationData,
      status: passed ? "passed" : "rejected",
      ...(passed ? { approvalStatus: "pending" } : {}),
      completedAt,
      updatedAt: completedAt,
    },
  });
  if (!result.matchedCount) {
    return { ok: false, message: "Training progress changed. Refresh the trainee list and try again." };
  }
  const employee = await database.collection("employees").findOne({ _id: trainee.employeeId });
  const team = await database.collection("teams").findOne({ _id: trainee.teamId });
  await createTrainingNotification(database, {
    type: passed ? "training_passed" : "training_rejected",
    title: passed ? "Training passed" : "Training needs improvement",
    message: passed
      ? `${employee?.fullName || "A trainee"} passed training and awaits approval.`
      : `${employee?.fullName || "A trainee"} did not pass training (${averageScore.toFixed(1)}%).`,
    teamId: trainee.teamId,
    employeeId: trainee.employeeId,
    senderId: access.user._id,
    metadata: { averageScore, passed },
  }).catch((error) => console.error("Could not create training completion notification:", error.message));
  if (passed) return { ok: true, awaitingApproval: true };

  await database.collection("trainingHistory").insertOne({
    traineeId,
    employeeId: trainee.employeeId,
    teamId: trainee.teamId,
    traineeName: employee?.fullName || "Unknown",
    teamName: team?.teamName || "Unknown",
    status: "rejected",
    scores,
    averageScore,
    evaluations: evaluationData,
    completedAt,
    createdAt: new Date(),
  });
  if (employee?.email) {
    try {
      await sendCentralEmail(access, "training-result", {
        to: employee.email,
        subject: `Training Review - ${employee.fullName}`,
        html: `<h2>Training Review</h2>
          <p>Dear ${escapeEmailHtml(employee.fullName)},</p>
          <p>Your training evaluation has been completed.</p>
          <ul><li>Average Score: ${averageScore.toFixed(1)}%</li>
          <li>Status: Needs Improvement</li><li>Team: ${escapeEmailHtml(team?.teamName || "Unknown")}</li></ul>
          <p>Please contact your supervisor for additional training.</p>`,
      });
    } catch (emailError) {
      console.error("Could not send training evaluation email:", emailError.message);
    }
  }
  return { ok: true };
}

async function approveTrainee(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) return { ok: false, message: "Trainee not found." };
  const traineeId = new ObjectId(traineeIdText);
  const trainee = await database.collection("trainees").findOne({
    _id: traineeId, status: "passed", approvalStatus: "pending", callsEvaluated: 3,
  });
  if (!trainee) return { ok: false, message: "This trainee is no longer awaiting approval." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  const team = await database.collection("teams").findOne({ _id: trainee.teamId });
  if (!team) return { ok: false, message: "The trainee's team could not be found." };
  const isAssignedQualityOwner = access.user.role === "Quality"
    && String(team.qualityOwnerId || "") === String(access.user._id);
  if (access.user.role !== "Admin" && !isAssignedQualityOwner) {
    return { ok: false, message: "Only the assigned Quality owner or an Admin can approve this trainee." };
  }
  const scores = Array.isArray(trainee.scores) ? trainee.scores.map(Number) : [];
  const averageScore = scores.length === 3
    ? scores.reduce((total, score) => total + score, 0) / scores.length
    : Number.NaN;
  if (scores.length !== 3 || scores.some((score) => !Number.isFinite(score)) || averageScore < 80) {
    return { ok: false, message: "Only a trainee who passed all three training calls can be approved." };
  }
  const employees = database.collection("employees");
  const employee = await employees.findOne({ _id: trainee.employeeId });
  if (!employee) return { ok: false, message: "Employee not found." };
  if (employee.employmentStatus === "Training") {
    const promotion = await employees.updateOne(
      { _id: trainee.employeeId, employmentStatus: "Training" },
      { $set: { teamId: trainee.teamId, employmentStatus: "Active", updatedAt: new Date() } },
    );
    if (!promotion.matchedCount) return { ok: false, message: "The employee status changed. Refresh and try again." };
  } else if (employee.employmentStatus !== "Active" || String(employee.teamId || "") !== String(trainee.teamId)) {
    return { ok: false, message: "The employee is no longer available for team assignment." };
  }
  const history = database.collection("trainingHistory");
  const existingHistory = await history.findOne({ traineeId, status: "passed" });
  if (!existingHistory) {
    await history.insertOne({
      traineeId,
      employeeId: trainee.employeeId,
      teamId: trainee.teamId,
      traineeName: employee.fullName || "Unknown",
      teamName: team.teamName || "Unknown",
      status: "passed",
      scores,
      averageScore,
      evaluations: trainee.evaluations || [],
      completedAt: trainee.completedAt || new Date(),
      approvedAt: new Date(),
      approvedBy: String(access.user.name || access.user.username || access.user.email),
      createdAt: new Date(),
    });
  }
  await database.collection("trainees").deleteOne({
    _id: traineeId, status: "passed", approvalStatus: "pending",
  });
  if (employee.email) {
    try {
      await sendCentralEmail(access, "training-result", {
        to: employee.email,
        subject: `Training Completed - Congratulations ${employee.fullName}`,
        html: `<h2>Congratulations!</h2>
          <p>Dear ${escapeEmailHtml(employee.fullName)},</p>
          <p>You passed your training evaluation and have been approved to join ${escapeEmailHtml(team.teamName || "your team")}.</p>
          <p>Welcome to the team!</p>`,
      });
    } catch (emailError) {
      console.error("Could not send training approval email:", emailError.message);
    }
  }
  await createTrainingNotification(database, {
    type: "training_approved",
    title: "Training approved",
    message: `${employee.fullName} passed training and was approved for ${team.teamName || "the team"}.`,
    teamId: trainee.teamId,
    employeeId: trainee.employeeId,
    senderId: access.user._id,
    metadata: { averageScore },
  }).catch((error) => console.error("Could not create training approval notification:", error.message));
  return { ok: true };
}

async function retryTrainee(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) return { ok: false, message: "Trainee not found." };
  const traineeId = new ObjectId(traineeIdText);
  const trainee = await database.collection("trainees").findOne({ _id: traineeId });
  if (!trainee) return { ok: false, message: "Trainee not found." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  if (trainee.status !== "rejected") return { ok: false, message: "Only rejected trainees can be retried." };
  const result = await database.collection("trainees").updateOne(
    { _id: traineeId, status: "rejected" },
    { $set: {
      status: "retry", callsEvaluated: 0, scores: [], evaluations: [],
      averageScore: 0, completedAt: null, updatedAt: new Date(),
    } },
  );
  return result.matchedCount ? { ok: true } : { ok: false, message: "Trainee not found." };
}

async function rejectTrainee(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) return { ok: false, message: "Trainee not found." };
  const traineeId = new ObjectId(traineeIdText);
  const trainee = await database.collection("trainees").findOne({ _id: traineeId });
  if (!trainee) return { ok: false, message: "Trainee not found." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  if (trainee.status === "passed" && trainee.approvalStatus === "pending") {
    return { ok: false, message: "A passed trainee can only leave Training after Quality approval." };
  }
  const employee = await database.collection("employees").findOne({ _id: trainee.employeeId });
  const team = await database.collection("teams").findOne({ _id: trainee.teamId });
  await database.collection("trainingHistory").insertOne({
    traineeId,
    employeeId: trainee.employeeId,
    teamId: trainee.teamId,
    traineeName: employee?.fullName || "Unknown",
    teamName: team?.teamName || "Unknown",
    status: "rejected",
    scores: trainee.scores || [],
    averageScore: trainee.averageScore || 0,
    evaluations: trainee.evaluations || [],
    completedAt: new Date(),
    createdAt: new Date(),
  });
  await database.collection("trainees").deleteOne({ _id: traineeId });
  await database.collection("employees").updateOne(
    { _id: trainee.employeeId, employmentStatus: "Training" },
    { $set: { employmentStatus: "Active", updatedAt: new Date() } },
  );
  return { ok: true };
}

async function deleteTrainee(database, access, input) {
  const traineeIdText = String(input.traineeId || "");
  if (!ObjectId.isValid(traineeIdText)) return { ok: false, message: "Trainee not found." };
  const traineeId = new ObjectId(traineeIdText);
  const trainee = await database.collection("trainees").findOne({ _id: traineeId });
  if (!trainee) return { ok: false, message: "Trainee not found." };
  if (!canAccessTrainingTeam(access, trainee.teamId)) {
    return { ok: false, message: "This trainee is outside your team access." };
  }
  if (trainee.status === "passed" && trainee.approvalStatus === "pending") {
    return { ok: false, message: "A passed trainee can only leave Training after Quality approval." };
  }
  await database.collection("trainees").deleteOne({ _id: traineeId });
  await database.collection("employees").updateOne(
    { _id: trainee.employeeId, employmentStatus: "Training" },
    { $set: { employmentStatus: "Active", updatedAt: new Date() } },
  );
  return { ok: true };
}

async function listHistory(database, access) {
  const teamRefs = access.teams.flatMap((team) => [team._id, String(team._id)]);
  const history = await database.collection("trainingHistory").find(
    access.unrestricted ? {} : { teamId: { $in: teamRefs } },
    { projection: {
      _id: 1, traineeId: 1, traineeName: 1, teamName: 1, status: 1,
      scores: 1, averageScore: 1, evaluations: 1, completedAt: 1,
    } },
  ).sort({ completedAt: -1 }).limit(50).toArray();
  return {
    ok: true,
    history: history.map((record) => ({
      id: String(record._id),
      traineeId: record.traineeId?.toString() || "",
      traineeName: record.traineeName,
      teamName: record.teamName,
      status: record.status,
      scores: record.scores || [],
      evaluations: serializeEvaluations(record.evaluations),
      averageScore: record.averageScore || 0,
      completedAt: record.completedAt,
    })),
  };
}

async function handleTrainingAction(database, authorization, action, input = {}) {
  const normalizedAction = action.startsWith("training:") ? action.slice("training:".length) : action;
  const requiredPermission = {
    "add-trainee": "canManageEmployees",
    "delete-trainee": "canManageEmployees",
    "save-call-evaluation": "canEvaluate",
    "complete-evaluation": "canEvaluate",
    "retry-trainee": "canEvaluate",
    "reject-trainee": "canEvaluate",
  }[normalizedAction] || "";
  const access = await getTrainingAccess(database, authorization, requiredPermission);
  if (!access.ok) return access;
  if (normalizedAction === "list-trainees") return listTrainees(database, access);
  if (normalizedAction === "add-trainee") return addTrainee(database, access, input);
  if (normalizedAction === "save-call-evaluation") return saveCallEvaluation(database, access, input);
  if (normalizedAction === "complete-evaluation") return completeEvaluation(database, access, input);
  if (normalizedAction === "approve-trainee") return approveTrainee(database, access, input);
  if (normalizedAction === "retry-trainee") return retryTrainee(database, access, input);
  if (normalizedAction === "reject-trainee") return rejectTrainee(database, access, input);
  if (normalizedAction === "delete-trainee") return deleteTrainee(database, access, input);
  if (normalizedAction === "list-history") return listHistory(database, access);
  return null;
}

module.exports = async function desktopTraining(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const authorization = await authorizeSession(request, database, "Training");
    if (!authorization.ok) {
      return sendJson(response, authorization.status, { ok: false, message: authorization.message });
    }
    const action = String(request.body?.action || "");
    const result = await handleTrainingAction(database, authorization, action, request.body || {});
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported Training operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    if (error?.name === "TrainingValidationError") {
      return sendJson(response, 200, { ok: false, message: error.message });
    }
    console.error("Central Training request failed:", error?.name || "TrainingError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Training data could not be loaded from the central service." });
  }
};

module.exports.helpers = {
  calculateQualityScore,
  canAccessTrainingTeam,
  getTrainingAccess,
  handleTrainingAction,
  normalizeEmailList,
  normalizeFormAnswers,
};
