import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { env } from "../src/config/env";
import { OrderGenerationRun } from "../src/domains/orders/order-generation.model";
import { getActiveBusinessSettings } from "../src/domains/settings/business-calendar.service";
import { BusinessCutoffEvent, Settings, SettingsRevision } from "../src/domains/settings/settings.model";
import { patchSettings } from "../src/domains/settings/settings.service";

const runIntegration = process.env.RUN_SETTINGS_INTEGRATION_TESTS === "true";
const integrationDescribe = runIntegration ? describe : describe.skip;

integrationDescribe("effective settings and logical cutoff calendar", () => {
  beforeAll(async () => {
    await mongoose.connect(env.MONGODB_URI, { dbName: `worli_settings_test_${randomUUID().slice(0, 8)}` });
    await Promise.all([Settings.init(), SettingsRevision.init(), BusinessCutoffEvent.init(), OrderGenerationRun.init()]);
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([
      BusinessCutoffEvent.deleteMany({}), SettingsRevision.deleteMany({}), Settings.deleteMany({}), OrderGenerationRun.deleteMany({}),
    ]);
    await Settings.create({ _id: "app", subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
    await SettingsRevision.create({ revision: 0, effectiveAt: new Date(0), subscriptionCutoff: "20:00", riderLockout: "07:00", timezone: "Asia/Kolkata" });
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  it("activates a revision at its cutoff even when generation never executes", async () => {
    const before = new Date("2026-01-01T14:29:00.000Z");
    const cutoff = new Date("2026-01-01T14:30:00.000Z");
    await patchSettings({ timezone: "Pacific/Kiritimati" }, before);

    const scheduled = await getActiveBusinessSettings(before);
    expect(scheduled.timezone).toBe("Asia/Kolkata");
    expect(scheduled.pendingRevision?.effectiveAt.toISOString()).toBe(cutoff.toISOString());

    const active = await getActiveBusinessSettings(cutoff);
    expect(active.timezone).toBe("Pacific/Kiritimati");
    const event = await BusinessCutoffEvent.findOne({ cutoffAt: cutoff }).lean();
    expect(event).toMatchObject({ deliveryDate: "2026-01-02", settingsRevision: 0, isAnchor: false });
  });

  it("merges concurrent Admin patches targeting the same boundary", async () => {
    const before = new Date("2026-01-01T14:29:00.000Z");
    await getActiveBusinessSettings(before);
    await Promise.all([
      patchSettings({ subscriptionCutoff: "19:30" }, before),
      patchSettings({ riderLockout: "06:30" }, before),
    ]);

    const revisions = await SettingsRevision.find({ effectiveAt: { $gt: before } }).lean();
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ subscriptionCutoff: "19:30", riderLockout: "06:30", timezone: "Asia/Kolkata" });
    expect(revisions[0].effectiveAt.toISOString()).toBe("2026-01-01T14:30:00.000Z");
  });

  it("rejects timezone updates that would reuse an already scheduled delivery date", async () => {
    const before = new Date("2026-01-01T14:29:00.000Z");
    const calendar = await getActiveBusinessSettings(before);
    await OrderGenerationRun.create({
      businessDate: "2026-01-02",
      cutoffAt: new Date("2026-01-01T14:30:00.000Z"),
      status: "completed",
    });

    await expect(patchSettings({ timezone: "Pacific/Kiritimati" }, before))
      .rejects.toMatchObject({ statusCode: 409, code: "TIMEZONE_SEQUENCE_INVALID" });
    expect(calendar.lastBusinessDate).toBe("2026-01-01");
    expect(await SettingsRevision.countDocuments({ effectiveAt: { $gt: before } })).toBe(0);
  });
});
