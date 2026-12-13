const test = require("node:test");
const assert = require("node:assert/strict");
const { ObjectId } = require("mongodb");
const {
  canAccessTrainingTeam,
  getTrainingAccess,
  handleTrainingAction,
  normalizeFormAnswers,
  calculateQualityScore,
} = require("../awfar-service/lib/desktop-api-handlers/desktop-training.cjs").helpers;

function accessDatabase(teams) {
  let teamFilter;
  return {
    get teamFilter() {
      return teamFilter;
    },
    collection(name) {
      assert.equal(name, "teams");
      return {
        find(filter) {
          teamFilter = filter;
          return {
            sort() {
              return this;
            },
            toArray: async () => teams,
          };
        },
      };
    },
  };
}

test("Quality training access only includes teams they own", async () => {
  const teamId = new ObjectId();
  const actorId = new ObjectId();
  const database = accessDatabase([{ _id: teamId, teamName: "Owned team" }]);
  const access = await getTrainingAccess(database, {
    user: { _id: actorId, role: "Quality" },
    permissions: { pages: ["Training"], canEvaluate: true, canManageEmployees: false },
    sessionId: "session",
  });

  assert.deepEqual(database.teamFilter, { qualityOwnerId: String(actorId) });
  assert.deepEqual(access.teamIds, [String(teamId)]);
  assert.equal(canAccessTrainingTeam(access, teamId), true);
  assert.equal(canAccessTrainingTeam(access, new ObjectId()), false);
});

test("Team Leader training access filters invalid assigned team IDs", async () => {
  const teamId = new ObjectId();
  const database = accessDatabase([{ _id: teamId, teamName: "Assigned team" }]);
  await getTrainingAccess(database, {
    user: { _id: new ObjectId(), role: "Team Leader", teamIds: [String(teamId), "invalid"] },
    permissions: { pages: ["Training"], canManageEmployees: true },
  });

  assert.deepEqual(database.teamFilter._id.$in.map(String), [String(teamId)]);
});

test("training actions enforce manage and evaluation permissions", async () => {
  const database = accessDatabase([]);
  const authorization = {
    user: { _id: new ObjectId(), role: "Quality" },
    permissions: { pages: ["Training"], canManageEmployees: false, canEvaluate: false },
  };
  const addResult = await handleTrainingAction(database, authorization, "training:add-trainee", {});
  const evaluateResult = await handleTrainingAction(database, authorization, "training:retry-trainee", {});

  assert.equal(addResult.ok, false);
  assert.match(addResult.message, /manage employee data/i);
  assert.equal(evaluateResult.ok, false);
  assert.match(evaluateResult.message, /evaluate training/i);
});

test("training call evaluations validate answers and calculate the saved score", () => {
  const form = {
    questions: [
      {
        id: "greeting",
        label: "Greeting",
        type: "single",
        required: true,
        scored: true,
        options: ["Correct", "Incorrect"],
        optionScores: [10, 0],
      },
    ],
  };
  const answers = normalizeFormAnswers(form, { answers: { greeting: "Correct" } });

  assert.deepEqual(answers, { greeting: "Correct" });
  assert.equal(calculateQualityScore(form, answers), 100);
  assert.throws(
    () => normalizeFormAnswers(form, { answers: { greeting: "Unknown" } }),
    /valid option/i,
  );
});

test("training call evaluations require calls to be saved in order", async () => {
  const teamId = new ObjectId();
  const traineeId = new ObjectId();
  const trainee = {
    _id: traineeId,
    teamId,
    status: "in_progress",
    callsEvaluated: 0,
    evaluations: [],
  };
  const database = {
    collection(name) {
      if (name === "teams") {
        return {
          find: () => ({
            sort() {
              return this;
            },
            toArray: async () => [{ _id: teamId, teamName: "Owned team" }],
          }),
        };
      }
      if (name === "trainees") return { findOne: async () => trainee };
      throw new Error(`Unexpected collection: ${name}`);
    },
  };
  const authorization = {
    user: { _id: new ObjectId(), role: "Quality" },
    permissions: { pages: ["Training"], canEvaluate: true },
  };

  await assert.rejects(
    handleTrainingAction(database, authorization, "training:save-call-evaluation", {
      traineeId: String(traineeId),
      evaluation: { callIndex: 2 },
    }),
    /Evaluate training call 1 next/,
  );
});
