import mongoose from "mongoose";

const settingsSchema = new mongoose.Schema({
  _id: { type: String, default: "app", required: true },
  subscriptionCutoff: { type: String, default: "20:00", match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  riderLockout: { type: String, default: "07:00", match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  timezone: { type: String, default: "Asia/Kolkata", required: true },
}, { timestamps: true, versionKey: false });
export const Settings = mongoose.models.Settings || mongoose.model("Settings", settingsSchema);
