import express from "express";
import { requireAuth, requireBranchAdminOrAdmin } from "../middleware/authMiddleware.js";
import {
  getCategories,
  getCategoryById,
  createCategory,
  updateCategory,
  deleteCategory,
} from "../controllers/categoryController.js";

const router = express.Router();

// Protect all category endpoints
router.use(requireAuth);

router.get("/", getCategories);
router.get("/:id", getCategoryById);
// Categories are shared data: only managers may change them
router.post("/", requireBranchAdminOrAdmin, createCategory);
router.put("/:id", requireBranchAdminOrAdmin, updateCategory);
router.delete("/:id", requireBranchAdminOrAdmin, deleteCategory);

export default router;

