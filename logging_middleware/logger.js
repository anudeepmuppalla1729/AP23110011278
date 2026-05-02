const axios = require("axios");
const { getToken } = require("./auth");

const LOG_ENDPOINT =
  process.env.LOG_ENDPOINT || "http://20.207.122.201/evaluation-service/logs";

const VALID_STACKS = new Set(["backend", "frontend"]);
const VALID_LEVELS = new Set(["debug", "info", "warn", "error", "fatal"]);

const BACKEND_PACKAGES = new Set([
  "cache",
  "controller",
  "cron_job",
  "db",
  "domain",
  "handler",
  "repository",
  "route",
  "service",
]);

const FRONTEND_PACKAGES = new Set([
  "api",
  "component",
  "hook",
  "page",
  "state",
  "style",
]);

const COMMON_PACKAGES = new Set(["auth", "config", "middleware", "utils"]);

const isLoggingEnabled = () =>
  String(process.env.LOGGING_ENABLED || "true").toLowerCase() !== "false";

function isValidPackage(stack, packageName) {
  if (COMMON_PACKAGES.has(packageName)) {
    return true;
  }

  if (stack === "backend") {
    return BACKEND_PACKAGES.has(packageName);
  }

  if (stack === "frontend") {
    return FRONTEND_PACKAGES.has(packageName);
  }

  return false;
}

function validateLogInput(stack, level, packageName, message) {
  if (!VALID_STACKS.has(stack)) {
    throw new Error('Invalid stack. Expected "backend" or "frontend".');
  }

  if (!VALID_LEVELS.has(level)) {
    throw new Error(
      'Invalid level. Expected one of "debug", "info", "warn", "error", "fatal".'
    );
  }

  if (!isValidPackage(stack, packageName)) {
    throw new Error(`Invalid package "${packageName}" for stack "${stack}".`);
  }

  if (typeof message !== "string" || message.trim().length === 0) {
    throw new Error("Message must be a non-empty string.");
  }
}

async function postLog(payload) {
  const token = await getToken();
  return axios.post(LOG_ENDPOINT, payload, {
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    timeout: Number(process.env.LOG_REQUEST_TIMEOUT_MS || 5000),
  });
}

async function log(stack, level, packageName, message) {
  try {
    validateLogInput(stack, level, packageName, message);
  } catch (error) {
    console.error("[logger] Invalid log input:", error.message);
    return { success: false, error: error.message };
  }

  if (!isLoggingEnabled()) {
    return { success: true, skipped: true, reason: "Logging disabled" };
  }

  const payload = {
    stack,
    level,
    package: packageName,
    message,
    timestamp: new Date().toISOString(),
  };

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await postLog(payload);
      return { success: true, data: response.data };
    } catch (error) {
      const status = error.response && error.response.status;
      const responseData = error.response && error.response.data;
      const details = status ? { status, response: responseData } : error.message;

      if (attempt === 2) {
        console.error("[logger] Failed to send log:", details);
        return { success: false, error: details };
      }
    }
  }

  return { success: false, error: "Unknown logging failure" };
}

module.exports = {
  log,
};
