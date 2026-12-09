import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { getConsumerDeliveryInstructions } from "../src/domains/users/user.service";

jest.mock("../src/domains/auth/auth.service", () => ({
  getCurrentUser: jest.fn(async (id: string) => ({
    id,
    name: "Demo Consumer",
    phone: "9000000001",
    role: id.endsWith("01") ? "consumer" : id.endsWith("02") ? "rider" : "admin",
  })),
}));
jest.mock("../src/domains/orders/add-on.service", () => ({
  createConsumerAddOn: jest.fn(async (_userId: string, input: any) => ({
    id: "addon-1", productId: input.productId, productName: "Curd", quantity: input.quantity,
    deliveryDate: "2026-12-10", status: "pending",
  })),
}));
jest.mock("../src/domains/deliveries/consumer-calendar.service", () => ({
  listConsumerDeliveryCalendar: jest.fn(async () => [{ deliveryDate: "2026-12-09", status: "delivered" }]),
}));
jest.mock("../src/domains/users/user.service", () => ({
  assignRiderToConsumer: jest.fn(),
  getConsumerDeliveryInstructions: jest.fn(async (userId: string) => ({
    address: "14 Demo Street",
    ...(userId.endsWith("001") ? { deliveryInstructions: "Call when at the gate" } : {}),
  })),
  updateConsumerDeliveryInstructions: jest.fn(async (_userId: string, value: string | null) => ({
    address: "14 Demo Street", ...(value ? { deliveryInstructions: value } : {}),
  })),
}));

const app = createApp();
const consumerToken = jwt.sign({ sub: "507f1f77bcf86cd799439001" }, env.JWT_SECRET);
const riderToken = jwt.sign({ sub: "507f1f77bcf86cd799439002" }, env.JWT_SECRET);
const adminToken = jwt.sign({ sub: "507f1f77bcf86cd799439003" }, env.JWT_SECRET);

describe("consumer delivery workflow APIs", () => {
  it("accepts an idempotent add-on request from Consumers only", async () => {
    const response = await request(app).post("/api/v1/add-ons")
      .set("authorization", `Bearer ${consumerToken}`)
      .send({ productId: "507f1f77bcf86cd799439011", quantity: 2, idempotencyKey: "addon-request-1" });
    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({ deliveryDate: "2026-12-10", status: "pending", quantity: 2 });

    const invalid = await request(app).post("/api/v1/add-ons")
      .set("authorization", `Bearer ${consumerToken}`)
      .send({ productId: "bad", quantity: 0, idempotencyKey: "" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");

    const forbidden = await request(app).post("/api/v1/add-ons")
      .set("authorization", `Bearer ${riderToken}`)
      .send({ productId: "507f1f77bcf86cd799439011", quantity: 2, idempotencyKey: "addon-request-1" });
    expect(forbidden.status).toBe(403);
  });

  it("returns a validated consumer calendar and blocks other roles", async () => {
    const response = await request(app).get("/api/v1/deliveries/calendar?from=2026-12-01&to=2026-12-31")
      .set("authorization", `Bearer ${consumerToken}`);
    expect(response.status).toBe(200);
    expect(response.body.data.entries).toEqual([{ deliveryDate: "2026-12-09", status: "delivered" }]);

    const invalid = await request(app).get("/api/v1/deliveries/calendar?from=2026-02-30&to=2026-12-31")
      .set("authorization", `Bearer ${consumerToken}`);
    expect(invalid.status).toBe(400);
    const forbidden = await request(app).get("/api/v1/deliveries/calendar?from=2026-12-01&to=2026-12-31")
      .set("authorization", `Bearer ${riderToken}`);
    expect(forbidden.status).toBe(403);
  });

  it("persists consumer delivery instructions through a protected endpoint", async () => {
    const response = await request(app).patch("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${consumerToken}`)
      .send({ deliveryInstructions: "Call when at the gate" });
    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ address: "14 Demo Street", deliveryInstructions: "Call when at the gate" });

    const forbidden = await request(app).patch("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${riderToken}`)
      .send({ deliveryInstructions: "Change someone else's instructions" });
    expect(forbidden.status).toBe(403);
  });

  it("lets a Consumer read only their own delivery instructions and represents empty values consistently", async () => {
    const saved = await request(app).get("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${consumerToken}`);
    expect(saved.status).toBe(200);
    expect(saved.body.data).toEqual({ address: "14 Demo Street", deliveryInstructions: "Call when at the gate" });
    expect(getConsumerDeliveryInstructions).toHaveBeenCalledWith("507f1f77bcf86cd799439001");

    const empty = await request(app).get("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${jwt.sign({ sub: "507f1f77bcf86cd799439101" }, env.JWT_SECRET)}`);
    expect(empty.status).toBe(200);
    expect(empty.body.data).toEqual({ address: "14 Demo Street" });
    expect(empty.body.data).not.toHaveProperty("deliveryInstructions");

    const rider = await request(app).get("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${riderToken}`);
    const admin = await request(app).get("/api/v1/users/me/delivery-instructions")
      .set("authorization", `Bearer ${adminToken}`);
    expect(rider.status).toBe(403);
    expect(admin.status).toBe(403);
  });
});
