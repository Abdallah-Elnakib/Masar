const { contextBridge, ipcRenderer: electronIpcRenderer } = require("electron");

const originalInvoke = electronIpcRenderer.invoke.bind(electronIpcRenderer);
const cachedChannels = new Set([
  "teams:list", "teams:listAll", "employees:list", "coaching:list", "coaching:reports-list", "coaching:history",
  "talking-time:list", "calls-tracking:list", "quality-forms:list",
  "quality-tracking:summary", "dashboard:summary", "dashboard:filters-get", "hr-kpi:closures-list",
  "alerts:list", "alerts:getCount", "alerts:getHistory", "red-zone-report:notes-list",
  "support:list",
  "team-leader:summary", "team-leader:coaching-list", "team-leader:action-plans-list",
  "settings:call-credentials-get", "settings:3cx-config-get", "settings:afwar-config-get",
  "settings:maintenance-get",
  "settings:quality-daily-report-recipients-get",
  "notifications:list",
  "settings:transfers-list",
  "response-time:summary",
]);
const mutationChannels = new Set([
  "settings:maintenance-set", "settings:profile-save", "settings:account-save", "settings:account-freeze",
  "settings:quality-daily-report-recipients-save",
  "settings:quality-daily-report-send",
  "settings:account-unlock", "settings:account-delete", "settings:call-credentials-save", "settings:3cx-config-save",
  "settings:targets-save",
  "settings:afwar-config-save", "settings:3cx-import-talking-time",
  "settings:afwar-import-talking-time", "settings:transfer-create", "settings:transfer-respond",
  "support:create", "support:update", "teams:save", "teams:minimum-talk-times-save", "teams:delete", "employees:save",
  "employees:updateCustomKpiActual", "employees:updateCustomKpiTarget", "employees:updateManualKpi",
  "employees:resign", "employees:restore", "employees:delete", "coaching:report-save",
  "talking-time:save", "talking-time:delete", "calls-tracking:save", "calls-tracking:delete",
  "quality-evaluation:save", "quality-evaluation:import-sales", "quality-forms:save", "quality-forms:delete",
  "quality-call-evaluations:save", "quality-call-evaluations:resend-email", "quality-critical-types:save", "hr-kpi:closure-set",
  "chat-evaluation:save", "chat-evaluation:form-save", "chat-evaluation:form-delete",
  "quality-daily-tasks:complete-chat-review",
  "quality-daily-tasks:save-branch-visit",
  "quality-daily-tasks:save-odoo-validation",
  "alerts:saveActionPlan", "alerts:sendWarningEmail", "red-zone-report:notes-save", "training:add-trainee",
  "training:save-call-evaluation", "training:complete-evaluation", "training:approve-trainee", "training:retry-trainee",
  "training:reject-trainee", "training:delete-trainee", "dashboard:filters-save",
  "dashboard:filters-delete", "dashboard:filters-set-default",
  "hesm:element-save", "hesm:element-delete", "hesm:create", "hesm:criteria-update", "hesm:delete", "hesm:support-set", "hesm:decision-set", "hesm:approve", "hesm:reopen", "hesm:archive-upload",
]);
let activeUserId = "";
let activePage = "Dashboard";

async function invokeWithPageCache(channel, ...args) {
  if (channel === "auth:login") {
    const result = await originalInvoke(channel, ...args);
    if (result?.ok && result.user?.id) {
      activeUserId = String(result.user.id);
      activePage = "Dashboard";
    }
    return result;
  }
  if (channel === "monitoring:track-page") {
    if (args[0]?.page) activePage = String(args[0].page);
    return originalInvoke(channel, ...args);
  }
  if (channel === "settings:logout") {
    const result = await originalInvoke(channel, ...args);
    if (result?.ok) {
      activeUserId = "";
      activePage = "Dashboard";
    }
    return result;
  }

  if (cachedChannels.has(channel) && activeUserId && activePage) {
    const cacheStartedAt = Date.now();
    let signature;
    try {
      signature = JSON.stringify(args);
    } catch (error) {
      console.error("Could not create page cache key:", error.message);
      return originalInvoke(channel, ...args);
    }
    const cacheRequest = { page: activePage, channel, signature };
    try {
      const cached = await originalInvoke("page-cache:get", cacheRequest);
      if (cached?.ok && cached.hit) {
        if (process.env.VITE_DEV_SERVER_URL) {
          console.info(`[page-cache] HIT ${activePage}/${channel} (${Date.now() - cacheStartedAt}ms)`);
        }
        return cached.value;
      }
      if (!cached?.ok) console.error("Page data cache lookup failed:", cached?.message || "Unknown cache error.");
    } catch (error) {
      console.error("Page data cache lookup failed:", error.message);
    }

    const result = await originalInvoke(channel, ...args);
    if (process.env.VITE_DEV_SERVER_URL) {
      console.info(`[page-cache] MISS ${activePage}/${channel} (${Date.now() - cacheStartedAt}ms)`);
    }
    if (result?.ok === true) {
      void originalInvoke("page-cache:set", { ...cacheRequest, value: result })
        .then((saved) => {
          if (!saved?.ok) console.error("Page data cache write failed:", saved?.message || "Unknown cache error.");
        })
        .catch((error) => console.error("Page data cache write failed:", error.message));
    }
    return result;
  }

  const result = await originalInvoke(channel, ...args);
  if (mutationChannels.has(channel) && result?.ok === true && activeUserId) {
    try {
      const cleared = await originalInvoke("page-cache:clear");
      if (!cleared?.ok) console.error("Could not invalidate page cache after a data change:", cleared?.message || "Unknown cache error.");
    } catch (error) {
      console.error("Could not invalidate page cache after a data change:", error.message);
    }
  }
  return result;
}

const ipcRenderer = {
  invoke: invokeWithPageCache,
  on: electronIpcRenderer.on.bind(electronIpcRenderer),
  removeListener: electronIpcRenderer.removeListener.bind(electronIpcRenderer),
};

contextBridge.exposeInMainWorld("qaDesk", {
  windowControls: {
    minimize: () => electronIpcRenderer.send("window-controls:minimize"),
    toggleMaximize: () => electronIpcRenderer.send("window-controls:toggle-maximize"),
    close: () => electronIpcRenderer.send("window-controls:close"),
    isMaximized: () => electronIpcRenderer.invoke("window-controls:is-maximized"),
    onMaximizedChange: (callback) => {
      const listener = (_event, maximized) => callback(Boolean(maximized));
      electronIpcRenderer.on("window-controls:maximized-change", listener);
      return () => electronIpcRenderer.removeListener("window-controls:maximized-change", listener);
    },
  },
  pageCache: {
    setPage: (page) => { activePage = String(page || "Dashboard"); },
    refreshPage: (page = activePage) => originalInvoke("page-cache:clear", { page }),
  },
  auth: {
    login: (credentials) => ipcRenderer.invoke("auth:login", credentials),
    themeAppearance: (identifier) => ipcRenderer.invoke("auth:theme-appearance", identifier),
    loadRemembered: () => ipcRenderer.invoke("auth:load-remembered"),
    saveRemembered: (credentials) => ipcRenderer.invoke("auth:save-remembered", credentials),
  },
  notifications: {
    list: (input) => ipcRenderer.invoke("notifications:list", input),
    test: () => ipcRenderer.invoke("notifications:test"),
    markRead: (input) => ipcRenderer.invoke("notifications:mark-read", input),
    delete: (input) => ipcRenderer.invoke("notifications:delete", input),
    deleteAll: (input) => ipcRenderer.invoke("notifications:delete-all", input),
    onNew: (callback) => {
      const listener = (_event, payload) => callback(payload);
      ipcRenderer.on("notifications:new", listener);
      return () => ipcRenderer.removeListener("notifications:new", listener);
    },
  },
  database: {
    check: () => ipcRenderer.invoke("database:check"),
  },
  monitoring: {
    snapshot: () => ipcRenderer.invoke("monitoring:snapshot"),
    report: (input) => ipcRenderer.invoke("monitoring:report", input),
    trackPage: (input) => ipcRenderer.invoke("monitoring:track-page", input),
    updateDeviceAccess: (input) => ipcRenderer.invoke("monitoring:device-access-update", input),
  },
  support: {
    list: () => ipcRenderer.invoke("support:list"),
    create: (input) => ipcRenderer.invoke("support:create", input),
    update: (input) => ipcRenderer.invoke("support:update", input),
  },
  aiSupport: {
    chat: (input) => ipcRenderer.invoke("ai-support:chat", input),
    ollamaStatus: () => ipcRenderer.invoke("ai-support:ollama-status"),
    ollamaPull: () => ipcRenderer.invoke("ai-support:ollama-pull"),
    onOllamaProgress: (callback) => {
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on("ai-support:ollama-progress", listener);
      return () => ipcRenderer.removeListener("ai-support:ollama-progress", listener);
    },
  },
  teamLeader: {
    summary: (input) => ipcRenderer.invoke("team-leader:summary", input),
    coachingList: (input) => ipcRenderer.invoke("team-leader:coaching-list", input),
    coachingSave: (input) => ipcRenderer.invoke("team-leader:coaching-save", input),
    actionPlansList: (input) => ipcRenderer.invoke("team-leader:action-plans-list", input),
    actionPlanSave: (input) => ipcRenderer.invoke("team-leader:action-plan-save", input),
    sendMetrics: (input) => ipcRenderer.invoke("team-leader:send-metrics", input),
  },
  settings: {
    maintenanceGet: (actorId) => ipcRenderer.invoke("settings:maintenance-get", actorId),
    maintenanceSet: (input) => ipcRenderer.invoke("settings:maintenance-set", input),
    qualityDailyReportRecipientsGet: (actorId) => ipcRenderer.invoke("settings:quality-daily-report-recipients-get", actorId),
    qualityDailyReportRecipientsSave: (input) => ipcRenderer.invoke("settings:quality-daily-report-recipients-save", input),
    qualityDailyReportSend: (input) => ipcRenderer.invoke("settings:quality-daily-report-send", input),
    appearanceSave: (input) => ipcRenderer.invoke("settings:appearance-save", input),
    profileSave: (input) => ipcRenderer.invoke("settings:profile-save", input),
    accountsList: (actorId) => ipcRenderer.invoke("settings:accounts-list", actorId),
    accountSave: (input) => ipcRenderer.invoke("settings:account-save", input),
    accountFreeze: (input) => ipcRenderer.invoke("settings:account-freeze", input),
    accountUnlock: (input) => ipcRenderer.invoke("settings:account-unlock", input),
    accountDelete: (input) => ipcRenderer.invoke("settings:account-delete", input),
    databaseBackup: () => ipcRenderer.invoke("settings:database-backup"),
    databaseBrowserCollections: () => ipcRenderer.invoke("settings:database-browser-collections"),
    databaseBrowserRead: (input) => ipcRenderer.invoke("settings:database-browser-read", input),
    heartbeat: (userId) => ipcRenderer.invoke("settings:heartbeat", userId),
    logout: (userId) => ipcRenderer.invoke("settings:logout", userId),
    transferOptions: (actorId) => ipcRenderer.invoke("settings:transfer-options", actorId),
    transfersList: (actorId) => ipcRenderer.invoke("settings:transfers-list", actorId),
    transferCreate: (input) => ipcRenderer.invoke("settings:transfer-create", input),
    transferRespond: (input) => ipcRenderer.invoke("settings:transfer-respond", input),
    callCredentialsGet: (system) => ipcRenderer.invoke("settings:call-credentials-get", system),
    callCredentialsSave: (input) => ipcRenderer.invoke("settings:call-credentials-save", input),
    threecxConfigGet: (actorId) => ipcRenderer.invoke("settings:3cx-config-get", actorId),
    threecxConfigSave: (input) => ipcRenderer.invoke("settings:3cx-config-save", input),
    threecxImportTalkingTime: (input) => ipcRenderer.invoke("settings:3cx-import-talking-time", input),
    afwarConfigGet: (actorId) => ipcRenderer.invoke("settings:afwar-config-get", actorId),
    afwarConfigSave: (input) => ipcRenderer.invoke("settings:afwar-config-save", input),
    aiSupportKeyGet: (actorId) => ipcRenderer.invoke("settings:ai-support-key-get", actorId),
    aiSupportKeySave: (input) => ipcRenderer.invoke("settings:ai-support-key-save", input),
    aiSupportGeminiKeyClear: (actorId) => ipcRenderer.invoke("settings:ai-support-gemini-key-clear", actorId),
    aiSupportGroqKeySave: (input) => ipcRenderer.invoke("settings:ai-support-groq-key-save", input),
    aiSupportGroqKeyClear: (actorId) => ipcRenderer.invoke("settings:ai-support-groq-key-clear", actorId),
    afwarImportTalkingTime: (input) => ipcRenderer.invoke("settings:afwar-import-talking-time", input),
    targetsList: () => ipcRenderer.invoke("settings:targets-list"),
    targetsSave: (input) => ipcRenderer.invoke("settings:targets-save", input),
  },
  teams: {
    list: () => ipcRenderer.invoke("teams:list"),
    listAll: () => ipcRenderer.invoke("teams:listAll"),
    save: (team) => ipcRenderer.invoke("teams:save", team),
    saveMinimumTalkTimes: (updates) => ipcRenderer.invoke("teams:minimum-talk-times-save", updates),
    delete: (teamId) => ipcRenderer.invoke("teams:delete", teamId),
  },
  employees: {
    list: (input) => ipcRenderer.invoke("employees:list", input),
    save: (employee) => ipcRenderer.invoke("employees:save", employee),
    updateCustomKpiActual: (data) => ipcRenderer.invoke("employees:updateCustomKpiActual", data),
    updateCustomKpiTarget: (data) => ipcRenderer.invoke("employees:updateCustomKpiTarget", data),
    updateManualKpi: (data) => ipcRenderer.invoke("employees:updateManualKpi", data),
    resign: (employeeId, date) => ipcRenderer.invoke("employees:resign", employeeId, date),
    restore: (employeeId, date) => ipcRenderer.invoke("employees:restore", employeeId, date),
    delete: (employeeId) => ipcRenderer.invoke("employees:delete", employeeId),
  },
  coaching: {
    list: () => ipcRenderer.invoke("coaching:list"),
    reportsList: (employeeId) => ipcRenderer.invoke("coaching:reports-list", employeeId),
    history: (input) => ipcRenderer.invoke("coaching:history", input),
    reportSave: (input) => ipcRenderer.invoke("coaching:report-save", input),
  },
  talkingTime: {
    list: (month, date) => ipcRenderer.invoke("talking-time:list", month, date),
    save: (entry) => ipcRenderer.invoke("talking-time:save", entry),
    delete: (input) => ipcRenderer.invoke("talking-time:delete", input),
  },
  callsTracking: {
    list: (month) => ipcRenderer.invoke("calls-tracking:list", month),
    save: (entry) => ipcRenderer.invoke("calls-tracking:save", entry),
    delete: (input) => ipcRenderer.invoke("calls-tracking:delete", input),
  },
  qualityEvaluation: {
    list: (month) => ipcRenderer.invoke("quality-evaluation:list", month),
    save: (entry) => ipcRenderer.invoke("quality-evaluation:save", entry),
    importSales: (input) => ipcRenderer.invoke("quality-evaluation:import-sales", input),
    formList: () => ipcRenderer.invoke("quality-forms:list"),
    formSave: (form) => ipcRenderer.invoke("quality-forms:save", form),
    formDelete: (formId) => ipcRenderer.invoke("quality-forms:delete", formId),
    callList: (employeeId, month) => ipcRenderer.invoke("quality-call-evaluations:list", employeeId, month),
    callSave: (evaluation) => ipcRenderer.invoke("quality-call-evaluations:save", evaluation),
    resendEmail: (input) => ipcRenderer.invoke("quality-call-evaluations:resend-email", input),
    criticalTypesList: () => ipcRenderer.invoke("quality-critical-types:list"),
    criticalTypesSave: (types) => ipcRenderer.invoke("quality-critical-types:save", types),
  },
  chatEvaluation: {
    load: (input) => ipcRenderer.invoke("chat-evaluation:load", input),
    save: (input) => ipcRenderer.invoke("chat-evaluation:save", input),
    formList: () => ipcRenderer.invoke("chat-evaluation:forms-list"),
    formSave: (form) => ipcRenderer.invoke("chat-evaluation:form-save", form),
    formDelete: (formId) => ipcRenderer.invoke("chat-evaluation:form-delete", formId),
  },
  qualityTracking: {
    summary: (input) => ipcRenderer.invoke("quality-tracking:summary", input),
  },
  qualityDailyTasks: {
    load: () => ipcRenderer.invoke("quality-daily-tasks:load"),
    history: (input) => ipcRenderer.invoke("quality-daily-tasks:history", input),
    saveBranchVisit: (input) => ipcRenderer.invoke("quality-daily-tasks:save-branch-visit", input),
    saveOdooValidation: (input) => ipcRenderer.invoke("quality-daily-tasks:save-odoo-validation", input),
    completeCall: (input) => ipcRenderer.invoke("quality-daily-tasks:complete-call", input),
    saveCallFeedback: (input) => ipcRenderer.invoke("quality-daily-tasks:save-call-feedback", input),
    completeChatReview: (input) => ipcRenderer.invoke("quality-daily-tasks:complete-chat-review", input),
  },
  hesm: {
    options: () => ipcRenderer.invoke("hesm:options"),
    list: () => ipcRenderer.invoke("hesm:list"),
    openCount: () => ipcRenderer.invoke("hesm:open-count"),
    elementsList: () => ipcRenderer.invoke("hesm:elements-list"),
    elementSave: (input) => ipcRenderer.invoke("hesm:element-save", input),
    elementDelete: (elementId) => ipcRenderer.invoke("hesm:element-delete", elementId),
    create: (input) => ipcRenderer.invoke("hesm:create", input),
    updateCriteria: (input) => ipcRenderer.invoke("hesm:criteria-update", input),
    delete: (settlementId) => ipcRenderer.invoke("hesm:delete", settlementId),
    setSupport: (input) => ipcRenderer.invoke("hesm:support-set", input),
    setDecision: (input) => ipcRenderer.invoke("hesm:decision-set", input),
    approve: (settlementId) => ipcRenderer.invoke("hesm:approve", settlementId),
    reopen: (settlementId) => ipcRenderer.invoke("hesm:reopen", settlementId),
    archiveUpload: (employeeId) => ipcRenderer.invoke("hesm:archive-upload", employeeId),
    archiveDownload: (input) => ipcRenderer.invoke("hesm:archive-download", input),
  },
  hrKpi: {
    listClosures: (month) => ipcRenderer.invoke("hr-kpi:closures-list", month),
    setClosure: (input) => ipcRenderer.invoke("hr-kpi:closure-set", input),
  },
  dashboard: {
    summary: (input) => ipcRenderer.invoke("dashboard:summary", input),
    sendEmail: (input) => ipcRenderer.invoke("dashboard:send-email", input),
    filtersGet: () => ipcRenderer.invoke("dashboard:filters-get"),
    filtersSave: (preset) => ipcRenderer.invoke("dashboard:filters-save", preset),
    filtersDelete: (presetId) => ipcRenderer.invoke("dashboard:filters-delete", presetId),
    filtersSetDefault: (presetId) => ipcRenderer.invoke("dashboard:filters-set-default", presetId),
  },
  awfarKanban: {
    summary: (input) => ipcRenderer.invoke("awfar-kanban:summary", input),
  },
  responseTime: {
    summary: (input) => ipcRenderer.invoke("response-time:summary", input),
  },
  alerts: {
    list: (input) => ipcRenderer.invoke("alerts:list", input),
    saveActionPlan: (input) => ipcRenderer.invoke("alerts:saveActionPlan", input),
    sendWarningEmail: (input) => ipcRenderer.invoke("alerts:sendWarningEmail", input),
    getHistory: (input) => ipcRenderer.invoke("alerts:getHistory", input),
    getCount: (input) => ipcRenderer.invoke("alerts:getCount", input),
  },
  redZoneReport: {
    list: (input) => ipcRenderer.invoke("red-zone-report:list", input),
    profile: (input) => ipcRenderer.invoke("red-zone-report:profile", input),
    notesList: () => ipcRenderer.invoke("red-zone-report:notes-list"),
    notesSave: (input) => ipcRenderer.invoke("red-zone-report:notes-save", input),
  },
  updater: {
    check: () => ipcRenderer.invoke("updater:check"),
    install: () => ipcRenderer.invoke("updater:install"),
    getVersion: () => ipcRenderer.invoke("updater:getVersion"),
    getStatus: () => ipcRenderer.invoke("updater:getStatus"),
    onUpdateStatus: (callback) => {
      const listener = (_event, data) => callback(data);
      ipcRenderer.on("update-status", listener);
      return () => ipcRenderer.removeListener("update-status", listener);
    },
  },
  threecx: {
    login: () => ipcRenderer.invoke("3cx:login"),
    getCallLogs: (params) => ipcRenderer.invoke("3cx:get-call-logs", params),
    downloadRecording: (params) => ipcRenderer.invoke("3cx:download-recording", params),
  },
  awfar: {
    login: () => ipcRenderer.invoke("awfar:login"),
    getCallLogs: (params) => ipcRenderer.invoke("awfar:get-call-logs", params),
    getQaItems: (params) => ipcRenderer.invoke("awfar:get-qa-items", params),
    downloadRecording: (params) => ipcRenderer.invoke("awfar:download-recording", params),
  },
  training: {
    listTrainees: () => ipcRenderer.invoke("training:list-trainees"),
    addTrainee: (input) => ipcRenderer.invoke("training:add-trainee", input),
    saveCallEvaluation: (input) => ipcRenderer.invoke("training:save-call-evaluation", input),
    completeEvaluation: (input) => ipcRenderer.invoke("training:complete-evaluation", input),
    approveTrainee: (input) => ipcRenderer.invoke("training:approve-trainee", input),
    retryTrainee: (input) => ipcRenderer.invoke("training:retry-trainee", input),
    rejectTrainee: (input) => ipcRenderer.invoke("training:reject-trainee", input),
    deleteTrainee: (input) => ipcRenderer.invoke("training:delete-trainee", input),
    listHistory: () => ipcRenderer.invoke("training:list-history"),
  },
});