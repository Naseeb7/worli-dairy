import type { AdminTomorrowDemandContract } from "@worli-dairy/shared";
import { addBusinessDays } from "../../utils/business-time";
import { generationCutoffHasPassed } from "./order-generation.service";
import { Order } from "./order.model";
import { OrderGenerationItem, OrderGenerationRun } from "./order-generation.model";
import { getGenerationCutoffContext } from "../settings/business-calendar.service";

export async function getTomorrowDemand(now = new Date()): Promise<AdminTomorrowDemandContract> {
  const cutoffContext = await getGenerationCutoffContext(now);
  const locked = generationCutoffHasPassed(now, cutoffContext);
  const deliveryDate = locked ? cutoffContext.deliveryDate : addBusinessDays(cutoffContext.deliveryDate, 1);
  const run = await OrderGenerationRun.findOne({ businessDate: deliveryDate }).lean();
  const ready = run?.status === "completed";

  let products: AdminTomorrowDemandContract["products"] = [];
  let skipped: AdminTomorrowDemandContract["skipped"] = { subscriptions: 0, addOns: 0 };
  if (ready && run) {
    const [rows, items] = await Promise.all([
      Order.aggregate([
        { $match: { generationRunId: run._id, deliveryDate, status: "scheduled" } },
        { $unwind: "$items" },
        {
          $group: {
            _id: {
              productId: "$items.productId",
              productQuantity: "$items.productQuantity",
              productUnit: "$items.productUnit",
            },
            productName: { $first: "$items.productName" },
            productQuantity: { $first: "$items.productQuantity" },
            productUnit: { $first: "$items.productUnit" },
            quantity: { $sum: "$items.subscriptionQuantity" },
          },
        },
        { $sort: { productName: 1, _id: 1 } },
      ]),
      OrderGenerationItem.find({ runId: run._id, status: "completed" })
        .select("subscriptionResults.outcome addOnResults.outcome")
        .lean(),
    ]);
    products = rows.map((row) => ({
      productId: String(row._id.productId),
      productName: row.productName,
      productQuantity: row.productQuantity,
      productUnit: row.productUnit,
      quantity: row.quantity,
    }));
    skipped = items.reduce((totals, item) => ({
      subscriptions: totals.subscriptions + item.subscriptionResults.filter((result: { outcome: string }) => result.outcome === "skipped").length,
      addOns: totals.addOns + item.addOnResults.filter((result: { outcome: string }) => result.outcome === "skipped").length,
    }), { subscriptions: 0, addOns: 0 });
  }

  return {
    deliveryDate,
    locked,
    generationStatus: run?.status ?? "not_started",
    ready,
    ...(run?.completedAt ? { generatedAt: run.completedAt.toISOString() } : {}),
    products,
    skipped,
  };
}
