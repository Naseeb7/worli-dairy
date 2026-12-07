import { z } from "zod";
import { AppError } from "../../middleware/error-handler";
import { Product } from "../products/product.model";
import { Settings } from "../settings/settings.model";
import { Subscription, subscriptionFrequencies } from "./subscription.model";
import { API_ERROR_CODES } from "@worli-dairy/shared";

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
  productId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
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

function dateAtZone(now: Date, timezone: string): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: `${value.year}-${value.month}-${value.day}`, time: `${value.hour}:${value.minute}` };
}

function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export async function effectiveDate(now = new Date()): Promise<string> {
  const settings = await Settings.findById("app").lean();
  const timezone = settings?.timezone ?? "Asia/Kolkata";
  const cutoff = settings?.subscriptionCutoff ?? "20:00";
  const local = dateAtZone(now, timezone);
  return addDays(local.date, local.time < cutoff ? 1 : 2);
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

type PendingChange = { effectiveDate: string; changes: Record<string, unknown> };

function pendingChanges(subscription: { pendingChanges?: PendingChange[] }): PendingChange[] {
  return [...(subscription.pendingChanges ?? [])].sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate));
}

function ensureNoPendingCancellation(subscription: { pendingChanges?: PendingChange[] }): void {
  if (pendingChanges(subscription).some(({ changes }) => changes.status === "cancelled")) {
    throw new AppError(409, API_ERROR_CODES.CANCELLATION_PENDING, "Subscription cancellation is already scheduled");
  }
}

function configurationAt(subscription: { productId: unknown; quantity: number; frequency: string; weekdays?: number[]; pendingChanges?: PendingChange[] }, date: string): Record<string, unknown> {
  const configuration: Record<string, unknown> = {
    productId: subscription.productId,
    quantity: subscription.quantity,
    frequency: subscription.frequency,
    weekdays: subscription.weekdays,
  };
  for (const pending of pendingChanges(subscription)) {
    if (pending.effectiveDate > date) break;
    if (pending.changes.status !== "cancelled") Object.assign(configuration, pending.changes);
  }
  return configuration;
}

export async function createSubscription(userId: string, input: z.infer<typeof subscriptionCreateSchema>) {
  await requireActiveProduct(input.productId);
  const minimumDate = await effectiveDate();
  const startDate = input.startDate ?? minimumDate;
  if (startDate < minimumDate) throw new AppError(400, API_ERROR_CODES.INVALID_START_DATE, "Start date must follow the subscription cutoff rule");
  const data = { ...input, startDate, ...(input.frequency === "weekdays" ? {} : { weekdays: undefined }), userId, status: "active" };
  return Subscription.create(data);
}

export async function listSubscriptions(userId: string) {
  return Subscription.find({ userId }).sort({ createdAt: -1 }).lean();
}
export async function getSubscription(userId: string, id: string) { return ownedSubscription(userId, id); }

export async function changeSubscription(userId: string, id: string, changes: z.infer<typeof subscriptionPatchSchema>, now = new Date()) {
  const subscription = await ownedSubscription(userId, id);
  ensureActive(subscription);
  ensureNoPendingCancellation(subscription);
  if (changes.productId) await requireActiveProduct(changes.productId);
  const appliesOn = await effectiveDate(now);
  const configuration = configurationAt(subscription, appliesOn);
  const currentFrequency = configuration.frequency as string;
  const nextFrequency = changes.frequency ?? currentFrequency;
  const nextWeekdays = changes.weekdays ?? configuration.weekdays as number[] | undefined;
  if (nextFrequency === "weekdays" && (!nextWeekdays?.length || (changes.frequency === "weekdays" && currentFrequency !== "weekdays" && !changes.weekdays))) {
    throw new AppError(400, API_ERROR_CODES.INVALID_WEEKDAYS, "Weekdays are required for weekdays frequency");
  }
  if (nextFrequency !== "weekdays" && changes.weekdays) throw new AppError(400, API_ERROR_CODES.INVALID_WEEKDAYS, "Weekdays are only valid for weekdays frequency");
  const normalizedChanges: Record<string, unknown> = { ...changes };
  if (changes.frequency && changes.frequency !== "weekdays" && currentFrequency === "weekdays") normalizedChanges.weekdays = [];
  const pending = pendingChanges(subscription);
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
  const nextEnd = addDays(resumeDate, -1);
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
  const existingCancellation = pendingChanges(subscription).find(({ changes }) => changes.status === "cancelled");
  if (existingCancellation) return subscription;
  ensureActive(subscription);
  const appliesOn = await effectiveDate(now);
  const pending = pendingChanges(subscription);
  pending.push({ effectiveDate: appliesOn, changes: { status: "cancelled" } });
  pending.sort((left, right) => left.effectiveDate.localeCompare(right.effectiveDate));
  subscription.pendingChanges.splice(0, subscription.pendingChanges.length, ...pending);
  await subscription.save();
  return subscription;
}

