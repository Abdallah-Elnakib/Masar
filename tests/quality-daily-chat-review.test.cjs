const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const { normalizeQualityDailyChatReview } = require("../electron/quality-daily-chat-review.cjs");
const {
  completeCall,
  getChatEvaluationQuotaForDate,
  getCallListeningMinimum,
  loadDailyTaskHistory,
  loadDailyTasks,
} = require("../awfar-service/api/desktop-quality-daily-tasks.js").helpers;
const { localDateKey } = require("../awfar-service/lib/desktop-api.cjs");

test("daily call duration resolves supported 3CX and Awfar duration fields", async () => {
  const { getCallDurationSeconds, formatCallDuration } = await import("../src/quality-daily-call-utils.mjs");

  assert.equal(getCallDurationSeconds("3cx", { TalkingDuration: "00:00:00", CallDuration: "00:02:15" }), 135);
  assert.equal(getCallDurationSeconds("awfar", { billsec: "45" }), 45);
  assert.equal(getCallDurationSeconds("awfar", { duration: "PT1M5S" }), 65);
  assert.equal(getCallDurationSeconds("3cx", {}), null);
  assert.equal(formatCallDuration(135), "2m 15s");
});

test("daily call search includes agent codes and matches phone formatting", async () => {
  const { matchesCallSearch } = await import("../src/quality-daily-call-utils.mjs");
  const threeCxCall = {
    CallHistoryId: "call-abc-123",
    SourceDisplayName: "Sara Agent",
    SourceExtension: "519",
    SourceCallerId: "+20 100-222-3333",
    StartTime: "2026-12-13T10:00:00Z",
  };
  const awfarCall = {
    uniqueid: "awfar-456",
    agent_name: "Mona Agent",
    agent_id: "AG-204",
    callerid: "010 5555 1212",
    datetime: "2026-12-13 10:00:00",
  };
  const mapped3cxCall = { SourceDisplayName: "Sara Agent" };
  const mappedAwfarCall = { agent_name: "Mona Agent" };
  const employeeTeams = [{
    employees: [
      { name: "Sara Agent", code3cx: "519" },
      { name: "Mona Agent", awfarCode: "AG-204", awfarUser: "mona.agent" },
    ],
  }];

  assert.equal(matchesCallSearch("3cx", threeCxCall, "519", "all"), true);
  assert.equal(matchesCallSearch("3cx", threeCxCall, "519", "agent"), true);
  assert.equal(matchesCallSearch("3cx", mapped3cxCall, "519", "all", employeeTeams), true);
  assert.equal(matchesCallSearch("3cx", { SourceDisplayName: "Different Agent" }, "519", "all", employeeTeams), false);
  assert.equal(matchesCallSearch("3cx", threeCxCall, "01002223333", "phone"), true);
  assert.equal(matchesCallSearch("awfar", awfarCall, "AG-204", "agent"), true);
  assert.equal(matchesCallSearch("awfar", mappedAwfarCall, "AG-204", "agent", employeeTeams), true);
  assert.equal(matchesCallSearch("awfar", { agent_name: "mona.agent" }, "AG-204", "agent", employeeTeams), true);
  assert.equal(matchesCallSearch("awfar", { agentName: "Mona Agent", AgentCode: "AG-204" }, "AG204", "agent"), true);
  assert.equal(matchesCallSearch("awfar", awfarCall, "201055551212", "all"), true);
  assert.equal(matchesCallSearch("awfar", awfarCall, "missing", "all"), false);
});

test("daily listening threshold uses the matched team and blocks unknown short durations", async () => {
  const { getCallListeningRule, isCallBelowListeningMinimum } = await import("../src/quality-daily-call-utils.mjs");
  const teams = [
    { id: "team-1", minimumListeningTalkTimeSeconds: 60, employees: [{ code3cx: "519" }] },
    { id: "team-2", minimumListeningTalkTimeSeconds: 120, employees: [{ code3cx: "620" }] },
  ];

  assert.deepEqual(isCallBelowListeningMinimum("3cx", { SourceExtension: "519", TalkingDuration: "00:01:00" }, teams), {
    teamId: "team-1",
    minimumSeconds: 60,
    durationSeconds: 60,
    belowMinimum: false,
  });
  assert.deepEqual(isCallBelowListeningMinimum("3cx", { SourceExtension: "unknown", TalkingDuration: "00:01:30" }, teams), {
    teamId: "",
    minimumSeconds: 120,
    durationSeconds: 90,
    belowMinimum: true,
  });
  assert.deepEqual(getCallListeningRule("3cx", { SourceExtension: "519" }, [
    { id: "unrestricted", minimumListeningTalkTimeSeconds: 0, employees: [{ code3cx: "519" }] },
    teams[1],
  ]), { teamId: "unrestricted", minimumSeconds: 0 });
});

test("central daily task completion rejects calls below the assigned team's listening minimum", async () => {
  const userId = new ObjectId();
  const teamId = new ObjectId();
  const database = {
    collection(name) {
      assert.equal(name, "teams");
      return {
        find: () => ({
          toArray: async () => [{
            _id: teamId,
            minimumListeningTalkTimeSeconds: 60,
          }],
        }),
      };
    },
  };
  const result = await completeCall(database, {
    user: { _id: userId, role: "Quality" },
    permissions: { qualityWeeklyDaysOff: [], qualityHolidayDates: [] },
    session: { timeZone: "UTC" },
  }, {
    date: localDateKey(new Date(), "UTC"),
    system: "3cx",
    callId: "call-1",
    teamId: String(teamId),
    talkDurationSeconds: 59,
  });

  assert.equal(result.status, 400);
  assert.match(result.body.message, /minimum listening duration/i);
});

test("daily task loading returns only assigned team listening rules with employee identifiers", async () => {
  const userId = new ObjectId();
  const teamId = new ObjectId();
  const employeeId = new ObjectId();
  const team = { _id: teamId, minimumListeningTalkTimeSeconds: 90 };
  const employee = { _id: employeeId, teamId, fullName: "Quality Agent", code3cx: "519", awfarCode: "AG-519" };
  const emptyCursor = {
    sort() { return this; },
    toArray: async () => [],
  };
  const database = {
    collection(name) {
      if (name === "teams") {
        return {
          find: (filter) => {
            assert.deepEqual(filter, { qualityOwnerId: String(userId) });
            return { toArray: async () => [team] };
          },
        };
      }
      if (name === "employees") {
        return {
          find: (filter) => {
            assert.deepEqual(filter.teamId.$in.map(String), [String(teamId)]);
            return {
              sort() { return this; },
              toArray: async () => [employee],
            };
          },
        };
      }
      if (name === "trainees") return { distinct: async () => [] };
      if (name === "qualityDailyTasks") {
        return {
          createIndex: async () => {},
          findOne: async () => null,
        };
      }
      if (name === "qualityDailyTaskCallFeedback") {
        return {
          createIndex: async () => {},
          find: () => emptyCursor,
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const result = await loadDailyTasks(database, {
    user: { _id: userId, role: "Quality" },
    permissions: {
      canEvaluate: false,
      qualityWeeklyDaysOff: [],
      qualityHolidayDates: [],
    },
    session: { timeZone: "UTC" },
  });

  assert.deepEqual(result.callListeningTeams, [{
    id: String(teamId),
    minimumListeningTalkTimeSeconds: 90,
    employees: [{ name: "Quality Agent", code3cx: "519", awfarCode: "AG-519", awfarUser: "" }],
  }]);
});

test("daily task loading returns the assigned monthly Chat Evaluation quota", async () => {
  const userId = new ObjectId();
  const firstTeamId = new ObjectId();
  const secondTeamId = new ObjectId();
  const employeeIds = Array.from({ length: 5 }, () => new ObjectId());
  const date = localDateKey(new Date(), "UTC");
  const month = date.slice(0, 7);
  const cursor = (documents = []) => ({
    sort() { return this; },
    toArray: async () => documents,
  });
  const teams = [
    { _id: firstTeamId, chatEvaluationTarget: 8, minimumListeningTalkTimeSeconds: 0 },
    { _id: secondTeamId, chatEvaluationTarget: 8, minimumListeningTalkTimeSeconds: 0 },
  ];
  const employees = employeeIds.map((employeeId, index) => ({
    _id: employeeId,
    teamId: index < 3 ? firstTeamId : secondTeamId,
    fullName: `Agent ${index + 1}`,
  }));
  const database = {
    collection(name) {
      if (name === "teams") return { find: () => cursor(teams) };
      if (name === "employees") return { find: () => cursor(employees) };
      if (name === "trainees") return {
        distinct: async () => [],
        find: () => cursor([]),
      };
      if (name === "qualityDailyTasks") return {
        createIndex: async () => {},
        findOne: async () => null,
      };
      if (name === "qualityDailyTaskCallFeedback") return {
        createIndex: async () => {},
        find: () => cursor([]),
      };
      if (name === "qualityEvaluations") return { find: () => cursor([]) };
      if (name === "chatQualityEvaluations") return {
        find: (filter) => {
          assert.equal(filter.month, month);
          assert.deepEqual(filter.employeeId.$in.map(String), [
            ...employeeIds.map(String),
            ...employeeIds.map(String),
          ]);
          return cursor(Array.from({ length: 5 }, () => ({ employeeId: employeeIds[0] })));
        },
      };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const permissions = {
    canEvaluate: true,
    pages: ["Quality Daily Tasks", "Chat Evaluation"],
    qualityWeeklyDaysOff: [],
    qualityHolidayDates: [],
    qualityBranchVisitWeekdays: [],
    qualityDailyTaskRequirements: {
      listenCalls: false,
      evaluateCalls: true,
      reviewChats: false,
      evaluateChats: true,
      branchVisit: false,
      odooValidation: true,
    },
  };
  const result = await loadDailyTasks(database, {
    user: { _id: userId, role: "Quality" },
    permissions,
    session: { timeZone: "UTC" },
  });

  assert.deepEqual(result.chatEvaluationQuota, getChatEvaluationQuotaForDate(date, [], [], 40, 5));
  assert.deepEqual(result.qualityDailyTaskRequirements, {
    listenCalls: false,
    evaluateCalls: true,
    reviewChats: false,
    evaluateChats: true,
    branchVisit: false,
    odooValidation: true,
  });
});

test("daily task reports include all Quality accounts for managers and detailed evaluation activity", async () => {
  const firstUserId = new ObjectId();
  const secondUserId = new ObjectId();
  const managerId = new ObjectId();
  const date = "2026-12-10";
  const users = [
    { _id: firstUserId, role: "Quality", name: "Quality One" },
    {
      _id: secondUserId,
      role: "Quality",
      name: "Quality Two",
      permissions: {
        qualityWeeklyDaysOff: [4],
        qualityDailyTaskRequirements: { evaluateChats: false },
      },
    },
  ];
  const records = [{
    userId: String(firstUserId),
    date,
    listenedCalls: ["3cx:call-1"],
    chatReviews: [{ id: "review-1", campaign: "Winter" }],
    branchVisit: { visitTime: "10:30", durationMinutes: 45, feedback: "Visited." },
    odooValidation: { completed: true, feedback: "Checked the daily records." },
  }];
  const feedback = [{
    userId: String(firstUserId),
    date,
    reference: "3cx:call-1",
    feedback: "Clear greeting.",
  }];
  const callEvaluations = [{
    evaluatorId: firstUserId,
    evaluationDate: date,
    employeeName: "Agent One",
    callReference: "recording-1",
    score: 92,
    feedback: "Good opening.",
  }];
  const chatEvaluations = [{
    evaluatorId: firstUserId,
    evaluationDate: date,
    employeeName: "Agent Two",
    chatReference: "chat-1",
    score: 88,
    feedback: "Clear response.",
  }];
  const matches = (document, query) => Object.entries(query).every(([key, expected]) => {
    if (expected && typeof expected === "object" && Array.isArray(expected.$in)) {
      return expected.$in.some((value) => String(value) === String(document[key]));
    }
    if (expected && typeof expected === "object" && expected.$gte) {
      return document[key] >= expected.$gte && document[key] <= expected.$lte;
    }
    if (expected && typeof expected === "object" && "$in" in expected) {
      return expected.$in.some((value) => String(value) === String(document[key]));
    }
    return document[key] === expected;
  });
  const database = {
    collection(name) {
      const collections = {
        users,
        qualityDailyTasks: records,
        qualityDailyTaskCallFeedback: feedback,
        qualityCallEvaluations: callEvaluations,
        chatQualityEvaluations: chatEvaluations,
      };
      const documents = collections[name] || [];
      return {
        find(query = {}) {
          let found = documents.filter((document) => matches(document, query));
          const cursor = {
            sort() { return cursor; },
            toArray: async () => found,
          };
          return cursor;
        },
      };
    },
  };
  const adminHistory = await loadDailyTaskHistory(database, {
    user: { _id: new ObjectId(), role: "Admin" },
  }, { period: "day", date });

  assert.equal(adminHistory.employees.length, 2);
  assert.equal(adminHistory.employees[0].days[0].listenedCalls.length, 1);
  assert.equal(adminHistory.employees[0].days[0].branchVisit.feedback, "Visited.");
  assert.equal(adminHistory.employees[0].days[0].odooValidation.feedback, "Checked the daily records.");
  assert.equal(adminHistory.employees[0].days[0].callFeedback[0].feedback, "Clear greeting.");
  assert.equal(adminHistory.employees[0].days[0].callEvaluations[0].score, 92);
  assert.equal(adminHistory.employees[0].days[0].chatEvaluations[0].score, 88);
  assert.equal(adminHistory.employees[1].days[0].listenedCalls.length, 0);

  const managerHistory = await loadDailyTaskHistory(database, {
    user: { _id: managerId, role: "Manager" },
  }, { period: "day", date });
  assert.equal(managerHistory.employees.length, 2);
  assert.equal(managerHistory.employees[0].days[0].callEvaluations.length, 1);
  assert.equal(managerHistory.employees[1].taskRequirements.evaluateChats, false);
  assert.equal(managerHistory.employees[1].days[0].isDayOff, true);

  const qualityHistory = await loadDailyTaskHistory(database, {
    user: { _id: firstUserId, role: "Quality" },
  }, { period: "month", month: "2026-12" });
  assert.equal(qualityHistory.employees.length, 1);
  assert.equal(qualityHistory.employees[0].days.length, 31);
  assert.equal(qualityHistory.employees[0].days[9].listenedCalls.length, 1);
  assert.equal(qualityHistory.employees[0].days[9].odooValidation.completed, true);
  const invalidHistory = await loadDailyTaskHistory(database, {
    user: { _id: firstUserId, role: "Quality" },
  }, { period: "month", month: "2026-13" });
  assert.equal(invalidHistory.ok, false);
  assert.equal(invalidHistory.status, 400);
});

test("listening minimum rejects teams outside the Quality account", async () => {
  const assignedTeamId = new ObjectId();
  const database = {
    collection: () => ({
      find: () => ({ toArray: async () => [{ _id: assignedTeamId, minimumListeningTalkTimeSeconds: 60 }] }),
    }),
  };
  const result = await getCallListeningMinimum(database, {
    _id: new ObjectId(),
    role: "Quality",
  }, String(new ObjectId()));

  assert.equal(result.ok, false);
  assert.match(result.message, /not assigned/i);
});

test("chat review requires at least one conversation reference", () => {
  const result = normalizeQualityDailyChatReview({
    conversationStartDate: "2026-04-14",
    campaign: "Spring",
  }, "2026-04-15");

  assert.equal(result.ok, false);
  assert.match(result.message, /at least|phone number/i);
});

test("chat review normalizes references for duplicate detection", () => {
  const result = normalizeQualityDailyChatReview({
    customerPhone: "+1 (555) 010-0200",
    whatsappUsername: "@Agent.One",
    chatId: "CHAT-A1",
    conversationStartDate: "2026-04-14",
    campaign: " Spring ",
  }, "2026-04-15");

  assert.equal(result.ok, true);
  assert.deepEqual(result.value.referenceKeys, [
    "phone:15550100200",
    "whatsapp:agent.one",
    "chat:chat-a1",
  ]);
  assert.equal(result.value.campaign, "Spring");
});

test("chat review rejects invalid and future conversation dates", () => {
  const invalidDate = normalizeQualityDailyChatReview({
    chatId: "chat-1",
    conversationStartDate: "2026-02-30",
    campaign: "Spring",
  }, "2026-04-15");
  const futureDate = normalizeQualityDailyChatReview({
    chatId: "chat-1",
    conversationStartDate: "2026-04-16",
    campaign: "Spring",
  }, "2026-04-15");

  assert.equal(invalidDate.ok, false);
  assert.match(invalidDate.message, /valid conversation start date/i);
  assert.equal(futureDate.ok, false);
  assert.match(futureDate.message, /future/i);
});
