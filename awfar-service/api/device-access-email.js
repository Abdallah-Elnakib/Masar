const { MongoClient } = require("mongodb");
const nodemailer = require("nodemailer");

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

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function getFailureMessage(error) {
  if (error?.code === "EAUTH" || error?.responseCode === 535) {
    return "The central email service rejected its SMTP credentials. Check the SMTP settings in Vercel.";
  }
  if (["ECONNECTION", "ETIMEDOUT", "ESOCKET", "ENOTFOUND"].includes(String(error?.code || ""))) {
    return "The central email service could not connect to its SMTP server.";
  }
  if (String(error?.message || "").includes("SMTP environment variables")) return error.message;
  return "The central email service could not send the device approval notification.";
}

module.exports = async function deviceAccessEmail(request, response) {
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
    const smtp = getSmtpConfig();
    const client = await getMongoClient();
    database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const collection = database.collection("systemDeviceAccess");
    const now = new Date();
    const claimed = await collection.findOneAndUpdate(
      {
        requestId,
        deviceId,
        status: "pending",
        "requestedBy.role": { $ne: "Admin" },
        emailNotificationStatus: { $ne: "sent" },
        $and: [
          {
            $or: [
              { emailNotificationStatus: { $ne: "sending" } },
              { emailNotificationAttemptedAt: { $lt: new Date(now.getTime() - 2 * 60 * 1000) } },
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
      },
      { $set: { emailNotificationStatus: "sending", emailNotificationAttemptedAt: now, updatedAt: now } },
      { returnDocument: "after" },
    );
    claimedRequest = claimed?.value || claimed;
    if (!claimedRequest) {
      const current = await collection.findOne(
        { requestId, deviceId, "requestedBy.role": { $ne: "Admin" } },
        { projection: { emailNotificationStatus: 1 } },
      );
      if (current?.emailNotificationStatus === "sent") return response.status(200).json({ ok: true, alreadySent: true });
      if (current?.emailNotificationStatus === "sending") {
        return response.status(409).json({ ok: false, message: "The central relay is already processing this notification. Try again shortly." });
      }
      return response.status(409).json({ ok: false, message: "This request is not ready for email delivery yet." });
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
      ["Request ID", claimedRequest.requestId],
      ["Requested by", `${claimedRequest.requestedBy?.name || "Unknown"} (${claimedRequest.requestedBy?.role || "User"})`],
      ["Username", claimedRequest.requestedBy?.username ? `@${claimedRequest.requestedBy.username}` : "Not available"],
      ["Email", claimedRequest.requestedBy?.email || "Not available"],
      ["Device", claimedRequest.deviceName || "Unknown device"],
      ["Operating system", claimedRequest.operatingSystem || "Unknown"],
      ["Architecture", claimedRequest.architecture || "Unknown"],
      ["Application version", claimedRequest.appVersion || "Unknown"],
    ];
    const rows = details.map(([label, value]) => (
      `<tr><td style="padding:10px;border-bottom:1px solid #e8eee9;color:#68776e">${escapeHtml(label)}</td>` +
      `<td style="padding:10px;border-bottom:1px solid #e8eee9;color:#24372c;font-weight:bold">${escapeHtml(value)}</td></tr>`
    )).join("");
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
      to: recipients,
      subject: `Northstar | Device approval required | ${String(claimedRequest.deviceName || "New device").replace(/[\r\n]+/g, " ").slice(0, 100)}`,
      text: [
        "A non-admin user is requesting access from a new device.",
        ...details.map(([label, value]) => `${label}: ${value || "Not available"}`),
        "",
        "Open System Monitor > Device access requests to approve or reject it.",
      ].join("\n"),
      html: `<div style="font-family:Arial,sans-serif;color:#24372c"><h2>New device access request</h2><table style="border-collapse:collapse">${rows}</table><p>Open <strong>System Monitor &gt; Device access requests</strong> to approve or reject it.</p></div>`,
    });
    await collection.updateOne(
      { requestId, deviceId, emailNotificationStatus: "sending" },
      {
        $set: { emailNotificationStatus: "sent", emailNotifiedAt: new Date(), updatedAt: new Date() },
        $unset: { emailNotificationError: "", emailNotificationNextRetryAt: "" },
      },
    );
    return response.status(200).json({ ok: true });
  } catch (error) {
    const message = getFailureMessage(error);
    console.error("Central device approval email failed:", error.code || error.name || "EmailError", message);
    if (database && claimedRequest) {
      await database.collection("systemDeviceAccess").updateOne(
        { requestId, deviceId, emailNotificationStatus: "sending" },
        {
          $set: {
            emailNotificationStatus: "failed",
            emailNotificationError: message,
            emailNotificationNextRetryAt: new Date(Date.now() + 5 * 60 * 1000),
            updatedAt: new Date(),
          },
        },
      ).catch((updateError) => console.error("Could not save device email failure status:", updateError.message));
    }
    return response.status(503).json({ ok: false, message });
  }
};
