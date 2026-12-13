const crypto = require("node:crypto");
const nodemailer = require("nodemailer");
const {
  getDatabase,
  isValidDateKey,
  localDateKey,
  methodNotAllowed,
  sendJson,
} = require("../lib/desktop-api.cjs");
const {
  loadQualityDailyReport,
  normalizeQualityDailyReportRecipients,
  previousLocalDate,
  renderQualityDailyReport,
  REPORT_TIME_ZONE,
} = require("../lib/quality-daily-report.cjs");

const STALE_RUN_AFTER_MS = 20 * 60 * 1000;

function authorizeScheduler(request) {
  const configured = Buffer.from(String(process.env.QUALITY_DAILY_REPORT_CRON_SECRET || ""));
  if (configured.length < 32) return { ok: false, status: 503, message: "The daily report scheduler secret is not configured." };
  const authorization = String(request.headers?.authorization || "");
  const match = authorization.match(/^Bearer (.+)$/i);
  if (!match) return { ok: false, status: 401, message: "Scheduler authorization is required." };
  const supplied = Buffer.from(match[1]);
  if (supplied.length !== configured.length || !crypto.timingSafeEqual(supplied, configured)) {
    return { ok: false, status: 401, message: "Scheduler authorization is invalid." };
  }
  return { ok: true };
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
  return {
    host,
    user,
    pass,
    from,
    port,
    secure: String(process.env.SMTP_SECURE || "").toLowerCase() === "true" || port === 465,
  };
}

async function claimReportRun(database, date, now, runId = date, trigger = "scheduled") {
  const runs = database.collection("qualityDailyTaskEmailRuns");
  const staleBefore = new Date(now.getTime() - STALE_RUN_AFTER_MS);
  try {
    const result = await runs.updateOne(
      {
        _id: runId,
        $or: [
          { status: { $nin: ["sent", "sending"] } },
          { status: "sending", updatedAt: { $lt: staleBefore } },
        ],
      },
      {
        $set: { status: "sending", reportDate: date, trigger, updatedAt: now, attemptStartedAt: now },
        $setOnInsert: { createdAt: now },
        $inc: { attempts: 1 },
      },
      { upsert: true },
    );
    return { acquired: result.upsertedCount === 1 || result.modifiedCount === 1, runs };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const existing = await runs.findOne({ _id: runId }, { projection: { status: 1 } });
    return { acquired: false, status: existing?.status || "sending", runs };
  }
}

function createQualityDailyReportTask(options = {}) {
  const openDatabase = options.getDatabase || getDatabase;
  const createTransport = options.createTransport
    || ((configuration) => nodemailer.createTransport(configuration));
  const getNow = options.now || (() => new Date());
  const logger = options.logger || console;
  return async function runQualityDailyReport(request = {}) {
    let runs;
    let reportDate = "";
    let reportRunId = "";
    let trigger = "scheduled";
    let runClaimed = false;
    try {
      const database = await openDatabase();
      const now = getNow();
      reportDate = request.date || previousLocalDate(now, REPORT_TIME_ZONE);
      if (!isValidDateKey(reportDate)) {
        return { status: 400, body: { ok: false, message: "Choose a valid report date." } };
      }
      if (reportDate > localDateKey(now, REPORT_TIME_ZONE)) {
        return { status: 400, body: { ok: false, message: "The report date cannot be in the future." } };
      }
      trigger = request.runId ? "manual" : "scheduled";
      reportRunId = request.runId || reportDate;
      const settings = await database.collection("workspaceSettings").findOne(
        { _id: "workspace" },
        { projection: { qualityDailyTaskReportRecipients: 1 } },
      );
      const normalized = normalizeQualityDailyReportRecipients(settings?.qualityDailyTaskReportRecipients ?? []);
      if (!normalized.ok) {
        return { status: 503, body: { ok: false, message: "Configure at least one valid report recipient in Admin Settings." } };
      }
      if (!normalized.recipients.length) {
        return { status: 200, body: { ok: true, skipped: true, date: reportDate, message: "No report recipients are configured." } };
      }
      const claim = await claimReportRun(database, reportDate, now, reportRunId, trigger);
      runs = claim.runs;
      if (!claim.acquired) {
        if (claim.status === "sent") {
          return { status: 200, body: { ok: true, skipped: true, date: reportDate, message: "The report for this date was already sent." } };
        }
        return { status: 409, body: { ok: false, message: "The report for this date is already being processed." } };
      }
      runClaimed = true;

      const report = await loadQualityDailyReport(database, reportDate);
      const message = renderQualityDailyReport(report);
      const smtp = getSmtpConfig();
      const transporter = createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        connectionTimeout: 10_000,
        socketTimeout: 30_000,
        auth: { user: smtp.user, pass: smtp.pass },
      });
      await transporter.sendMail({
        from: smtp.from,
        to: normalized.recipients[0],
        ...(normalized.recipients.length > 1 ? { bcc: normalized.recipients.slice(1) } : {}),
        subject: message.subject,
        text: message.text,
        html: message.html,
      });
      const completedAt = getNow();
      await runs.updateOne(
        { _id: reportRunId, status: "sending" },
        {
          $set: {
            status: "sent",
            recipientCount: normalized.recipients.length,
            totalComplete: message.totalComplete,
            totalRequired: message.totalRequired,
            completedAt,
            updatedAt: completedAt,
          },
          $unset: { lastError: "" },
        },
      );
      return {
        status: 200,
        body: {
          ok: true,
          date: reportDate,
          recipientCount: normalized.recipients.length,
          totalComplete: message.totalComplete,
          totalRequired: message.totalRequired,
        },
      };
    } catch (error) {
      logger.error("Daily Quality report delivery failed:", error?.name || "ReportError", error?.code || "");
      if (runClaimed && runs && reportDate) {
        const failedAt = getNow();
        await runs.updateOne(
          { _id: reportRunId, status: "sending" },
          {
            $set: {
              status: "failed",
              lastError: String(error?.code || error?.name || "ReportError").slice(0, 120),
              updatedAt: failedAt,
            },
          },
        );
      }
      return {
        status: 503,
        body: { ok: false, message: "The Daily Quality report could not be generated or sent. Check the central service logs." },
      };
    }
  };
}

function createQualityDailyReportHandler(options = {}) {
  const runReport = createQualityDailyReportTask(options);
  return async function qualityDailyReport(request, response) {
    if (methodNotAllowed(request, response)) return;
    response.setHeader("Cache-Control", "no-store");
    const access = authorizeScheduler(request);
    if (!access.ok) return sendJson(response, access.status, { ok: false, message: access.message });
    const result = await runReport();
    return sendJson(response, result.status, result.body);
  };
}

function createQualityDailyReportScheduleHandler(options = {}) {
  const runReport = options.runReport || createQualityDailyReportTask(options);
  return async function qualityDailyReportSchedule(request, response) {
    if (methodNotAllowed(request, response)) return;
    response.setHeader("Cache-Control", "no-store");
    const result = await runReport();
    return sendJson(response, result.status, result.body);
  };
}

module.exports = createQualityDailyReportHandler();

module.exports.helpers = {
  authorizeScheduler,
  claimReportRun,
  createQualityDailyReportHandler,
  createQualityDailyReportScheduleHandler,
  createQualityDailyReportTask,
  getSmtpConfig,
};
