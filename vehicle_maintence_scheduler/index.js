const axios = require("axios");
const { log } = require("../logging_middleware/logger");
const { getAuthHeaders } = require("../logging_middleware/auth");

const logger = {
  info: (msg) => log("backend", "info", "service", msg),
  error: (msg) => log("backend", "error", "service", msg),
  warn: (msg) => log("backend", "warn", "service", msg),
};

const DEPOTS_URL = "http://20.207.122.201/evaluation-service/depots";
const VEHICLES_URL = "http://20.207.122.201/evaluation-service/vehicles";

async function fetchDepots() {
  logger.info("Fetching depots from eval service");
  const headers = await getAuthHeaders();
  const response = await axios.get(DEPOTS_URL, { headers });
  const depots = response.data.depots;
  logger.info("Depots fetched: " + depots.length + " depots");
  return depots;
}

async function fetchVehicles() {
  logger.info("Fetching vehicles from eval svc");
  const headers = await getAuthHeaders();
  const response = await axios.get(VEHICLES_URL, { headers });
  const vehicles = response.data.vehicles;
  logger.info("Vehicles fetched: " + vehicles.length + " items");
  return vehicles;
}

function knapsack(items, capacity) {
  const n = items.length;
  const W = Math.floor(capacity);
  const dp = new Array(W + 1).fill(0);
  const keep = Array.from({ length: n }, () => new Uint8Array(W + 1));

  for (let i = 0; i < n; i++) {
    const dur = Math.floor(items[i].Duration);
    const imp = items[i].Impact;
    for (let w = W; w >= dur; w--) {
      if (dp[w - dur] + imp > dp[w]) {
        dp[w] = dp[w - dur] + imp;
        keep[i][w] = 1;
      }
    }
  }

  const selectedItems = [];
  let remainingCapacity = W;

  for (let i = n - 1; i >= 0; i--) {
    if (keep[i][remainingCapacity] === 1) {
      selectedItems.push(items[i]);
      remainingCapacity -= Math.floor(items[i].Duration);
    }
  }

  const totalDuration = selectedItems.reduce((sum, item) => sum + item.Duration, 0);
  const totalImpact = selectedItems.reduce((sum, item) => sum + item.Impact, 0);

  return { selectedItems, totalDuration, totalImpact };
}

async function main() {
  let depots, vehicles;

  try {
    console.log("Fetching depots...");
    depots = await fetchDepots();
    console.log("Found " + depots.length + " depots");
    depots.forEach((d) =>
      console.log("  Depot " + d.ID + ": " + d.MechanicHours + " mechanic hours")
    );
  } catch (err) {
    logger.error("Exit: cannot fetch depots");
    console.error("Could not fetch depots");
    process.exit(1);
  }

  try {
    console.log("\nFetching vehicles...");
    vehicles = await fetchVehicles();
    console.log("Found " + vehicles.length + " vehicles\n");
  } catch (err) {
    logger.error("Exit: cannot fetch vehicles");
    console.error("Could not fetch vehicles");
    process.exit(1);
  }

  console.log("Running knapsack solver...\n");

  for (const depot of depots) {
    logger.info("Depot " + depot.ID + " cap=" + depot.MechanicHours + "h");

    const { selectedItems, totalDuration, totalImpact } = knapsack(
      vehicles,
      depot.MechanicHours
    );

    console.log(
      "Depot " + depot.ID +
      ": " + selectedItems.length + " tasks" +
      " | duration=" + totalDuration + "/" + depot.MechanicHours +
      " | impact=" + totalImpact
    );

    logger.info("D" + depot.ID + ":" + selectedItems.length + "t i=" + totalImpact);
  }

  console.log("\nDone.");
  logger.info("Scheduling complete");
}

main();
