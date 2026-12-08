import mongoose, { type ClientSession } from "mongoose";
import { OrderGenerationRun } from "../orders/order-generation.model";
import { addBusinessDays, businessTimeAt, instantAtBusinessTime } from "../../utils/business-time";
import { DEFAULT_APP_SETTINGS } from "./settings.constants";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "./settings.model";
import type { BusinessSettingsSnapshot } from "./business-calendar";

const BASELINE_REVISION = 0;
const BASELINE_EFFECTIVE_AT = new Date(0);

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === 11000;
}

function settingsSnapshot(settings: Record<string, unknown>): BusinessSettingsSnapshot {
  return {
    subscriptionCutoff: String(settings.subscriptionCutoff ?? DEFAULT_APP_SETTINGS.subscriptionCutoff),
    riderLockout: String(settings.riderLockout ?? DEFAULT_APP_SETTINGS.riderLockout),
    timezone: String(settings.timezone ?? DEFAULT_APP_SETTINGS.timezone),
  };
}

async function ensureCollections(): Promise<void> {
  await Promise.all([Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(), OrderGenerationRun.init()]);
}

export async function ensureSettingsBaseline(): Promise<void> {
  await ensureCollections();
  let state;
  try {
    state = await Settings.findOneAndUpdate(
      { _id: "app" },
      { $setOnInsert: { ...DEFAULT_APP_SETTINGS, calendarInitialized: false, revisionCounter: 0 } },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
    ).lean();
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    state = await Settings.findById("app").lean();
  }
  if (!state) throw new Error("Application settings could not be initialized");
  try {
    await SettingsRevision.updateOne(
      { revision: BASELINE_REVISION },
      { $setOnInsert: { revision: BASELINE_REVISION, effectiveAt: BASELINE_EFFECTIVE_AT, ...settingsSnapshot(state) } },
      { upsert: true },
    );
  } catch (error) {
    if (!isDuplicateKeyError(error) || !(await SettingsRevision.exists({ revision: BASELINE_REVISION }))) throw error;
  }
}

async function revisionAt(instant: Date, session?: ClientSession, exclusive = false) {
  const filter = { effectiveAt: exclusive ? { $lt: instant } : { $lte: instant } };
  let query = SettingsRevision.findOne(filter).sort({ effectiveAt: -1 });
  if (session) query = query.session(session);
  const revision = await query.lean();
  if (revision) return revision;
  throw new Error("Baseline application settings revision is missing");
}

async function initializeCalendar(now: Date): Promise<void> {
  await ensureSettingsBaseline();
  const stateExists = await Settings.exists({ _id: "app", calendarInitialized: true });
  if (stateExists) return;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const existingState = await Settings.findById("app").session(session).lean();
      const defaults = settingsSnapshot((existingState ?? DEFAULT_APP_SETTINGS) as unknown as Record<string, unknown>);
      await Settings.findOneAndUpdate(
        { _id: "app" },
        { $setOnInsert: { ...defaults, calendarInitialized: false, revisionCounter: 0 } },
        { upsert: true, returnDocument: "after", setDefaultsOnInsert: true, session },
      );
      await SettingsRevision.updateOne(
        { revision: BASELINE_REVISION },
        { $setOnInsert: { revision: BASELINE_REVISION, effectiveAt: BASELINE_EFFECTIVE_AT, ...defaults } },
        { upsert: true, session },
      );

      const state = await Settings.findById("app").session(session).lean();
      if (!state || state.calendarInitialized) return;

      const latestRun = await OrderGenerationRun.findOne({}).sort({ businessDate: -1 }).session(session).lean();
      let anchorAt: Date;
      let anchorBusinessDate: string;
      if (latestRun) {
        anchorAt = latestRun.cutoffAt;
        anchorBusinessDate = latestRun.businessDate;
      } else {
        const current = await revisionAt(now, session);
        const local = businessTimeAt(now, current.timezone);
        const todayCutoff = instantAtBusinessTime(local.date, current.subscriptionCutoff, current.timezone);
        const latestDueDate = now.getTime() >= todayCutoff.getTime() ? local.date : addBusinessDays(local.date, -1);
        const anchorDate = addBusinessDays(latestDueDate, -1);
        anchorAt = instantAtBusinessTime(anchorDate, current.subscriptionCutoff, current.timezone);
        anchorBusinessDate = addBusinessDays(anchorDate, 1);
      }

      const initialized = await Settings.updateOne(
        { _id: "app", calendarInitialized: { $ne: true } },
        { $set: { calendarInitialized: true, lastCutoffAt: anchorAt, lastBusinessDate: anchorBusinessDate } },
        { session },
      );
      if (initialized.modifiedCount !== 1) return;
      await BusinessCutoffEvent.updateOne(
        { cutoffAt: anchorAt },
        { $setOnInsert: { cutoffAt: anchorAt, deliveryDate: anchorBusinessDate, settingsRevision: BASELINE_REVISION, isAnchor: true } },
        { upsert: true, session },
      );
    });
  } finally {
    await session.endSession();
  }
}

async function nextCutoffEventAfter(cutoffAt: Date, session: ClientSession) {
  const active = await revisionAt(cutoffAt, session);
  const localDate = businessTimeAt(cutoffAt, active.timezone).date;
  let candidate = instantAtBusinessTime(localDate, active.subscriptionCutoff, active.timezone);
  while (candidate.getTime() <= cutoffAt.getTime()) {
    candidate = instantAtBusinessTime(addBusinessDays(businessTimeAt(candidate, active.timezone).date, 1), active.subscriptionCutoff, active.timezone);
  }

  const scheduledRevision = await SettingsRevision.findOne({ effectiveAt: { $gt: cutoffAt } })
    .sort({ effectiveAt: 1 }).session(session).lean();
  if (scheduledRevision && scheduledRevision.effectiveAt.getTime() <= candidate.getTime()) {
    candidate = scheduledRevision.effectiveAt;
  }
  return candidate;
}

export async function advanceBusinessCalendar(now = new Date()): Promise<void> {
  await initializeCalendar(now);

  while (true) {
    const session = await mongoose.startSession();
    let advanced = false;
    try {
      await session.withTransaction(async () => {
        const state = await Settings.findById("app").session(session).lean();
        if (!state?.lastCutoffAt || !state.lastBusinessDate) throw new Error("Business calendar state is incomplete");
        const cutoffAt = await nextCutoffEventAfter(state.lastCutoffAt, session);
        if (cutoffAt.getTime() > now.getTime()) return;

        const eventRevision = await revisionAt(cutoffAt, session, true);
        const deliveryDate = addBusinessDays(state.lastBusinessDate, 1);
        const existingRun = await OrderGenerationRun.findOne({ businessDate: deliveryDate }).session(session).lean();
        if (existingRun && existingRun.cutoffAt.getTime() !== cutoffAt.getTime()) {
          throw new Error("A generation run already uses a different cutoff for this business date");
        }

        const result = await Settings.updateOne(
          { _id: "app", lastCutoffAt: state.lastCutoffAt, lastBusinessDate: state.lastBusinessDate },
        { $set: { lastCutoffAt: cutoffAt, lastBusinessDate: deliveryDate }, $inc: { calendarSequence: 1 } },
          { session },
        );
        if (result.modifiedCount !== 1) throw new Error("Business calendar changed while advancing a cutoff event");
        await BusinessCutoffEvent.updateOne(
          { cutoffAt },
          { $setOnInsert: { cutoffAt, deliveryDate, settingsRevision: eventRevision.revision, isAnchor: false } },
          { upsert: true, session },
        );
        advanced = true;
      });
    } finally {
      await session.endSession();
    }
    if (!advanced) return;
  }
}

export async function getActiveBusinessSettings(now = new Date()) {
  await advanceBusinessCalendar(now);
  const active = await revisionAt(now);
  const [state, pending] = await Promise.all([
    Settings.findById("app").lean(),
    SettingsRevision.findOne({ effectiveAt: { $gt: now } }).sort({ effectiveAt: 1 }).lean(),
  ]);
  if (!state?.lastBusinessDate) throw new Error("Business calendar state is incomplete");
  return {
    ...active,
    lastBusinessDate: state.lastBusinessDate,
    pendingRevision: pending ? {
      revision: pending.revision,
      effectiveAt: pending.effectiveAt,
      subscriptionCutoff: pending.subscriptionCutoff,
      riderLockout: pending.riderLockout,
      timezone: pending.timezone,
    } : null,
  };
}

export async function getGenerationCutoffContext(now = new Date()) {
  await advanceBusinessCalendar(now);
  const event = await BusinessCutoffEvent.findOne({ cutoffAt: { $lte: now } }).sort({ cutoffAt: -1 }).lean();
  if (!event) throw new Error("No logical cutoff event is available for generation");
  const revision = await SettingsRevision.findOne({ revision: event.settingsRevision }).lean();
  if (!revision) throw new Error("Cutoff event settings revision is missing");
  return {
    deliveryDate: event.deliveryDate,
    cutoffAt: event.cutoffAt,
    settingsRevision: revision.revision,
    settingsSnapshot: {
      subscriptionCutoff: revision.subscriptionCutoff,
      riderLockout: revision.riderLockout,
      timezone: revision.timezone,
    },
  };
}
