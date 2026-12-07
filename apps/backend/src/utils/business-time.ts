export type BusinessTime = { date: string; time: string };

export function businessTimeAt(instant: Date, timezone: string): BusinessTime {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return { date: `${value.year}-${value.month}-${value.day}`, time: `${value.hour}:${value.minute}` };
}

export function addBusinessDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date) {
    throw new RangeError("Business date is invalid");
  }
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function instantAtBusinessTime(date: string, time: string, timezone: string): Date {
  const desiredLocalAsUtc = Date.parse(`${date}T${time}:00.000Z`);
  if (Number.isNaN(desiredLocalAsUtc)) throw new RangeError("Business date or time is invalid");

  let candidate = desiredLocalAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const local = businessTimeAt(new Date(candidate), timezone);
    const representedAsUtc = Date.parse(`${local.date}T${local.time}:00.000Z`);
    const adjustment = desiredLocalAsUtc - representedAsUtc;
    candidate += adjustment;
    if (adjustment === 0) return new Date(candidate);
  }
  throw new RangeError("Business time could not be resolved in the configured timezone");
}
