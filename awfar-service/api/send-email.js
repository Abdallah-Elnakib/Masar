const { ObjectId, MongoClient } = require("mongodb");
const nodemailer = require("nodemailer");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_RECIPIENTS = 500;
const MAX_MESSAGE_LENGTH = 500_000;

let mongoClientPromise;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("Central email service is missing its database configuration.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

function getRecipients(value) {
  const entries = Array.isArray(value) ? value : [value];
  return [...new Set(entries
    .flatMap((entry) => String(entry || "").split(/[,\s;]+/))
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean))];
}

function getEmailFailure(error) {
  const code = String(error?.code || "");
  if (code === "EAUTH" || error?.responseCode === 535) {
    return "The central email service rejected its SMTP credentials. Check the SMTP settings in Vercel.";
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ENOTFOUND"].includes(code)) {
    return "The central email service could not connect to its SMTP server.";
  }
  return "The central email service could not send this email. Check the Vercel function logs.";
}

function getSmtpConfig() {
  const host = String(process.env.SMTP_HOST || "").trim();
  const user = String(process.env.SMTP_USER || "").trim();
  const pass = String(process.env.SMTP_PASS || "");
  const from = String(process.env.SMTP_FROM || user).trim();
  const port = Number(process.env.SMTP_PORT || 587);
  if (!host || host.toLowerCase() === "smtp.example.com" || !user || !pass || !from
    || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Central email service is missing one or more SMTP environment variables.");
  }
  return { host, user, pass, from, port };
}

module.exports = async function sendEmail(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ ok: false, message: "Method not allowed." });
  }

  const userId = String(request.body?.userId || "").trim();
  const sessionId = String(request.body?.sessionId || "").trim();
  const purpose = String(request.body?.purpose || "");
  const mail = request.body?.mail;
  if (!ObjectId.isValid(userId) || !/^[\da-f-]{36}$/i.test(sessionId)) {
    return response.status(401).json({ ok: false, message: "Sign in again before sending email." });
  }
  if (!["dashboard-report", "warning-alert", "quality-evaluation", "training-result", "coaching-report", "team-leader", "support-ticket", "hesm-notification"].includes(purpose)) {
    return response.status(400).json({ ok: false, message: "Choose a valid email type." });
  }

  const to = getRecipients(mail?.to);
  const cc = getRecipients(mail?.cc);
  const bcc = getRecipients(mail?.bcc);
  const recipients = [...new Set([...to, ...cc, ...bcc])];
  const subject = String(mail?.subject || "").replace(/[\r\n]+/g, " ").trim();
  const text = String(mail?.text || "");
  const html = String(mail?.html || "");
  if (!to.length || recipients.length > MAX_RECIPIENTS
    || recipients.some((email) => !EMAIL_PATTERN.test(email))
    || !subject || subject.length > 200
    || (!text && !html) || text.length > MAX_MESSAGE_LENGTH || html.length > MAX_MESSAGE_LENGTH) {
    return response.status(400).json({ ok: false, message: "The email content or recipient list is invalid." });
  }

  let smtp;
  try {
    smtp = getSmtpConfig();
  } catch (error) {
    console.error("Central email configuration is incomplete.");
    return response.status(503).json({ ok: false, message: error.message });
  }

  try {
    const client = await getMongoClient();
    const database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const now = new Date();
    const [user, session, workspace] = await Promise.all([
      database.collection("users").findOne(
        { _id: new ObjectId(userId), isActive: { $ne: false }, isLocked: { $ne: true } },
        { projection: { role: 1, permissions: 1, email: 1 } },
      ),
      database.collection("systemMonitoringSessions").findOne({
        sessionId,
        userId,
        status: "online",
        onlineUntil: { $gt: now },
      }, { projection: { _id: 1 } }),
      database.collection("workspaceSettings").findOne(
        { _id: "workspace", maintenanceEnabled: true },
        { projection: { _id: 1 } },
      ),
    ]);

    if (!user || !session || workspace) {
      return response.status(403).json({ ok: false, message: "Your session is not authorized to send email." });
    }
    if (purpose === "support-ticket") {
      const admins = await database.collection("users").find(
        { role: "Admin", isActive: { $ne: false }, isLocked: { $ne: true }, email: { $type: "string", $ne: "" } },
        { projection: { email: 1 } },
      ).toArray();
      const ticketId = String(mail?.ticketId || "");
      const ticket = user.role === "Admin" && ObjectId.isValid(ticketId)
        ? await database.collection("supportTickets").findOne(
          { _id: new ObjectId(ticketId) },
          { projection: { userEmail: 1 } },
        )
        : null;
      const allowedRecipients = new Set([
        String(user.email || "").trim().toLowerCase(),
        ...admins.map((admin) => String(admin.email || "").trim().toLowerCase()),
        ...(ticket?.userEmail ? [String(ticket.userEmail).trim().toLowerCase()] : []),
      ].filter(Boolean));
      if (recipients.some((email) => !allowedRecipients.has(email))) {
        return response.status(403).json({ ok: false, message: "Support ticket emails may only be sent to the requester and active Admin accounts." });
      }
    }
    if (purpose === "hesm-notification") {
      const qualityUsers = await database.collection("users").find(
        { role: "Quality", isActive: { $ne: false }, isLocked: { $ne: true }, email: { $type: "string", $ne: "" } },
        { projection: { email: 1 } },
      ).toArray();
      const allowedRecipients = new Set(qualityUsers.map((qualityUser) => String(qualityUser.email || "").trim().toLowerCase()));
      if (recipients.some((email) => !allowedRecipients.has(email))) {
        return response.status(403).json({ ok: false, message: "Settlement notifications may only be sent to active Quality accounts." });
      }
    }

    const permissions = user.permissions || {};
    const defaults = {
      Admin: { canSendEmails: true, canEvaluate: true, canManageEmployees: true },
      Quality: { canSendEmails: true, canEvaluate: true, canManageEmployees: false },
      "Team Leader": { canSendEmails: false, canEvaluate: false, canManageEmployees: true },
      Manager: { canSendEmails: false, canEvaluate: false, canManageEmployees: false },
      HR: { canSendEmails: false, canEvaluate: false, canManageEmployees: false },
    }[user.role] || {};
    const hasPermission = (key) => typeof permissions[key] === "boolean" ? permissions[key] : defaults[key] === true;
    const canSend = user.role === "Admin"
      || (["dashboard-report", "warning-alert"].includes(purpose) && hasPermission("canSendEmails"))
      || (["quality-evaluation", "training-result"].includes(purpose) && hasPermission("canEvaluate"))
      || (purpose === "coaching-report" && (hasPermission("canManageEmployees") || hasPermission("canEvaluate")))
      || (purpose === "team-leader" && user.role === "Manager")
      || (purpose === "hesm-notification" && ["Quality", "Back Office", "Back Office Manager"].includes(user.role))
      || purpose === "support-ticket";
    if (!canSend) {
      return response.status(403).json({ ok: false, message: "Your account does not have permission to send this email." });
    }

    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true" || smtp.port === 465,
      connectionTimeout: 10_000,
      socketTimeout: 15_000,
      auth: { user: smtp.user, pass: smtp.pass },
    });
    await transporter.sendMail({
      from: smtp.from,
      to,
      ...(cc.length ? { cc } : {}),
      ...(bcc.length ? { bcc } : {}),
      subject,
      ...(text ? { text } : {}),
      ...(html ? { html } : {}),
    });
    return response.status(200).json({ ok: true });
  } catch (error) {
    const message = getEmailFailure(error);
    console.error("Central email send failed:", error.code || error.name || "EmailError", message);
    return response.status(503).json({ ok: false, message });
  }
};
