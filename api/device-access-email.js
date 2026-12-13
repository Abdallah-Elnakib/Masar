const nodemailer = require("nodemailer");
const { MongoClient } = require("mongodb");

let mongoClientPromise;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("Central email service is missing MONGODB_URI.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function getEmailFailure(error) {
  const message = String(error?.message || "");
  if (message.includes("incomplete SMTP configuration")) {
    return "Central email service is missing one or more SMTP environment variables.";
  }
  if (message.includes("No active Admin email addresses")) {
    return "No active Admin account has a valid email address.";
  }
  const code = String(error?.code || "");
  if (code === "EAUTH" || error?.responseCode === 535) {
    return "Central email service rejected its SMTP credentials.";
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ENOTFOUND"].includes(code)) {
    return "Central email service could not connect to its SMTP server.";
  }
  return "Central email delivery failed. Check the Vercel function logs and SMTP configuration.";
}

async function sendRequestEmail(database, request) {
  const host = String(process.env.SMTP_HOST || "").trim();
  const user = String(process.env.SMTP_USER || "").trim();
  const pass = String(process.env.SMTP_PASS || "");
  const from = String(process.env.SMTP_FROM || user).trim();
  const port = Number(process.env.SMTP_PORT || 587);
  if (!host || !user || !pass || !from || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("Central email service has incomplete SMTP configuration.");
  }

  const admins = await database.collection("users").find(
    { role: "Admin", isActive: { $ne: false }, isLocked: { $ne: true }, email: { $type: "string", $ne: "" } },
    { projection: { email: 1 } },
  ).toArray();
  const recipients = [...new Set(admins
    .map((admin) => String(admin.email || "").trim().toLowerCase())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))];
  if (!recipients.length) throw new Error("No active Admin email addresses are configured.");

  const details = [
    ["Request ID", request.requestId],
    ["Requested by", `${request.requestedBy?.name || "Unknown"} (${request.requestedBy?.role || "User"})`],
    ["Username", request.requestedBy?.username ? `@${request.requestedBy.username}` : "Not available"],
    ["Email", request.requestedBy?.email || "Not available"],
    ["Device", request.deviceName || "Unknown device"],
    ["Operating system", request.operatingSystem || "Unknown"],
    ["Architecture", request.architecture || "Unknown"],
    ["Application version", request.appVersion || "Unknown"],
  ];
  const rows = details.map(([label, value]) => (
    `<tr><td style="padding:10px;border-bottom:1px solid #e8eee9;color:#68776e">${escapeHtml(label)}</td>` +
    `<td style="padding:10px;border-bottom:1px solid #e8eee9;color:#24372c;font-weight:bold">${escapeHtml(value)}</td></tr>`
  )).join("");
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true" || port === 465,
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
    auth: { user, pass },
  });
  await transporter.sendMail({
    from,
    to: recipients,
    subject: `Northstar | Device approval required | ${String(request.deviceName || "New device").replace(/[\r\n]+/g, " ").slice(0, 100)}`,
    text: [
      "A non-admin user is requesting access from a new device.",
      ...details.map(([label, value]) => `${label}: ${value || "Not available"}`),
      "",
      "Open System Monitor > Device access requests to approve or reject it.",
    ].join("\n"),
    html: `<div style="font-family:Arial,sans-serif;color:#24372c"><h2>New device access request</h2><table style="border-collapse:collapse">${rows}</table><p>Open <strong>System Monitor &gt; Device access requests</strong> to approve or reject it.</p></div>`,
  });
}

module.exports = async function deviceAccessEmailHandler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ ok: false, message: "Method not allowed." });
  }

  const requestId = String(request.body?.requestId || "").trim();
  const deviceId = String(request.body?.deviceId || "").trim();
  if (!/^[\da-f-]{36}$/i.test(requestId) || !/^[\da-f-]{36}$/i.test(deviceId)) {
    return response.status(400).json({ ok: false, message: "A valid pending request is required." });
  }

  let database;
  let claimedRequest;
  try {
    const client = await getMongoClient();
    database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const collection = database.collection("systemDeviceAccess");
    const now = new Date();
    const staleSendingBefore = new Date(now.getTime() - 2 * 60 * 1000);
    const requestFilter = {
      requestId,
      deviceId,
      status: "pending",
      "requestedBy.role": { $ne: "Admin" },
      emailNotificationStatus: { $ne: "sent" },
      $and: [
        {
          $or: [
            { emailNotificationStatus: { $ne: "sending" } },
            { emailNotificationAttemptedAt: { $lt: staleSendingBefore } },
          ],
        },
        {
          $or: [
            { emailNotificationStatus: { $ne: "failed" } },
            { emailNotificationNextRetryAt: { $lte: now } },
            { emailNotificationNextRetryAt: { $exists: false } },
          ],
        },
      ],
    };
    claimedRequest = await collection.findOneAndUpdate(
      requestFilter,
      { $set: { emailNotificationStatus: "sending", emailNotificationAttemptedAt: now, updatedAt: now } },
      { returnDocument: "after" },
    );
    if (!claimedRequest) {
      const current = await collection.findOne(
        { requestId, deviceId, "requestedBy.role": { $ne: "Admin" } },
        { projection: { status: 1, emailNotificationStatus: 1 } },
      );
      if (current?.emailNotificationStatus === "sent") return response.status(200).json({ ok: true, alreadySent: true });
      if (current?.emailNotificationStatus === "sending") {
        return response.status(409).json({ ok: false, message: "The central relay is already processing this notification. Try again shortly." });
      }
      return response.status(409).json({ ok: false, message: "This request is not ready for email delivery yet." });
    }

    await sendRequestEmail(database, claimedRequest);
    await collection.updateOne(
      { requestId, deviceId, emailNotificationStatus: "sending" },
      {
        $set: { emailNotificationStatus: "sent", emailNotifiedAt: new Date(), updatedAt: new Date() },
        $unset: { emailNotificationError: "", emailNotificationNextRetryAt: "" },
      },
    );
    return response.status(200).json({ ok: true });
  } catch (error) {
    const safeMessage = getEmailFailure(error);
    console.error("Central device access email failed:", error.code || error.name || "EmailError", safeMessage);
    if (database && claimedRequest) {
      const retryAt = new Date(Date.now() + 5 * 60 * 1000);
      await database.collection("systemDeviceAccess").updateOne(
        { requestId, deviceId, emailNotificationStatus: "sending" },
        {
          $set: {
            emailNotificationStatus: "failed",
            emailNotificationError: safeMessage,
            emailNotificationNextRetryAt: retryAt,
            updatedAt: new Date(),
          },
        },
      ).catch((updateError) => console.error("Could not save central email failure status:", updateError.message));
    }
    return response.status(503).json({ ok: false, message: safeMessage });
  }
};
