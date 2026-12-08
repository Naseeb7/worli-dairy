import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { User } from "../src/domains/users/user.model";
import { Wallet, WalletTransaction } from "../src/domains/wallet/wallet.model";
import { adjustWallet, getWallet, listWalletTransactions } from "../src/domains/wallet/wallet.service";

const runIntegration = process.env.RUN_WALLET_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("Wallet transaction integration", () => {
  let userId: mongoose.Types.ObjectId;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_wallet_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([User.init(), Wallet.init(), WalletTransaction.init()]);
  });

  afterEach(async () => {
    await Promise.all([User.deleteMany({}), Wallet.deleteMany({}), WalletTransaction.deleteMany({})]);
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(async () => {
    const user = await User.create({ name: "Wallet Test Consumer", phone: `9${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(0, 10), role: "consumer" });
    userId = user._id;
  });

  it("creates zero-balance accounts lazily and records atomic, idempotent adjustments", async () => {
    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: 0 });
    const input = { type: "credit" as const, amountPaise: 1000, reason: "Integration credit", idempotencyKey: "credit-1" };
    const first = await adjustWallet(String(userId), input);
    const replay = await adjustWallet(String(userId), input);

    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.transaction._id.toString()).toBe(first.transaction._id.toString());
    await expect(adjustWallet(String(userId), { ...input, amountPaise: 2000 }))
      .rejects.toMatchObject({ statusCode: 409, code: "IDEMPOTENCY_KEY_CONFLICT" });
    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: 1000 });
    await expect(listWalletTransactions(String(userId))).resolves.toHaveLength(1);
  });

  it("rejects a debit when the wallet is missing without creating an account", async () => {
    await expect(adjustWallet(String(userId), {
      type: "debit", amountPaise: 1, reason: "Debit without balance", idempotencyKey: "missing-wallet-debit",
    })).rejects.toMatchObject({ statusCode: 409, code: "WALLET_INSUFFICIENT_BALANCE" });
    await expect(Wallet.findOne({ userId })).resolves.toBeNull();
  });

  it("serializes concurrent requests that reuse one idempotency key", async () => {
    const input = { type: "credit" as const, amountPaise: 500, reason: "Concurrent retry", idempotencyKey: "concurrent-credit" };
    const results = await Promise.all([adjustWallet(String(userId), input), adjustWallet(String(userId), input)]);

    expect(results.map(({ replayed }) => replayed).sort()).toEqual([false, true]);
    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: 500 });
    await expect(listWalletTransactions(String(userId))).resolves.toHaveLength(1);
  });

  it("prevents concurrent debits from overdrawing the wallet", async () => {
    await adjustWallet(String(userId), { type: "credit", amountPaise: 100, reason: "Opening credit", idempotencyKey: "opening" });
    const results = await Promise.allSettled([
      adjustWallet(String(userId), { type: "debit", amountPaise: 80, reason: "Debit A", idempotencyKey: "debit-a" }),
      adjustWallet(String(userId), { type: "debit", amountPaise: 80, reason: "Debit B", idempotencyKey: "debit-b" }),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: 20 });
    await expect(listWalletTransactions(String(userId))).resolves.toHaveLength(2);
  });

  it("prevents concurrent credits from combining into an unsafe balance", async () => {
    await Wallet.create({ userId, balancePaise: Number.MAX_SAFE_INTEGER - 150 });
    const results = await Promise.allSettled([
      adjustWallet(String(userId), { type: "credit", amountPaise: 100, reason: "Concurrent safe credit A", idempotencyKey: "safe-credit-a" }),
      adjustWallet(String(userId), { type: "credit", amountPaise: 100, reason: "Concurrent safe credit B", idempotencyKey: "safe-credit-b" }),
    ]);

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      status: "rejected",
      reason: { statusCode: 409, code: "WALLET_BALANCE_LIMIT_EXCEEDED" },
    });
    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: Number.MAX_SAFE_INTEGER - 50 });
    const ledger = await listWalletTransactions(String(userId));
    expect(ledger).toHaveLength(1);
    expect(ledger[0].balanceAfterPaise).toBe(Number.MAX_SAFE_INTEGER - 50);
  });

  it("rolls back balance changes if ledger insertion fails", async () => {
    await expect(adjustWallet(String(userId), {
      type: "credit", amountPaise: 100, reason: "", idempotencyKey: "invalid-ledger-entry",
    })).rejects.toThrow();

    await expect(getWallet(String(userId))).resolves.toEqual({ balancePaise: 0 });
    await expect(listWalletTransactions(String(userId))).resolves.toHaveLength(0);
  });
});
