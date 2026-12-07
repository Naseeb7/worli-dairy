import { AppError } from "../../middleware/error-handler";
import { Settings } from "./settings.model";

export async function getSettings() {
  const current = await Settings.findById("app").lean();
  if (current) return current;
  return Settings.create({ _id: "app" });
}
export async function patchSettings(input: { subscriptionCutoff?: string; riderLockout?: string; timezone?: string }) {
  const settings = await Settings.findByIdAndUpdate("app", { $set: input }, { new: true, upsert: true, runValidators: true });
  if (!settings) throw new AppError(500, "SETTINGS_UNAVAILABLE", "Application settings are unavailable");
  return settings;
}
