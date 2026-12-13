const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { ObjectId, MongoClient } = require("mongodb");

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const GEMINI_API_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const GEMINI_MODEL = "gemini-3.8-flash";
const GEMINI_FALLBACK_MODEL = "gemini-3.6-flash";
const SESSION_ID_PATTERN = /^[\da-f-]{36}$/i;
const MAX_REQUEST_CHARACTERS = 100_000;
let mongoClientPromise;

function getMongoClient() {
  if (!mongoClientPromise) {
    const uri = String(process.env.MONGODB_URI || "").trim();
    if (!uri) throw new Error("Central AI Support service is missing MONGODB_URI.");
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    mongoClientPromise = client.connect().catch((error) => {
      mongoClientPromise = null;
      throw error;
    });
  }
  return mongoClientPromise;
}

function getEncryptionKey() {
  const value = String(process.env.AI_SUPPORT_ENCRYPTION_KEY || "").trim();
  if (!/^[\da-f]{64}$/i.test(value)) {
    const error = new Error("Configure AI_SUPPORT_ENCRYPTION_KEY as a 64-character hexadecimal key in the central service environment.");
    error.code = "AI_SUPPORT_ENCRYPTION_NOT_CONFIGURED";
    throw error;
  }
  return Buffer.from(value, "hex");
}

function encryptApiKey(apiKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(apiKey, "utf8"), cipher.final()]);
  return {
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

function decryptApiKey(encrypted) {
  if (!encrypted?.iv || !encrypted?.ciphertext || !encrypted?.authTag) return "";
  const decipher = createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(encrypted.iv, "base64"));
  decipher.setAuthTag(Buffer.from(encrypted.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

function hasAiSupportPermission(user) {
  if (user.isActive === false || user.isLocked === true) return false;
  if (Array.isArray(user.permissions?.pages)) return user.permissions.pages.includes("AI Support");
  return ["Admin", "Quality", "Team Leader", "Manager", "HR"].includes(user.role);
}

async function getAuthorizedUser(database, body) {
  const userId = String(body.userId || "").trim();
  const sessionId = String(body.sessionId || "").trim();
  if (!ObjectId.isValid(userId) || !SESSION_ID_PATTERN.test(sessionId)) {
    return { status: 401, message: "Sign in again before using shared AI Support." };
  }
  const now = new Date();
  const [user, session, maintenance] = await Promise.all([
    database.collection("users").findOne(
      { _id: new ObjectId(userId), isActive: { $ne: false }, isLocked: { $ne: true } },
      { projection: { role: 1, permissions: 1, isActive: 1, isLocked: 1 } },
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
  if (!user || !session || maintenance) {
    return { status: 403, message: "Your session is not authorized to use shared AI Support." };
  }
  return { user };
}

function getApiKeyStatuses(settings) {
  return {
    groqConfigured: Boolean(settings?.aiSupportKeys?.groq || String(process.env.GROQ_API_KEY || "").trim()),
    configured: Boolean(settings?.aiSupportKeys?.gemini || String(process.env.GEMINI_API_KEY || "").trim()),
    encryptionConfigured: /^[\da-f]{64}$/i.test(String(process.env.AI_SUPPORT_ENCRYPTION_KEY || "").trim()),
  };
}

function getRetrySeconds(result) {
  const retryInfo = result?.error?.details?.find((detail) =>
    String(detail?.["@type"] || "").endsWith("google.rpc.RetryInfo"));
  const retryDelay = String(retryInfo?.retryDelay || "").match(/^(\d+(?:\.\d+)?)s$/);
  if (retryDelay) return Math.max(60, Math.min(86_400, Math.ceil(Number(retryDelay[1]))));
  return 60;
}

function getMessages(body) {
  if (!Array.isArray(body.messages) || body.messages.length < 1 || body.messages.length > 12) return null;
  const messages = body.messages.map((message) => ({
    role: message?.role,
    content: typeof message?.content === "string" ? message.content : "",
  }));
  const totalCharacters = messages.reduce((total, message) => total + message.content.length, String(body.systemInstruction || "").length);
  if (messages.some((message) => !["user", "assistant"].includes(message.role) || !message.content.trim())
    || !messages.some((message) => message.role === "user")
    || totalCharacters > MAX_REQUEST_CHARACTERS) return null;
  return messages;
}

async function runGroq(apiKey, systemInstruction, messages) {
  const response = await fetch(GROQ_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: GROQ_MODEL,
      messages: [{ role: "system", content: systemInstruction }, ...messages],
      max_completion_tokens: 2200,
      reasoning_effort: "low",
      reasoning_format: "hidden",
      temperature: 0.3,
    }),
    signal: AbortSignal.timeout(45_000),
  });
  const result = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) {
    return { status: 502, body: { ok: false, code: "provider_key_rejected", message: "Groq rejected the shared API key. An Admin should replace it in Settings > AI Support." } };
  }
  if (response.status === 429) {
    const retryAfter = Number(response.headers.get("retry-after"));
    const retrySeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(86_400, Math.ceil(retryAfter)) : 60;
    return { status: 429, body: { ok: false, code: "rate_limited", message: `Groq's current rate limit was reached. Wait ${retrySeconds} seconds and try again.` } };
  }
  if (!response.ok) {
    const providerMessage = String(result?.error?.message || "").slice(0, 250);
    return { status: 502, body: { ok: false, code: "provider_error", message: providerMessage || `Groq returned an error (HTTP ${response.status}).` } };
  }
  const rawContent = result?.choices?.[0]?.message?.content;
  const answer = (typeof rawContent === "string"
    ? rawContent
    : Array.isArray(rawContent)
      ? rawContent.map((part) => typeof part?.text === "string" ? part.text : "").join("")
      : "").trim();
  if (!answer) return { status: 502, body: { ok: false, code: "empty_answer", message: "Groq did not return a readable answer. Please retry." } };
  return { status: 200, body: { ok: true, answer, model: `Groq ${GROQ_MODEL}` } };
}

async function requestGemini(apiKey, model, systemInstruction, conversation, timeoutMs = 25_000) {
  const response = await fetch(GEMINI_API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
      "Api-Revision": "2026-05-20",
    },
    body: JSON.stringify({
      model,
      system_instruction: systemInstruction,
      input: conversation,
      generation_config: { thinking_level: "low", max_output_tokens: 1200 },
      store: false,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  return { response, result: await response.json().catch(() => null) };
}

async function runGemini(apiKey, systemInstruction, messages) {
  const conversation = messages
    .map((message) => `${message.role === "user" ? "User" : "Assistant"}: ${message.content}`)
    .join("\n\n");
  let model = GEMINI_MODEL;
  let { response, result } = await requestGemini(apiKey, model, systemInstruction, conversation);
  if (response.status === 503) {
    model = GEMINI_FALLBACK_MODEL;
    ({ response, result } = await requestGemini(apiKey, model, systemInstruction, conversation));
  }
  if (response.status === 401 || response.status === 403) {
    return { status: 502, body: { ok: false, code: "provider_key_rejected", message: "Google rejected the shared Gemini API key. An Admin should verify or replace it in Settings > AI Support." } };
  }
  if (response.status === 429) {
    const retrySeconds = getRetrySeconds(result);
    return { status: 429, body: { ok: false, code: "rate_limited", message: `Google AI Studio has reached the Gemini quota. Wait ${retrySeconds} seconds before trying again.` } };
  }
  if (response.status === 404) {
    return { status: 502, body: { ok: false, code: "provider_model_unavailable", message: `Google AI Studio does not recognize the model "${model}" for this key.` } };
  }
  if (!response.ok) {
    const providerMessage = String(result?.error?.message || "").slice(0, 250);
    return { status: 502, body: { ok: false, code: "provider_error", message: providerMessage || `Google AI Studio returned an error (HTTP ${response.status}).` } };
  }
  const outputText = (result?.steps || [])
    .filter((step) => step?.type === "model_output")
    .flatMap((step) => Array.isArray(step.content) ? step.content : [])
    .map((part) => typeof part?.text === "string" ? part.text : "")
    .join("");
  const answer = (typeof result?.output_text === "string" ? result.output_text : outputText).trim();
  if (!answer) {
    return { status: 502, body: { ok: false, code: "empty_answer", message: "Gemini did not return a readable answer. Please retry or rephrase the question." } };
  }
  return { status: 200, body: { ok: true, answer, model } };
}

module.exports = async function aiSupport(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return response.status(405).json({ ok: false, message: "Method not allowed." });
  }
  const action = String(request.body?.action || "");
  if (!["config-get", "config-save", "config-clear", "chat"].includes(action)) {
    return response.status(400).json({ ok: false, code: "invalid_action", message: "Choose a valid shared AI Support action." });
  }

  try {
    const client = await getMongoClient();
    const database = client.db(String(process.env.MONGODB_DB || "qa_sys").trim());
    const authorization = await getAuthorizedUser(database, request.body || {});
    if (!authorization.user) {
      return response.status(authorization.status).json({ ok: false, code: "not_authorized", message: authorization.message });
    }
    const { user } = authorization;
    if (action === "chat" ? !hasAiSupportPermission(user) : user.role !== "Admin") {
      return response.status(403).json({ ok: false, code: "not_authorized", message: action === "chat"
        ? "Your account does not have permission to use AI Support."
        : "Only an Admin can manage shared AI Support keys." });
    }

    const settingsCollection = database.collection("workspaceSettings");
    const settings = await settingsCollection.findOne(
      { _id: "workspace" },
      { projection: { aiSupportKeys: 1 } },
    );
    if (action === "config-get") {
      return response.status(200).json({ ok: true, ...getApiKeyStatuses(settings) });
    }

    if (action === "config-save" || action === "config-clear") {
      const provider = String(request.body?.provider || "");
      if (!["groq", "gemini"].includes(provider)) {
        return response.status(400).json({ ok: false, code: "invalid_provider", message: "Choose Groq or Gemini." });
      }
      if (action === "config-save") {
        const apiKey = String(request.body?.apiKey || "").trim();
        const validKey = provider === "groq"
          ? /^gsk_[A-Za-z0-9_-]{20,}$/.test(apiKey)
          : apiKey.length >= 20;
        if (!validKey || apiKey.length > 500) {
          return response.status(400).json({ ok: false, code: "invalid_key", message: `Enter a valid ${provider === "groq" ? "Groq" : "Gemini"} API key.` });
        }
        await settingsCollection.updateOne(
          { _id: "workspace" },
          { $set: { [`aiSupportKeys.${provider}`]: encryptApiKey(apiKey), updatedAt: new Date() } },
          { upsert: true },
        );
      } else {
        await settingsCollection.updateOne(
          { _id: "workspace" },
          { $unset: { [`aiSupportKeys.${provider}`]: "" }, $set: { updatedAt: new Date() } },
        );
      }
      const updatedSettings = await settingsCollection.findOne(
        { _id: "workspace" },
        { projection: { aiSupportKeys: 1 } },
      );
      return response.status(200).json({ ok: true, ...getApiKeyStatuses(updatedSettings) });
    }

    const messages = getMessages(request.body || {});
    const systemInstruction = String(request.body?.systemInstruction || "");
    if (!messages || !systemInstruction.trim() || systemInstruction.length > MAX_REQUEST_CHARACTERS) {
      return response.status(400).json({ ok: false, code: "invalid_request", message: "The AI request is empty or too large." });
    }
    const groqApiKey = settings?.aiSupportKeys?.groq
      ? decryptApiKey(settings.aiSupportKeys.groq)
      : String(process.env.GROQ_API_KEY || "").trim();
    const geminiApiKey = settings?.aiSupportKeys?.gemini
      ? decryptApiKey(settings.aiSupportKeys.gemini)
      : String(process.env.GEMINI_API_KEY || "").trim();
    if (!groqApiKey && !geminiApiKey) {
      return response.status(503).json({
        ok: false,
        code: "not_configured",
        message: "Shared cloud AI is not configured. An Admin should save a Groq or Gemini key in Settings > AI Support.",
      });
    }
    const result = groqApiKey
      ? await runGroq(groqApiKey, systemInstruction, messages)
      : await runGemini(geminiApiKey, systemInstruction, messages);
    return response.status(result.status).json(result.body);
  } catch (error) {
    const encryptionError = error.code === "AI_SUPPORT_ENCRYPTION_NOT_CONFIGURED";
    console.error("Central AI Support request failed:", error.name || "Error", encryptionError ? error.code : "");
    return response.status(503).json({
      ok: false,
      code: encryptionError ? "encryption_not_configured" : "service_unavailable",
      message: encryptionError
        ? error.message
        : "The central AI Support service could not complete the request. Check its database and provider configuration.",
    });
  }
};
