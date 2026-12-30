import express from "express";
import { getCashierDashboardStats } from "../controllers/dashboardController.js";
import { requireAuth, requireCashierOrAbove } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(requireAuth, requireCashierOrAbove);

router.get("/stats", getCashierDashboardStats);

export default router;
