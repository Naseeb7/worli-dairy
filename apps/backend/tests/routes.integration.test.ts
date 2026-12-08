import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { Order } from "../src/domains/orders/order.model";
import { OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { getTodayRiderLoadSummary, listTodayDeliveryStops } from "../src/domains/deliveries/delivery.service";
import { RiderRoute } from "../src/domains/routes/rider-route.model";
import { RiderRouteShift } from "../src/domains/routes/rider-route-shift.model";
import { RouteAssignmentAudit } from "../src/domains/routes/route-assignment-audit.model";
import {
  createRiderRoute,
  listUnassignedOrders,
  reassignOpenOrder,
  replaceRouteStops,
  startRiderRoute,
} from "../src/domains/routes/route.service";
import { getActiveBusinessSettings, ensureSettingsBaseline } from "../src/domains/settings/business-calendar.service";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "../src/domains/settings/settings.model";
import { User } from "../src/domains/users/user.model";

const runIntegration = process.env.RUN_ROUTE_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("rider routes and assignments integration", () => {
  let rider: mongoose.Types.ObjectId;
  let admin: mongoose.Types.ObjectId;
  let consumerOne: mongoose.Types.ObjectId;
  let consumerTwo: mongoose.Types.ObjectId;
  let routeId: string;
  let businessDate: string;
  let generationRunId: mongoose.Types.ObjectId;
  let loadProductId: mongoose.Types.ObjectId;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_route_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), RiderRoute.init(), RiderRouteShift.init(), RouteAssignmentAudit.init(), Order.init(), OrderGenerationRun.init(),
      Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(),
    ]);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      RouteAssignmentAudit.deleteMany({}), Order.deleteMany({}), OrderGenerationRun.deleteMany({}),
      RiderRoute.deleteMany({}), RiderRouteShift.deleteMany({}), User.deleteMany({}), BusinessCutoffEvent.deleteMany({}),
      SettingsRevision.deleteMany({}), Settings.deleteMany({}),
    ]);
    await Settings.create({ _id: "app", subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
    await ensureSettingsBaseline();
    ({ lastBusinessDate: businessDate } = await getActiveBusinessSettings());
    const [riderDoc, adminDoc, first, second] = await User.create([
      { name: "Route Rider", phone: `9${Date.now()}001`, role: "rider" },
      { name: "Route Admin", phone: `9${Date.now()}002`, role: "admin" },
      { name: "Route Consumer One", phone: `9${Date.now()}003`, role: "consumer", address: "1 Demo Road, Bengaluru", deliveryInstructions: "Call on arrival" },
      { name: "Route Consumer Two", phone: `9${Date.now()}004`, role: "consumer", address: "2 Demo Road, Bengaluru" },
    ]);
    rider = riderDoc._id;
    admin = adminDoc._id;
    consumerOne = first._id;
    consumerTwo = second._id;
    const route = await createRiderRoute("Integration Route", String(rider));
    routeId = route.id;
    const run = await OrderGenerationRun.create({
      businessDate,
      cutoffAt: new Date(),
      settingsRevision: 0,
      settingsSnapshot: { subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" },
      status: "completed",
    });
    generationRunId = run._id;
    loadProductId = new mongoose.Types.ObjectId();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  async function createOrder(userId: mongoose.Types.ObjectId, assignment?: { riderId: mongoose.Types.ObjectId; routeId: string; routeName: string; stopOrder: number }, deliveryStatus = "open") {
    return Order.create({
      userId,
      deliveryDate: businessDate,
      generationRunId,
      items: [{
        subscriptionId: new mongoose.Types.ObjectId(), productId: loadProductId,
        productName: "Milk", productQuantity: 1, productUnit: "L", subscriptionQuantity: 2,
        unitPricePaise: 100, lineTotalPaise: 200,
      }],
      totalAmountPaise: 200,
      status: "scheduled",
      deliveryStatus,
      ...(assignment ? {
        assignedRiderId: assignment.riderId,
        assignedRouteId: assignment.routeId,
        routeName: assignment.routeName,
        routeStopOrder: assignment.stopOrder,
      } : {}),
    });
  }

  it("assigns consumers in explicit stop order and writes assignment audits", async () => {
    await replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Set route order", false);
    const stops = await User.find({ assignedRouteId: routeId }).sort({ routeStopOrder: 1 }).lean();
    expect(stops.map((stop) => String(stop._id))).toEqual([String(consumerTwo), String(consumerOne)]);
    expect(stops.map((stop) => stop.routeStopOrder)).toEqual([1, 2]);
    expect(await RouteAssignmentAudit.countDocuments({ kind: "customer_assignment" })).toBe(2);
  });

  it("shows unassigned orders and permits audited reassignment only while the stop is open", async () => {
    await replaceRouteStops(routeId, [String(consumerOne)], String(admin), "Initial route assignment", false);
    const openOrder = await createOrder(consumerOne);
    const unassignedOrder = await createOrder(consumerTwo);
    expect(await listUnassignedOrders(businessDate)).toMatchObject([{ id: String(openOrder._id) }, { id: String(unassignedOrder._id) }]);

    const reassigned = await reassignOpenOrder(String(openOrder._id), routeId, undefined, String(admin), "Dispatch correction", false);
    expect(reassigned).toMatchObject({ next: { riderId: String(rider), routeId, stopOrder: 1 }, reason: "Dispatch correction" });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: openOrder._id })).toBe(1);

    const completed = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 }, "delivered");
    await expect(reassignOpenOrder(String(completed._id), null, undefined, String(admin), "Too late", false))
      .rejects.toMatchObject({ statusCode: 409 });
  });

  it("requires reasoned confirmation after a route has started", async () => {
    await replaceRouteStops(routeId, [String(consumerOne), String(consumerTwo)], String(admin), "Initial assignment", false);
    const start = await startRiderRoute(routeId, String(rider));
    expect(start).toMatchObject({ routeId, deliveryDate: businessDate });
    await expect(startRiderRoute(routeId, String(rider))).resolves.toEqual(start);
    await expect(startRiderRoute(routeId, String(consumerOne)))
      .rejects.toMatchObject({ statusCode: 403, code: "DELIVERY_NOT_ASSIGNED" });

    await expect(replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Reorder stops", false))
      .rejects.toMatchObject({ statusCode: 409, code: "ROUTE_STARTED_CONFIRMATION_REQUIRED" });
    await expect(replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Reorder stops", true))
      .resolves.toMatchObject({ updated: true });
  });

  it("returns route-ordered stops and counts each scheduled product quantity once", async () => {
    await replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Assign route order", false);
    await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 });
    await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const cancelled = await createOrder(new mongoose.Types.ObjectId(), { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 3 });
    await Order.updateOne({ _id: cancelled._id }, { $set: { status: "cancelled" } });

    const stops = await listTodayDeliveryStops(String(rider));
    expect(stops.map((stop) => stop.routeStopOrder)).toEqual([1, 2]);
    expect(stops[0].customer).toMatchObject({ address: "2 Demo Road, Bengaluru" });
    expect(await getTodayRiderLoadSummary(String(rider))).toEqual([
      expect.objectContaining({ productName: "Milk", quantity: 4, productUnit: "L" }),
    ]);
  });
});
