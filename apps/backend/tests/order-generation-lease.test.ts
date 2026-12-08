import mongoose from "mongoose";
import { OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { GenerationLease } from "../src/domains/orders/order-generation.service";

describe("generation lease fencing", () => {
  afterEach(() => jest.restoreAllMocks());

  it("checks current token and unexpired lease inside the transaction before allowing writes", async () => {
    const session = {
      withTransaction: jest.fn(async (operation: () => Promise<unknown>) => operation()),
      endSession: jest.fn(async () => undefined),
    };
    jest.spyOn(mongoose, "startSession").mockResolvedValue(session as unknown as mongoose.ClientSession);
    const query = { lean: jest.fn().mockResolvedValue(null) };
    const update = jest.spyOn(OrderGenerationRun, "findOneAndUpdate").mockReturnValue(query as never);
    const operation = jest.fn(async () => undefined);
    const runId = new mongoose.Types.ObjectId();
    const lease = new GenerationLease(runId, "stale-worker-token");

    await expect(lease.withFencedTransaction(operation)).rejects.toMatchObject({ name: "LeaseLostError" });

    expect(session.withTransaction).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ _id: runId, status: "running", leaseToken: "stale-worker-token", leaseUntil: { $gt: expect.any(Date) } }),
      expect.objectContaining({ $set: { leaseUntil: expect.any(Date) } }),
      expect.objectContaining({ session }),
    );
    expect(operation).not.toHaveBeenCalled();
    expect(session.endSession).toHaveBeenCalledTimes(1);
  });
});
