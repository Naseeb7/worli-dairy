import { nextCutoffAfter, previewDeliveryDateSequence } from "../src/domains/settings/business-calendar";
import { businessTimeAt } from "../src/utils/business-time";

describe("business calendar timezone transitions", () => {
  const activationAt = new Date("2026-01-01T14:30:00.000Z");

  it("preserves consecutive delivery dates when the new timezone has a different local date", () => {
    const previousLocal = businessTimeAt(activationAt, "Asia/Kolkata");
    const nextSettings = { subscriptionCutoff: "05:00", riderLockout: "07:00", timezone: "Pacific/Kiritimati" };
    const changedLocal = businessTimeAt(activationAt, nextSettings.timezone);
    const sequence = previewDeliveryDateSequence("2026-01-02", activationAt, nextSettings);

    expect(previousLocal.date).toBe("2026-01-01");
    expect(changedLocal.date).toBe("2026-01-02");
    expect(sequence.firstDeliveryDate).toBe("2026-01-03");
    expect(sequence.secondDeliveryDate).toBe("2026-01-04");
    expect(sequence.firstCutoffAt.getTime()).toBeGreaterThan(activationAt.getTime());
    expect(sequence.secondCutoffAt.getTime()).toBeGreaterThan(sequence.firstCutoffAt.getTime());
  });

  it("advances an already-passed local cutoff to the next cutoff without reusing a delivery date", () => {
    const earlyCutoffBoundary = new Date("2026-01-01T02:30:00.000Z");
    const settings = { subscriptionCutoff: "01:00", riderLockout: "07:00", timezone: "America/Adak" };
    const first = nextCutoffAfter(earlyCutoffBoundary, settings);
    const sequence = previewDeliveryDateSequence("2026-01-02", earlyCutoffBoundary, settings);

    expect(businessTimeAt(earlyCutoffBoundary, settings.timezone).date).toBe("2025-12-31");
    expect(first.getTime()).toBeGreaterThan(earlyCutoffBoundary.getTime());
    expect(sequence.firstDeliveryDate).toBe("2026-01-03");
    expect(sequence.secondDeliveryDate).toBe("2026-01-04");
    expect(sequence.secondCutoffAt.getTime()).toBeGreaterThan(sequence.firstCutoffAt.getTime());
  });
});
