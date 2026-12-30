import express from "express";
import {
    getSalesSummaryReport,
    getProductSalesReport,
    getRawMaterialStockReport,
    getRawMaterialConsumptionReport,
    getSalesDetailsReport,
    getBranchWiseSalesReport,
    getCashierPerformanceReport
} from "./reportController.js";

import {
  requireAuth,
  requireAdmin,
  requireBranchAdminOrAdmin,
  requireCashierOrAbove,
} from "../../middleware/authMiddleware.js";
import { requireModule } from "../../middleware/saasMiddleware.js";
import { scopeBodyBranch, scopeBodyCompany } from "../../utils/scope.js";

const router = express.Router();

router.use(requireAuth);
router.use(requireModule("has_reports"));

// The branch / company in the request is checked against the login, and
// branch-level roles always get their own branch.
router.post("/sales", requireBranchAdminOrAdmin, scopeBodyBranch, getSalesSummaryReport);
router.post("/productsales", requireBranchAdminOrAdmin, scopeBodyBranch, getProductSalesReport);
router.post("/rawmaterialstock", requireBranchAdminOrAdmin, scopeBodyBranch, getRawMaterialStockReport);
router.post("/rawmaterialconsumption", requireBranchAdminOrAdmin, scopeBodyBranch, getRawMaterialConsumptionReport);
router.post("/salesdetails", requireCashierOrAbove, scopeBodyBranch, getSalesDetailsReport);
router.post("/branchsales", requireAdmin, scopeBodyCompany, getBranchWiseSalesReport);
router.post("/cashierperformance", requireBranchAdminOrAdmin, scopeBodyBranch, getCashierPerformanceReport);

export default router;
