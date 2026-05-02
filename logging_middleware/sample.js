const { log } = require("./logger");

async function main() {
  const result = await log(
    "backend",
    "error",
    "handler",
    "received string, expected bool"
  );

  if (!result.success) {
    console.error("Log request failed:", result.error);
  }
}

main().catch((error) => {
  console.error("Sample failed:", error.message);
});
