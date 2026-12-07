import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { User } from "../src/domains/users/user.model";
import { adjustWallet, getWallet, listWalletTransactions } from "../src/domains/wallet/wallet.service";

jest.mock("../src/domains/users/user.model", () => ({ User: { findById: jest.fn() } }));
jest.mock("../src/domains/wallet/wallet.service", () => ({
  adjustWallet: jest.fn(),
  getWallet: jest.fn(),
  listWalletTransactions: jest.fn(),
}));

const app = createApp();
const tokenFor = (id: string) => `Bearer ${jwt.sign({ sub: id }, env.JWT_SECRET)}`;
const userQuery = (user: object | null) => ({
  select: jest.fn().mockReturnThis(),
  lean: jest.fn().mockResolvedValue(user),
});

beforeEach(() => jest.clearAllMocks());

describe("Wallet API", () => {
  it("returns a consumer wallet through the standard success envelope", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({ _id: "consumer-1", name: "Consumer", phone: "9000000001", role: "consumer", isActive: true }));
    (getWallet as jest.Mock).mockResolvedValue({ balancePaise: 1500 });

    const response = await request(app).get("/api/v1/wallet").set("Authorization", tokenFor("consumer-1"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: { balancePaise: 1500 } });
  });

  it("returns the consumer ledger", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({ _id: "consumer-1", name: "Consumer", phone: "9000000001", role: "consumer", isActive: true }));
    (listWalletTransactions as jest.Mock).mockResolvedValue([{ type: "admin_credit", amountPaise: 1500 }]);

    const response = await request(app).get("/api/v1/wallet/transactions").set("Authorization", tokenFor("consumer-1"));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, data: [{ type: "admin_credit", amountPaise: 1500 }] });
  });

  it("restricts wallet reads to authenticated consumers", async () => {
    const unauthenticated = await request(app).get("/api/v1/wallet");
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.body.error.code).toBe("UNAUTHENTICATED");

    (User.findById as jest.Mock).mockReturnValue(userQuery({ _id: "admin-1", name: "Admin", phone: "9220000001", role: "admin", isActive: true }));
    const forbidden = await request(app).get("/api/v1/wallet").set("Authorization", tokenFor("admin-1"));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");
  });

  it("validates adjustment input and restricts adjustments to Admin", async () => {
    (User.findById as jest.Mock).mockImplementation((id: string) => userQuery(id === "admin-1"
      ? { _id: id, name: "Admin", phone: "9220000001", role: "admin", isActive: true }
      : { _id: id, name: "Consumer", phone: "9000000001", role: "consumer", isActive: true }));
    const invalid = await request(app)
      .post("/api/v1/admin/users/507f1f77bcf86cd799439011/wallet-adjustments")
      .set("Authorization", tokenFor("consumer-1"))
      .send({ type: "debit", amountPaise: 0, reason: "test", idempotencyKey: "key-1" });
    expect(invalid.status).toBe(403);
    expect(invalid.body.error.code).toBe("FORBIDDEN");
    expect(adjustWallet).not.toHaveBeenCalled();

    (User.findById as jest.Mock).mockImplementation((id: string) => userQuery(id === "admin-1"
      ? { _id: id, name: "Admin", phone: "9220000001", role: "admin", isActive: true }
      : { _id: id, name: "Consumer", phone: "9000000001", role: "consumer", isActive: true }));
    const malformed = await request(app)
      .post("/api/v1/admin/users/507f1f77bcf86cd799439011/wallet-adjustments")
      .set("Authorization", tokenFor("admin-1"))
      .send({ type: "debit", amountPaise: 0, reason: "test", idempotencyKey: "key-1" });
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe("VALIDATION_ERROR");
    expect(adjustWallet).not.toHaveBeenCalled();
  });

  it("returns created and replayed adjustment statuses", async () => {
    (User.findById as jest.Mock).mockImplementation((id: string) => userQuery({ _id: id, name: "Admin", phone: "9220000001", role: "admin", isActive: true }));
    (adjustWallet as jest.Mock)
      .mockResolvedValueOnce({ transaction: { amountPaise: 1000 }, replayed: false })
      .mockResolvedValueOnce({ transaction: { amountPaise: 1000 }, replayed: true });
    const body = { type: "credit", amountPaise: 1000, reason: "Wallet correction", idempotencyKey: "request-1" };

    const created = await request(app).post("/api/v1/admin/users/507f1f77bcf86cd799439011/wallet-adjustments").set("Authorization", tokenFor("admin-1")).send(body);
    expect(created.status).toBe(201);
    expect(created.body.data.transaction.amountPaise).toBe(1000);

    const replayed = await request(app).post("/api/v1/admin/users/507f1f77bcf86cd799439011/wallet-adjustments").set("Authorization", tokenFor("admin-1")).send(body);
    expect(replayed.status).toBe(200);
    expect(replayed.body.data.replayed).toBe(true);
  });
});
