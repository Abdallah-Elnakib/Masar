const bcrypt = require("bcryptjs");
const { randomUUID } = require("node:crypto");
const { ObjectId } = require("mongodb");
const {
  authorizeSession,
  getDatabase,
  methodNotAllowed,
  normalizePermissions,
  sendJson,
} = require("../desktop-api.cjs");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,40}$/;
const ACCOUNT_ROLES = new Set([
  "Admin",
  "HR",
  "Quality",
  "Team Leader",
  "Manager",
  "Back Office",
  "Back Office Manager",
]);

function isValidName(value) {
  return Boolean(value && value.length <= 120);
}

function escapedRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isActive(user) {
  return user?.isActive !== false;
}

async function recordAccountActivity(database, access, message, details = {}) {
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
    details: Object.fromEntries(
      Object.entries(details)
        .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value))
        .map(([key, value]) => [key, typeof value === "string" ? value.slice(0, 120) : value]),
    ),
  };
  await database.collection("systemMonitoringEvents").updateOne(
    { id: event.id },
    { $setOnInsert: event },
    { upsert: true },
  );
}

function adminOnly(access) {
  return access.user?.role === "Admin"
    ? null
    : { ok: false, message: "Only an active Admin can manage accounts." };
}

async function saveAccount(database, access, input) {
  const denied = adminOnly(access);
  if (denied) return denied;

  const users = database.collection("users");
  const accountId = input.id ? String(input.id) : "";
  if (accountId && !ObjectId.isValid(accountId)) {
    return { ok: false, message: "This account is no longer available." };
  }
  const account = accountId ? await users.findOne({ _id: new ObjectId(accountId) }) : null;
  if (accountId && !account) return { ok: false, message: "This account no longer exists. Refresh and try again." };

  const name = String(input.name || "").trim().replace(/\s+/g, " ");
  const username = String(input.username || "").trim();
  const usernameLower = username.toLocaleLowerCase();
  const email = String(input.email || "").trim().toLocaleLowerCase();
  const role = String(input.role || "");
  const permissions = normalizePermissions({
    role,
    permissions: {
      ...(input.permissions && typeof input.permissions === "object" && !Array.isArray(input.permissions)
        ? input.permissions
        : {}),
      responseTimePageConfigured: true,
    },
  });
  const password = String(input.password || "");
  if (!isValidName(name)) return { ok: false, message: "Enter a name of 1 to 120 characters." };
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, message: "Username must be 3 to 40 letters, numbers, dots, underscores, or hyphens." };
  }
  if ((email && !EMAIL_PATTERN.test(email)) || email.length > 254) {
    return { ok: false, message: "Enter a valid email address." };
  }
  if (!ACCOUNT_ROLES.has(role)) return { ok: false, message: "Choose a valid account role." };
  if (role !== "Admin" && !permissions.pages.length) {
    return { ok: false, message: "Choose at least one page for this account." };
  }
  if (!account && password.length < 8) {
    return { ok: false, message: "New accounts need a password of at least 8 characters." };
  }
  if (password && password.length < 8) return { ok: false, message: "Passwords must be at least 8 characters." };
  if (account && String(account._id) === String(access.user._id) && role !== account.role) {
    return { ok: false, message: "Use another Admin account to change your own role." };
  }
  if (account && account.role === "Admin" && role !== "Admin" && isActive(account)
    && await users.countDocuments({ role: "Admin", isActive: { $ne: false } }) <= 1) {
    return { ok: false, message: "The last active Admin cannot be changed to another role." };
  }
  if (account && account.role === "Quality" && role !== "Quality"
    && await database.collection("teams").countDocuments({ qualityOwnerId: String(account._id) })) {
    return { ok: false, message: "Reassign this Quality account's teams before changing its role." };
  }

  const duplicateClauses = [
    { usernameLower },
    { username: new RegExp(`^${escapedRegex(username)}$`, "i") },
  ];
  if (email) duplicateClauses.push({ email: new RegExp(`^${escapedRegex(email)}$`, "i") });
  const duplicate = await users.findOne({
    _id: { $ne: account?._id || new ObjectId() },
    $or: duplicateClauses,
  }, { projection: { _id: 1 } });
  if (duplicate) return { ok: false, message: "That username or email is already in use." };

  const now = new Date();
  const fields = {
    name,
    username,
    usernameLower,
    email,
    emailLower: email,
    role,
    permissions,
    updatedAt: now,
  };
  if (password) fields.passwordHash = await bcrypt.hash(password, 12);
  if (role === "Team Leader") {
    const teamIds = Array.isArray(input.teamIds)
      ? input.teamIds.filter((id) => ObjectId.isValid(String(id))).map((id) => new ObjectId(String(id)))
      : [];
    fields.teamIds = teamIds;
    fields.teamIdsConfigured = true;
  } else {
    fields.teamIds = [];
    fields.teamIdsConfigured = false;
  }

  if (account) {
    const saved = await users.updateOne({ _id: account._id }, { $set: fields });
    if (!saved.matchedCount) return { ok: false, message: "This account no longer exists. Refresh and try again." };
    if (account.role === "Quality" && role !== "Quality") {
      await database.collection("transfers").updateMany(
        { status: "pending", $or: [{ fromQualityId: String(account._id) }, { toQualityId: String(account._id) }] },
        { $set: { status: "cancelled", updatedAt: now } },
      );
    }
    if (role === "Quality") {
      await database.collection("teams").updateMany(
        { qualityOwnerId: String(account._id) },
        { $set: { qualityOwnerName: name, qualityOwnerEmail: email } },
      );
    }
    await recordAccountActivity(database, access, "Updated account", {
      entity: "account",
      targetName: name,
      targetRole: role,
    });
    return { ok: true, id: String(account._id) };
  }

  const inserted = await users.insertOne({ ...fields, isActive: true, createdAt: now });
  await recordAccountActivity(database, access, "Created account", {
    entity: "account",
    targetName: name,
    targetRole: role,
  });
  return { ok: true, id: String(inserted.insertedId) };
}

async function freezeAccount(database, access, input) {
  const denied = adminOnly(access);
  if (denied) return denied;
  const targetId = String(input.id || "");
  if (!ObjectId.isValid(targetId)) return { ok: false, message: "This account is no longer available." };
  if (targetId === String(access.user._id) && input.active === false) {
    return { ok: false, message: "You cannot freeze your own account." };
  }
  const users = database.collection("users");
  const target = await users.findOne({ _id: new ObjectId(targetId) });
  if (!target) return { ok: false, message: "This account no longer exists." };
  if (target.role === "Admin" && isActive(target) && input.active === false
    && await users.countDocuments({ role: "Admin", isActive: { $ne: false } }) <= 1) {
    return { ok: false, message: "The last active Admin cannot be frozen." };
  }
  await users.updateOne({ _id: target._id }, {
    $set: {
      isActive: input.active !== false,
      ...(input.active === false ? { onlineUntil: new Date(0) } : {}),
      updatedAt: new Date(),
    },
  });
  await recordAccountActivity(database, access, input.active === false ? "Deactivated account" : "Reactivated account", {
    entity: "account",
    targetName: String(target.name || target.username || "Account"),
  });
  return { ok: true };
}

async function unlockAccount(database, access, input) {
  const denied = adminOnly(access);
  if (denied) return denied;
  const targetId = String(input.id || "");
  if (!ObjectId.isValid(targetId)) return { ok: false, message: "This account is no longer available." };
  const users = database.collection("users");
  const target = await users.findOne({ _id: new ObjectId(targetId) });
  if (!target) return { ok: false, message: "This account no longer exists." };
  await users.updateOne({ _id: target._id }, {
    $set: { isLocked: false, failedLoginAttempts: 0, lockedAt: null, updatedAt: new Date() },
  });
  await recordAccountActivity(database, access, "Unlocked account", {
    entity: "account",
    targetName: String(target.name || target.username || "Account"),
  });
  return { ok: true };
}

async function deleteAccount(database, access, input) {
  const denied = adminOnly(access);
  if (denied) return denied;
  const targetId = String(input.id || "");
  if (!ObjectId.isValid(targetId)) return { ok: false, message: "This account is no longer available." };
  if (targetId === String(access.user._id)) {
    return { ok: false, message: "You cannot delete the account you are using." };
  }
  const users = database.collection("users");
  const target = await users.findOne({ _id: new ObjectId(targetId) });
  if (!target) return { ok: false, message: "This account no longer exists." };
  if (target.role === "Admin" && isActive(target)
    && await users.countDocuments({ role: "Admin", isActive: { $ne: false } }) <= 1) {
    return { ok: false, message: "The last active Admin cannot be deleted." };
  }
  if (target.role === "Quality"
    && await database.collection("teams").countDocuments({ qualityOwnerId: targetId })) {
    return { ok: false, message: "Reassign this Quality account's teams before deleting it." };
  }
  await database.collection("transfers").updateMany(
    { status: "pending", $or: [{ fromQualityId: targetId }, { toQualityId: targetId }] },
    { $set: { status: "cancelled", updatedAt: new Date() } },
  );
  await users.deleteOne({ _id: target._id });
  await recordAccountActivity(database, access, "Deleted account", {
    entity: "account",
    targetName: String(target.name || target.username || "Account"),
  });
  return { ok: true };
}

async function saveProfile(database, access, input) {
  const account = access.user;
  const name = String(input.name || "").trim().replace(/\s+/g, " ");
  const username = String(input.username || "").trim();
  const usernameLower = username.toLocaleLowerCase();
  const email = String(input.email || "").trim().toLocaleLowerCase();
  const currentPassword = String(input.currentPassword || "");
  const newPassword = String(input.newPassword || "");
  if (!isValidName(name)) return { ok: false, message: "Enter a name of 1 to 120 characters." };
  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, message: "Username must be 3 to 40 letters, numbers, dots, underscores, or hyphens." };
  }
  if ((email && !EMAIL_PATTERN.test(email)) || email.length > 254) {
    return { ok: false, message: "Enter a valid email address." };
  }
  if (newPassword && (!currentPassword || newPassword.length < 8)) {
    return { ok: false, message: "Enter your current password and a new password of at least 8 characters." };
  }
  if (newPassword && !(await bcrypt.compare(currentPassword, account.passwordHash || ""))) {
    return { ok: false, message: "The current password is incorrect." };
  }

  const duplicateClauses = [
    { usernameLower },
    { username: new RegExp(`^${escapedRegex(username)}$`, "i") },
  ];
  if (email) duplicateClauses.push({ email: new RegExp(`^${escapedRegex(email)}$`, "i") });
  const users = database.collection("users");
  const duplicate = await users.findOne({
    _id: { $ne: account._id },
    $or: duplicateClauses,
  }, { projection: { _id: 1 } });
  if (duplicate) return { ok: false, message: "That username or email is already in use." };

  const update = { name, username, usernameLower, email, emailLower: email, updatedAt: new Date() };
  if (newPassword) update.passwordHash = await bcrypt.hash(newPassword, 12);
  const saved = await users.updateOne({ _id: account._id, isActive: { $ne: false } }, { $set: update });
  if (!saved.matchedCount) return { ok: false, message: "This account no longer exists. Sign in again." };
  await database.collection("teams").updateMany(
    { qualityOwnerId: String(account._id) },
    { $set: { qualityOwnerName: name, qualityOwnerEmail: email } },
  );
  await recordAccountActivity(database, access, "Updated own profile", { entity: "account-profile" });
  return { ok: true, user: { id: String(account._id), name, username, email, role: account.role } };
}

async function saveAppearance(database, access, input) {
  const rawAppearance = input.appearance && typeof input.appearance === "object" && !Array.isArray(input.appearance)
    ? input.appearance
    : {};
  const color = String(rawAppearance.color || "").trim().toLowerCase();
  const shade = Number(rawAppearance.shade);
  const opacity = Number(rawAppearance.opacity);
  if (!/^#[0-9a-f]{6}$/.test(color) || !Number.isFinite(shade) || shade < -20 || shade > 20
    || !Number.isFinite(opacity) || opacity < 0.3 || opacity > 1) {
    return { ok: false, message: "Choose a valid color, shade, and opacity level." };
  }
  const appearance = { color, shade, opacity };
  const saved = await database.collection("users").updateOne(
    { _id: access.user._id, isActive: { $ne: false } },
    { $set: { themeAppearance: appearance, updatedAt: new Date() } },
  );
  if (!saved.matchedCount) return { ok: false, message: "This account no longer exists. Sign in again." };
  await recordAccountActivity(database, access, "Updated workspace appearance", { entity: "account-appearance" });
  return { ok: true, appearance };
}

async function handleAccountSettingsAction(database, access, action, input = {}) {
  const normalizedAction = String(action || "").replace(/^settings:/, "");
  if (!access?.user || !isActive(access.user)) {
    return { ok: false, message: "This account is no longer active. Sign in again." };
  }
  if (normalizedAction === "account-save") return saveAccount(database, access, input);
  if (normalizedAction === "account-freeze" || normalizedAction === "freeze") return freezeAccount(database, access, input);
  if (normalizedAction === "account-unlock" || normalizedAction === "unlock") return unlockAccount(database, access, input);
  if (normalizedAction === "account-delete" || normalizedAction === "delete") return deleteAccount(database, access, input);
  if (normalizedAction === "profile-save") return saveProfile(database, access, input);
  if (normalizedAction === "appearance-save") return saveAppearance(database, access, input);
  return null;
}

module.exports = async function desktopAccountSettings(request, response) {
  if (methodNotAllowed(request, response)) return;
  try {
    const database = await getDatabase();
    const access = await authorizeSession(request, database, "Settings");
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const input = request.body && typeof request.body === "object" && !Array.isArray(request.body)
      ? request.body
      : {};
    const result = await handleAccountSettingsAction(database, access, input.action, input);
    if (result === null) return sendJson(response, 400, { ok: false, message: "Unsupported account settings operation." });
    return sendJson(response, 200, result);
  } catch (error) {
    console.error("Central account settings request failed:", error?.name || "AccountSettingsError", error?.code || "");
    return sendJson(response, 503, { ok: false, message: "Account settings could not be updated from the central service." });
  }
};

module.exports.helpers = { handleAccountSettingsAction };
