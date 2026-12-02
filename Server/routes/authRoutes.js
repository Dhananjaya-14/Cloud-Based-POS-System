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

const router = express.Router();

router.post("/login", login);
router.post("/refresh", refresh);
// Logout only needs the refresh token, so it still works after the access token expired
router.post("/logout", logout);
router.post("/logout-all", requireAuth, logoutAll);
router.post("/forgot-password", forgotPassword);
router.post("/reset-password", resetPassword);

export default router;
