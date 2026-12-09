import { z } from "zod";
import { AppError } from "../../middleware/error-handler";
import { Product } from "../products/product.model";
import { getActiveBusinessSettings } from "../settings/business-calendar.service";
import { Subscription, subscriptionFrequencies } from "./subscription.model";
import { pendingChangesInDateOrder, subscriptionConfigurationAt, type SubscriptionPendingChange } from "./subscription-schedule";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { addBusinessDays } from "../../utils/business-time";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((date) => {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}, "Date must be a valid YYYY-MM-DD business date");
const weekdaysSchema = z.array(z.number().int().min(1).max(7)).min(1).max(7).refine((days) => new Set(days).size === days.length, "Weekdays cannot repeat");
const scheduleFields = {
  quantity: z.number().int().positive(),
  frequency: z.enum(subscriptionFrequencies),
  weekdays: weekdaysSchema.optional(),
};
export const subscriptionCreateSchema = z.object({
  productId: z.string().regex(/^[a-f\d]{24}$/i),
  ...scheduleFields,
  startDate: dateSchema.optional(),
}).superRefine((value, context) => validateFrequencyDays(value.frequency, value.weekdays, context));
export const subscriptionPatchSchema = z.object({
  quantity: scheduleFields.quantity.optional(),
  frequency: scheduleFields.frequency.optional(),
  weekdays: weekdaysSchema.optional(),
}).refine((value) => Object.keys(value).length > 0, "At least one change is required").superRefine((value, context) => {
  if (value.frequency === "weekdays" && !value.weekdays) context.addIssue({ code: "custom", path: ["weekdays"], message: "Weekdays are required for weekdays frequency" });
  if (value.frequency && value.frequency !== "weekdays" && value.weekdays) context.addIssue({ code: "custom", path: ["weekdays"], message: "Weekdays are only valid for weekdays frequency" });
});
export const pauseInputSchema = z.object({ startDate: dateSchema, endDate: dateSchema }).refine((value) => value.startDate <= value.endDate, { path: ["endDate"], message: "End date must be on or after start date" });
export const resumeInputSchema = z.object({ date: dateSchema.optional() });
export const skipInputSchema = z.object({ date: dateSchema });

function validateFrequencyDays(frequency: string, weekdays: number[] | undefined, context: z.RefinementCtx): void {
  if (frequency === "weekdays" && !weekdays) context.addIssue({ code: "custom", path: ["weekdays"], message: "Weekdays are required for weekdays frequency" });
  if (frequency !== "weekdays" && weekdays) context.addIssue({ code: "custom", path: ["weekdays"], message: "Weekdays are only valid for weekdays frequency" });
}

export async function effectiveDate(now = new Date()): Promise<string> {
  const settings = await getActiveBusinessSettings(now);
  return addBusinessDays(settings.lastBusinessDate, 1);
}

async function requireActiveProduct(productId: string): Promise<void> {
  const product = await Product.findOne({ _id: productId, isActive: true }).lean();
  if (!product) throw new AppError(422, API_ERROR_CODES.PRODUCT_UNAVAILABLE, "Selected product is missing or inactive");
}

async function ownedSubscription(userId: string, id: string) {
  const subscription = await Subscription.findOne({ _id: id, userId });
  if (!subscription) throw new AppError(404, API_ERROR_CODES.SUBSCRIPTION_NOT_FOUND, "Subscription not found");
  return subscription;
}

function ensureActive(subscription: { status: string }): void {
  if (subscription.status !== "active") throw new AppError(409, API_ERROR_CODES.SUBSCRIPTION_NOT_ACTIVE, "Subscription is not active");
}

function ensureNoPendingCancellation(subscription: { pendingChanges?: SubscriptionPendingChange[] }): void {
  if (pendingChangesInDateOrder(subscription.pendingChanges).some(({ changes }) => changes.status === "cancelled")) {
    throw new AppError(409, API_ERROR_CODES.CANCELLATION_PENDING, "Subscription cancellation is already scheduled");
  }
}

export async function createSubscription(userId: string, input: z.infer<typeof subscriptionCreateSchema>) {
  await requireActiveProduct(input.productId);
  if (await Subscription.findOne({ userId, productId: input.productId, status: "active" })) {
    throw new AppError(409, API_ERROR_CODES.SUBSCRIPTION_ALREADY_EXISTS, "An active subscription already exists for this product");
  }
  const minimumDate = await effectiveDate();
  const startDate = input.startDate ?? minimumDate;
  if (startDate < minimumDate) throw new AppError(400, API_ERROR_CODES.INVALID_START_DATE, "Start date must follow the subscription cutoff rule");
  const data = { ...input, startDate, ...(input.frequency === "weekdays" ? {} : { weekdays: undefined }), userId, status: "active" };
  try {
    return await Subscription.create(data);
  } catch (cause) {
    if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === 11000) {
      throw new AppError(409, API_ERROR_CODES.SUBSCRIPTION_ALREADY_EXISTS, "An active subscription already exists for this product");
    }
    throw cause;
  }
}

export async function listSubscriptions(userId: string) {
  return Subscription.find({ userId }).sort({ createdAt: -1 }).lean();
}
export async function getSubscription(userId: string, id: string) { return ownedSubscription(userId, id); }

export async function changeSubscription(userId: string, id: string, changes: z.infer<typeof subscriptionPatchSchema>, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  ensureActive(subscription);
  ensureNoPendingCancellation(subscription);
  const appliesOn = await effectiveDate(now);
  const configuration = subscriptionConfigurationAt(subscription, appliesOn);
  const currentFrequency = configuration.frequency as string;
  const nextFrequency = changes.frequency ?? currentFrequency;
  const nextWeekdays = changes.weekdays ?? configuration.weekdays as number[] | undefined;
  if (nextFrequency === "weekdays" && (!nextWeekdays?.length || (changes.frequency === "weekdays" && currentFrequency !== "weekdays" && !changes.weekdays))) {
    throw new AppError(400, API_ERROR_CODES.INVALID_WEEKDAYS, "Weekdays are required for weekdays frequency");
  }
  if (nextFrequency !== "weekdays" && changes.weekdays) throw new AppError(400, API_ERROR_CODES.INVALID_WEEKDAYS, "Weekdays are only valid for weekdays frequency");
  const normalizedChanges: Record<string, unknown> = { ...changes };
  if (changes.frequency && changes.frequency !== "weekdays" && currentFrequency === "weekdays") normalizedChanges.weekdays = [];
  const pending = pendingChangesInDateOrder(subscription.pendingChanges);
  const existingIndex = pending.findIndex((change) => change.effectiveDate === appliesOn);
  if (existingIndex >= 0) {
    pending[existingIndex] = { effectiveDate: appliesOn, changes: { ...pending[existingIndex].changes, ...normalizedChanges } };
  } else {
    pending.push({ effectiveDate: appliesOn, changes: normalizedChanges });
  }
  pending.sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate));
  subscription.pendingChanges.splice(0, subscription.pendingChanges.length, ...pending);
  await subscription.save();
  return subscription;
}

export async function pauseSubscription(userId: string, id: string, range: z.infer<typeof pauseInputSchema>, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  ensureActive(subscription);
  ensureNoPendingCancellation(subscription);
  const appliesOn = await effectiveDate(now);
  if (range.startDate < appliesOn) throw new AppError(400, API_ERROR_CODES.INVALID_PAUSE_DATE, "Pause must start on or after the effective date");
  if (subscription.pauseRanges.some((pause: { startDate: string; endDate: string }) => range.startDate <= pause.endDate && range.endDate >= pause.startDate)) {
    throw new AppError(409, API_ERROR_CODES.PAUSE_OVERLAP, "Pause range overlaps an existing pause");
  }
  subscription.pauseRanges.push(range);
  await subscription.save();
  return subscription;
}

export async function resumeSubscription(userId: string, id: string, input: z.infer<typeof resumeInputSchema>, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  ensureActive(subscription);
  ensureNoPendingCancellation(subscription);
  const minimumResumeDate = await effectiveDate(now);
  const resumeDate = input.date ?? minimumResumeDate;
  if (resumeDate < minimumResumeDate) throw new AppError(400, API_ERROR_CODES.INVALID_RESUME_DATE, "Resume date must follow the subscription cutoff rule");
  const pauses = subscription.pauseRanges as unknown as Array<{ startDate: string; endDate: string }>;
  const index = pauses.findIndex((range) => range.startDate <= resumeDate && resumeDate <= range.endDate);
  if (index < 0) throw new AppError(409, API_ERROR_CODES.NOT_PAUSED, "Subscription is not paused on that date");
  const nextEnd = addBusinessDays(resumeDate, -1);
  if (nextEnd < pauses[index].startDate) subscription.pauseRanges.splice(index, 1);
  else pauses[index].endDate = nextEnd;
  await subscription.save();
  return subscription;
}

export async function skipDelivery(userId: string, id: string, date: string, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  ensureActive(subscription);
  ensureNoPendingCancellation(subscription);
  const appliesOn = await effectiveDate(now);
  if (date < appliesOn) throw new AppError(400, API_ERROR_CODES.INVALID_SKIP_DATE, "Skipped date must follow the subscription cutoff rule");
  if (!subscription.skippedDates.includes(date)) subscription.skippedDates.push(date);
  await subscription.save();
  return subscription;
}

export async function cancelSubscription(userId: string, id: string, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  const existingCancellation = pendingChangesInDateOrder(subscription.pendingChanges).find(({ changes }) => changes.status === "cancelled");
  if (existingCancellation) return subscription;
  ensureActive(subscription);
  const appliesOn = await effectiveDate(now);
  const pending = pendingChangesInDateOrder(subscription.pendingChanges);
  pending.push({ effectiveDate: appliesOn, changes: { status: "cancelled" } });
  pending.sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate));
  subscription.pendingChanges.splice(0, subscription.pendingChanges.length, ...pending);
  await subscription.save();
  return subscription;
}

export async function previewCancellationDate(userId: string, id: string, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  const pendingCancellation = pendingChangesInDateOrder(subscription.pendingChanges).find(({ changes }) => changes.status === "cancelled");
  if (pendingCancellation) return { effectiveDate: pendingCancellation.effectiveDate };
  ensureActive(subscription);
  return { effectiveDate: await effectiveDate(now) };
}

