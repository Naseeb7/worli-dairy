import { Order } from "../src/domains/orders/order.model";
import { getActiveBusinessSettings } from "../src/domains/settings/business-calendar.service";
import { User } from "../src/domains/users/user.model";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { getRouteDeliveryStatus } from "../src/domains/routes/route-status.service";

jest.mock("../src/domains/settings/business-calendar.service", () => ({ getActiveBusinessSettings: jest.fn() }));
jest.mock("../src/domains/orders/order.model", () => ({ Order: { aggregate: jest.fn() } }));
jest.mock("../src/domains/users/user.model", () => ({ User: { find: jest.fn() } }));
jest.mock("../src/domains/routes/rider-route.model", () => ({ RiderRoute: { find: jest.fn() } }));

describe("Admin route delivery status", () => {
  beforeEach(() => jest.clearAllMocks());

  it("counts delivered, open/review pending, and not-delivered orders for every route on the business date", async () => {
    const routes = [
      { _id: "route-1", name: "North", riderId: "rider-1" },
      { _id: "route-2", name: "South", riderId: "rider-2" },
    ];
    (getActiveBusinessSettings as jest.Mock).mockResolvedValue({ lastBusinessDate: "2026-12-09" });
    (RiderRoute.find as jest.Mock).mockReturnValue({ sort: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(routes) }) });
    (Order.aggregate as jest.Mock).mockResolvedValue([{ _id: "route-1", delivered: 2, pending: 3, notDelivered: 1 }]);
    (User.find as jest.Mock).mockReturnValue({ select: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([
      { _id: "rider-1", name: "Rider One" }, { _id: "rider-2", name: "Rider Two" },
    ]) }) });
    const now = new Date("2026-12-09T01:00:00.000Z");

    await expect(getRouteDeliveryStatus(now)).resolves.toEqual({
      deliveryDate: "2026-12-09",
      updatedAt: now.toISOString(),
      routes: [
        { routeId: "route-1", routeName: "North", riderId: "rider-1", riderName: "Rider One", delivered: 2, pending: 3, notDelivered: 1 },
        { routeId: "route-2", routeName: "South", riderId: "rider-2", riderName: "Rider Two", delivered: 0, pending: 0, notDelivered: 0 },
      ],
    });
    expect(Order.aggregate).toHaveBeenCalledWith(expect.arrayContaining([
      { $match: { deliveryDate: "2026-12-09", status: "scheduled", assignedRouteId: { $exists: true } } },
      expect.objectContaining({ $group: expect.objectContaining({
        delivered: expect.any(Object), pending: expect.any(Object), notDelivered: expect.any(Object),
      }) }),
    ]));
  });
});
