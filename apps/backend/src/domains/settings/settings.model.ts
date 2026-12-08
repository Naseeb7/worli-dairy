import mongoose from "mongoose";
import { DEFAULT_APP_SETTINGS } from "./settings.constants";

const settingsSchema = new mongoose.Schema({
  _id: { type: String, default: "app", required: true },
  subscriptionCutoff: { type: String, default: DEFAULT_APP_SETTINGS.subscriptionCutoff, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  riderLockout: { type: String, default: DEFAULT_APP_SETTINGS.riderLockout, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  timezone: { type: String, default: DEFAULT_APP_SETTINGS.timezone, required: true },
  revisionCounter: { type: Number, default: 0, required: true, min: 0 },
  calendarSequence: { type: Number, default: 0, required: true, min: 0, validate: Number.isSafeInteger },
  orderAdmissionSequence: { type: Number, default: 0, required: true, min: 0, validate: Number.isSafeInteger },
  calendarInitialized: { type: Boolean, default: false, required: true },
  lastCutoffAt: { type: Date },
  lastBusinessDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
}, { timestamps: true, versionKey: false });
export const Settings = mongoose.models.Settings || mongoose.model("Settings", settingsSchema);

const settingsRevisionSchema = new mongoose.Schema({
  revision: { type: Number, required: true, min: 0, validate: Number.isSafeInteger },
  effectiveAt: { type: Date, required: true },
  subscriptionCutoff: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  riderLockout: { type: String, required: true, match: /^([01]\d|2[0-3]):[0-5]\d$/ },
  timezone: { type: String, required: true },
}, { timestamps: true, versionKey: false });
settingsRevisionSchema.index({ effectiveAt: 1 }, { unique: true });
settingsRevisionSchema.index({ revision: 1 }, { unique: true });
export const SettingsRevision = mongoose.models.SettingsRevision
  || mongoose.model("SettingsRevision", settingsRevisionSchema);

const businessCutoffEventSchema = new mongoose.Schema({
  cutoffAt: { type: Date, required: true },
  deliveryDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  settingsRevision: { type: Number, required: true },
  isAnchor: { type: Boolean, default: false, required: true },
}, { timestamps: true, versionKey: false });
businessCutoffEventSchema.index({ cutoffAt: 1 }, { unique: true });
businessCutoffEventSchema.index({ deliveryDate: 1 }, { unique: true });
export const BusinessCutoffEvent = mongoose.models.BusinessCutoffEvent
  || mongoose.model("BusinessCutoffEvent", businessCutoffEventSchema);
