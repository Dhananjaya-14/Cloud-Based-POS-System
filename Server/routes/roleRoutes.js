import express from "express";
import {
  getRoles,
  getRoleById,
  createRole,
  updateRole,
  deleteRole,
} from "../controllers/roleController.js";
import { requireAuth, requireBranchAdminOrAdmin, requireSuperAdmin } from "../middleware/authMiddleware.js";

const router = express.Router();

// Apply auth + role check to all role routes
router.use(requireAuth, requireBranchAdminOrAdmin);

router.get("/", getRoles);
router.get("/:id", getRoleById);
// Roles are shared by every company: only the platform owner may change them
router.post("/", requireSuperAdmin, createRole);
router.put("/:id", requireSuperAdmin, updateRole);
router.delete("/:id", requireSuperAdmin, deleteRole);

export default router;
