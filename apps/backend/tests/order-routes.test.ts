import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { MAX_AUDIT_REASON_LENGTH } from "../src/utils/validation-limits";

jest.mock("../src/domains/auth/auth.service", () => ({
  getCurrentUser: jest.fn(async (id: string) => ({ id, name: "Demo", phone: "9000000001", role: id.endsWith("13") ? "consumer" : "admin" })),
}));
jest.mock("../src/domains/orders/order-generation.service", () => ({
  generateOrders: jest.fn(async () => ({
    acquired: true,
    run: { _id: "507f1f77bcf86cd799439011", businessDate: "2026-12-09", status: "completed", leaseToken: "private" },
  })),
  backfillMissedOrderGeneration: jest.fn(async () => ({
    acquired: true,
    run: { _id: "507f1f77bcf86cd799439011", businessDate: "2026-12-09", status: "completed", leaseToken: "private" },
  })),
  retryFailedOrderGeneration: jest.fn(async () => ({
    acquired: true,
    run: { _id: "507f1f77bcf86cd799439011", businessDate: "2026-12-09", status: "completed", leaseToken: "private" },
  })),
}));
jest.mock("../src/domains/orders/order-operations.service", () => ({
  getOrderGenerationRun: jest.fn(async () => ({ run: { status: "completed" }, items: [] })),
  listOrdersForDate: jest.fn(async () => [{ deliveryDate: "2026-12-09" }]),
  cancelScheduledOrder: jest.fn(async (_id: string, adminId: string, reason: string) => ({
    status: "cancelled", cancelledBy: adminId, cancellationReason: reason,
  })),
}));

const app = createApp();
const adminToken = jwt.sign({ sub: "507f1f77bcf86cd799439012" }, env.JWT_SECRET);
const consumerToken = jwt.sign({ sub: "507f1f77bcf86cd799439013" }, env.JWT_SECRET);

describe("order operation APIs", () => {
  it("requires the private scheduler secret and omits internal lease data", async () => {
    const denied = await request(app).post("/api/v1/internal/order-generation");
    expect(denied.status).toBe(401);
    expect(denied.body.error.code).toBe("UNAUTHENTICATED");

    const triggered = await request(app).post("/api/v1/internal/order-generation")
      .set("x-order-generation-secret", env.ORDER_GENERATION_SECRET);
    expect(triggered.status).toBe(200);
    expect(triggered.body.data.run).toMatchObject({ id: "507f1f77bcf86cd799439011", status: "completed" });
    expect(triggered.body.data.run.leaseToken).toBeUndefined();
  });

  it("restricts run inspection to Admin and returns the run results", async () => {
    const denied = await request(app).get("/api/v1/admin/order-generation-runs/507f1f77bcf86cd799439011")
      .set("authorization", `Bearer ${consumerToken}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("FORBIDDEN");

    const allowed = await request(app).get("/api/v1/admin/order-generation-runs/507f1f77bcf86cd799439011")
      .set("authorization", `Bearer ${adminToken}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.data).toEqual({ run: { status: "completed" }, items: [] });
  });

  it("lets Admin retry a failed run and returns only public run fields", async () => {
    const response = await request(app).post("/api/v1/admin/order-generation-runs/507f1f77bcf86cd799439011/retry")
      .set("authorization", `Bearer ${adminToken}`);
    expect(response.status).toBe(200);
    expect(response.body.data.run.status).toBe("completed");
    expect(response.body.data.run.leaseToken).toBeUndefined();
  });

  it("restricts backfill to Admin and validates the requested business date", async () => {
    const denied = await request(app).post("/api/v1/admin/order-generation/backfill")
      .set("authorization", `Bearer ${consumerToken}`).send({ deliveryDate: "2026-12-09" });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("FORBIDDEN");

    const invalid = await request(app).post("/api/v1/admin/order-generation/backfill")
      .set("authorization", `Bearer ${adminToken}`).send({ deliveryDate: "2026-02-30" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const allowed = await request(app).post("/api/v1/admin/order-generation/backfill")
      .set("authorization", `Bearer ${adminToken}`).send({ deliveryDate: "2026-12-09" });
    expect(allowed.status).toBe(200);
    expect(allowed.body.data.run).toMatchObject({ businessDate: "2026-12-09", status: "completed" });
    expect(allowed.body.data.run.leaseToken).toBeUndefined();
  });

  it("validates order date filters and lists orders for Admin", async () => {
    const invalid = await request(app).get("/api/v1/admin/orders").set("authorization", `Bearer ${adminToken}`);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const impossible = await request(app).get("/api/v1/admin/orders?deliveryDate=2026-02-30")
      .set("authorization", `Bearer ${adminToken}`);
    expect(impossible.status).toBe(400);
    expect(impossible.body.error.code).toBe("VALIDATION_ERROR");

    const response = await request(app).get("/api/v1/admin/orders?deliveryDate=2026-12-09")
      .set("authorization", `Bearer ${adminToken}`);
    expect(response.status).toBe(200);
    expect(response.body.data.orders).toEqual([{ deliveryDate: "2026-12-09" }]);
  });

  it("allows Admin cancellation and returns not found for unknown admin routes", async () => {
    const response = await request(app).post("/api/v1/admin/orders/507f1f77bcf86cd799439011/cancel")
      .set("authorization", `Bearer ${adminToken}`).send({ reason: "  Customer request  " });
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ status: "cancelled", cancelledBy: "507f1f77bcf86cd799439012", cancellationReason: "Customer request" });

    const missingReason = await request(app).post("/api/v1/admin/orders/507f1f77bcf86cd799439011/cancel")
      .set("authorization", `Bearer ${adminToken}`).send({ reason: "   " });
    expect(missingReason.status).toBe(400);
    expect(missingReason.body.error.code).toBe("VALIDATION_ERROR");

    const tooLongReason = await request(app).post("/api/v1/admin/orders/507f1f77bcf86cd799439011/cancel")
      .set("authorization", `Bearer ${adminToken}`).send({ reason: "x".repeat(MAX_AUDIT_REASON_LENGTH + 1) });
    expect(tooLongReason.status).toBe(400);
    expect(tooLongReason.body.error.code).toBe("VALIDATION_ERROR");

    const missing = await request(app).get("/api/v1/admin/order-generation-runs/not-an-id")
      .set("authorization", `Bearer ${adminToken}`);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("VALIDATION_ERROR");
  });
});
