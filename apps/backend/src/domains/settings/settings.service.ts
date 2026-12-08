import mongoose from "mongoose";
import { API_ERROR_CODES } from "@worli-dairy/shared";
import { AppError } from "../../middleware/error-handler";
import { OrderGenerationRun } from "../orders/order-generation.model";
import { previewDeliveryDateSequence, nextCutoffAfter, type BusinessSettingsSnapshot } from "./business-calendar";
import { advanceBusinessCalendar, getActiveBusinessSettings } from "./business-calendar.service";
import { DEFAULT_APP_SETTINGS, SETTINGS_TIMEZONE_ERROR } from "./settings.constants";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "./settings.model";

export type SettingsPatch = Partial<BusinessSettingsSnapshot>;

function snapshot(value: Record<string, unknown>): BusinessSettingsSnapshot {
  return {
    subscriptionCutoff: String(value.subscriptionCutoff ?? DEFAULT_APP_SETTINGS.subscriptionCutoff),
    riderLockout: String(value.riderLockout ?? DEFAULT_APP_SETTINGS.riderLockout),
    timezone: String(value.timezone ?? DEFAULT_APP_SETTINGS.timezone),
  };
}

function assertTimezone(timezone: string): void {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone }).format(new Date(0));
  } catch {
    throw new AppError(400, API_ERROR_CODES.VALIDATION_ERROR, "Timezone must be a valid IANA timezone");
  }
}

async function assertUnusedSequenceDates(
  dates: readonly [string, string],
  session: mongoose.ClientSession,
): Promise<void> {
  const [event, run] = await Promise.all([
    BusinessCutoffEvent.exists({ deliveryDate: { $in: dates } }).session(session),
    OrderGenerationRun.exists({ businessDate: { $in: dates } }).session(session),
  ]);
  if (event || run) throw new AppError(409, API_ERROR_CODES.TIMEZONE_SEQUENCE_INVALID, SETTINGS_TIMEZONE_ERROR);
}

export async function getSettings(now = new Date()) {
  const [active, state] = await Promise.all([
    getActiveBusinessSettings(now),
    Settings.findById("app").lean(),
  ]);
  return {
    _id: "app",
    subscriptionCutoff: active.subscriptionCutoff,
    riderLockout: active.riderLockout,
    timezone: active.timezone,
    pendingRevision: active.pendingRevision,
    ...(state?.createdAt ? { createdAt: state.createdAt } : {}),
    ...(state?.updatedAt ? { updatedAt: state.updatedAt } : {}),
  };
}

export async function patchSettings(input: SettingsPatch, now = new Date()) {
  assertTimezone(input.timezone ?? DEFAULT_APP_SETTINGS.timezone);
  await advanceBusinessCalendar(now);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const state = await Settings.findOneAndUpdate(
        { _id: "app" },
        { $inc: { revisionCounter: 1 } },
        { returnDocument: "after", session },
      ).lean();
      if (!state?.lastCutoffAt || !state.lastBusinessDate) throw new Error("Business calendar state is incomplete");

      // A concurrent calendar advance is serialized by the same Settings document.
      const serializationTime = new Date(Math.max(now.getTime(), state.lastCutoffAt.getTime()));
      const active = await SettingsRevision.findOne({ effectiveAt: { $lte: serializationTime } })
        .sort({ effectiveAt: -1 }).session(session).lean();
      if (!active) throw new Error("Baseline application settings revision is missing");

      const effectiveAt = nextCutoffAfter(serializationTime, active);
      if (effectiveAt.getTime() <= state.lastCutoffAt.getTime()) {
        throw new AppError(409, API_ERROR_CODES.TIMEZONE_SEQUENCE_INVALID, SETTINGS_TIMEZONE_ERROR);
      }
      const alreadyScheduled = await SettingsRevision.findOne({ effectiveAt }).session(session).lean();
      const base = snapshot((alreadyScheduled ?? active) as unknown as Record<string, unknown>);
      const next = { ...base, ...input };
      assertTimezone(next.timezone);

      let preview: ReturnType<typeof previewDeliveryDateSequence>;
      try {
        preview = previewDeliveryDateSequence(state.lastBusinessDate, effectiveAt, next);
      } catch (error) {
        if (error instanceof RangeError) {
          throw new AppError(409, API_ERROR_CODES.TIMEZONE_SEQUENCE_INVALID, SETTINGS_TIMEZONE_ERROR);
        }
        throw error;
      }
      await assertUnusedSequenceDates([preview.firstDeliveryDate, preview.secondDeliveryDate], session);

      await SettingsRevision.findOneAndUpdate(
        { effectiveAt },
        {
          $set: { revision: state.revisionCounter, ...next },
          $setOnInsert: { effectiveAt },
        },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
      );
    });
  } finally {
    await session.endSession();
  }
  return getSettings(now);
}
