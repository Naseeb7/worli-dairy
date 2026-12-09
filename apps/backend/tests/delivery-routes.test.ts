import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../src/config/env";
import { createApp } from "../src/app";

jest.mock("../src/domains/auth/auth.service", () => ({
  getCurrentUser: jest.fn(async (id: string) => ({
    id,
    name: "Demo User",
    phone: "9000000001",
    role: id.endsWith("01") ? "rider" : id.endsWith("02") ? "admin" : "consumer",
  })),
}));
jest.mock("../src/domains/deliveries/delivery.service", () => ({
  listTodayDeliveryStops: jest.fn(async () => [{ orderId: "order-1", deliveryStatus: "open" }]),
  getTodayRiderDeliveryWindow: jest.fn(async () => ({ state: "open", deliveryDate: "2026-12-09", timezone: "Asia/Kolkata", opensAt: "2026-12-08T23:30:00.000Z", closesAt: "2026-12-09T01:30:00.000Z", issuedAt: "2026-12-09T00:00:00.000Z" })),
  getTodayRiderLoadSummary: jest.fn(async () => [{ productId: "milk-1", productName: "Milk", productUnit: "L", quantity: 3 }]),
  listDeliveryActionHistory: jest.fn(async () => [{ id: "action-1", orderId: "order-1", outcome: "not_delivered" }]),
  submitRiderDeliveryAction: jest.fn(async (_riderId: string, _orderId: string, input: any) => ({
    replayed: false,
    action: { status: input.outcome === "delivered" ? "accepted" : "pending_review", outcome: input.outcome },
  })),
  processDeliveryLockout: jest.fn(async () => ({ marked: 2 })),
  listPendingDeliveryReviews: jest.fn(async () => [{ action: { orderId: "order-1", status: "pending_review" } }]),
  reviewPendingDeliveryAction: jest.fn(async (_orderId: string, _adminId: string, input: any) => ({
    replayed: false,
    action: { status: input.decision, reviewDecision: input.decision },
  })),
}));
jest.mock("../src/domains/users/user.service", () => ({
  assignRiderToConsumer: jest.fn(async (userId: string, riderId: string | null) => ({ id: userId, assignedRiderId: riderId ?? undefined })),
}));
jest.mock("../src/domains/routes/route.service", () => ({
  startRiderRoute: jest.fn(async (routeId: string) => ({ routeId, deliveryDate: "2026-12-09", startedAt: "2026-12-09T00:00:00.000Z" })),
  assignConsumerToRider: jest.fn(async (userId: string, riderId: string | null) => ({ id: userId, assignedRiderId: riderId ?? undefined })),
  createRiderRoute: jest.fn(async (name: string, riderId: string) => ({ id: "route-1", name, riderId, isActive: true })),
  listRiderRoutes: jest.fn(async () => [{ id: "route-1", name: "East", riderId: "rider-1", riderName: "Rider", isActive: true, customers: [] }]),
  updateRiderRoute: jest.fn(async () => ({ id: "route-1" })),
  replaceRouteStops: jest.fn(async (routeId: string, customerIds: string[]) => ({ routeId, customerIds, updated: true })),
  listRouteAssignmentAudits: jest.fn(async () => []), listUnassignedOrders: jest.fn(async () => []), reassignOpenOrder: jest.fn(async () => ({})),
}));

const app = createApp();
const riderToken = jwt.sign({ sub: "507f1f77bcf86cd799439001" }, env.JWT_SECRET);
const adminToken = jwt.sign({ sub: "507f1f77bcf86cd799439002" }, env.JWT_SECRET);
const consumerToken = jwt.sign({ sub: "507f1f77bcf86cd799439003" }, env.JWT_SECRET);
const orderId = "507f1f77bcf86cd799439011";

describe("delivery APIs", () => {
  it("lists today's stops for Riders and denies Consumers", async () => {
    const allowed = await request(app).get("/api/v1/deliveries/today").set("authorization", `Bearer ${riderToken}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ success: true, data: { stops: [{ orderId: "order-1" }] } });

    const denied = await request(app).get("/api/v1/deliveries/today").set("authorization", `Bearer ${consumerToken}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("FORBIDDEN");
  });

  it("provides the rider load summary", async () => {
    const response = await request(app).get("/api/v1/deliveries/today/load").set("authorization", `Bearer ${riderToken}`);
    expect(response.status).toBe(200);
    expect(response.body.data.products).toEqual([{ productId: "milk-1", productName: "Milk", productUnit: "L", quantity: 3 }]);
  });

  it("allows an authenticated Rider to mark their route started", async () => {
    const response = await request(app).post("/api/v1/deliveries/routes/507f1f77bcf86cd799439021/start")
      .set("authorization", `Bearer ${riderToken}`);
    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ routeId: "507f1f77bcf86cd799439021", deliveryDate: "2026-12-09" });
  });

  it("validates delivery proof and returns accepted actions", async () => {
    const invalid = await request(app).post(`/api/v1/deliveries/${orderId}/actions`)
      .set("authorization", `Bearer ${riderToken}`)
      .send({ idempotencyKey: "action-1", outcome: "delivered" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const valid = await request(app).post(`/api/v1/deliveries/${orderId}/actions`)
      .set("authorization", `Bearer ${riderToken}`)
      .send({
        idempotencyKey: "action-1",
        outcome: "delivered",
        deviceTimestamp: "2026-12-09T06:59:00+05:30",
        gps: { latitude: 19.076, longitude: 72.8777 },
      });
    expect(valid.status).toBe(201);
    expect(valid.body).toMatchObject({ success: true, data: { action: { outcome: "delivered", status: "accepted" } } });
  });

  it("requires a reason for Not Delivered and returns late actions as accepted for review", async () => {
    const invalid = await request(app).post(`/api/v1/deliveries/${orderId}/actions`)
      .set("authorization", `Bearer ${riderToken}`)
      .send({ idempotencyKey: "action-2", outcome: "not_delivered" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const late = await request(app).post(`/api/v1/deliveries/${orderId}/actions`)
      .set("authorization", `Bearer ${riderToken}`)
      .send({ idempotencyKey: "action-3", outcome: "not_delivered", reason: "gate locked" });
    expect(late.status).toBe(202);
    expect(late.body.data.action.status).toBe("pending_review");
  });

  it("protects Admin review routes and records the required decision reason", async () => {
    const denied = await request(app).get("/api/v1/admin/delivery-reviews").set("authorization", `Bearer ${riderToken}`);
    expect(denied.status).toBe(403);

    const list = await request(app).get("/api/v1/admin/delivery-reviews").set("authorization", `Bearer ${adminToken}`);
    expect(list.status).toBe(200);
    expect(list.body.data.reviews).toHaveLength(1);

    const history = await request(app).get(`/api/v1/admin/deliveries/${orderId}/actions`).set("authorization", `Bearer ${adminToken}`);
    expect(history.status).toBe(200);
    expect(history.body.data.actions).toHaveLength(1);

    const invalid = await request(app).post(`/api/v1/admin/deliveries/${orderId}/review`)
      .set("authorization", `Bearer ${adminToken}`).send({ decision: "approved", reason: " " });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const approved = await request(app).post(`/api/v1/admin/deliveries/${orderId}/review`)
      .set("authorization", `Bearer ${adminToken}`).send({ decision: "approved", reason: "GPS verified" });
    expect(approved.status).toBe(200);
    expect(approved.body.data.action).toMatchObject({ status: "approved", reviewDecision: "approved" });
  });

  it("requires the existing scheduler secret for automatic lockout", async () => {
    const denied = await request(app).post("/api/v1/internal/delivery-lockout");
    expect(denied.status).toBe(401);
    expect(denied.body.error.code).toBe("UNAUTHENTICATED");

    const allowed = await request(app).post("/api/v1/internal/delivery-lockout")
      .set("x-order-generation-secret", env.ORDER_GENERATION_SECRET);
    expect(allowed.status).toBe(200);
    expect(allowed.body.data).toEqual({ marked: 2 });
  });

  it("allows only Admins to set the customer-to-rider mapping", async () => {
    const denied = await request(app).patch("/api/v1/admin/users/507f1f77bcf86cd799439003/rider")
      .set("authorization", `Bearer ${consumerToken}`).send({ riderId: "507f1f77bcf86cd799439001" });
    expect(denied.status).toBe(403);

    const allowed = await request(app).patch("/api/v1/admin/users/507f1f77bcf86cd799439003/rider")
      .set("authorization", `Bearer ${adminToken}`).send({ riderId: "507f1f77bcf86cd799439001", reason: "Balancing route assignments" });
    expect(allowed.status).toBe(200);
    expect(allowed.body).toMatchObject({ success: true, data: { id: "507f1f77bcf86cd799439003", assignedRiderId: "507f1f77bcf86cd799439001" } });
  });

  it("creates routes and accepts an ordered customer stop list only for Admins", async () => {
    const denied = await request(app).post("/api/v1/admin/routes")
      .set("authorization", `Bearer ${consumerToken}`)
      .send({ name: "East", riderId: "507f1f77bcf86cd799439001" });
    expect(denied.status).toBe(403);

    const created = await request(app).post("/api/v1/admin/routes")
      .set("authorization", `Bearer ${adminToken}`)
      .send({ name: "East", riderId: "507f1f77bcf86cd799439001" });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ name: "East", riderId: "507f1f77bcf86cd799439001" });

    const stops = await request(app).put("/api/v1/admin/routes/507f1f77bcf86cd799439021/stops")
      .set("authorization", `Bearer ${adminToken}`)
      .send({ customerIds: ["507f1f77bcf86cd799439003", "507f1f77bcf86cd799439004"], reason: "Set delivery order" });
    expect(stops.status).toBe(200);
    expect(stops.body.data.customerIds).toEqual(["507f1f77bcf86cd799439003", "507f1f77bcf86cd799439004"]);
  });
});
