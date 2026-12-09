import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";
import { env } from "../src/config/env";
import { User } from "../src/domains/users/user.model";
import { createOffer, getCustomerOfferUsage, getOffer, getOfferUsageReport, listEligibleConsumerOffers, listOffers, updateOffer } from "../src/domains/offers/offer.service";

jest.mock("../src/domains/users/user.model", () => ({ User: { findById: jest.fn() } }));
jest.mock("../src/domains/offers/offer.service", () => ({
  createOffer: jest.fn(),
  getCustomerOfferUsage: jest.fn(),
  getOffer: jest.fn(),
  getOfferUsageReport: jest.fn(),
  listOffers: jest.fn(),
  listEligibleConsumerOffers: jest.fn(),
  updateOffer: jest.fn(),
  offerInput: jest.requireActual("../src/domains/offers/offer.service").offerInput,
  offerListQuery: jest.requireActual("../src/domains/offers/offer.service").offerListQuery,
  offerPatch: jest.requireActual("../src/domains/offers/offer.service").offerPatch,
  offerIdSchema: jest.requireActual("../src/domains/offers/offer.service").offerIdSchema,
  offerUserParamsSchema: jest.requireActual("../src/domains/offers/offer.service").offerUserParamsSchema,
}));

const app = createApp();
const tokenFor = (id: string) => `Bearer ${jwt.sign({ sub: id }, env.JWT_SECRET)}`;
const userQuery = (user: object | null) => ({ select: jest.fn().mockReturnThis(), lean: jest.fn().mockResolvedValue(user) });
const objectId = "507f1f77bcf86cd799439011";
const offerInput = {
  name: "Test discount",
  type: "order_discount",
  status: "scheduled",
  valueType: "percentage",
  value: 10,
  eligibilityAudience: "all_customers",
  startsAt: "2026-01-01T00:00:00.000Z",
  endsAt: "2027-01-01T00:00:00.000Z",
  perCustomerUsageLimit: 2,
};

beforeEach(() => jest.clearAllMocks());

describe("Admin Offer API", () => {
  it("requires Admin authorization for offer management and reports", async () => {
    const anonymous = await request(app).get("/api/v1/admin/offers");
    expect(anonymous.status).toBe(401);
    expect(anonymous.body.error.code).toBe("UNAUTHENTICATED");

    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "consumer-1", name: "Consumer", phone: "9000000001", role: "consumer", isActive: true,
    }));
    const forbidden = await request(app).get("/api/v1/admin/offers").set("Authorization", tokenFor("consumer-1"));
    expect(forbidden.status).toBe(403);
    expect(forbidden.body.error.code).toBe("FORBIDDEN");
    expect(listOffers).not.toHaveBeenCalled();
  });

  it("validates create and patch data before calling the service", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "admin-1", name: "Admin", phone: "9220000001", role: "admin", isActive: true,
    }));
    const invalidCreate = await request(app).post("/api/v1/admin/offers")
      .set("Authorization", tokenFor("admin-1"))
      .send({ ...offerInput, value: 101 });
    expect(invalidCreate.status).toBe(400);
    expect(invalidCreate.body.error.code).toBe("VALIDATION_ERROR");
    expect(createOffer).not.toHaveBeenCalled();

    for (const field of ["createdBy", "updatedBy", "redemptionSequence"]) {
      const requestWithInternalField = await request(app).post("/api/v1/admin/offers")
        .set("Authorization", tokenFor("admin-1"))
        .send({ ...offerInput, [field]: "507f1f77bcf86cd799439011" });
      expect(requestWithInternalField.status).toBe(400);
      expect(requestWithInternalField.body.error.code).toBe("VALIDATION_ERROR");
      expect(createOffer).not.toHaveBeenCalled();
    }

    const emptyPatch = await request(app).patch(`/api/v1/admin/offers/${objectId}`)
      .set("Authorization", tokenFor("admin-1"))
      .send({});
    expect(emptyPatch.status).toBe(400);
    expect(updateOffer).not.toHaveBeenCalled();

    for (const field of ["createdBy", "updatedBy", "redemptionSequence"]) {
      const patchWithInternalField = await request(app).patch(`/api/v1/admin/offers/${objectId}`)
        .set("Authorization", tokenFor("admin-1"))
        .send({ [field]: "507f1f77bcf86cd799439011" });
      expect(patchWithInternalField.status).toBe(400);
      expect(patchWithInternalField.body.error.code).toBe("VALIDATION_ERROR");
      expect(updateOffer).not.toHaveBeenCalled();
    }
  });

  it("creates and edits offers through the standard response envelope", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "admin-1", name: "Admin", phone: "9220000001", role: "admin", isActive: true,
    }));
    (createOffer as jest.Mock).mockResolvedValue({ id: objectId, ...offerInput, currentlyAvailable: false });
    (updateOffer as jest.Mock).mockResolvedValue({ id: objectId, ...offerInput, status: "disabled", currentlyAvailable: false });

    const created = await request(app).post("/api/v1/admin/offers")
      .set("Authorization", tokenFor("admin-1"))
      .send(offerInput);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ success: true, data: { id: objectId, status: "scheduled" } });

    const disabled = await request(app).patch(`/api/v1/admin/offers/${objectId}`)
      .set("Authorization", tokenFor("admin-1"))
      .send({ status: "disabled" });
    expect(disabled.status).toBe(200);
    expect(disabled.body).toMatchObject({ success: true, data: { id: objectId, status: "disabled" } });
  });

  it("serves list, detail, and per-customer usage reports", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "admin-1", name: "Admin", phone: "9220000001", role: "admin", isActive: true,
    }));
    (listOffers as jest.Mock).mockResolvedValue([{ id: objectId }]);
    (getOffer as jest.Mock).mockResolvedValue({ id: objectId, status: "scheduled", currentlyAvailable: true });
    (getOfferUsageReport as jest.Mock).mockResolvedValue({ offerId: objectId, redemptionCount: 2, totalDiscountPaise: 500 });
    (getCustomerOfferUsage as jest.Mock).mockResolvedValue({ offerId: objectId, userId: objectId, redemptionCount: 1, totalDiscountPaise: 250 });
    const auth = { Authorization: tokenFor("admin-1") };

    const list = await request(app).get("/api/v1/admin/offers?status=scheduled").set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data.offers).toHaveLength(1);
    expect(listOffers).toHaveBeenCalledWith({ status: "scheduled" });

    const detail = await request(app).get(`/api/v1/admin/offers/${objectId}`).set(auth);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({ status: "scheduled", currentlyAvailable: true });

    const report = await request(app).get(`/api/v1/admin/offers/${objectId}/usage`).set(auth);
    expect(report.status).toBe(200);
    expect(report.body.data).toMatchObject({ redemptionCount: 2, totalDiscountPaise: 500 });

    const customerReport = await request(app).get(`/api/v1/admin/offers/${objectId}/usage/${objectId}`).set(auth);
    expect(customerReport.status).toBe(200);
    expect(customerReport.body.data).toMatchObject({ userId: objectId, redemptionCount: 1, totalDiscountPaise: 250 });
  });
});

describe("consumer offer visibility API", () => {
  it("returns server-calculated savings to Consumers and denies other roles", async () => {
    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "consumer-1", name: "Consumer", phone: "9000000001", role: "consumer", isActive: true,
    }));
    (listEligibleConsumerOffers as jest.Mock).mockResolvedValue([{
      id: objectId, type: "order_discount", estimatedSavingsPaise: 100, selectedForTransaction: true,
    }]);
    const response = await request(app).get("/api/v1/offers/eligible?transactionType=recharge&transactionAmountPaise=1000")
      .set("Authorization", tokenFor("consumer-1"));
    expect(response.status).toBe(200);
    expect(response.body.data.offers).toEqual([expect.objectContaining({ estimatedSavingsPaise: 100, selectedForTransaction: true })]);
    expect(listEligibleConsumerOffers).toHaveBeenCalledWith("consumer-1", "recharge", 1000);

    const invalid = await request(app).get("/api/v1/offers/eligible?transactionType=recharge&transactionAmountPaise=-1")
      .set("Authorization", tokenFor("consumer-1"));
    expect(invalid.status).toBe(400);

    (User.findById as jest.Mock).mockReturnValue(userQuery({
      _id: "rider-1", name: "Rider", phone: "9000000002", role: "rider", isActive: true,
    }));
    const forbidden = await request(app).get("/api/v1/offers/eligible?transactionType=recharge&transactionAmountPaise=1000")
      .set("Authorization", tokenFor("rider-1"));
    expect(forbidden.status).toBe(403);
  });
});
