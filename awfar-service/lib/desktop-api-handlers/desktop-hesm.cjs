const { ObjectId } = require("mongodb");
const { randomUUID } = require("node:crypto");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  sendJson,
} = require("../desktop-api.cjs");

const HESM_PAGE = "حسم";
const HESM_ROLES = new Set(["Admin", "Quality", "Team Leader", "Manager", "Back Office", "Back Office Manager"]);
const MAX_LABEL_LENGTH = 1000;
const MAX_ARCHIVE_SIZE = 150 * 1024 * 1024;
const ARCHIVE_FILE_ID_PATTERN = /^[\da-f-]{36}$/i;
const EMAIL_API_URL = "https://masar-awfar-service.vercel.app/api/send-email";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function actorName(user) {
  return String(user.name || user.username || (user.role === "Admin" ? "Admin" : user.role));
}

function isValidId(value) {
  return ObjectId.isValid(String(value || ""));
}

async function getHesmAccess(request, database) {
  const session = await authorizeSession(request, database);
  if (!session.ok) return session;
  if (!HESM_ROLES.has(session.user.role)) {
    return { ok: false, status: 403, message: "Your account role cannot access settlements." };
  }

  let teamFilter = {};
  if (session.user.role === "Quality") {
    teamFilter = { qualityOwnerId: String(session.user._id) };
  } else if (session.user.role === "Team Leader") {
    const teamIds = (session.user.teamIds || [])
      .filter(isValidId)
      .map((id) => new ObjectId(String(id)));
    teamFilter = { _id: { $in: teamIds } };
  }

  const teams = await database.collection("teams").find(teamFilter, {
    projection: { _id: 1, teamName: 1, qualityOwnerId: 1, teamLeader: 1 },
  }).toArray();
  return {
    ok: true,
    actor: session.user,
    sessionId: session.sessionId,
    teams,
    teamIds: teams.map((team) => String(team._id)),
  };
}

function settlementFilter(access, id) {
  const filter = { _id: new ObjectId(String(id)) };
  if (["Quality", "Team Leader"].includes(access.actor.role)) {
    filter.teamIds = { $in: access.teamIds };
  }
  return filter;
}

async function getSettlement(database, access, id) {
  if (!isValidId(id)) return null;
  return database.collection("hesmSettlements").findOne(settlementFilter(access, id));
}

async function getEmployee(database, access, employeeId) {
  if (!isValidId(employeeId)) return null;
  const employee = await database.collection("employees").findOne({ _id: new ObjectId(String(employeeId)) });
  if (!employee) return null;
  if (access.actor.role !== "Quality" && !access.teamIds.includes(String(employee.teamId || ""))) return null;
  return employee;
}

function getSettlementMonth(settlement) {
  const savedMonth = String(settlement?.settlementMonth || "");
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(savedMonth)) return savedMonth;
  const createdAt = new Date(settlement?.createdAt);
  if (Number.isNaN(createdAt.getTime())) return "";
  return `${createdAt.getFullYear()}-${String(createdAt.getMonth() + 1).padStart(2, "0")}`;
}

function currentMonth(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function toSettlementResponse(settlement) {
  const history = Array.isArray(settlement.history) ? [...settlement.history] : [];
  if (!history.some((entry) => entry.type === "created") && settlement.createdAt) {
    history.unshift({
      type: "created",
      at: settlement.createdAt,
      actorId: String(settlement.createdById || ""),
      actorName: String(settlement.createdByName || "Legacy record"),
      legacy: true,
    });
  }
  if (settlement.status === "Finalized" && !history.some((entry) => entry.type === "closed")) {
    history.push({
      type: "closed",
      at: settlement.updatedAt || settlement.finalDecision?.decidedAt || settlement.createdAt,
      actorId: String(settlement.finalDecision?.decidedById || ""),
      actorName: String(settlement.finalDecision?.decidedByName || "Legacy record"),
      participantId: settlement.finalDecision?.participantId || "",
      participantName: settlement.finalDecision?.participantName || "",
      legacy: true,
    });
  }
  return {
    id: String(settlement._id),
    title: settlement.title,
    settlementMonth: getSettlementMonth(settlement),
    status: settlement.status,
    createdByName: settlement.createdByName,
    createdAt: settlement.createdAt,
    updatedAt: settlement.updatedAt,
    participants: settlement.participants || [],
    criteria: settlement.criteria || [],
    requiredQualityApprovers: settlement.requiredQualityApprovers || [],
    approvedQualityIds: settlement.approvedQualityIds || [],
    finalDecision: settlement.finalDecision || null,
    history,
  };
}

async function withArchiveMetadata(database, settlements, includeArchives = true) {
  const responses = settlements.map(toSettlementResponse);
  if (!includeArchives) {
    return responses.map((response) => ({
      ...response,
      participants: response.participants.map((participant) => ({ ...participant, archive: null })),
    }));
  }
  const employeeIds = [...new Set(responses.flatMap((settlement) => settlement.participants)
    .map((participant) => String(participant.id || ""))
    .filter(isValidId))];
  const employees = employeeIds.length
    ? await database.collection("employees").find(
      { _id: { $in: employeeIds.map((id) => new ObjectId(id)) } },
      { projection: { hesmArchive: 1 } },
    ).toArray()
    : [];
  const archives = new Map(employees.map((employee) => [String(employee._id), employee.hesmArchive || null]));
  return responses.map((response) => ({
    ...response,
    participants: response.participants.map((participant) => ({
      ...participant,
      archive: archives.get(String(participant.id)) || null,
    })),
  }));
}

function normalizeCriteria(criteria) {
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 40) {
    throw new Error("Add between 1 and 40 settlement elements.");
  }
  const normalized = criteria.map((criterion) => {
    const label = String(criterion?.label || "").trim();
    const weight = Number(criterion?.weight);
    const id = String(criterion?.id || "");
    if (!label || label.length > MAX_LABEL_LENGTH || !Number.isFinite(weight) || weight < 0 || weight > 10000) {
      throw new Error("Each element needs a name of up to 1,000 characters and a valid non-negative weight.");
    }
    return {
      id: /^[a-zA-Z0-9_-]{1,80}$/.test(id) ? id : randomUUID(),
      label,
      weight,
      supporterIds: [],
    };
  });
  if (new Set(normalized.map((criterion) => criterion.label.toLocaleLowerCase())).size !== normalized.length) {
    throw new Error("Element names must be unique within a settlement.");
  }
  if (new Set(normalized.map((criterion) => criterion.id)).size !== normalized.length) {
    throw new Error("Settlement element identifiers must be unique.");
  }
  return normalized;
}

function normalizeElement(input = {}) {
  const label = String(input.label || "").trim();
  const weight = Number(input.weight);
  if (!label || label.length > MAX_LABEL_LENGTH || !Number.isFinite(weight) || weight < 0 || weight > 10000) {
    throw new Error("Enter an element name of up to 1,000 characters and a valid weight between 0 and 10,000.");
  }
  return { label, labelLower: label.toLocaleLowerCase(), weight };
}

function toElementResponse(element) {
  return {
    id: String(element._id),
    label: element.label,
    weight: Number(element.weight || 0),
    createdAt: element.createdAt,
    updatedAt: element.updatedAt,
  };
}

async function createNotification(database, input) {
  const recipientIds = new Set();
  const users = database.collection("users");
  const roles = input.recipientRoles || ["Admin", "Manager"];
  const roleFilter = roles.includes("all")
    ? { isActive: { $ne: false } }
    : { isActive: { $ne: false }, role: { $in: roles } };
  const roleUsers = await users.find(roleFilter, { projection: { _id: 1 } }).toArray();
  roleUsers.forEach((user) => recipientIds.add(String(user._id)));

  for (const teamId of input.teamIds || (input.teamId ? [input.teamId] : [])) {
    if (!isValidId(teamId)) continue;
    const team = await database.collection("teams").findOne(
      { _id: new ObjectId(String(teamId)) },
      { projection: { _id: 1, qualityOwnerId: 1, teamLeader: 1 } },
    );
    if (team?.qualityOwnerId) recipientIds.add(String(team.qualityOwnerId));
    const leaderEmail = String(team?.teamLeader?.email || "").toLowerCase();
    if (leaderEmail) {
      const leader = await users.findOne({
        isActive: { $ne: false },
        isLocked: { $ne: true },
        role: "Team Leader",
        $or: [{ emailLower: leaderEmail }, { email: leaderEmail }],
      }, { projection: { _id: 1 } });
      if (leader) recipientIds.add(String(leader._id));
    }
    if (team?._id) {
      const leaders = await users.find({
        isActive: { $ne: false },
        isLocked: { $ne: true },
        role: "Team Leader",
        $or: [{ teamIds: String(team._id) }, { teamIds: team._id }],
      }, { projection: { _id: 1 } }).toArray();
      leaders.forEach((leader) => recipientIds.add(String(leader._id)));
    }
  }

  if (input.senderId) recipientIds.delete(String(input.senderId));
  if (!recipientIds.size) return null;
  const notification = {
    type: String(input.type || "general").slice(0, 40),
    title: String(input.title || "New notification").slice(0, 160),
    message: String(input.message || "").slice(0, 500),
    page: HESM_PAGE,
    teamId: input.teamId ? String(input.teamId) : null,
    employeeId: input.employeeId ? String(input.employeeId) : null,
    senderId: input.senderId ? String(input.senderId) : null,
    recipientIds: [...recipientIds],
    readBy: [],
    deletedBy: [],
    metadata: input.metadata || {},
    createdAt: new Date(),
  };
  const result = await database.collection("notifications").insertOne(notification);
  notification.id = String(result.insertedId);
  return notification;
}

async function createTeamNotifications(database, access, type, title, message, metadata) {
  for (const teamId of metadata.teamIds || []) {
    try {
      await createNotification(database, {
        type,
        title,
        message,
        teamId,
        senderId: access.actor._id,
        metadata: metadata.notificationMetadata || {},
      });
    } catch (error) {
      console.error("Could not create settlement notification:", error.name || "NotificationError");
    }
  }
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

async function sendQualityNotification(database, access, qualityUsers, details) {
  const emails = (qualityUsers || []).map((user) => String(user.email || "").trim().toLowerCase());
  const recipients = [...new Set(emails.filter((email) => EMAIL_PATTERN.test(email)))];
  const missingEmails = emails.filter((email) => !EMAIL_PATTERN.test(email)).length;
  if (!recipients.length) {
    return { ok: false, message: `${details.savedAction || "Settlement"} saved, but no valid email address is configured for its Quality approvers.` };
  }
  const monthLabel = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(details.month || ""))
    ? new Date(`${details.month}-01T00:00:00`).toLocaleDateString("en-US", { year: "numeric", month: "long" })
    : "Unknown month";
  const fields = [
    ["Settlement", details.title],
    ["Month", monthLabel],
    ["Action by", details.actorName],
    ...(details.participantName ? [["Selected participant", details.participantName]] : []),
  ];
  const text = [
    details.heading,
    details.intro,
    ...fields.map(([label, value]) => `${label}: ${value}`),
    "Open Settlements in Northstar Quality Operations to review this case.",
  ].join("\n\n");
  const rows = fields.map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td>${escapeHtml(value)}</td></tr>`).join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(details.heading)}</title></head><body><h1>${escapeHtml(details.heading)}</h1><p>${escapeHtml(details.intro)}</p><table>${rows}</table><p>Open Settlements in Northstar Quality Operations to review this case.</p></body></html>`;
  const deliveries = await Promise.allSettled(recipients.map(async (to) => {
    const response = await fetch(EMAIL_API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId: String(access.actor._id),
        sessionId: access.sessionId,
        purpose: "hesm-notification",
        mail: {
          to,
          subject: `Northstar | ${String(details.subject).replace(/[\r\n]+/g, " ").slice(0, 180)}`,
          text,
          html,
        },
      }),
      signal: AbortSignal.timeout(20_000),
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error("Email delivery failed");
  }));
  const sentCount = deliveries.filter((delivery) => delivery.status === "fulfilled").length;
  const failedCount = deliveries.length - sentCount;
  if (failedCount || missingEmails) {
    return {
      ok: false,
      message: `${details.savedAction || "Settlement"} saved. Notification email reached ${sentCount} of ${recipients.length} email addresses${missingEmails ? `; ${missingEmails} Quality account${missingEmails === 1 ? "" : "s"} have no valid email address` : ""}${failedCount ? `; ${failedCount} email${failedCount === 1 ? "" : "s"} failed` : ""}.`,
    };
  }
  return { ok: true, message: "Email notification sent to the responsible Quality account(s)." };
}

async function getOptions(database, access) {
  const permittedIds = access.teams.map((team) => team._id);
  const permittedIdStrings = permittedIds.map(String);
  const [employees, qualityUsers] = await Promise.all([
    permittedIds.length
      ? database.collection("employees").aggregate([
        {
          $match: {
            employmentStatus: { $ne: "Resigned" },
            teamId: { $in: [...permittedIds, ...permittedIdStrings] },
          },
        },
        { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
        { $unwind: { path: "$team", preserveNullAndEmptyArrays: true } },
        { $sort: { "team.teamName": 1, fullNameLower: 1, fullName: 1 } },
        { $project: { fullName: 1, employeeType: 1, teamId: 1, "team.teamName": 1 } },
      ]).toArray()
      : [],
    database.collection("users").find(
      { role: "Quality", isActive: { $ne: false } },
      { projection: { name: 1, username: 1, email: 1 } },
    ).sort({ name: 1 }).toArray(),
  ]);
  return {
    ok: true,
    teams: access.teams.map((team) => ({
      id: String(team._id),
      name: String(team.teamName || "Unnamed team"),
      qualityOwnerId: String(team.qualityOwnerId || ""),
      teamLeader: String(team.teamLeader || ""),
    })),
    employees: employees.map((employee) => ({
      id: String(employee._id),
      name: String(employee.fullName || "Employee"),
      role: String(employee.employeeType || "Employee"),
      teamId: String(employee.teamId || ""),
      teamName: String(employee.team?.teamName || "Unassigned"),
    })),
    qualityUsers: qualityUsers.map((user) => ({
      id: String(user._id),
      name: String(user.name || user.username || user.email || "Quality"),
    })),
  };
}

async function createSettlement(database, access, input) {
  if (!["Admin", "Back Office", "Back Office Manager"].includes(access.actor.role)) {
    return { ok: false, message: "Only Admin and Back Office accounts can create a settlement." };
  }
  const title = String(input.title || "").trim();
  const participantIds = Array.isArray(input.participantIds)
    ? [...new Set(input.participantIds.map(String))]
    : [];
  if (!title || title.length > 160) return { ok: false, message: "Enter a settlement title of up to 160 characters." };
  if (participantIds.length < 2 || participantIds.length > 30 || participantIds.some((id) => !isValidId(id))) {
    return { ok: false, message: "Choose between 2 and 30 valid employees." };
  }
  const elements = database.collection("hesmElements");
  const elementRecords = await elements.find({}).sort({ labelLower: 1, _id: 1 }).toArray();
  if (!elementRecords.length) return { ok: false, message: "Add at least one saved settlement element before creating a settlement." };
  if (elementRecords.length > 40) {
    return { ok: false, message: "There are more than 40 saved elements. Reduce the library to 40 or fewer before creating a settlement." };
  }
  const criteria = elementRecords.map((element) => ({
    id: randomUUID(),
    libraryElementId: String(element._id),
    label: element.label,
    weight: Number(element.weight || 0),
    supporterIds: [],
  }));
  const employees = await database.collection("employees").aggregate([
    { $match: { _id: { $in: participantIds.map((id) => new ObjectId(id)) }, employmentStatus: { $ne: "Resigned" } } },
    { $lookup: { from: "teams", localField: "teamId", foreignField: "_id", as: "team" } },
    { $unwind: { path: "$team", preserveNullAndEmptyArrays: true } },
    { $project: { fullName: 1, employeeType: 1, teamId: 1, "team.teamName": 1, "team.qualityOwnerId": 1 } },
  ]).toArray();
  if (employees.length !== participantIds.length || employees.some((employee) => !employee.teamId || !employee.team)) {
    return { ok: false, message: "Some selected employees are unavailable or no longer assigned to a team. Refresh and try again." };
  }
  const teamIds = [...new Set(employees.map((employee) => String(employee.teamId)))];
  const qualityIds = [...new Set(employees.map((employee) => String(employee.team.qualityOwnerId || "")).filter(isValidId))];
  const qualityUsers = qualityIds.length
    ? await database.collection("users").find(
      { _id: { $in: qualityIds.map((id) => new ObjectId(id)) }, role: "Quality", isActive: { $ne: false }, isLocked: { $ne: true } },
      { projection: { name: 1, username: 1, email: 1 } },
    ).toArray()
    : [];
  const requiredQualityApprovers = qualityUsers.map((user) => ({
    id: String(user._id),
    name: String(user.name || user.username || user.email || "Quality"),
  }));
  const now = new Date();
  const settlement = {
    title,
    settlementMonth: currentMonth(now),
    status: "Open",
    createdById: String(access.actor._id),
    createdByName: actorName(access.actor),
    createdAt: now,
    updatedAt: now,
    teamIds,
    participants: employees.map((employee) => ({
      id: String(employee._id),
      name: String(employee.fullName || "Employee"),
      role: String(employee.employeeType || "Employee"),
      teamId: String(employee.teamId),
      teamName: String(employee.team?.teamName || "Unassigned"),
    })),
    criteria,
    requiredQualityApprovers,
    approvedQualityIds: [],
    finalDecision: null,
    history: [{
      type: "created",
      at: now,
      actorId: String(access.actor._id),
      actorName: actorName(access.actor),
    }],
  };
  const result = await database.collection("hesmSettlements").insertOne(settlement);
  settlement._id = result.insertedId;

  let notification;
  try {
    notification = qualityUsers.length
      ? await sendQualityNotification(database, access, qualityUsers, {
        subject: `New settlement requires review: ${title}`,
        heading: "A new settlement requires your review",
        intro: `${actorName(access.actor)} created a settlement and assigned your Quality account to review it.`,
        title,
        month: settlement.settlementMonth,
        actorName: actorName(access.actor),
      })
      : { ok: false, message: "Settlement saved, but no active Quality approver is assigned to its teams." };
  } catch (error) {
    console.error("Could not send new-settlement notification:", error.name || "EmailError");
    notification = { ok: false, message: "Settlement saved, but its Quality notification could not be sent." };
  }
  await createTeamNotifications(database, access, "settlement_created", "New settlement created",
    `${title} was created and requires review.`, {
      teamIds,
      notificationMetadata: { settlementId: String(settlement._id), title },
    });
  return { ok: true, settlement: toSettlementResponse(settlement), notification };
}

async function handleAction(database, access, action, input = {}) {
  if (action === "hesm:archive-get") {
    if (access.actor.role === "Team Leader") {
      return { ok: false, message: "Team Leader accounts cannot access settlement archives." };
    }
    if (!isValidId(input.employeeId)) return { ok: false, message: "Choose a valid employee." };
    const employee = await database.collection("employees").findOne(
      { _id: new ObjectId(String(input.employeeId)) },
      { projection: { teamId: 1, hesmArchive: 1 } },
    );
    if (!employee) return { ok: false, message: "This employee is outside your settlement access." };
    if (access.actor.role === "Quality") {
      const sharedSettlement = await database.collection("hesmSettlements").findOne({
        teamIds: { $in: access.teamIds },
        "participants.id": String(employee._id),
      }, { projection: { _id: 1 } });
      if (!sharedSettlement) return { ok: false, message: "This employee is outside your settlement access." };
    }
    if (!employee.hesmArchive?.fileId) return { ok: false, message: "This employee does not have an archive." };
    return { ok: true, archive: employee.hesmArchive };
  }
  if (action === "hesm:archive-save") {
    if (!["Admin", "Back Office", "Back Office Manager"].includes(access.actor.role)) {
      return { ok: false, message: "Only Admin and Back Office accounts can upload settlement archives." };
    }
    if (!isValidId(input.employeeId)) return { ok: false, message: "Choose a valid employee." };
    const archiveInput = input.archive && typeof input.archive === "object" ? input.archive : {};
    const fileId = String(archiveInput.fileId || "");
    const name = String(archiveInput.name || "").trim();
    const size = Number(archiveInput.size);
    const employeeNumber = String(archiveInput.employeeNumber || "").trim();
    const uploadedAt = new Date(archiveInput.uploadedAt || "");
    const expiresAt = archiveInput.expiresAt ? new Date(archiveInput.expiresAt) : null;
    if (!ARCHIVE_FILE_ID_PATTERN.test(fileId)
      || !name
      || name.length > 180
      || /[\x00-\x1f]/.test(name)
      || archiveInput.contentType !== "application/zip"
      || !Number.isSafeInteger(size)
      || size < 1
      || size > MAX_ARCHIVE_SIZE
      || employeeNumber.length > 200
      || !Number.isFinite(uploadedAt.getTime())
      || (expiresAt && !Number.isFinite(expiresAt.getTime()))) {
      return { ok: false, message: "The uploaded archive details are invalid." };
    }
    const archive = {
      fileId,
      name,
      contentType: "application/zip",
      size,
      employeeNumber,
      uploadedAt,
      expiresAt,
    };
    const result = await database.collection("employees").updateOne(
      { _id: new ObjectId(String(input.employeeId)) },
      { $set: { hesmArchive: archive, updatedAt: new Date() } },
    );
    return result.matchedCount
      ? { ok: true, archive }
      : { ok: false, message: "This employee is outside your settlement access." };
  }
  if (action === "hesm:options") return getOptions(database, access);
  if (action === "hesm:elements-list") {
    const records = await database.collection("hesmElements").find({}).sort({ labelLower: 1, _id: 1 }).toArray();
    return { ok: true, elements: records.map(toElementResponse) };
  }
  if (action === "hesm:element-save") {
    if (access.actor.role !== "Admin") return { ok: false, message: "Only an Admin can manage saved settlement elements." };
    const elements = database.collection("hesmElements");
    const normalized = normalizeElement(input);
    const now = new Date();
    const id = String(input.id || "");
    try {
      if (id) {
        if (!isValidId(id)) return { ok: false, message: "Choose a valid saved element." };
        const result = await elements.updateOne(
          { _id: new ObjectId(id) },
          { $set: { ...normalized, updatedAt: now } },
        );
        if (!result.matchedCount) return { ok: false, message: "This saved element no longer exists. Refresh and try again." };
        const element = await elements.findOne({ _id: new ObjectId(id) });
        return { ok: true, element: toElementResponse(element) };
      }
      const element = { ...normalized, createdAt: now, updatedAt: now };
      const result = await elements.insertOne(element);
      element._id = result.insertedId;
      return { ok: true, element: toElementResponse(element) };
    } catch (error) {
      if (error.code === 11000) return { ok: false, message: "An element with that name already exists." };
      throw error;
    }
  }
  if (action === "hesm:element-delete") {
    if (access.actor.role !== "Admin") return { ok: false, message: "Only an Admin can delete saved settlement elements." };
    if (!isValidId(input.elementId)) return { ok: false, message: "Choose a valid saved element." };
    const result = await database.collection("hesmElements").deleteOne({ _id: new ObjectId(String(input.elementId)) });
    return result.deletedCount ? { ok: true } : { ok: false, message: "This saved element no longer exists." };
  }
  if (action === "hesm:list") {
    const filter = ["Quality", "Team Leader"].includes(access.actor.role)
      ? { teamIds: { $in: access.teamIds } }
      : {};
    const settlements = await database.collection("hesmSettlements").find(filter)
      .sort({ updatedAt: -1, createdAt: -1 }).toArray();
    return {
      ok: true,
      settlements: await withArchiveMetadata(database, settlements, access.actor.role !== "Team Leader"),
    };
  }
  if (action === "hesm:open-count") {
    const filter = ["Quality", "Team Leader"].includes(access.actor.role)
      ? { teamIds: { $in: access.teamIds }, status: { $ne: "Finalized" } }
      : { status: { $ne: "Finalized" } };
    const count = await database.collection("hesmSettlements").countDocuments(filter);
    return { ok: true, count };
  }
  if (action === "hesm:create") return createSettlement(database, access, input);
  if (action === "hesm:criteria-update") {
    if (access.actor.role !== "Admin") return { ok: false, message: "Only an Admin can edit settlement elements." };
    const existing = await getSettlement(database, access, input.settlementId);
    if (!existing) return { ok: false, message: "This settlement no longer exists. Refresh and try again." };
    if (existing.status === "Finalized" || existing.finalDecision) {
      return { ok: false, message: "Settlement elements cannot be edited after a final decision is recorded." };
    }
    const previousById = new Map((existing.criteria || []).map((criterion) => [criterion.id, criterion]));
    const criteria = normalizeCriteria(input.criteria).map((criterion) => ({
      ...criterion,
      supporterIds: previousById.get(criterion.id)?.supporterIds || [],
    }));
    const result = await database.collection("hesmSettlements").updateOne(
      { _id: existing._id, status: { $ne: "Finalized" }, finalDecision: null, updatedAt: existing.updatedAt },
      { $set: { criteria, updatedAt: new Date() } },
    );
    return result.modifiedCount
      ? { ok: true }
      : { ok: false, message: "Settlement was changed by another user. Refresh and try again." };
  }
  if (action === "hesm:delete") {
    if (access.actor.role !== "Admin") return { ok: false, message: "Only an Admin can delete a settlement." };
    if (!isValidId(input.settlementId)) return { ok: false, message: "Choose a valid settlement." };
    const result = await database.collection("hesmSettlements").deleteOne({ _id: new ObjectId(String(input.settlementId)) });
    return result.deletedCount ? { ok: true } : { ok: false, message: "This settlement no longer exists." };
  }
  if (action === "hesm:support-set") {
    if (!["Admin", "Quality"].includes(access.actor.role)) {
      return { ok: false, message: "Only Admin or Quality accounts can assign settlement evidence." };
    }
    const settlement = await getSettlement(database, access, input.settlementId);
    if (!settlement) return { ok: false, message: "This settlement is not available to your account." };
    if (settlement.status === "Finalized") return { ok: false, message: "Evidence cannot be changed after a settlement is finalized." };
    const criterion = (settlement.criteria || []).find((item) => item.id === String(input.criterionId || ""));
    if (!criterion || !(settlement.participants || []).some((participant) => participant.id === String(input.participantId || ""))) {
      return { ok: false, message: "Choose a valid element and participant." };
    }
    if (access.actor.role === "Quality" && !settlement.teamIds.some((id) => access.teamIds.includes(id))) {
      return { ok: false, message: "Your account is not assigned to a team in this settlement." };
    }
    const participantId = String(input.participantId);
    const update = input.supported === true
      ? { $addToSet: { "criteria.$.supporterIds": participantId }, $set: { approvedQualityIds: [], updatedAt: new Date() } }
      : { $pull: { "criteria.$.supporterIds": participantId }, $set: { approvedQualityIds: [], updatedAt: new Date() } };
    const result = await database.collection("hesmSettlements").updateOne(
      { _id: settlement._id, status: { $ne: "Finalized" }, "criteria.id": criterion.id },
      update,
    );
    if (result.matchedCount) {
      await createTeamNotifications(database, access, "settlement_evidence_updated", "Settlement evidence updated",
        `${settlement.title} evidence was updated.`, {
          teamIds: settlement.teamIds || [],
          notificationMetadata: { settlementId: String(settlement._id), settlementTitle: settlement.title },
        });
    }
    return result.matchedCount
      ? { ok: true }
      : { ok: false, message: "Settlement was changed by another user. Refresh and try again." };
  }
  if (action === "hesm:decision-set") {
    if (!["Admin", "Quality"].includes(access.actor.role)) {
      return { ok: false, message: "Your role cannot issue a final settlement decision." };
    }
    const settlement = await getSettlement(database, access, input.settlementId);
    if (!settlement) return { ok: false, message: "This settlement is not available to your account." };
    if (settlement.status === "Finalized") return { ok: false, message: "This settlement is already finalized." };
    const participant = (settlement.participants || []).find((item) => item.id === String(input.participantId || ""));
    if (!participant) return { ok: false, message: "Choose one of the settlement participants." };
    if (access.actor.role === "Quality" && !settlement.teamIds.some((id) => access.teamIds.includes(id))) {
      return { ok: false, message: "Your account is not assigned to a team in this settlement." };
    }
    const note = String(input.note || "").trim();
    if (note.length > 1000) return { ok: false, message: "Decision notes must be 1,000 characters or fewer." };
    const approvers = settlement.requiredQualityApprovers || [];
    const approvedQualityIds = access.actor.role === "Admin"
      ? approvers.map((approver) => approver.id)
      : approvers.some((approver) => approver.id === String(access.actor._id)) ? [String(access.actor._id)] : [];
    const finalized = access.actor.role === "Admin"
      || approvers.every((approver) => approvedQualityIds.includes(approver.id));
    const now = new Date();
    const name = actorName(access.actor);
    const history = [{
      type: "decision_recorded",
      at: now,
      actorId: String(access.actor._id),
      actorName: name,
      participantId: participant.id,
      participantName: participant.name,
    }];
    if (finalized) {
      history.push({
        type: "closed",
        at: now,
        actorId: String(access.actor._id),
        actorName: name,
        participantId: participant.id,
        participantName: participant.name,
      });
    }
    const result = await database.collection("hesmSettlements").updateOne(
      { _id: settlement._id, status: { $ne: "Finalized" } },
      {
        $set: {
          finalDecision: {
            participantId: participant.id,
            participantName: participant.name,
            note,
            decidedById: String(access.actor._id),
            decidedByName: name,
            decidedAt: now,
          },
          approvedQualityIds,
          status: finalized ? "Finalized" : "Awaiting quality confirmation",
          updatedAt: now,
        },
        $push: { history: { $each: history } },
      },
    );
    if (!result.modifiedCount) return { ok: false, message: "Settlement was changed by another user. Refresh and try again." };
    await createTeamNotifications(database, access,
      finalized ? "settlement_closed" : "settlement_decision_pending",
      finalized ? "Settlement closed" : "Settlement decision needs confirmation",
      finalized
        ? `${settlement.title} was closed. Decision: ${participant.name}.`
        : `${settlement.title} has a recorded decision and is awaiting Quality confirmation.`,
      {
        teamIds: settlement.teamIds || [],
        notificationMetadata: { settlementId: String(settlement._id), participantName: participant.name, finalized },
      });
    const pendingIds = access.actor.role === "Quality"
      ? approvers.map((approver) => approver.id)
        .filter((id) => id !== String(access.actor._id) && !approvedQualityIds.includes(id))
      : [];
    if (!finalized && pendingIds.length) {
      try {
        const pendingUsers = await database.collection("users").find(
          { _id: { $in: pendingIds.filter(isValidId).map((id) => new ObjectId(id)) }, role: "Quality", isActive: { $ne: false }, isLocked: { $ne: true } },
          { projection: { name: 1, username: 1, email: 1 } },
        ).toArray();
        const notification = await sendQualityNotification(database, access, pendingUsers, {
          subject: `Quality confirmation needed: ${settlement.title}`,
          heading: "A Quality decision is waiting for your confirmation",
          intro: `${name} recorded a decision. Review and confirm it so the settlement can be closed.`,
          title: settlement.title,
          month: getSettlementMonth(settlement),
          actorName: name,
          participantName: participant.name,
          savedAction: "Decision",
        });
        return { ok: true, notification };
      } catch (error) {
        console.error("Could not send Quality confirmation notification:", error.name || "EmailError");
        return { ok: true, notification: { ok: false, message: "Decision recorded, but the other Quality approver could not be notified." } };
      }
    }
    return { ok: true };
  }
  if (action === "hesm:approve") {
    if (!["Admin", "Quality"].includes(access.actor.role)) {
      return { ok: false, message: "Only Admin or Quality accounts can confirm a settlement decision." };
    }
    const settlement = await getSettlement(database, access, input.settlementId);
    if (!settlement) return { ok: false, message: "This settlement is not available to your account." };
    if (!settlement.finalDecision) return { ok: false, message: "A final decision must be recorded before confirmation." };
    if (settlement.status === "Finalized") return { ok: false, message: "This settlement is already finalized." };
    const requiredIds = (settlement.requiredQualityApprovers || []).map((approver) => approver.id);
    if (access.actor.role === "Quality" && !requiredIds.includes(String(access.actor._id))) {
      return { ok: false, message: "Only a Quality account assigned to a participating team can confirm this decision." };
    }
    const actorId = String(access.actor._id);
    if (access.actor.role === "Quality" && (settlement.approvedQualityIds || []).includes(actorId)) {
      return { ok: false, message: "Your Quality account has already confirmed this decision." };
    }
    const now = new Date();
    const name = actorName(access.actor);
    const admin = access.actor.role === "Admin";
    const update = admin
      ? {
        $set: { approvedQualityIds: requiredIds, status: "Finalized", updatedAt: now },
        $push: {
          history: {
            $each: [
              { type: "quality_confirmed", at: now, actorId, actorName: name },
              {
                type: "closed",
                at: now,
                actorId,
                actorName: name,
                participantId: settlement.finalDecision.participantId,
                participantName: settlement.finalDecision.participantName,
              },
            ],
          },
        },
      }
      : {
        $addToSet: { approvedQualityIds: actorId },
        $set: { status: "Awaiting quality confirmation", updatedAt: now },
        $push: { history: { type: "quality_confirmed", at: now, actorId, actorName: name } },
      };
    const result = await database.collection("hesmSettlements").updateOne(
      {
        _id: settlement._id,
        status: { $ne: "Finalized" },
        finalDecision: { $ne: null },
        ...(admin ? {} : { approvedQualityIds: { $ne: actorId } }),
      },
      update,
    );
    if (result.matchedCount && !admin) {
      const updated = await database.collection("hesmSettlements").findOne(
        { _id: settlement._id }, { projection: { approvedQualityIds: 1 } },
      );
      if (requiredIds.every((id) => (updated?.approvedQualityIds || []).includes(id))) {
        const closedAt = new Date();
        await database.collection("hesmSettlements").updateOne(
          { _id: settlement._id, status: "Awaiting quality confirmation" },
          {
            $set: { status: "Finalized", updatedAt: closedAt },
            $push: {
              history: {
                type: "closed",
                at: closedAt,
                actorId,
                actorName: name,
                participantId: settlement.finalDecision.participantId,
                participantName: settlement.finalDecision.participantName,
              },
            },
          },
        );
      }
    }
    if (result.modifiedCount) {
      await createTeamNotifications(database, access, "settlement_closed", "Settlement closed",
        `${settlement.title} was confirmed and closed.`, {
          teamIds: settlement.teamIds || [],
          notificationMetadata: { settlementId: String(settlement._id), settlementTitle: settlement.title },
        });
    }
    return result.modifiedCount ? { ok: true } : { ok: false, message: "Settlement was changed by another user. Refresh and try again." };
  }
  if (action === "hesm:reopen") {
    if (access.actor.role !== "Admin") return { ok: false, message: "Only an Admin can reopen a settlement." };
    const settlement = await getSettlement(database, access, input.settlementId);
    if (!settlement) return { ok: false, message: "This settlement no longer exists. Refresh and try again." };
    if (settlement.status !== "Finalized") return { ok: false, message: "Only a finalized settlement can be reopened." };
    if (getSettlementMonth(settlement) < currentMonth()) {
      return { ok: false, message: "This settlement cannot be reopened because its month has ended." };
    }
    const now = new Date();
    const actorId = String(access.actor._id);
    const name = actorName(access.actor);
    const history = [];
    if (!(settlement.history || []).some((entry) => entry.type === "created") && settlement.createdAt) {
      history.push({
        type: "created",
        at: settlement.createdAt,
        actorId: String(settlement.createdById || ""),
        actorName: String(settlement.createdByName || "Legacy record"),
        legacy: true,
      });
    }
    if (!(settlement.history || []).some((entry) => entry.type === "closed")) {
      history.push({
        type: "closed",
        at: settlement.updatedAt || settlement.finalDecision?.decidedAt || now,
        actorId: String(settlement.finalDecision?.decidedById || ""),
        actorName: String(settlement.finalDecision?.decidedByName || "Legacy record"),
        participantId: settlement.finalDecision?.participantId || "",
        participantName: settlement.finalDecision?.participantName || "",
        legacy: true,
      });
    }
    history.push({
      type: "reopened",
      at: now,
      actorId,
      actorName: name,
      previousParticipantId: settlement.finalDecision?.participantId || "",
      previousParticipantName: settlement.finalDecision?.participantName || "",
    });
    const result = await database.collection("hesmSettlements").updateOne(
      { _id: settlement._id, status: "Finalized", updatedAt: settlement.updatedAt },
      {
        $set: { status: "Open", finalDecision: null, approvedQualityIds: [], updatedAt: now },
        $push: { history: { $each: history } },
      },
    );
    if (result.modifiedCount) {
      await createTeamNotifications(database, access, "settlement_reopened", "Settlement reopened",
        `${settlement.title} was reopened by ${name}.`, {
          teamIds: settlement.teamIds || [],
          notificationMetadata: { settlementId: String(settlement._id), settlementTitle: settlement.title },
        });
    }
    return result.modifiedCount ? { ok: true } : { ok: false, message: "Settlement was changed by another user. Refresh and try again." };
  }
  return null;
}

module.exports = async function desktopHesm(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const access = await getHesmAccess(request, database);
    if (!access.ok) return sendJson(response, access.status || 403, { ok: false, message: access.message });
    const action = String(request.body?.action || "");
    const result = await handleAction(database, access, action, request.body || {});
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported settlement operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    console.error("Central settlement request failed:", error?.name || "SettlementError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Settlement data could not be loaded from the central service." });
  }
};

module.exports.helpers = {
  getHesmAccess,
  handleAction,
  normalizeCriteria,
  settlementFilter,
  toSettlementResponse,
  withArchiveMetadata,
};
