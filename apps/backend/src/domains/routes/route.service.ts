import mongoose from "mongoose";
import {
  API_ERROR_CODES,
  type OrderReassignmentContract,
  type RiderRouteContract,
  type RiderRouteCreatedContract,
  type RouteAssignmentAuditContract,
  type RouteStopsUpdatedContract,
  type RiderRouteStartContract,
  type RiderAssignedRouteStateContract,
  type UnassignedOrderContract,
} from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { MAX_AUDIT_REASON_LENGTH } from "../../utils/validation-limits";
import { instantAtBusinessTime } from "../../utils/business-time";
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
      const requestedCustomers = await User.find({ _id: { $in: uniqueIds }, role: "consumer" }).session(session).lean();
      if (requestedCustomers.length !== uniqueIds.length) throw new AppError(404, API_ERROR_CODES.NOT_FOUND, "One or more consumers were not found");
      const requestedById = new Map(requestedCustomers.map((user) => [String(user._id), user]));
      const routeIds = new Set<unknown>([route._id]);
      for (const customer of requestedCustomers) if (customer.assignedRouteId) routeIds.add(customer.assignedRouteId);
      const routeObjectIds = [...routeIds].map((id) => new mongoose.Types.ObjectId(String(id)));
      const affectedCustomers = await User.find({
        role: "consumer",
        $or: [{ assignedRouteId: { $in: routeObjectIds } }, { _id: { $in: uniqueIds } }],
      }).session(session).lean();
      const affected = new Map(affectedCustomers.map((customer) => [String(customer._id), customer]));
      const requestedSet = new Set(uniqueIds);
      const orderedByRoute = new Map<string, string[]>();
      for (const customer of affectedCustomers
        .filter((item) => item.assignedRouteId)
        .sort((a, b) => (a.routeStopOrder ?? Number.MAX_SAFE_INTEGER) - (b.routeStopOrder ?? Number.MAX_SAFE_INTEGER)
          || a.name.localeCompare(b.name) || String(a._id).localeCompare(String(b._id)))) {
        const assignedRouteId = String(customer.assignedRouteId);
        const list = orderedByRoute.get(assignedRouteId) ?? [];
        if (assignedRouteId !== String(route._id) && requestedSet.has(String(customer._id))) continue;
        list.push(String(customer._id));
        orderedByRoute.set(assignedRouteId, list);
      }
      orderedByRoute.set(String(route._id), uniqueIds);
      const nextByCustomer = new Map<string, Assignment>();
      for (const [assignedRouteId, ids] of orderedByRoute) {
        const assignedRoute = assignedRouteId === String(route._id)
          ? route
          : await RiderRoute.findById(assignedRouteId).session(session).lean();
        if (!assignedRoute) throw new AppError(409, API_ERROR_CODES.ROUTE_ASSIGNMENT_CONFLICT, "An assigned route no longer exists");
        ids.forEach((id, index) => nextByCustomer.set(id, {
          riderId: assignedRoute.riderId,
          routeId: assignedRoute._id,
          stopOrder: index + 1,
        }));
      }
      const changes = affectedCustomers.some((customer) => {
        const id = String(customer._id);
        return JSON.stringify(assignmentDto(assignmentOf(customer)))
          !== JSON.stringify(assignmentDto(nextByCustomer.get(id) ?? {}));
      });
      if (changes) {
        await lockRoutes(routeObjectIds, session);
        await assertStartedConfirmation(routeObjectIds, lastBusinessDate, confirmStartedRoute, reason, session);
        await User.updateMany({ assignedRouteId: { $in: routeObjectIds }, role: "consumer" }, { $unset: { routeStopOrder: 1 } }, { session });
      }

      for (const customer of affected.values()) {
        const customerId = String(customer._id);
        const next = nextByCustomer.get(customerId) ?? {};
        const previous = assignmentOf(customer);
        const changed = JSON.stringify(assignmentDto(previous)) !== JSON.stringify(assignmentDto(next));
        if (!changed && !changes) continue;
        await User.updateOne({ _id: customer._id, role: "consumer" }, next.routeId ? { $set: {
          assignedRiderId: next.riderId,
          assignedRouteId: next.routeId,
          routeStopOrder: next.stopOrder,
        } } : { $unset: { assignedRiderId: 1, assignedRouteId: 1, routeStopOrder: 1 } }, { session });
        if (changed) await createAudit("customer_assignment", customer._id, undefined, previous, next, adminId, reason, session);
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
      const route = await RiderRoute.findOne({ _id: routeId, riderId, isActive: true }).session(session).lean();
      if (!route) throw new AppError(403, API_ERROR_CODES.DELIVERY_NOT_ASSIGNED, "Route is not assigned to this rider");
      const existingShift = await RiderRouteShift.findOne({ routeId, deliveryDate: settings.lastBusinessDate }).session(session).lean();
      if (existingShift) return existingShift;

      const assignedOrder = await Order.findOne({
        deliveryDate: settings.lastBusinessDate,
        assignedRouteId: routeId,
        status: "scheduled",
      }).select("generationRunId").session(session).lean();
      const generationRun = assignedOrder?.generationRunId
        ? await (await import("../orders/order-generation.model.js")).OrderGenerationRun.findById(assignedOrder.generationRunId).select("settingsSnapshot").session(session).lean()
        : null;
      const timezone = generationRun?.settingsSnapshot?.timezone ?? settings.timezone;
      const lockoutAt = instantAtBusinessTime(settings.lastBusinessDate, "07:00", timezone);
      if (now.getTime() >= lockoutAt.getTime()) {
        throw new AppError(409, API_ERROR_CODES.DELIVERY_ACTION_CONFLICT, "Routes cannot be started at or after the rider lockout");
      }

      const updatedRoute = await RiderRoute.updateOne(
        { _id: routeId, riderId, isActive: true },
        { $inc: { assignmentVersion: 1 } },
        { session },
      );
      if (updatedRoute.modifiedCount !== 1) throw new AppError(403, API_ERROR_CODES.DELIVERY_NOT_ASSIGNED, "Route is not assigned to this rider");
      const [shift] = await RiderRouteShift.create([{
        routeId,
        deliveryDate: settings.lastBusinessDate,
        startedBy: riderId,
        startedAt: now,
      }], { session });
      return shift.toObject();
    });
    if (!started) throw new Error("Rider route start transaction did not complete");
    return { routeId: String(started.routeId), deliveryDate: started.deliveryDate, startedAt: started.startedAt.toISOString() };
  } finally {
    await session.endSession();
  }
}

export async function listTodayAssignedRouteStates(riderId: string, now = new Date()): Promise<RiderAssignedRouteStateContract[]> {
  const settings = await getActiveBusinessSettings(now);
  const routes = await RiderRoute.find({ riderId, isActive: true }).sort({ name: 1 }).select("_id name").lean();
  if (routes.length === 0) return [];
  const shifts = await RiderRouteShift.find({
    routeId: { $in: routes.map((route) => route._id) },
    deliveryDate: settings.lastBusinessDate,
  }).select("routeId startedAt").lean();
  const starts = new Map(shifts.map((shift) => [String(shift.routeId), shift.startedAt.toISOString()]));
  return routes.map((route) => ({
    routeId: String(route._id),
    routeName: route.name,
    deliveryDate: settings.lastBusinessDate,
    ...(starts.has(String(route._id)) ? { startedAt: starts.get(String(route._id)) } : {}),
  }));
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
      subtotalAmountPaise: order.subtotalAmountPaise ?? order.totalAmountPaise,
      discountAmountPaise: order.discountAmountPaise ?? 0,
    totalAmountPaise: order.totalAmountPaise,
      ...(order.offerRedemptionId ? { offerRedemptionId: String(order.offerRedemptionId) } : {}),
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
      let destinationRouteId: mongoose.Types.ObjectId | undefined;
      let destinationRiderId: unknown;
      if (routeId) {
        const route = await requireRoute(routeId, session);
        await requireActiveRider(String(route.riderId), session);
        destinationRouteId = route._id;
        destinationRiderId = route.riderId;
        routeName = route.name;
      }
      await lockRoutes([previous.routeId, destinationRouteId], session);
      await assertStartedConfirmation([previous.routeId, destinationRouteId], order.deliveryDate, confirmStartedRoute, reason, session);

      const positionUpdates: Array<{
        _id: mongoose.Types.ObjectId;
        customerId: mongoose.Types.ObjectId;
        riderId: unknown;
        routeId: mongoose.Types.ObjectId;
        previousStopOrder?: number;
        stopOrder: number;
      }> = [];
      const sortStops = <T extends { routeStopOrder?: number; userId: unknown; _id: unknown }>(stops: T[]) => stops.sort(
        (a, b) => (a.routeStopOrder ?? Number.MAX_SAFE_INTEGER) - (b.routeStopOrder ?? Number.MAX_SAFE_INTEGER)
          || String(a.userId).localeCompare(String(b.userId)) || String(a._id).localeCompare(String(b._id)),
      );
      const sourceRouteId = previous.routeId ? new mongoose.Types.ObjectId(String(previous.routeId)) : undefined;
      const sourceOrders = sourceRouteId
        ? await Order.find({ assignedRouteId: sourceRouteId, deliveryDate: order.deliveryDate, status: "scheduled" }).session(session).lean()
        : [];
      const sameRoute = Boolean(destinationRouteId && sourceRouteId
        && String(destinationRouteId) === String(sourceRouteId));
      const destinationOrders = sameRoute
        ? sourceOrders
        : destinationRouteId
          ? await Order.find({ assignedRouteId: destinationRouteId, deliveryDate: order.deliveryDate, status: "scheduled" }).session(session).lean()
          : [];

      const recordPosition = (candidate: (typeof sourceOrders)[number], stopOrder: number) => {
        if (candidate.routeStopOrder === stopOrder) return;
        if (candidate.deliveryStatus !== "open") {
          throw new AppError(409, API_ERROR_CODES.ORDER_NOT_REASSIGNABLE, "Reordering would change a completed or closed stop");
        }
        positionUpdates.push({
          _id: candidate._id,
          customerId: candidate.userId,
          riderId: candidate.assignedRiderId,
          routeId: candidate.assignedRouteId!,
          previousStopOrder: candidate.routeStopOrder,
          stopOrder,
        });
      };

      if (sameRoute) {
        const remaining = sortStops(destinationOrders.filter((candidate) => String(candidate._id) !== String(order._id)));
        const mappedCustomer = await User.findOne({ _id: order.userId, role: "consumer", assignedRouteId: destinationRouteId })
          .session(session).lean();
        const defaultPosition = previous.stopOrder ?? mappedCustomer?.routeStopOrder;
        const insertionPosition = requestedStopOrder ?? defaultPosition ?? remaining.length + 1;
        if (!Number.isInteger(insertionPosition) || insertionPosition < 1 || insertionPosition > remaining.length + 1) {
          throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Stop order must be an insertion position within the route");
        }
        const reordered = [...remaining];
        reordered.splice(insertionPosition - 1, 0, order as (typeof sourceOrders)[number]);
        reordered.forEach((candidate, index) => {
          if (String(candidate._id) !== String(order._id)) recordPosition(candidate, index + 1);
        });
        next = { riderId: destinationRiderId, routeId: destinationRouteId, stopOrder: insertionPosition };
      } else {
        if (sourceRouteId) {
          const remainingSource = sortStops(sourceOrders.filter((candidate) => String(candidate._id) !== String(order._id)));
          remainingSource.forEach((candidate, index) => recordPosition(candidate, index + 1));
        }
        if (destinationRouteId) {
          const remainingDestination = sortStops(destinationOrders.filter((candidate) => String(candidate._id) !== String(order._id)));
          const mappedCustomer = await User.findOne({ _id: order.userId, role: "consumer", assignedRouteId: destinationRouteId })
            .session(session).lean();
          const mappedPosition = mappedCustomer?.routeStopOrder;
          const defaultPosition = mappedPosition && mappedPosition <= remainingDestination.length + 1
            ? mappedPosition
            : remainingDestination.length + 1;
          const insertionPosition = requestedStopOrder ?? defaultPosition;
          if (!Number.isInteger(insertionPosition) || insertionPosition < 1 || insertionPosition > remainingDestination.length + 1) {
            throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Stop order must be an insertion position within the destination route");
          }
          const reordered = [...remainingDestination];
          reordered.splice(insertionPosition - 1, 0, order as (typeof sourceOrders)[number]);
          reordered.forEach((candidate, index) => {
            if (String(candidate._id) !== String(order._id)) recordPosition(candidate, index + 1);
          });
          next = { riderId: destinationRiderId, routeId: destinationRouteId, stopOrder: insertionPosition };
        }
      }

      const changedPositionIds = positionUpdates.map((item) => item._id);
      if (changedPositionIds.length > 0) {
        await Order.updateMany({ _id: { $in: changedPositionIds } }, { $unset: { routeStopOrder: 1 } }, { session });
      }
      if (sourceRouteId || destinationRouteId) {
        await Order.updateOne({ _id: order._id }, { $unset: { routeStopOrder: 1 } }, { session });
      }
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
      if (positionUpdates.length > 0) {
        for (const item of positionUpdates) await Order.updateOne({ _id: item._id }, { $set: { routeStopOrder: item.stopOrder } }, { session });
        for (const item of positionUpdates) {
          await createAudit(
            "order_reassignment",
            item.customerId,
            item._id,
            { riderId: item.riderId, routeId: item.routeId, stopOrder: item.previousStopOrder },
            { riderId: item.riderId, routeId: item.routeId, stopOrder: item.stopOrder },
            adminId,
            reason,
            session,
          );
        }
      }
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
