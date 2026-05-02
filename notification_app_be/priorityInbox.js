const axios = require("axios");
const { log } = require("../logging_middleware/logger");
const { getAuthHeaders } = require("../logging_middleware/auth");

const logger = {
  info: (msg) => log("backend", "info", "service", msg),
  error: (msg) => log("backend", "error", "service", msg),
};

const API_URL = "http://20.207.122.201/evaluation-service/notifications";

const TYPE_WEIGHT = {
  Placement: 3,
  Result: 2,
  Event: 1,
};

function priorityScore(notification) {
  const typeWeight = TYPE_WEIGHT[notification.Type] || 1;
  const hoursAgo = (Date.now() - new Date(notification.Timestamp).getTime()) / 3600000;
  const recencyScore = 10 / (hoursAgo + 1);
  return typeWeight * 0.6 + recencyScore * 0.4;
}

async function getTopNNotifications(n) {
  logger.info("Fetching notifs for priority");

  const headers = await getAuthHeaders();
  const res = await axios.get(API_URL, { headers });
  const notifications = res.data.notifications;
  logger.info("Fetched " + notifications.length + " notifs");

  const scored = notifications
    .map((notif) => ({
      ...notif,
      _score: priorityScore(notif),
    }))
    .sort((a, b) => b._score - a._score)
    .slice(0, n);

  logger.info("Top " + n + " priority computed");
  return scored;
}

const N = parseInt(process.argv[2], 10) || 10;

getTopNNotifications(N)
  .then((results) => {
    console.log("\nTop " + N + " Priority Notifications\n");

    results.forEach((n, i) => {
      const rank = String(i + 1).padStart(2, " ");
      console.log(rank + ". [" + n.Type + "] " + n.Message);
      console.log("    Score: " + n._score.toFixed(4) + " | " + n.Timestamp);
      console.log("");
    });

    console.log("Total: " + results.length + " | Scoring: type*0.6 + recency*0.4");

    results.forEach((n, i) => {
      logger.info("#" + (i + 1) + " " + n.Type + " s=" + n._score.toFixed(2));
    });
  })
  .catch((err) => {
    console.error("Failed:", err.message);
    process.exit(1);
  });
