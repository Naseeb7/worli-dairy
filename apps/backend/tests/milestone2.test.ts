import request from "supertest";
import { createApp } from "../src/app";
import { User } from "../src/domains/users/user.model";
import { Product } from "../src/domains/products/product.model";
import { Settings } from "../src/domains/settings/settings.model";
import { patchSettings } from "../src/domains/settings/settings.service";
import { env } from "../src/config/env";
import jwt from "jsonwebtoken";

jest.mock("../src/domains/users/user.model", () => ({ User: { findOne: jest.fn(), findById: jest.fn(), find: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../src/domains/products/product.model", () => ({ Product: { find: jest.fn(), findOne: jest.fn(), findByIdAndUpdate: jest.fn(), create: jest.fn(), updateOne: jest.fn() } }));
jest.mock("../src/domains/settings/settings.model", () => ({ Settings: { findById: jest.fn(), findByIdAndUpdate: jest.fn(), updateOne: jest.fn(), create: jest.fn() } }));
jest.mock("../src/domains/settings/settings.service", () => ({ getSettings: jest.fn(), patchSettings: jest.fn() }));
const app = createApp();
const asAdmin = () => `Bearer ${jwt.sign({ sub: "admin1" }, env.JWT_SECRET)}`;
const asConsumer = () => `Bearer ${jwt.sign({ sub: "consumer1" }, env.JWT_SECRET)}`;
const query = (value: unknown) => ({ lean: jest.fn().mockResolvedValue(value), select: jest.fn().mockReturnThis(), sort: jest.fn().mockReturnThis() });

beforeEach(() => jest.clearAllMocks());

describe("Milestone 2 identity and core", () => {
  it("issues a token for a seeded user with the fixed OTP", async () => {
    (User.findOne as jest.Mock).mockResolvedValue({ id: "abc", _id: "abc" });
    const response = await request(app).post("/api/v1/auth/verify-otp").send({ phone: "+1 (900) 000-0001", otp: "123456" });
    expect(response.status).toBe(200);
    expect(response.body.success).toBe(true);
    expect(jwt.verify(response.body.data.token, env.JWT_SECRET)).toMatchObject({ sub: "abc" });
    expect(User.findOne).toHaveBeenCalledWith({ phone: "19000000001", isActive: true });
  });

  it("rejects invalid OTP with a structured 401", async () => {
    const response = await request(app).post("/api/v1/auth/verify-otp").send({ phone: "9000000001", otp: "000000" });
    expect(response.status).toBe(401);
    expect(response.body).toEqual({ success: false, error: { code: "INVALID_OTP", message: "The OTP is invalid" } });
  });

  it("loads current role from MongoDB and rejects insufficient roles", async () => {
    (User.findById as jest.Mock).mockImplementation((id: string) => query({ _id: id, name: "Demo", phone: "9000000001", role: id === "admin1" ? "admin" : "consumer", isActive: true }));
    (Product.find as jest.Mock).mockReturnValue(query([]));
    const response = await request(app).post("/api/v1/products").set("Authorization", asConsumer()).send({ name: "x", pricePaise: 10, quantity: 1, unit: "L" });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("FORBIDDEN");
  });

  it("requires authentication on protected user listing", async () => {
    const response = await request(app).get("/api/v1/users");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("lists active products publicly and creates products only as admin", async () => {
    (Product.find as jest.Mock).mockReturnValue(query([{ name: "Milk", pricePaise: 5000 }]));
    const listing = await request(app).get("/api/v1/products");
    expect(listing.status).toBe(200);
    expect(listing.body).toEqual({ success: true, data: [{ name: "Milk", pricePaise: 5000 }] });
    (User.findById as jest.Mock).mockImplementation((id: string) => query({ _id: id, name: "Admin", phone: "9220000001", role: id === "admin1" ? "admin" : "consumer", isActive: true }));
    (Product.create as jest.Mock).mockResolvedValue({ name: "Milk", pricePaise: 5000 });
    const created = await request(app).post("/api/v1/products").set("Authorization", asAdmin()).send({ name: "Milk", pricePaise: 5000, quantity: 1, unit: "L" });
    expect(created.status).toBe(201);
    expect(created.body.success).toBe(true);
  });

  it("keeps inactive products Admin-only while public listing remains active-only", async () => {
    const active = { _id: "product-active", name: "Milk", isActive: true };
    const inactive = { _id: "product-inactive", name: "Cream", isActive: false };
    (Product.find as jest.Mock)
      .mockReturnValueOnce(query([active]))
      .mockReturnValueOnce(query([active, inactive]))
      .mockReturnValueOnce(query([active]))
      .mockReturnValueOnce(query([{ ...active, isActive: true }, { ...inactive, isActive: true }]));
    (User.findById as jest.Mock).mockImplementation((id: string) => query({
      _id: id, name: "Account", phone: "9220000001", role: id === "admin1" ? "admin" : "consumer", isActive: true,
    }));

    const publicListing = await request(app).get("/api/v1/products");
    expect(publicListing.status).toBe(200);
    expect(publicListing.body.data).toEqual([active]);
    expect(Product.find).toHaveBeenLastCalledWith({ isActive: true });

    const unauthenticated = await request(app).get("/api/v1/admin/products");
    expect(unauthenticated.status).toBe(401);
    const forbidden = await request(app).get("/api/v1/admin/products").set("Authorization", asConsumer());
    expect(forbidden.status).toBe(403);
    const adminListing = await request(app).get("/api/v1/admin/products").set("Authorization", asAdmin());
    expect(adminListing.status).toBe(200);
    expect(adminListing.body.data).toEqual([active, inactive]);
    expect(Product.find).toHaveBeenLastCalledWith({});
  });

  it("reactivates the same product by ID and maps duplicate names to PRODUCT_EXISTS", async () => {
    const inactive = { _id: "507f1f77bcf86cd799439011", name: "Cream", isActive: false };
    const active = { ...inactive, isActive: true };
    (User.findById as jest.Mock).mockImplementation((id: string) => query({
      _id: id, name: "Admin", phone: "9220000001", role: "admin", isActive: true,
    }));
    (Product.findByIdAndUpdate as jest.Mock)
      .mockResolvedValueOnce(inactive)
      .mockResolvedValueOnce(active);

    const deactivated = await request(app).patch(`/api/v1/products/${inactive._id}`)
      .set("Authorization", asAdmin()).send({ isActive: false });
    const reactivated = await request(app).patch(`/api/v1/products/${inactive._id}`)
      .set("Authorization", asAdmin()).send({ isActive: true });
    expect(deactivated.body.data).toMatchObject({ _id: inactive._id, isActive: false });
    expect(reactivated.body.data).toMatchObject({ _id: inactive._id, isActive: true });
    expect(Product.findByIdAndUpdate).toHaveBeenNthCalledWith(2, inactive._id, { $set: { description: "", isActive: true } }, { new: true, runValidators: true });

    const consumerCatalogue = await request(app).get("/api/v1/products");
    expect(consumerCatalogue.status).toBe(200);
    expect(consumerCatalogue.body.data).toEqual([{ _id: "product-active", name: "Milk", isActive: true }]);
    const reactivatedAdminCatalogue = await request(app).get("/api/v1/admin/products").set("Authorization", asAdmin());
    expect(reactivatedAdminCatalogue.status).toBe(200);
    expect(reactivatedAdminCatalogue.body.data).toEqual([
      { _id: "product-active", name: "Milk", isActive: true },
      { _id: "product-inactive", name: "Cream", isActive: true },
    ]);

    (Product.create as jest.Mock).mockRejectedValueOnce({ code: 11000 });
    const duplicate = await request(app).post("/api/v1/products")
      .set("Authorization", asAdmin())
      .send({ name: "Cream", pricePaise: 5000, quantity: 1, unit: "L" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toEqual({ code: "PRODUCT_EXISTS", message: "A product with this name already exists" });
  });

  it("validates settings patches and restricts them to admins", async () => {
    (User.findById as jest.Mock).mockImplementation((id: string) => query({ _id: id, name: "Admin", phone: "9220000001", role: id === "admin1" ? "admin" : "consumer", isActive: true }));
    (patchSettings as jest.Mock).mockResolvedValue({ subscriptionCutoff: "19:30", riderLockout: "07:00", timezone: "Asia/Kolkata", pendingRevision: { effectiveAt: "2026-01-01T14:30:00Z" } });
    const response = await request(app).patch("/api/v1/settings").set("Authorization", asAdmin()).send({ subscriptionCutoff: "19:30" });
    expect(response.status).toBe(200);
    expect(patchSettings).toHaveBeenCalledWith({ subscriptionCutoff: "19:30" });
    expect(response.body.data.pendingRevision.effectiveAt).toBe("2026-01-01T14:30:00Z");
    const denied = await request(app).get("/api/v1/settings").set("Authorization", asConsumer());
    expect(denied.status).toBe(403);
  });
});


