import { Router } from "express";
import { authenticate, authorizeRole } from "../../middleware/authenticate";
import { User } from "./user.model";
import { sendSuccess } from "../../utils/api-response";

const router = Router();
router.get("/", authenticate, authorizeRole("admin"), async (_req, res) => {
  const users = await User.find().select("name phone role isActive createdAt updatedAt").sort({ name: 1 }).lean();
  sendSuccess(res, users);
});
export default router;
