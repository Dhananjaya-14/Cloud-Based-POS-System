import express from "express";
import { getOverview, getBranchStats } from "../controllers/statsController.js";
import { requireAuth, requireSuperAdmin } from "../middleware/authMiddleware.js";

const router = express.Router();

// Platform-wide totals across every company: Super Admin only
router.use(requireAuth, requireSuperAdmin);

router.get("/overview", getOverview);
router.get("/branches", getBranchStats);

export default router;
