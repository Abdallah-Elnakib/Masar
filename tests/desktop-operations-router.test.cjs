const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const desktopOperations = require("../awfar-service/api/desktop-operations.js");

const services = [
  "alerts",
  "training",
  "monitoring",
  "quality-tracking",
  "account-settings",
  "hesm",
];

function responseCapture() {
  return {
    statusCode: 200,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader() {},
  };
}

test("the consolidated endpoint dispatches every workspace service", async () => {
  for (const service of services) {
    const response = responseCapture();
    await desktopOperations({ method: "GET", query: { service } }, response);
    assert.equal(response.statusCode, 405, `${service} was not dispatched to its handler`);
    assert.match(response.body.message, /method/i);
  }
});

test("the consolidated endpoint rejects unknown services", async () => {
  const response = responseCapture();
  await desktopOperations({ method: "POST", query: { service: "unknown" } }, response);
  assert.equal(response.statusCode, 400);
});

test("Vercel routes all consolidated paths and stays within the Hobby function limit", () => {
  const configPath = path.join(__dirname, "..", "awfar-service", "vercel.json");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const routes = new Map(config.rewrites.map((route) => [route.source, route.destination]));
  for (const service of services) {
    const source = `/api/desktop-${service}`;
    assert.equal(routes.get(source), `/api/desktop-operations?service=${service}`);
  }
  assert.ok(Object.keys(config.functions).length <= 12);
});
