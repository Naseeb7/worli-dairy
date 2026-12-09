import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { Order } from "../src/domains/orders/order.model";
import { OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { Product } from "../src/domains/products/product.model";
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
import { Subscription } from "../src/domains/subscriptions/subscription.model";
import { Wallet } from "../src/domains/wallet/wallet.model";
import { seedCoreData } from "../src/seed/seed";

const runIntegration = process.env.RUN_ROUTE_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("rider routes and assignments integration", () => {
  let rider: mongoose.Types.ObjectId;
  let admin: mongoose.Types.ObjectId;
  let consumerOne: mongoose.Types.ObjectId;
  let consumerTwo: mongoose.Types.ObjectId;
  let consumerThree: mongoose.Types.ObjectId;
  let consumerFour: mongoose.Types.ObjectId;
  let routeId: string;
  let businessDate: string;
  let generationRunId: mongoose.Types.ObjectId;
  let loadProductId: mongoose.Types.ObjectId;

  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_route_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([
      User.init(), RiderRoute.init(), RiderRouteShift.init(), RouteAssignmentAudit.init(), Order.init(), OrderGenerationRun.init(),
      Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(), Product.init(), Subscription.init(), Wallet.init(),
    ]);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      RouteAssignmentAudit.deleteMany({}), Order.deleteMany({}), OrderGenerationRun.deleteMany({}),
      RiderRoute.deleteMany({}), RiderRouteShift.deleteMany({}), User.deleteMany({}), BusinessCutoffEvent.deleteMany({}),
      SettingsRevision.deleteMany({}), Settings.deleteMany({}), Product.deleteMany({}), Subscription.deleteMany({}), Wallet.deleteMany({}),
    ]);
    await Settings.create({ _id: "app", subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
    await ensureSettingsBaseline();
    ({ lastBusinessDate: businessDate } = await getActiveBusinessSettings());
    const [riderDoc, adminDoc, first, second, third, fourth] = await User.create([
      { name: "Route Rider", phone: `9${Date.now()}001`, role: "rider" },
      { name: "Route Admin", phone: `9${Date.now()}002`, role: "admin" },
      { name: "Route Consumer One", phone: `9${Date.now()}003`, role: "consumer", address: "1 Demo Road, Bengaluru", deliveryInstructions: "Call on arrival" },
      { name: "Route Consumer Two", phone: `9${Date.now()}004`, role: "consumer", address: "2 Demo Road, Bengaluru" },
      { name: "Route Consumer Three", phone: `9${Date.now()}005`, role: "consumer", address: "3 Demo Road, Bengaluru" },
      { name: "Route Consumer Four", phone: `9${Date.now()}011`, role: "consumer", address: "4 Demo Road, Bengaluru" },
    ]);
    rider = riderDoc._id;
    admin = adminDoc._id;
    consumerOne = first._id;
    consumerTwo = second._id;
    consumerThree = third._id;
    consumerFour = fourth._id;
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

  it("keeps customer stop positions compact and unique when inserting, removing, and moving between routes", async () => {
    await replaceRouteStops(routeId, [String(consumerOne), String(consumerTwo)], String(admin), "Initial ordering", false);
    const secondRider = await User.create({ name: "Second Route Rider", phone: `9${Date.now()}006`, role: "rider" });
    const secondRoute = await createRiderRoute("Integration Second Route", String(secondRider._id));

    await replaceRouteStops(routeId, [String(consumerOne), String(consumerThree), String(consumerTwo)], String(admin), "Insert middle stop", false);
    expect(await User.find({ assignedRouteId: routeId }).sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean())
      .toMatchObject([
        { _id: consumerOne, routeStopOrder: 1 },
        { _id: consumerThree, routeStopOrder: 2 },
        { _id: consumerTwo, routeStopOrder: 3 },
      ]);

    await replaceRouteStops(String(secondRoute.id), [String(consumerThree)], String(admin), "Move customer", false);
    const source = await User.find({ assignedRouteId: routeId }).sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean();
    const destination = await User.find({ assignedRouteId: secondRoute.id }).sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean();
    expect(source.map((item) => [String(item._id), item.routeStopOrder])).toEqual([[String(consumerOne), 1], [String(consumerTwo), 2]]);
    expect(destination.map((item) => [String(item._id), item.routeStopOrder])).toEqual([[String(consumerThree), 1]]);
    expect(await User.countDocuments({ assignedRouteId: routeId, routeStopOrder: 1 })).toBe(1);
    expect(await RouteAssignmentAudit.countDocuments({ kind: "customer_assignment", customerId: consumerThree })).toBe(2);
  });

  it("rejects inactive or non-rider route owners through the service", async () => {
    const inactiveRider = await User.create({ name: "Inactive Rider", phone: `9${Date.now()}007`, role: "rider", isActive: false });
    const consumer = await User.create({ name: "Not a Rider", phone: `9${Date.now()}008`, role: "consumer" });
    await expect(createRiderRoute("Inactive Rider Route", String(inactiveRider._id)))
      .rejects.toMatchObject({ statusCode: 404, code: "RIDER_NOT_FOUND" });
    await expect(createRiderRoute("Consumer Route", String(consumer._id)))
      .rejects.toMatchObject({ statusCode: 404, code: "RIDER_NOT_FOUND" });
  });

  it("keeps generated order assignment snapshots when the customer mapping is reordered", async () => {
    await replaceRouteStops(routeId, [String(consumerOne), String(consumerTwo)], String(admin), "Initial mapping", false);
    const existingOrder = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    await replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Change future mapping", false);

    expect(await Order.findById(existingOrder._id).lean()).toMatchObject({
      assignedRiderId: rider,
      assignedRouteId: new mongoose.Types.ObjectId(routeId),
      routeName: "Integration Route",
      routeStopOrder: 1,
    });
  });

  it("shows unassigned orders and permits audited reassignment only while the stop is open", async () => {
    await replaceRouteStops(routeId, [String(consumerOne)], String(admin), "Initial route assignment", false);
    const openOrder = await createOrder(consumerOne);
    const unassignedOrder = await createOrder(consumerTwo);
    expect(await listUnassignedOrders(businessDate)).toMatchObject([{ id: String(openOrder._id) }, { id: String(unassignedOrder._id) }]);

    const reassigned = await reassignOpenOrder(String(openOrder._id), routeId, undefined, String(admin), "Dispatch correction", false);
    expect(reassigned).toMatchObject({ next: { riderId: String(rider), routeId, stopOrder: 1 }, reason: "Dispatch correction" });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: openOrder._id })).toBe(1);

    const completed = await createOrder(consumerThree, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 }, "delivered");
    await expect(reassignOpenOrder(String(completed._id), null, undefined, String(admin), "Too late", false))
      .rejects.toMatchObject({ statusCode: 409 });
    const cancelled = await createOrder(consumerFour);
    await Order.updateOne({ _id: cancelled._id }, { $set: { status: "cancelled" } });
    await expect(reassignOpenOrder(String(cancelled._id), routeId, undefined, String(admin), "Cancelled stop", false))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_NOT_REASSIGNABLE" });
  });

  it("inserts a reassigned open order at the requested position and audits the exact previous and next assignment", async () => {
    const first = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const second = await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 });
    const incoming = await createOrder(consumerThree);

    const result = await reassignOpenOrder(String(incoming._id), routeId, 2, String(admin), "Insert delivery stop", false);
    expect(result).toMatchObject({
      previous: { customerId: String(consumerThree) },
      next: { customerId: String(consumerThree), riderId: String(rider), routeId, stopOrder: 2 },
      reason: "Insert delivery stop",
    });
    expect(await Order.find({ assignedRouteId: routeId, deliveryDate: businessDate, status: "scheduled" })
      .sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean()).toMatchObject([
      { _id: first._id, routeStopOrder: 1 },
      { _id: incoming._id, routeStopOrder: 2 },
      { _id: second._id, routeStopOrder: 3 },
    ]);
    const audit = await RouteAssignmentAudit.findOne({ kind: "order_reassignment", orderId: incoming._id }).lean();
    expect(audit).toMatchObject({
      previous: {},
      next: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 2 },
      reason: "Insert delivery stop",
      adminId: admin,
    });
    expect(await RouteAssignmentAudit.findOne({ kind: "order_reassignment", orderId: second._id, reason: "Insert delivery stop" }).lean()).toMatchObject({
      customerId: consumerTwo,
      previous: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 2 },
      next: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 3 },
      adminId: admin,
      reason: "Insert delivery stop",
    });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: { $in: [incoming._id, second._id] } })).toBe(2);
  });

  it("reorders and removes open order stops while keeping positions unique and deterministically sorted", async () => {
    const first = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const second = await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 });
    const third = await createOrder(consumerThree, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 3 });

    await reassignOpenOrder(String(third._id), routeId, 1, String(admin), "Move to first stop", false);
    expect(await Order.find({ assignedRouteId: routeId, deliveryDate: businessDate, status: "scheduled" })
      .sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean()).toMatchObject([
      { _id: third._id, routeStopOrder: 1 },
      { _id: first._id, routeStopOrder: 2 },
      { _id: second._id, routeStopOrder: 3 },
    ]);

    await reassignOpenOrder(String(first._id), null, undefined, String(admin), "Remove from route", false);
    const remaining = await Order.find({ assignedRouteId: routeId, deliveryDate: businessDate, status: "scheduled" })
      .sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean();
    expect(remaining.map((item) => [String(item._id), item.routeStopOrder])).toEqual([
      [String(third._id), 1], [String(second._id), 2],
    ]);
    expect(new Set(remaining.map((item) => item.routeStopOrder)).size).toBe(remaining.length);
    expect(await Order.findById(first._id).lean()).toMatchObject({ deliveryStatus: "open" });
    expect(await RouteAssignmentAudit.findOne({ kind: "order_reassignment", orderId: first._id, reason: "Remove from route" }).lean()).toMatchObject({
      previous: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 2 },
      next: {},
      reason: "Remove from route",
    });
    expect(await RouteAssignmentAudit.findOne({ kind: "order_reassignment", orderId: second._id, reason: "Remove from route" }).lean()).toMatchObject({
      customerId: consumerTwo,
      previous: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 3 },
      next: { riderId: rider, routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 2 },
      reason: "Remove from route",
    });
  });

  it("compacts source and destination order routes after a cross-route move and audits every shifted stop", async () => {
    const destinationRider = await User.create({ name: "Cross Route Rider", phone: `9${Date.now()}012`, role: "rider" });
    const destination = await createRiderRoute("Cross Route Destination", String(destinationRider._id));
    const sourceNeighbor = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 });
    const moving = await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const destinationFirst = await createOrder(consumerThree, { riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 1 });
    const destinationSecond = await createOrder(consumerFour, { riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 2 });

    const result = await reassignOpenOrder(String(moving._id), destination.id, 2, String(admin), "Transfer delivery", false);

    expect(result).toMatchObject({
      previous: { riderId: String(rider), routeId, stopOrder: 1 },
      next: { riderId: String(destinationRider._id), routeId: destination.id, stopOrder: 2 },
    });
    expect(await Order.find({ assignedRouteId: routeId, deliveryDate: businessDate, status: "scheduled" })
      .sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean()).toMatchObject([
      { _id: sourceNeighbor._id, routeStopOrder: 1 },
    ]);
    expect(await Order.find({ assignedRouteId: destination.id, deliveryDate: businessDate, status: "scheduled" })
      .sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean()).toMatchObject([
      { _id: destinationFirst._id, routeStopOrder: 1 },
      { _id: moving._id, routeStopOrder: 2 },
      { _id: destinationSecond._id, routeStopOrder: 3 },
    ]);
    expect(await RouteAssignmentAudit.findOne({ orderId: sourceNeighbor._id }).lean()).toMatchObject({
      previous: { routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 2 },
      next: { routeId: new mongoose.Types.ObjectId(routeId), stopOrder: 1 },
      reason: "Transfer delivery",
    });
    expect(await RouteAssignmentAudit.findOne({ orderId: destinationSecond._id }).lean()).toMatchObject({
      previous: { routeId: new mongoose.Types.ObjectId(destination.id), stopOrder: 2 },
      next: { routeId: new mongoose.Types.ObjectId(destination.id), stopOrder: 3 },
      reason: "Transfer delivery",
    });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: { $in: [moving._id, sourceNeighbor._id, destinationSecond._id] } })).toBe(3);
  });

  it("rejects compaction that would move a closed stop and leaves routes and audits unchanged", async () => {
    const destinationRider = await User.create({ name: "Closed Stop Rider", phone: `9${Date.now()}013`, role: "rider" });
    const destination = await createRiderRoute("Closed Stop Destination", String(destinationRider._id));
    const moving = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const closedSource = await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 }, "delivered");
    const existingDestination = await createOrder(consumerThree, {
      riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 1,
    });
    const openDestination = await createOrder(consumerFour, {
      riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 2,
    }, "not_delivered");
    const beforeAudits = await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment" });

    await expect(reassignOpenOrder(String(moving._id), destination.id, 1, String(admin), "Must roll back", true))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_NOT_REASSIGNABLE" });

    expect(await Order.findById(moving._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(routeId), routeStopOrder: 1 });
    expect(await Order.findById(closedSource._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(routeId), routeStopOrder: 2, deliveryStatus: "delivered" });
    expect(await Order.findById(existingDestination._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(destination.id), routeStopOrder: 1 });
    expect(await Order.findById(openDestination._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(destination.id), routeStopOrder: 2, deliveryStatus: "not_delivered" });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment" })).toBe(beforeAudits);
  });

  it("does not move a closed stop when removing a later open stop", async () => {
    const closedFirst = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 }, "delivered");
    const openSecond = await createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 2 });

    await expect(reassignOpenOrder(String(openSecond._id), null, undefined, String(admin), "Remove final stop", true))
      .resolves.toMatchObject({ previous: { stopOrder: 2 }, next: {} });
    expect(await Order.findById(closedFirst._id).lean()).toMatchObject({ routeStopOrder: 1, deliveryStatus: "delivered" });
  });

  it("rejects destination insertion before a closed stop without changing any route or audit", async () => {
    const destinationRider = await User.create({ name: "Destination Closed Rider", phone: `9${Date.now()}014`, role: "rider" });
    const destination = await createRiderRoute("Destination Closed Route", String(destinationRider._id));
    const incoming = await createOrder(consumerOne);
    const closed = await createOrder(consumerTwo, {
      riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 1,
    }, "delivered");
    const openAfter = await createOrder(consumerThree, {
      riderId: destinationRider._id, routeId: destination.id, routeName: destination.name, stopOrder: 2,
    });
    const beforeAudits = await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment" });

    await expect(reassignOpenOrder(String(incoming._id), destination.id, 1, String(admin), "Would move completed stop", true))
      .rejects.toMatchObject({ statusCode: 409, code: "ORDER_NOT_REASSIGNABLE" });
    expect(await Order.findById(incoming._id).lean()).toMatchObject({ deliveryStatus: "open" });
    expect(await Order.findById(closed._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(destination.id), routeStopOrder: 1, deliveryStatus: "delivered" });
    expect(await Order.findById(openAfter._id).lean()).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(destination.id), routeStopOrder: 2 });
    expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment" })).toBe(beforeAudits);
  });

  it("rejects duplicate stop positions at the database index", async () => {
    await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    await expect(createOrder(consumerTwo, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 }))
      .rejects.toMatchObject({ code: 11000 });
  });

  it("runs the real seed idempotently without overwriting existing subscription or wallet data", async () => {
    const consumer = await User.create({
      name: "Preserved Demo Consumer", phone: "9000000001", role: "consumer", address: "Existing Bengaluru address",
      deliveryInstructions: "Existing instructions",
    });
    const product = await Product.create({ name: "Whole Milk", description: "Existing product description", pricePaise: 9999, quantity: 1, unit: "L", isActive: false });
    const subscription = await Subscription.create({ userId: consumer._id, productId: product._id, quantity: 2, frequency: "daily", startDate: "2026-01-01" });
    const wallet = await Wallet.create({ userId: consumer._id, balancePaise: 12345 });

    await seedCoreData();
    await seedCoreData();

    expect(await User.countDocuments({ phone: /^900000\d{4}$/ })).toBe(21);
    expect(await User.countDocuments({ role: "rider", phone: /^911000000[12]$/ })).toBe(2);
    expect(await User.countDocuments({ role: "admin", phone: "9220000001" })).toBe(1);
    expect(await Product.countDocuments()).toBe(6);
    expect(await RiderRoute.countDocuments({ name: { $in: ["Bengaluru North Route", "Bengaluru South Route"] } })).toBe(2);
    expect(await Subscription.findById(subscription._id).lean()).toMatchObject({
      userId: consumer._id, productId: product._id, quantity: 2, frequency: "daily", startDate: "2026-01-01",
    });
    expect(await Wallet.findById(wallet._id).lean()).toMatchObject({ userId: consumer._id, balancePaise: 12345 });
    expect(await Product.findById(product._id).lean()).toMatchObject({
      description: "Existing product description", pricePaise: 9999, isActive: false,
    });
    expect(await User.findById(consumer._id).lean()).toMatchObject({
      name: "Preserved Demo Consumer", address: "Existing Bengaluru address", deliveryInstructions: "Existing instructions",
    });
  }, 300_000);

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

  it("serializes route start and stop replacement so the resulting route state is wholly before or after start", async () => {
    await replaceRouteStops(routeId, [String(consumerOne), String(consumerTwo)], String(admin), "Initial assignment", false);
    const [startResult, changeResult] = await Promise.allSettled([
      startRiderRoute(routeId, String(rider)),
      replaceRouteStops(routeId, [String(consumerTwo), String(consumerOne)], String(admin), "Concurrent reorder", false),
    ]);
    expect(startResult.status).toBe("fulfilled");
    const shift = await RiderRouteShift.findOne({ routeId, deliveryDate: businessDate }).lean();
    expect(shift).not.toBeNull();
    const stops = await User.find({ assignedRouteId: routeId }).sort({ routeStopOrder: 1 }).select("_id routeStopOrder").lean();
    if (changeResult.status === "fulfilled") {
      expect(stops.map((item) => [String(item._id), item.routeStopOrder])).toEqual([[String(consumerTwo), 1], [String(consumerOne), 2]]);
    } else {
      expect(changeResult.reason).toMatchObject({ statusCode: 409, code: "ROUTE_STARTED_CONFIRMATION_REQUIRED" });
      expect(stops.map((item) => [String(item._id), item.routeStopOrder])).toEqual([[String(consumerOne), 1], [String(consumerTwo), 2]]);
    }
  });

  it("requires both confirmation and a reason before reassigning an open order after route start", async () => {
    const secondRider = await User.create({ name: "Review Route Rider", phone: `9${Date.now()}009`, role: "rider" });
    const destination = await createRiderRoute("Review Destination Route", String(secondRider._id));
    const order = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    await startRiderRoute(routeId, String(rider));

    await expect(reassignOpenOrder(String(order._id), destination.id, 1, String(admin), "Moved after start", false))
      .rejects.toMatchObject({ statusCode: 409, code: "ROUTE_STARTED_CONFIRMATION_REQUIRED" });
    await expect(reassignOpenOrder(String(order._id), destination.id, 1, String(admin), "   ", true))
      .rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(reassignOpenOrder(String(order._id), destination.id, 1, String(admin), "Dispatch approved", true))
      .resolves.toMatchObject({ next: { routeId: destination.id, riderId: String(secondRider._id), stopOrder: 1 } });
  });

  it("serializes route start and open-order reassignment in their database transactions", async () => {
    const secondRider = await User.create({ name: "Concurrent Route Rider", phone: `9${Date.now()}010`, role: "rider" });
    const destination = await createRiderRoute("Concurrent Destination Route", String(secondRider._id));
    const order = await createOrder(consumerOne, { riderId: rider, routeId, routeName: "Integration Route", stopOrder: 1 });
    const [startResult, reassignmentResult] = await Promise.allSettled([
      startRiderRoute(routeId, String(rider)),
      reassignOpenOrder(String(order._id), destination.id, 1, String(admin), "Concurrent reassignment", false),
    ]);

    expect(startResult.status).toBe("fulfilled");
    expect(await RiderRouteShift.exists({ routeId, deliveryDate: businessDate })).toBeTruthy();
    const savedOrder = await Order.findById(order._id).lean();
    if (reassignmentResult.status === "fulfilled") {
      expect(savedOrder).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(destination.id), routeStopOrder: 1 });
      expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: order._id })).toBe(1);
    } else {
      expect(reassignmentResult.reason).toMatchObject({ statusCode: 409, code: "ROUTE_STARTED_CONFIRMATION_REQUIRED" });
      expect(savedOrder).toMatchObject({ assignedRouteId: new mongoose.Types.ObjectId(routeId), routeStopOrder: 1 });
      expect(await RouteAssignmentAudit.countDocuments({ kind: "order_reassignment", orderId: order._id })).toBe(0);
    }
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
