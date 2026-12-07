import { Router } from "express";
import { z } from "zod";
import { User } from "./user.model";
import { authenticate, authorizeRole } from "../../middleware/authenticate";

const router = Router();
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  const users = await User.find().select("name phone role isActive createdAt updatedAt").sort({ name: 1 }).lean();
  res.json({ success: true, data: users });
});
export default router;
