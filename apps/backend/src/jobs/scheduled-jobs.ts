import cron, { type ScheduledTask } from "node-cron";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../middleware/error-handler";
import { processDeliveryLockout } from "../domains/deliveries/delivery.service";
import { generateOrders } from "../domains/orders/order-generation.service";

const MINUTE_POLL = "* * * * *";
const BUSINESS_TIMEZONE = "Asia/Kolkata";

function registerJob(name: string, operation: () => Promise<unknown>): ScheduledTask {
  let running = false;

  return cron.schedule(MINUTE_POLL, async () => {
    if (running) {
      console.warn(`[cron] ${name} skipped because the previous execution is still running`);
      return;
    }

    running = true;
    const startedAt = new Date();
    console.info(`[cron] ${name} started`, { startedAt: startedAt.toISOString() });
    try {
      const result = await operation();
      if (
        typeof result === "object"
        && result !== null
        && "status" in result
        && result.status === "failed_requires_admin_attention"
      ) {
        console.error(`[cron] ${name} completed with a run requiring Admin attention`, {
          startedAt: startedAt.toISOString(),
          completedAt: new Date().toISOString(),
          result,
        });
        return;
      }
      console.info(`[cron] ${name} completed`, {
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        result,
      });
    } catch (error) {
      console.error(`[cron] ${name} failed`, error);
    } finally {
      running = false;
    }
  }, { name, timezone: BUSINESS_TIMEZONE, noOverlap: true });
}

async function generateDueOrders(): Promise<unknown> {
  try {
    const result = await generateOrders();
    const run = result.run as Record<string, unknown> | null;
    return run ? {
      businessDate: run.businessDate,
      status: run.status,
      acquired: result.acquired,
      attemptCount: run.attemptCount,
    } : { acquired: result.acquired, run: null };
  } catch (error) {
    if (error instanceof AppError && error.code === API_ERROR_CODES.ORDER_GENERATION_NOT_DUE) {
      return { skipped: true, reason: "cutoff_not_reached" };
    }
    throw error;
  }
}

/** Register process-local jobs after MongoDB is connected. */
export function startScheduledJobs(): ScheduledTask[] {
  return [
    registerJob("order-generation", generateDueOrders),
    registerJob("delivery-lockout", processDeliveryLockout),
  ];
}
