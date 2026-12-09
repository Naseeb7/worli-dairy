import jwt from "jsonwebtoken";
import request from "supertest";
import { env } from "../src/config/env";
import { createApp } from "../src/app";
import { getAdminCustomer, listAdminCustomers, createAdminRider } from "../src/domains/users/admin-customer.service";
import { getTomorrowDemand } from "../src/domains/orders/order-demand.service";
import { getRouteDeliveryStatus } from "../src/domains/routes/route-status.service";

jest.mock("../src/domains/auth/auth.service", () => ({
  getCurrentUser: jest.fn(async (id: string) => ({
    id,
    name: "Test User",
    phone: "9000000000",
    role: id === "admin-user" ? "admin" : "consumer",
  })),
}));
jest.mock("../src/domains/users/admin-customer.service", () => ({
  getAdminCustomer: jest.fn(async (id: string) => ({ id, name: "Customer", phone: "9000000001", isActive: true, createdAt: "2026-12-01T00:00:00.000Z", walletBalancePaise: 0, subscriptions: [] })),
  listAdminCustomers: jest.fn(async () => [{ id: "consumer-id", name: "Customer", phone: "9000000001", isActive: true, createdAt: "2026-12-01T00:00:00.000Z" }]),
  createAdminRider: jest.fn(async (name: string, phone: string) => ({ id: "rider-id", name, phone, role: "rider", isActive: true, createdAt: "2026-12-01T00:00:00.000Z" })),
}));
jest.mock("../src/domains/orders/order-demand.service", () => ({
  getTomorrowDemand: jest.fn(async () => ({ deliveryDate: "2026-12-10", locked: true, generationStatus: "completed", ready: true, products: [], skipped: { subscriptions: 0, addOns: 0 } })),
}));
jest.mock("../src/domains/routes/route-status.service", () => ({
  getRouteDeliveryStatus: jest.fn(async () => ({ deliveryDate: "2026-12-09", updatedAt: "2026-12-09T01:00:00.000Z", routes: [] })),
}));

const app = createApp();
const token = (subject: string) => `Bearer ${jwt.sign({ sub: subject }, env.JWT_SECRET)}`;
const admin = token("admin-user");
const consumer = token("consumer-user");

describe("Admin operations APIs", () => {
  beforeEach(() => jest.clearAllMocks());

  it("serves cutoff demand and route status to Admins only", async () => {
    const demand = await request(app).get("/api/v1/admin/demand/tomorrow").set("authorization", admin);
    expect(demand.status).toBe(200);
    expect(demand.body.data).toMatchObject({ deliveryDate: "2026-12-10", locked: true, generationStatus: "completed" });
    expect(getTomorrowDemand).toHaveBeenCalledTimes(1);
    expect((await request(app).get("/api/v1/admin/demand/tomorrow").set("authorization", consumer)).status).toBe(403);

    const status = await request(app).get("/api/v1/admin/routes/delivery-status").set("authorization", admin);
    expect(status.status).toBe(200);
    expect(status.body.data).toMatchObject({ deliveryDate: "2026-12-09", routes: [] });
    expect(getRouteDeliveryStatus).toHaveBeenCalledTimes(1);
    expect((await request(app).get("/api/v1/admin/routes/delivery-status").set("authorization", consumer)).status).toBe(403);
  });

  it("lists and returns customer details only to Admins", async () => {
    const list = await request(app).get("/api/v1/admin/customers").set("authorization", admin);
    expect(list.status).toBe(200);
    expect(list.body.data.customers).toHaveLength(1);
    expect(listAdminCustomers).toHaveBeenCalledTimes(1);

    const details = await request(app).get("/api/v1/admin/customers/507f1f77bcf86cd799439011").set("authorization", admin);
    expect(details.status).toBe(200);
    expect(details.body.data).toMatchObject({ walletBalancePaise: 0, subscriptions: [] });
    expect(getAdminCustomer).toHaveBeenCalledWith("507f1f77bcf86cd799439011");
    expect((await request(app).get("/api/v1/admin/customers").set("authorization", consumer)).status).toBe(403);
  });

  it("creates riders with validated phone numbers and Admin authorization", async () => {
    const created = await request(app).post("/api/v1/admin/riders").set("authorization", admin)
      .send({ name: "New Rider", phone: "+91 90000 00002" });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ name: "New Rider", phone: "919000000002", role: "rider", isActive: true });
    expect(createAdminRider).toHaveBeenCalledWith("New Rider", "919000000002");

    const invalid = await request(app).post("/api/v1/admin/riders").set("authorization", admin)
      .send({ name: "Rider", phone: "123" });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("VALIDATION_ERROR");
    expect((await request(app).post("/api/v1/admin/riders").set("authorization", consumer)
      .send({ name: "Rider", phone: "9000000002" })).status).toBe(403);
  });
});
