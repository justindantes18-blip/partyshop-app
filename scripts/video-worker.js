const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const db = require("../db");
const { getVideoWorkerConfiguration } = require("../src/config/video-worker");
const { createVideoProcessingWorker } = require("../src/services/video-studio/video-processing-worker");
const { logServerError } = require("../src/utils/shared/logger");
const { videoProcessingError } = require("../src/services/video-studio/video-processing-errors");

async function main() {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const configuration = getVideoWorkerConfiguration();
    console.log(`Video Studio processing worker started; polling every ${configuration.pollIntervalMs} ms.`);
    await createVideoProcessingWorker({ configuration }).run({ signal: controller.signal });
  } catch {
    logServerError("run Video Studio processing worker (check worker configuration)", videoProcessingError("VIDEO_PROCESSING_FAILED"));
    process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
    await new Promise(resolve => db.end(() => resolve()));
  }
}

if (require.main === module) main();

module.exports = { main };
