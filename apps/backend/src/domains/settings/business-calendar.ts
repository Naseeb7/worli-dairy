import { addBusinessDays, businessTimeAt, instantAtBusinessTime } from "../../utils/business-time";

export type BusinessSettingsSnapshot = {
  subscriptionCutoff: string;
  riderLockout: string;
  timezone: string;
};

export function nextCutoffAfter(instant: Date, settings: BusinessSettingsSnapshot): Date {
  let date = businessTimeAt(instant, settings.timezone).date;
  let cutoff = instantAtBusinessTime(date, settings.subscriptionCutoff, settings.timezone);
  while (cutoff.getTime() <= instant.getTime()) {
    date = addBusinessDays(date, 1);
    cutoff = instantAtBusinessTime(date, settings.subscriptionCutoff, settings.timezone);
  }
  return cutoff;
}

export function previewDeliveryDateSequence(
  lastBusinessDate: string,
  activationAt: Date,
  settingsAfterActivation: BusinessSettingsSnapshot,
): { firstDeliveryDate: string; secondDeliveryDate: string; firstCutoffAt: Date; secondCutoffAt: Date } {
  const firstCutoffAt = nextCutoffAfter(activationAt, settingsAfterActivation);
  const secondCutoffAt = nextCutoffAfter(firstCutoffAt, settingsAfterActivation);
  if (firstCutoffAt.getTime() <= activationAt.getTime() || secondCutoffAt.getTime() <= firstCutoffAt.getTime()) {
    throw new RangeError("Business cutoff sequence is not strictly increasing");
  }

  return {
    firstCutoffAt,
    secondCutoffAt,
    firstDeliveryDate: addBusinessDays(lastBusinessDate, 1),
    secondDeliveryDate: addBusinessDays(lastBusinessDate, 2),
  };
}
