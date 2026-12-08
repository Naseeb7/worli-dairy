import mongoose from "mongoose";
import {
  API_ERROR_CODES,
  type OrderReassignmentContract,
  type RiderRouteContract,
  type RiderRouteCreatedContract,
  type RouteAssignmentAuditContract,
  type RouteStopsUpdatedContract,
  type RiderRouteStartContract,
  type UnassignedOrderContract,
} from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { Order } from "../orders/order.model";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { User } from "../users/user.model";
import { RiderRoute } from "./rider-route.model";
import { RiderRouteShift } from "./rider-route-shift.model";
import { RouteAssignmentAudit } from "./route-assignment-audit.model";

type Assignment = { riderId?: unknown; routeId?: unknown; stopOrder?: number };

function assignmentDto(value: Assignment) {
  return {
    ...(value.riderId ? { riderId: String(value.riderId) } : {}),
    ...(value.routeId ? { routeId: String(value.routeId) } : {}),
    ...(value.stopOrder !== undefined ? { stopOrder: value.stopOrder } : {}),
  };
}

function auditDto(audit: any): RouteAssignmentAuditContract {
  return {
    id: String(audit._id),
    kind: audit.kind,
    customerId: String(audit.customerId),
    ...(audit.orderId ? { orderId: String(audit.orderId) } : {}),
    previous: assignmentDto(audit.previous),
    next: assignmentDto(audit.next),
    adminId: String(audit.adminId),
    reason: audit.reason,
    occurredAt: audit.occurredAt.toISOString(),
  };
}

function assignmentOf(user: any): Assignment {
  return {
    riderId: user.assignedRiderId,
    routeId: user.assignedRouteId,
    stopOrder: user.routeStopOrder,
  };
}

function normalizeReason(reason: string): string {
  const normalized = reason.trim();
  if (!normalized || normalized.length > MAX_AUDIT_REASON_LENGTH) {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "A valid assignment reason is required");
  }
  return normalized;
}

async function requireActiveRider(riderId: string, session?: mongoose.ClientSession) {
  if (!mongoose.isValidObjectId(riderId)) {
    throw new AppError(404, API_ERROR_CODES.RIDER_NOT_FOUND, "Active rider not found");
  }
  let query = User.findOne({ _id: riderId, role: "rider", isActive: true }).select("_id");
  if (session) query = query.session(session);
  const rider = await query.lean();
  if (!rider) throw new AppError(404, API_ERROR_CODES.RIDER_NOT_FOUND, "Active rider not found");
  return rider;
}

async function requireRoute(routeId: string, session?: mongoose.ClientSession) {
  if (!mongoose.isValidObjectId(routeId)) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Route not found");
  let query = RiderRoute.findOne({ _id: routeId, isActive: true });
  if (session) query = query.session(session);
  const route = await query.lean();
  if (!route) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Active route not found");
  return route;
}

async function routeStarted(routeId: unknown, deliveryDate: string, session?: mongoose.ClientSession): Promise<boolean> {
  if (!routeId) return false;
  let shiftQuery = RiderRouteShift.exists({ routeId, deliveryDate });
  if (session) shiftQuery = shiftQuery.session(session) as typeof shiftQuery;
  if (await shiftQuery) return true;
  let query = Order.exists({
    assignedRouteId: routeId,
    deliveryDate,
    status: "scheduled",
    deliveryStatus: { $ne: "open" },
  });
  if (session) query = query.session(session) as typeof query;
  return Boolean(await query);
}

async function lockRoutes(routeIds: unknown[], session: mongoose.ClientSession) {
  const ids = [...new Set(routeIds.filter(Boolean).map((id) => String(id)))].sort();
  for (const id of ids) {
    await RiderRoute.updateOne({ _id: id }, { $inc: { assignmentVersion: 1 } }, { session });
  }
}

async function assertStartedConfirmation(
  routeIds: unknown[],
  deliveryDate: string,
  confirmStartedRoute: boolean,
  reason: string | undefined,
  session?: mongoose.ClientSession,
) {
  for (const routeId of routeIds) {
    if (await routeStarted(routeId, deliveryDate, session)
      && (!confirmStartedRoute || !reason?.trim())) {
      throw new AppError(409, API_ERROR_CODES.ROUTE_STARTED_CONFIRMATION_REQUIRED, "Reassignment on a started route requires confirmation and a reason");
    }
  }
}

async function createAudit(
  kind: "customer_assignment" | "order_reassignment",
  customerId: unknown,
  orderId: unknown | undefined,
  previous: Assignment,
  next: Assignment,
  adminId: string,
  reason: string,
  session: mongoose.ClientSession,
) {
  await RouteAssignmentAudit.create([{
    kind,
    customerId,
    ...(orderId ? { orderId } : {}),
    previous: assignmentDto(previous),
    next: assignmentDto(next),
    adminId,
    reason,
    occurredAt: new Date(),
  }], { session });
}

export async function createRiderRoute(name: string, riderId: string): Promise<RiderRouteCreatedContract> {
  await requireActiveRider(riderId);
  try {
    const route = await RiderRoute.create({ name: name.trim(), riderId, isActive: true });
    return { id: String(route._id), name: route.name, riderId: String(route.riderId), isActive: route.isActive };
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(409, API_ERROR_CODES.ROUTE_EXISTS, "A route with this name already exists");
    }
    throw error;
  }
}

export async function listRiderRoutes(): Promise<RiderRouteContract[]> {
  const routes = await RiderRoute.find().sort({ name: 1 }).lean();
  const riderIds = routes.map((route) => route.riderId);
  const customerIds = routes.map((route) => route._id);
  const [riders, customers] = await Promise.all([
    User.find({ _id: { $in: riderIds } }).select("name").lean(),
    User.find({ assignedRouteId: { $in: customerIds }, role: "consumer" }).select("_id name assignedRouteId routeStopOrder").sort({ routeStopOrder: 1, name: 1 }).lean(),
  ]);
  const riderNames = new Map(riders.map((rider) => [String(rider._id), rider.name]));
  const customersByRoute = new Map<string, Array<{ id: string; name: string; stopOrder: number }>>();
  for (const customer of customers) {
    const routeId = String(customer.assignedRouteId);
    const stops = customersByRoute.get(routeId) ?? [];
    stops.push({ id: String(customer._id), name: customer.name, stopOrder: customer.routeStopOrder ?? 0 });
    customersByRoute.set(routeId, stops);
  }
  return routes.map((route) => ({
    id: String(route._id),
    name: route.name,
    riderId: String(route.riderId),
    riderName: riderNames.get(String(route.riderId)) ?? "",
    isActive: route.isActive,
    customers: customersByRoute.get(String(route._id)) ?? [],
  }));
}

export async function updateRiderRoute(
  routeId: string,
  input: { name?: string; riderId?: string; isActive?: boolean; reason?: string; confirmStartedRoute?: boolean },
  adminId: string,
  deliveryDate: string,
): Promise<RiderRouteCreatedContract> {
  if (!mongoose.isValidObjectId(routeId)) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Route not found");
  const session = await mongoose.startSession();
  try {
    const result = await session.withTransaction(async () => {
      const route = await RiderRoute.findById(routeId).session(session).lean();
      if (!route) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Route not found");
      const currentRiderId = String(route.riderId);
      const nextRiderId = input.riderId ?? currentRiderId;
      if (input.riderId) await requireActiveRider(input.riderId, session);
      const customers = await User.find({ assignedRouteId: route._id, role: "consumer" }).session(session).lean();
      if (input.isActive === false && customers.length > 0) {
        throw new AppError(409, API_ERROR_CODES.ROUTE_ASSIGNMENT_CONFLICT, "A route with assigned customers cannot be deactivated");
      }
      if (nextRiderId !== currentRiderId) {
        const reason = normalizeReason(input.reason ?? "");
        await assertStartedConfirmation([route._id], deliveryDate, Boolean(input.confirmStartedRoute), reason, session);
      }
      const updated = await RiderRoute.findByIdAndUpdate(routeId, {
        $set: {
          ...(input.name !== undefined ? { name: input.name.trim() } : {}),
          ...(input.riderId ? { riderId: input.riderId } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      }, { returnDocument: "after", runValidators: true, session }).lean();
      if (!updated) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Route not found");
      if (nextRiderId !== currentRiderId) {
        const reason = normalizeReason(input.reason ?? "");
        for (const customer of customers) {
          const previous = assignmentOf(customer);
          const next = { ...previous, riderId: updated.riderId };
          await User.updateOne({ _id: customer._id, assignedRouteId: route._id }, { $set: { assignedRiderId: updated.riderId } }, { session });
          await createAudit("customer_assignment", customer._id, undefined, previous, next, adminId, reason, session);
        }
      }
      return { id: String(updated._id), name: updated.name, riderId: String(updated.riderId), isActive: updated.isActive };
    });
    return result;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === 11000) {
      throw new AppError(409, API_ERROR_CODES.ROUTE_EXISTS, "A route with this name already exists");
    }
    throw error;
  } finally {
    await session.endSession();
  }
}

export async function replaceRouteStops(
  routeId: string,
  customerIds: string[],
  adminId: string,
  reasonInput: string,
  confirmStartedRoute: boolean,
): Promise<RouteStopsUpdatedContract> {
  const reason = normalizeReason(reasonInput);
  const { lastBusinessDate } = await getActiveBusinessSettings();
  const uniqueIds = [...new Set(customerIds)];
  if (uniqueIds.length !== customerIds.length) throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "A customer may appear only once in route stops");
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const route = await requireRoute(routeId, session);
      await requireActiveRider(String(route.riderId), session);
      const currentCustomers = await User.find({ assignedRouteId: route._id, role: "consumer" }).session(session).lean();
      const requestedCustomers = await User.find({ _id: { $in: uniqueIds }, role: "consumer" }).session(session).lean();
      if (requestedCustomers.length !== uniqueIds.length) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "One or more consumers were not found");
      const requestedById = new Map(requestedCustomers.map((user) => [String(user._id), user]));
      const currentById = new Map(currentCustomers.map((user) => [String(user._id), user]));
      const affected = new Map<string, any>([...currentById, ...requestedById]);
      const routeIds = new Set<unknown>([route._id]);
      for (const customer of affected.values()) if (customer.assignedRouteId) routeIds.add(customer.assignedRouteId);
      const changes = uniqueIds.some((id, index) => {
        const customer = requestedById.get(id)!;
        return String(customer.assignedRouteId ?? "") !== String(route._id)
          || String(customer.assignedRiderId ?? "") !== String(route.riderId)
          || customer.routeStopOrder !== index + 1;
      }) || currentCustomers.some((customer) => !requestedById.has(String(customer._id)));
      if (changes) {
        await lockRoutes([...routeIds], session);
        await assertStartedConfirmation([...routeIds], lastBusinessDate, confirmStartedRoute, reason, session);
      }

      for (const customer of affected.values()) {
        const customerId = String(customer._id);
        const index = uniqueIds.indexOf(customerId);
        const next: Assignment = index < 0
          ? {}
          : { riderId: route.riderId, routeId: route._id, stopOrder: index + 1 };
        const previous = assignmentOf(customer);
        if (JSON.stringify(assignmentDto(previous)) === JSON.stringify(assignmentDto(next))) continue;
        if (index < 0) {
          await User.updateOne({ _id: customer._id }, { $unset: { assignedRiderId: 1, assignedRouteId: 1, routeStopOrder: 1 } }, { session });
        } else {
          await User.updateOne({ _id: customer._id, role: "consumer" }, { $set: {
            assignedRiderId: route.riderId,
            assignedRouteId: route._id,
            routeStopOrder: index + 1,
          } }, { session });
        }
        await createAudit("customer_assignment", customer._id, undefined, previous, next, adminId, reason, session);
      }
      return { routeId: String(route._id), customerIds: uniqueIds, updated: changes };
    });
  } finally {
    await session.endSession();
  }
}

export async function assignConsumerToRider(
  userId: string,
  riderId: string | null,
  adminId: string,
  reasonInput: string,
  confirmStartedRoute: boolean,
) {
  if (!mongoose.isValidObjectId(userId)) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
  const reason = normalizeReason(reasonInput);
  const { lastBusinessDate } = await getActiveBusinessSettings();
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const consumer = await User.findOne({ _id: userId, role: "consumer" }).session(session).lean();
      if (!consumer) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "Consumer not found");
      if (riderId) await requireActiveRider(riderId, session);
      const previous = assignmentOf(consumer);
      const next: Assignment = riderId ? { riderId } : {};
      await lockRoutes([previous.routeId], session);
      await assertStartedConfirmation([previous.routeId], lastBusinessDate, confirmStartedRoute, reason, session);
      await User.updateOne({ _id: userId, role: "consumer" }, {
        ...(riderId ? { $set: { assignedRiderId: riderId } } : {}),
        $unset: { assignedRouteId: 1, routeStopOrder: 1, ...(!riderId ? { assignedRiderId: 1 } : {}) },
      }, { session });
      await createAudit("customer_assignment", consumer._id, undefined, previous, next, adminId, reason, session);
      return { id: String(consumer._id), name: consumer.name, role: consumer.role, ...assignmentDto(next) };
    });
  } finally {
    await session.endSession();
  }
}

export async function startRiderRoute(routeId: string, riderId: string, now = new Date()): Promise<RiderRouteStartContract> {
  if (!mongoose.isValidObjectId(routeId)) throw new AppError(404, API_ERROR_CODES.ROUTE_NOT_FOUND, "Route not found");
  const settings = await getActiveBusinessSettings(now);
  const session = await mongoose.startSession();
  try {
    const started = await session.withTransaction(async () => {
      const route = await RiderRoute.findOneAndUpdate(
        { _id: routeId, riderId, isActive: true },
        { $inc: { assignmentVersion: 1 } },
        { returnDocument: "after", session },
      ).lean();
      if (!route) throw new AppError(403, API_ERROR_CODES.DELIVERY_NOT_ASSIGNED, "Route is not assigned to this rider");
      const shift = await RiderRouteShift.findOneAndUpdate(
        { routeId, deliveryDate: settings.lastBusinessDate },
        { $setOnInsert: { routeId, deliveryDate: settings.lastBusinessDate, startedBy: riderId, startedAt: now } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
      ).lean();
      if (!shift) throw new Error("Rider route start could not be recorded");
      return shift;
    });
    if (!started) throw new Error("Rider route start transaction did not complete");
    return { routeId: String(started.routeId), deliveryDate: started.deliveryDate, startedAt: started.startedAt.toISOString() };
  } finally {
    await session.endSession();
  }
}

export async function listRouteAssignmentAudits(input: { customerId?: string; orderId?: string }) {
  const filter: Record<string, unknown> = {};
  if (input.customerId) filter.customerId = input.customerId;
  if (input.orderId) filter.orderId = input.orderId;
  return (await RouteAssignmentAudit.find(filter).sort({ occurredAt: -1 }).limit(200).lean()).map(auditDto);
}

export async function listUnassignedOrders(deliveryDate: string): Promise<UnassignedOrderContract[]> {
  const orders = await Order.find({
    deliveryDate,
    status: "scheduled",
    $or: [{ assignedRiderId: { $exists: false } }, { assignedRiderId: null }],
  }).sort({ userId: 1 }).lean();
  return orders.map((order) => ({
    id: String(order._id),
    userId: String(order.userId),
    deliveryDate: order.deliveryDate,
    totalAmountPaise: order.totalAmountPaise,
    deliveryStatus: order.deliveryStatus,
    items: order.items.map((item: any) => ({ productId: String(item.productId), productName: item.productName, quantity: item.productQuantity * item.subscriptionQuantity, unit: item.productUnit })),
  }));
}

export async function reassignOpenOrder(
  orderId: string,
  routeId: string | null,
  requestedStopOrder: number | undefined,
  adminId: string,
  reasonInput: string,
  confirmStartedRoute: boolean,
): Promise<OrderReassignmentContract> {
  if (!mongoose.isValidObjectId(orderId)) throw new AppError(404, API_ERROR_CODES.ORDER_NOT_FOUND, "Order not found");
  const reason = normalizeReason(reasonInput);
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(async () => {
      const order = await Order.findOne({ _id: orderId, status: "scheduled", deliveryStatus: "open" }).session(session).lean();
      if (!order) {
        const exists = await Order.exists({ _id: orderId }).session(session);
        if (!exists) throw new AppError(404, API_ERROR_CODES.ORDER_NOT_FOUND, "Order not found");
        throw new AppError(409, API_ERROR_CODES.ORDER_NOT_REASSIGNABLE, "Only open scheduled orders can be reassigned");
      }
      const previous: Assignment = { riderId: order.assignedRiderId, routeId: order.assignedRouteId, stopOrder: order.routeStopOrder };
      let next: Assignment = {};
      let routeName: string | undefined;
      if (routeId) {
        const route = await requireRoute(routeId, session);
        await requireActiveRider(String(route.riderId), session);
        const customer = await User.findOne({ _id: order.userId, role: "consumer", assignedRouteId: route._id }).session(session).lean();
        if (!customer && requestedStopOrder === undefined) {
          throw new AppError(409, API_ERROR_CODES.ROUTE_ASSIGNMENT_CONFLICT, "Specify a stop order when assigning this order outside the customer's current route");
        }
        next = { riderId: route.riderId, routeId: route._id, stopOrder: requestedStopOrder ?? customer?.routeStopOrder };
        routeName = route.name;
      }
      await lockRoutes([previous.routeId, next.routeId], session);
      await assertStartedConfirmation([previous.routeId, next.routeId], order.deliveryDate, confirmStartedRoute, reason, session);
      const updated = await Order.findOneAndUpdate(
        { _id: order._id, status: "scheduled", deliveryStatus: "open" },
        { $set: {
          ...(next.riderId ? { assignedRiderId: next.riderId } : {}),
          ...(next.routeId ? { assignedRouteId: next.routeId } : {}),
          ...(routeName ? { routeName } : {}),
          ...(next.stopOrder ? { routeStopOrder: next.stopOrder } : {}),
        }, $unset: {
          ...(!next.riderId ? { assignedRiderId: 1 } : {}),
          ...(!next.routeId ? { assignedRouteId: 1, routeName: 1, routeStopOrder: 1 } : {}),
        } },
        { returnDocument: "after", session, runValidators: true },
      ).lean();
      if (!updated) throw new AppError(409, API_ERROR_CODES.ROUTE_ASSIGNMENT_CONFLICT, "Order assignment changed before it could be saved");
      await createAudit("order_reassignment", order.userId, order._id, previous, next, adminId, reason, session);
      return {
        orderId: String(order._id),
        previous: { customerId: String(order.userId), ...assignmentDto(previous) },
        next: { customerId: String(order.userId), ...assignmentDto(next) },
        reason,
        ...(routeName ? { routeName } : {}),
      };
    });
  } finally {
    await session.endSession();
  }
}
