import type { AdminRouteDeliveryStatusContract } from "@worli-dairy/shared";
import { Order } from "../orders/order.model";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { User } from "../users/user.model";
import { RiderRoute } from "./rider-route.model";

export async function getRouteDeliveryStatus(now = new Date()): Promise<AdminRouteDeliveryStatusContract> {
  const settings = await getActiveBusinessSettings(now);
  const [routes, counts] = await Promise.all([
    RiderRoute.find().sort({ name: 1, _id: 1 }).lean(),
    Order.aggregate([
      { $match: { deliveryDate: settings.lastBusinessDate, status: "scheduled", assignedRouteId: { $exists: true } } },
      {
        $group: {
          _id: "$assignedRouteId",
          delivered: { $sum: { $cond: [{ $eq: ["$deliveryStatus", "delivered"] }, 1, 0] } },
          notDelivered: { $sum: { $cond: [{ $eq: ["$deliveryStatus", "not_delivered"] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $in: ["$deliveryStatus", ["open", "pending_review"]] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const riders = await User.find({ _id: { $in: routes.map((route) => route.riderId) } }).select("name").lean();
  const riderNames = new Map(riders.map((rider) => [String(rider._id), rider.name]));
  const byRoute = new Map(counts.map((count) => [String(count._id), count]));

  return {
    deliveryDate: settings.lastBusinessDate,
    updatedAt: now.toISOString(),
    routes: routes.map((route) => {
      const count = byRoute.get(String(route._id));
      return {
        routeId: String(route._id),
        routeName: route.name,
        riderId: String(route.riderId),
        riderName: riderNames.get(String(route.riderId)) ?? "",
        delivered: count?.delivered ?? 0,
        pending: count?.pending ?? 0,
        notDelivered: count?.notDelivered ?? 0,
      };
    }),
  };
}
