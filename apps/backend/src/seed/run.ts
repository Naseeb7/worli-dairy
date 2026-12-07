import { connectDatabase } from "../config/database";
import mongoose from "mongoose";
import { seedCoreData } from "./seed";

async function main(): Promise<void> {
  try {
    await connectDatabase();
    await seedCoreData();
    console.log("Core demo data seeded. OTP: 123456");
  } catch (error) {
    console.error("Failed to seed core demo data:", error);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
void main();
