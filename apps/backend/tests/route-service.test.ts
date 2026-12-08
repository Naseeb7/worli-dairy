jest.mock("../src/domains/users/user.model", () => ({ User: { findOne: jest.fn() } }));
jest.mock("../src/domains/routes/rider-route.model", () => ({ RiderRoute: { create: jest.fn() } }));
jest.mock("../src/domains/routes/route-assignment-audit.model", () => ({ RouteAssignmentAudit: {} }));
jest.mock("../src/domains/orders/order.model", () => ({ Order: {} }));
jest.mock("../src/domains/settings/business-calendar.service", () => ({ getActiveBusinessSettings: jest.fn() }));

import { User } from "../src/domains/users/user.model";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { createRiderRoute } from "../src/domains/routes/route.service";

describe("rider route service", () => {
  afterEach(() => jest.clearAllMocks());

  it("creates a route only for an active rider", async () => {
    const rider = { _id: "507f1f77bcf86cd799439011" };
    (User.findOne as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(rider),
    });
    (RiderRoute.create as jest.Mock).mockResolvedValue({
      _id: "507f1f77bcf86cd799439021", name: "East Route", riderId: rider._id, isActive: true,
    });

    await expect(createRiderRoute(" East Route ", rider._id)).resolves.toMatchObject({
      id: "507f1f77bcf86cd799439021", name: "East Route", riderId: rider._id, isActive: true,
    });
    expect(User.findOne).toHaveBeenCalledWith({ _id: rider._id, role: "rider", isActive: true });
    expect(RiderRoute.create).toHaveBeenCalledWith({ name: "East Route", riderId: rider._id, isActive: true });
  });

  it("rejects inactive and non-rider accounts before route creation", async () => {
    (User.findOne as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnThis(),
      lean: jest.fn().mockResolvedValue(null),
    });

    await expect(createRiderRoute("East Route", "507f1f77bcf86cd799439011"))
      .rejects.toMatchObject({ statusCode: 404, code: "RIDER_NOT_FOUND" });
    expect(RiderRoute.create).not.toHaveBeenCalled();
  });
});
