const test = require("node:test");
const assert = require("node:assert/strict");
const {
  authorizeScheduler,
  claimReportRun,
  createQualityDailyReportHandler,
  createQualityDailyReportScheduleHandler,
  createQualityDailyReportTask,
} = require("../awfar-service/api/quality-daily-report.js").helpers;
const {
  buildTaskRows,
  loadQualityDailyReport,
  normalizeQualityDailyReportRecipients,
  previousLocalDate,
  renderQualityDailyReport,
  utcRangeAroundLocalDate,
} = require("../awfar-service/lib/quality-daily-report.cjs");

function schedulerDatabase(recipients) {
  const runs = new Map();
  const emptyCursor = () => ({
    sort() { return this; },
    async toArray() { return []; },
  });
  return {
    runs,
    collection(name) {
      if (name === "workspaceSettings") {
        return { async findOne() { return { qualityDailyTaskReportRecipients: recipients }; } };
      }
      if (name === "qualityDailyTaskEmailRuns") {
        return {
          async updateOne(filter, update) {
            const current = runs.get(filter._id);
            if (filter.$or && !current) {
              runs.set(filter._id, { _id: filter._id, ...update.$setOnInsert, ...update.$set, attempts: 1 });
              return { upsertedCount: 1, modifiedCount: 0 };
            }
            if (filter.$or || current?.status !== filter.status) {
              const error = new Error("Duplicate report claim");
              error.code = 11000;
              throw error;
            }
            Object.assign(current, update.$set);
            return { upsertedCount: 0, modifiedCount: 1 };
          },
          async findOne(filter) { return runs.get(filter._id) || null; },
        };
      }
      return { find: emptyCursor };
    },
  };
}

function schedulerResponse() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(status) { this.statusCode = status; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function withSchedulerEnvironment(run) {
  const values = {
    QUALITY_DAILY_REPORT_CRON_SECRET: "scheduler-secret-".padEnd(40, "x"),
    SMTP_HOST: "smtp.example.net",
    SMTP_PORT: "587",
    SMTP_SECURE: "false",
    SMTP_USER: "report@example.net",
    SMTP_PASS: "test-password",
    SMTP_FROM: "reports@example.net",
  };
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    await run(values.QUALITY_DAILY_REPORT_CRON_SECRET);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("previous report date follows Cairo local time through seasonal offsets", () => {
  assert.equal(previousLocalDate(new Date("2026-07-14T08:30:00.000Z")), "2026-07-13");
  assert.equal(previousLocalDate(new Date("2026-01-01T09:00:00.000Z")), "2025-12-31");
  assert.deepEqual(utcRangeAroundLocalDate("2026-12-13"), {
    start: new Date("2026-12-12T00:00:00.000Z"),
    end: new Date("2026-12-15T00:00:00.000Z"),
  });
});

test("recipient settings normalize addresses and reject invalid entries", () => {
  assert.deepEqual(
    normalizeQualityDailyReportRecipients([" Admin@example.com ", "admin@example.com", "manager@example.com"]),
    { ok: true, recipients: ["admin@example.com", "manager@example.com"] },
  );
  assert.deepEqual(normalizeQualityDailyReportRecipients([]), { ok: true, recipients: [] });
  assert.equal(normalizeQualityDailyReportRecipients(["bad-address"]).ok, false);
  assert.equal(normalizeQualityDailyReportRecipients(Array(51).fill("a@example.com")).ok, false);
});

test("task rows distinguish exclusions, scheduled progress, and day-off status", () => {
  const employee = { taskRequirements: { listenCalls: false, branchVisit: true } };
  const day = {
    isDayOff: false,
    branchVisitDue: false,
    listenedCalls: Array(28).fill("3cx:call"),
    chatReviews: [{ id: "review" }],
    callEvaluations: [],
    chatEvaluations: [],
    branchVisit: null,
    odooValidation: { completed: true },
  };
  const tasks = buildTaskRows(employee, day, {
    call: null,
    chat: null,
  });
  assert.equal(tasks.find((task) => task.key === "listenCalls").status, "Not required");
  assert.equal(tasks.find((task) => task.key === "reviewChats").progress, "1 / 25");
  assert.equal(tasks.find((task) => task.key === "branchVisit").status, "Not scheduled");
  assert.equal(tasks.find((task) => task.key === "odooValidation").status, "Complete");

  const dayOffTasks = buildTaskRows(employee, { ...day, isDayOff: true }, { call: null, chat: null });
  assert.equal(dayOffTasks.find((task) => task.key === "listenCalls").status, "Not required");
  assert.equal(dayOffTasks.find((task) => task.key === "reviewChats").status, "Day off");
});

test("daily report rendering includes task exclusions, progress, coaching, and escaped content", () => {
  const report = renderQualityDailyReport({
    date: "2026-12-12",
    employees: [{
      name: "<Quality One>",
      teamNames: ["Cairo & Giza"],
      day: {
        listenedCalls: ["3cx:call-1"],
        chatReviews: [{ chatId: "chat-1", campaign: "Support", reviewedAt: new Date("2026-12-12T10:00:00.000Z") }],
        callFeedback: [{ reference: "3cx:call-1", feedback: "Clear explanation" }],
        callEvaluations: [{
          callReference: "call-2",
          employeeName: "Agent One",
          score: 90,
          answers: [{ question: "Greeting", value: "Good" }],
          createdAt: new Date("2026-12-12T11:00:00.000Z"),
        }],
        chatEvaluations: [],
        branchVisit: { visitTime: "10:30", durationMinutes: 45, feedback: "Reviewed the team", recordedAt: new Date("2026-12-12T12:00:00.000Z") },
        odooValidation: { completed: true, feedback: "All checked", completedAt: new Date("2026-12-12T13:00:00.000Z") },
      },
      tasks: [
        { label: "Listen to recorded calls", progress: "Not required", status: "Not required" },
        { label: "Review chats", progress: "12 / 25", status: "In progress" },
      ],
    }],
    coaching: [{
      employeeName: "Agent One",
      teamName: "Cairo",
      authorName: "Manager",
      coachingDone: "<topic>",
      nextSteps: "Follow up",
      createdAt: new Date("2026-12-12T14:00:00.000Z"),
    }],
  });
  assert.match(report.subject, /2026-12-12/);
  assert.match(report.html, /Not required/);
  assert.match(report.html, /12 \/ 25/);
  assert.match(report.html, /&lt;Quality One&gt;/);
  assert.match(report.html, /&lt;topic&gt;/);
  assert.match(report.html, /Duration \(minutes\): 45/);
  assert.match(report.html, /Evaluated:/);
  assert.doesNotMatch(report.html, /<details>/);
  assert.match(report.text, /Follow up/);
  assert.match(report.text, /Listened call: 3cx:call-1 · Feedback: Clear explanation/);
  assert.match(report.text, /Greeting: Good/);
  assert.match(report.text, /Branch visit · Time: 10:30 · Duration: 45 minutes/);
  assert.match(report.text, /Recorded:/);
});

test("scheduled report endpoint requires its bearer secret", () => {
  const previous = process.env.QUALITY_DAILY_REPORT_CRON_SECRET;
  process.env.QUALITY_DAILY_REPORT_CRON_SECRET = "a".repeat(40);
  try {
    assert.deepEqual(authorizeScheduler({ headers: { authorization: `Bearer ${"a".repeat(40)}` } }), { ok: true });
    assert.equal(authorizeScheduler({ headers: {} }).status, 401);
    assert.equal(authorizeScheduler({ headers: { authorization: `Bearer ${"b".repeat(40)}` } }).status, 401);
  } finally {
    if (previous === undefined) delete process.env.QUALITY_DAILY_REPORT_CRON_SECRET;
    else process.env.QUALITY_DAILY_REPORT_CRON_SECRET = previous;
  }
});

test("scheduled endpoint sends one report and marks the run successful", async () => {
  await withSchedulerEnvironment(async (secret) => {
    const database = schedulerDatabase(["lead@example.net", "manager@example.net"]);
    const sentMessages = [];
    const reportTime = new Date("2026-07-14T08:30:00.000Z");
    const handler = createQualityDailyReportHandler({
      getDatabase: async () => database,
      now: () => reportTime,
      createTransport: () => ({
        async sendMail(message) { sentMessages.push(message); },
      }),
      logger: { error() {} },
    });
    const response = schedulerResponse();
    await handler({ method: "POST", headers: { authorization: `Bearer ${secret}` } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.date, "2026-07-13");
    assert.equal(response.body.recipientCount, 2);
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].to, "lead@example.net");
    assert.deepEqual(sentMessages[0].bcc, ["manager@example.net"]);
    assert.match(sentMessages[0].subject, /2026-07-13/);
    assert.equal(database.runs.get("2026-07-13").status, "sent");
  });
});

test("manual reports use the requested Cairo-local date without blocking the scheduled report", async () => {
  await withSchedulerEnvironment(async () => {
    const database = schedulerDatabase(["lead@example.net"]);
    const sentMessages = [];
    const task = createQualityDailyReportTask({
      getDatabase: async () => database,
      now: () => new Date("2026-07-14T08:30:00.000Z"),
      createTransport: () => ({
        async sendMail(message) { sentMessages.push(message); },
      }),
      logger: { error() {} },
    });

    const manualRequest = { date: "2026-07-12", runId: "manual:2026-07-12:request-1" };
    const manual = await task(manualRequest);
    const manualRetry = await task(manualRequest);
    const scheduled = await task();

    assert.equal(manual.status, 200);
    assert.equal(manual.body.date, "2026-07-12");
    assert.equal(manualRetry.body.skipped, true);
    assert.equal(database.runs.get("manual:2026-07-12:request-1").trigger, "manual");
    assert.equal(database.runs.get("manual:2026-07-12:request-1").reportDate, "2026-07-12");
    assert.equal(scheduled.body.date, "2026-07-13");
    assert.equal(database.runs.get("2026-07-13").trigger, "scheduled");
    assert.equal(sentMessages.length, 2);
    assert.match(sentMessages[0].text, /Report date: 2026-07-12/);
  });
});

test("manual report task rejects invalid and future dates", async () => {
  await withSchedulerEnvironment(async () => {
    const database = schedulerDatabase(["lead@example.net"]);
    const task = createQualityDailyReportTask({
      getDatabase: async () => database,
      now: () => new Date("2026-07-14T08:30:00.000Z"),
      logger: { error() {} },
    });

    const invalid = await task({ date: "2026-02-30", runId: "manual-invalid" });
    const future = await task({ date: "2026-07-15", runId: "manual-future" });

    assert.equal(invalid.status, 400);
    assert.equal(future.status, 400);
  });
});

test("scheduled endpoint marks SMTP failures retryable", async () => {
  await withSchedulerEnvironment(async (secret) => {
    const database = schedulerDatabase(["lead@example.net"]);
    const handler = createQualityDailyReportHandler({
      getDatabase: async () => database,
      now: () => new Date("2026-07-14T08:30:00.000Z"),
      createTransport: () => ({
        async sendMail() {
          const error = new Error("SMTP unavailable");
          error.code = "ECONNECTION";
          throw error;
        },
      }),
      logger: { error() {} },
    });
    const response = schedulerResponse();
    await handler({ method: "POST", headers: { authorization: `Bearer ${secret}` } }, response);
    assert.equal(response.statusCode, 503);
    assert.equal(response.body.ok, false);
    assert.equal(database.runs.get("2026-07-13").status, "failed");
    assert.equal(database.runs.get("2026-07-13").lastError, "ECONNECTION");
  });
});

test("scheduled endpoint skips cleanly until report recipients are configured", async () => {
  await withSchedulerEnvironment(async (secret) => {
    const database = schedulerDatabase([]);
    const handler = createQualityDailyReportHandler({
      getDatabase: async () => database,
      now: () => new Date("2026-07-14T08:30:00.000Z"),
      createTransport: () => {
        throw new Error("SMTP must not be used without recipients.");
      },
      logger: { error() {} },
    });
    const response = schedulerResponse();
    await handler({ method: "POST", headers: { authorization: `Bearer ${secret}` } }, response);
    assert.equal(response.statusCode, 200);
    assert.equal(response.body.skipped, true);
    assert.equal(response.body.date, "2026-07-13");
    assert.equal(database.runs.size, 0);
  });
});

test("private Vercel schedule handler runs the report without public scheduler credentials", async () => {
  let invoked = false;
  const handler = createQualityDailyReportScheduleHandler({
    runReport: async () => {
      invoked = true;
      return { status: 200, body: { ok: true, date: "2026-07-13" } };
    },
  });
  const response = schedulerResponse();
  await handler({ method: "POST" }, response);
  assert.equal(invoked, true);
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.date, "2026-07-13");
  assert.equal(response.headers["Cache-Control"], "no-store");
});

test("daily report run claim prevents concurrent and repeated sends", async () => {
  const records = new Map();
  const runs = {
    async updateOne(filter, update) {
      const current = records.get(filter._id);
      if (!current) {
        const document = { _id: filter._id, ...update.$setOnInsert, ...update.$set, attempts: update.$inc.attempts };
        records.set(filter._id, document);
        return { upsertedCount: 1, modifiedCount: 0 };
      }
      const eligible = filter.$or.some((condition) => {
        if (condition.status?.$nin) return !condition.status.$nin.includes(current.status);
        return condition.status === current.status && current.updatedAt < condition.updatedAt.$lt;
      });
      if (!eligible) {
        const error = new Error("Duplicate report claim");
        error.code = 11000;
        throw error;
      }
      Object.assign(current, update.$set);
      current.attempts += update.$inc.attempts;
      return { upsertedCount: 0, modifiedCount: 1 };
    },
    async findOne(filter) {
      return records.get(filter._id) || null;
    },
  };
  const database = { collection: (name) => {
    assert.equal(name, "qualityDailyTaskEmailRuns");
    return runs;
  } };
  const now = new Date("2026-12-13T09:00:00.000Z");
  assert.equal((await claimReportRun(database, "2026-12-12", now)).acquired, true);
  const concurrent = await claimReportRun(database, "2026-12-12", now);
  assert.equal(concurrent.acquired, false);
  assert.equal(concurrent.status, "sending");
  records.get("2026-12-12").status = "sent";
  const repeated = await claimReportRun(database, "2026-12-12", now);
  assert.equal(repeated.acquired, false);
  assert.equal(repeated.status, "sent");
});

test("daily report gathers the prior date's tasks and only same-day coaching", async () => {
  const { ObjectId } = require("mongodb");
  const qualityId = new ObjectId();
  const date = "2026-07-13";
  const collections = {
    users: [{ _id: qualityId, role: "Quality", name: "Quality One", isActive: true, permissions: {
      qualityDailyTaskRequirements: { listenCalls: false, evaluateCalls: false, evaluateChats: false },
      qualityWeeklyDaysOff: [],
      qualityHolidayDates: [],
      qualityBranchVisitWeekdays: [],
    } }],
    qualityDailyTasks: [{
      userId: String(qualityId),
      date,
      listenedCalls: ["3cx:call-1"],
      chatReviews: [{ chatId: "chat-1", campaign: "Support" }],
      branchVisit: null,
      odooValidation: { completed: true, feedback: "Checked" },
    }],
    qualityDailyTaskCallFeedback: [],
    qualityCallEvaluations: [],
    chatQualityEvaluations: [],
    teams: [],
    employees: [],
    trainees: [],
    qualityEvaluations: [],
    coachingReports: [
      { employeeName: "Agent One", authorName: "Quality One", coachingDone: "Reviewed call", nextSteps: "Follow up", createdAt: new Date("2026-07-13T10:00:00.000Z") },
      { employeeName: "Agent Two", authorName: "Manager", coachingDone: "Outside Cairo date", nextSteps: "None", createdAt: new Date("2026-07-13T22:00:00.000Z") },
    ],
    teamLeaderCoaching: [],
  };
  const database = {
    collection(name) {
      return {
        find: () => ({
          sort() { return this; },
          toArray: async () => collections[name] || [],
        }),
      };
    },
  };
  const report = await loadQualityDailyReport(database, date);
  assert.equal(report.employees.length, 1);
  assert.equal(report.employees[0].tasks.find((task) => task.key === "listenCalls").status, "Not required");
  assert.equal(report.employees[0].tasks.find((task) => task.key === "reviewChats").progress, "1 / 25");
  assert.equal(report.employees[0].tasks.find((task) => task.key === "odooValidation").status, "Complete");
  assert.deepEqual(report.coaching.map((record) => record.employeeName), ["Agent One"]);
});
