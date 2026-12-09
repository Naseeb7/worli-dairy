const mockSchedule = jest.fn();

jest.mock("node-cron", () => ({ __esModule: true, default: { schedule: (...args: unknown[]) => mockSchedule(...args) } }));
jest.mock("../src/domains/orders/order-generation.service", () => ({ generateOrders: jest.fn() }));
jest.mock("../src/domains/deliveries/delivery.service", () => ({ processDeliveryLockout: jest.fn() }));

import { API_ERROR_CODES } from "@worli-dairy/shared";
import { processDeliveryLockout } from "../src/domains/deliveries/delivery.service";
import { generateOrders } from "../src/domains/orders/order-generation.service";
import { AppError } from "../src/middleware/error-handler";
import { startScheduledJobs } from "../src/jobs/scheduled-jobs";

describe("backend cron jobs", () => {
  const callbacks: Array<() => Promise<void>> = [];

  beforeEach(() => {
    jest.spyOn(console, "info").mockImplementation(() => undefined);
    jest.spyOn(console, "warn").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    callbacks.length = 0;
    mockSchedule.mockImplementation((_expression: string, callback: () => Promise<void>) => {
      callbacks.push(callback);
      return {};
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("registers both service triggers with the explicit IST timezone and overlap protection", () => {
    startScheduledJobs();

    expect(mockSchedule).toHaveBeenCalledTimes(2);
    for (const [expression, , options] of mockSchedule.mock.calls) {
      expect(expression).toBe("* * * * *");
      expect(options).toMatchObject({ timezone: "Asia/Kolkata", noOverlap: true });
    }
    expect(mockSchedule.mock.calls.map(([, , options]) => options.name)).toEqual([
      "order-generation",
      "delivery-lockout",
    ]);
  });

  it("calls generation and lockout services and logs their completion results", async () => {
    (generateOrders as jest.Mock).mockResolvedValueOnce({
      acquired: true,
      run: { businessDate: "2026-12-10", status: "completed", attemptCount: 1 },
    });
    (processDeliveryLockout as jest.Mock).mockResolvedValueOnce({ marked: 3 });
    startScheduledJobs();

    await callbacks[0]();
    await callbacks[1]();

    expect(generateOrders).toHaveBeenCalledTimes(1);
    expect(processDeliveryLockout).toHaveBeenCalledTimes(1);
    expect(console.info).toHaveBeenCalledWith("[cron] order-generation completed", expect.objectContaining({
      result: { businessDate: "2026-12-10", status: "completed", acquired: true, attemptCount: 1 },
    }));
    expect(console.info).toHaveBeenCalledWith("[cron] delivery-lockout completed", expect.objectContaining({
      result: { marked: 3 },
    }));
  });

  it("treats pre-cutoff generation as a normal poll and retries a failed job on the next tick", async () => {
    (generateOrders as jest.Mock)
      .mockRejectedValueOnce(new AppError(409, API_ERROR_CODES.ORDER_GENERATION_NOT_DUE, "Not due"))
      .mockResolvedValueOnce({ acquired: true, run: { businessDate: "2026-12-10", status: "completed" } });
    startScheduledJobs();

    await callbacks[0]();
    await callbacks[0]();

    expect(generateOrders).toHaveBeenCalledTimes(2);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("logs generation runs that require Admin attention as failures", async () => {
    (generateOrders as jest.Mock).mockResolvedValueOnce({
      acquired: true,
      run: { businessDate: "2026-12-10", status: "failed_requires_admin_attention", attemptCount: 3 },
    });
    startScheduledJobs();

    await callbacks[0]();

    expect(console.error).toHaveBeenCalledWith(
      "[cron] order-generation completed with a run requiring Admin attention",
      expect.objectContaining({ result: expect.objectContaining({ status: "failed_requires_admin_attention" }) }),
    );
  });

  it("prevents overlapping executions and permits the next tick after a failure", async () => {
    let release!: () => void;
    (processDeliveryLockout as jest.Mock)
      .mockImplementationOnce(() => new Promise((_, reject) => { release = () => reject(new Error("temporary failure")); }))
      .mockResolvedValueOnce({ marked: 0 });
    startScheduledJobs();

    const first = callbacks[1]();
    await callbacks[1]();
    expect(processDeliveryLockout).toHaveBeenCalledTimes(1);
    release();
    await first;
    await callbacks[1]();
    expect(processDeliveryLockout).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledWith("[cron] delivery-lockout failed", expect.any(Error));
  });
});
