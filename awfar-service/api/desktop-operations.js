const handlers = Object.freeze({
  alerts: require("../lib/desktop-api-handlers/desktop-alerts.cjs"),
  training: require("../lib/desktop-api-handlers/desktop-training.cjs"),
  monitoring: require("../lib/desktop-api-handlers/desktop-monitoring.cjs"),
  "quality-tracking": require("../lib/desktop-api-handlers/desktop-quality-tracking.cjs"),
  "account-settings": require("../lib/desktop-api-handlers/desktop-account-settings.cjs"),
  hesm: require("../lib/desktop-api-handlers/desktop-hesm.cjs"),
});

module.exports = async function desktopOperations(request, response) {
  const service = String(request.query?.service || "");
  const handler = handlers[service];
  if (!handler) {
    return response.status(400).json({
      ok: false,
      message: "Choose a valid workspace operation.",
    });
  }
  return handler(request, response);
};

module.exports.helpers = { handlers };
