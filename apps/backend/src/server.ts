import app from "./app.js";
import { connectDatabase } from "./config/database.js";
import { env } from "./config/env.js";
import { startScheduledJobs } from "./jobs/scheduled-jobs.js";

async function startServer(): Promise<void> {
  try {
    await connectDatabase();
    startScheduledJobs();

    app.listen(env.PORT, () => {
      console.log(`Worli Dairy API running on port ${env.PORT}`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

void startServer();
