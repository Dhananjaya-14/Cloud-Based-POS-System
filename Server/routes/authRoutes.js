import express from "express";
import {
	forgotPassword,
	login,
	logout,
	logoutAll,
	refresh,
	resetPassword,
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import {
	loginRateLimit,
	passwordResetRateLimit,
	refreshRateLimit,
} from "../middleware/rateLimit.js";

const router = express.Router();

router.post("/login", loginRateLimit, login);
router.post("/refresh", refreshRateLimit, refresh);
// Logout only needs the refresh token, so it still works after the access token expired
router.post("/logout", logout);
router.post("/logout-all", requireAuth, logoutAll);
router.post("/forgot-password", passwordResetRateLimit, forgotPassword);
router.post("/reset-password", passwordResetRateLimit, resetPassword);

export default router;
