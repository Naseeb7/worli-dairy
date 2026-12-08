import mongoose from "mongoose";
import { AppError } from "../src/middleware/error-handler";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { recordDeliveryDebit } from "../src/domains/wallet/wallet.service";

describe("delivery wallet settlement", () => {
  afterEach(() => jest.restoreAllMocks());

  it("records the full order debit with an order-derived idempotency key and safe lower bound", async () => {
    const userId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();
    const walletId = new mongoose.Types.ObjectId();
    const session = {} as mongoose.ClientSession;
    const transactionQuery = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(null) };
    jest.spyOn(WalletTransaction, "findOne").mockReturnValue(transactionQuery as never);
    const walletUpsertQuery = { lean: jest.fn().mockResolvedValue({ _id: walletId, userId, balancePaise: 250 }) };
    const walletDebitQuery = { lean: jest.fn().mockResolvedValue({ _id: walletId, balancePaise: -750 }) };
    const walletUpdate = jest.spyOn(Wallet, "findOneAndUpdate")
      .mockReturnValueOnce(walletUpsertQuery as never)
      .mockReturnValueOnce(walletDebitQuery as never);
    const savedTransaction = { toObject: () => ({ _id: new mongoose.Types.ObjectId(), type: "delivery_debit", amountPaise: 1000 }) };
    const create = jest.spyOn(WalletTransaction, "create").mockResolvedValue([savedTransaction] as never);

    const result = await recordDeliveryDebit(userId, orderId, 1000, session);
    expect(result.replayed).toBe(false);
    expect(walletUpdate).toHaveBeenNthCalledWith(
      2,
      { _id: walletId, balancePaise: { $gte: Number.MIN_SAFE_INTEGER + 1000, $lte: Number.MAX_SAFE_INTEGER } },
      { $inc: { balancePaise: -1000 } },
      { returnDocument: "after", session, runValidators: true },
    );
    expect(create).toHaveBeenCalledWith([expect.objectContaining({
      userId,
      walletId,
      type: "delivery_debit",
      amountPaise: 1000,
      balanceDeltaPaise: -1000,
      balanceAfterPaise: -750,
      idempotencyKey: `delivery:${String(orderId)}`,
    })], { session });
  });

  it("replays a matching prior debit and rejects key reuse for a different amount", async () => {
    const userId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();
    const session = {} as mongoose.ClientSession;
    const prior = { type: "delivery_debit", amountPaise: 1000 };
    const query = { session: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(prior) };
    jest.spyOn(WalletTransaction, "findOne").mockReturnValue(query as never);
    const update = jest.spyOn(Wallet, "findOneAndUpdate");

    await expect(recordDeliveryDebit(userId, orderId, 1000, session)).resolves.toMatchObject({ transaction: prior, replayed: true });
    expect(update).not.toHaveBeenCalled();
    await expect(recordDeliveryDebit(userId, orderId, 2000, session)).rejects.toMatchObject<AppError>({
      statusCode: 409,
      code: "IDEMPOTENCY_KEY_CONFLICT",
    });
  });
});
