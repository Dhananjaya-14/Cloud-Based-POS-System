import "dotenv/config";
import "./utils/asyncErrors.js";
import express from "express";
import cors from "cors";
import { createServer } from "http";
import { initializeSocket } from "./utils/socket.js";
import { activityLogger } from "./middleware/activityLogger.js";
import returnRoutes from "./routes/returnRoutes.js";
import drawerRoutes from "./routes/drawerRoutes.js";
import { checkDatabaseConnection } from "./config/database.js";
import { ensureRefreshTokenTable, purgeExpiredRefreshTokens } from "./utils/tokenService.js";
import { ensurePayherePendingTable } from "./controllers/payhereController.js";
import { corsOrigin } from "./utils/corsOrigins.js";



// ─────────────────────────────────────────────
// ROUTE IMPORTS
// ─────────────────────────────────────────────

// Auth
import authRoutes from "./routes/authRoutes.js";

// User Management
import userRoutes from "./routes/userRoutes.js";
import roleRoutes from "./routes/roleRoutes.js";

// Company & Branch
import companyRoutes from "./routes/companyRoutes.js";
import branchRoutes from "./routes/branchRoutes.js";

// Customers
import customerRoutes from "./routes/customerRoutes.js";

// Tables
import tableRoutes from "./routes/tableRoutes.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";
import tableAssignmentRoutes from "./routes/tableAssignmentRoutes.js";
import reservationRoutes from "./routes/reservationRoutes.js";
import waiterRoutes from "./modules/waiter/waiterRoutes.js";
import kitchenRoutes from "./modules/kitchen/kitchenRoutes.js";

// Products & Categories
import categoryRoutes from "./routes/categoryRoutes.js";
import branchProductRoutes from "./routes/branchProductRoutes.js";
import recipeRoutes from "./modules/inventory/routes/recipeRouter.js";

// Raw Materials & Inventory
import rawMaterialRoutes from "./modules/inventory/routes/rawMaterialRoutes.js";
import wasteRoutes from "./modules/inventory/routes/wasteRoutes.js";

// Suppliers & Purchasing
import supplierRoutes from "./modules/inventory/routes/supplierRoutes.js";
import purchaseOrderRoutes from "./modules/inventory/routes/purchaseOrderRoutes.js";
import purchaseItemRoutes from "./modules/inventory/routes/purchaseItemRoutes.js";
import supplierPaymentRoutes from "./modules/inventory/routes/supplierPaymentRoutes.js";

// Orders & Payments
import orderRoutes from "./routes/orderRoutes.js";
import orderItemRoutes from "./routes/orderItemRoutes.js";
import paymentRoutes from "./routes/paymentRoutes.js";
import discountRoutes from "./modules/promotions/discountRoutes.js";

// Delivery & Terminals
import deliveryRoutes from "./routes/deliveryRoutes.js";
import terminalRoutes from "./routes/terminalRoutes.js";
import productRoutes from "./routes/productRoutes.js";

//stats
import statsRoutes from "./routes/statsRoutes.js";

import dashboardRoutes from "./routes/dashboardRoutes.js";
import reportRoutes from "./modules/reports/reportRoutes.js";
import payhereRoutes from "./routes/payhereRoutes.js";
import activityLogRoutes from "./routes/activityLogRoutes.js";
import packageRoutes from "./routes/packageRoutes.js";

// ─────────────────────────────────────────────
// APP INIT
// ─────────────────────────────────────────────
const app = express();

// Behind a reverse proxy / load balancer, set TRUST_PROXY (e.g. 1) so req.ip
// is the real client IP (used by rate limiting and session records).
if (process.env.TRUST_PROXY) {
  const hops = Number(process.env.TRUST_PROXY);
  app.set("trust proxy", Number.isNaN(hops) ? process.env.TRUST_PROXY : hops);
}

// ─────────────────────────────────────────────
// GLOBAL MIDDLEWARE
// ─────────────────────────────────────────────
app.use(
  cors({
    origin: corsOrigin,
    credentials: true,
  }),
);
app.use(express.json({ limit: "5mb" }));
// PayHere notify sends application/x-www-form-urlencoded
app.use(express.urlencoded({ extended: true, limit: "5mb" }));
app.use(activityLogger);

// ─────────────────────────────────────────────
// HEALTH CHECK
// ─────────────────────────────────────────────
app.get("/", (req, res) => {
  res.json({ message: "Server is running!" });
});

// ─────────────────────────────────────────────
// API ROUTES
// ─────────────────────────────────────────────

// -- Auth
app.use("/api/auth", authRoutes);

// -- User Management
app.use("/api/users", userRoutes);
app.use("/api/roles", roleRoutes);

// -- Company & Branch
app.use("/api/companies", companyRoutes);
app.use("/api/branches", branchRoutes);

// -- Customers
app.use("/api/customers", customerRoutes);

// -- Tables
app.use("/api/tables", tableRoutes);
app.use("/api/table-assignments", tableAssignmentRoutes);
app.use("/api/reservations", reservationRoutes);
app.use("/api/waiter", waiterRoutes);

// -- Products & Categories
app.use("/api/categories", categoryRoutes);
app.use("/api/products", productRoutes);
app.use("/api/branch_products", branchProductRoutes);
app.use("/api/recipes", recipeRoutes);

// -- Raw Materials & Inventory
app.use("/api/raw-materials", rawMaterialRoutes);
app.use("/api/waste", wasteRoutes);

// -- Suppliers & Purchasing
app.use("/api/suppliers", supplierRoutes);
app.use("/api/purchase-orders", purchaseOrderRoutes);
app.use("/api/purchase-items", purchaseItemRoutes);
app.use("/api/supplier-payments", supplierPaymentRoutes);

// -- Orders & Payments
app.use("/api/orders", orderRoutes);
app.use("/api/order-items", orderItemRoutes);
app.use("/api/kitchen", kitchenRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/drawer", drawerRoutes);
app.use("/api/discounts", discountRoutes);

// -- Delivery & Terminals
app.use("/api/deliveries", deliveryRoutes);
app.use("/api/terminals", terminalRoutes);


//Cashier  Dashboard Stats
app.use("/api/dashboard", dashboardRoutes);

// Stats
app.use("/api/stats", statsRoutes);

//Reports
app.use("/api/reports", reportRoutes);

// PayHere Payment Gateway
app.use("/api/payhere", payhereRoutes);

// Activity logs
app.use("/api/activity-logs", activityLogRoutes);

// SaaS Package Management
app.use("/api/packages", packageRoutes);

//Return
app.use("/api/returns", returnRoutes);

// ─────────────────────────────────────────────
// ERROR HANDLING (must be last)
// ─────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

// ─────────────────────────────────────────────
// START SERVER
// ─────────────────────────────────────────────
const PORT = process.env.PORT || 5001; // not 5000: macOS AirPlay Receiver uses it

// Create HTTP server and initialize Socket.IO
const httpServer = createServer(app);
initializeSocket(httpServer);

// Log crashes outside a request (background jobs, socket handlers)
process.on("unhandledRejection", (reason) => {
  console.error("✗ Unhandled promise rejection:", reason);
});
process.on("uncaughtException", (err) => {
  console.error("✗ Uncaught exception:", err);
  process.exit(1); // state is unknown after this: restart cleanly
});

httpServer.on("error", (err) => {
  console.error(
    err.code === "EADDRINUSE"
      ? `✗ Port ${PORT} is already in use. Stop the other process or set PORT in .env`
      : `✗ Server failed to start: ${err.message}`,
  );
  process.exit(1);
});

httpServer.listen(PORT, async () => {
  console.log(`Server running on port ${PORT}`);
  const dbOk = await checkDatabaseConnection();
  if (dbOk) {
    try {
      await ensureRefreshTokenTable();
      console.log("✓ RefreshToken table ready");
      await ensurePayherePendingTable();
      console.log("✓ PayHere pending-payment table ready");

      // Remove expired refresh tokens now and once a day.
      const purge = () =>
        purgeExpiredRefreshTokens()
          .then((n) => n > 0 && console.log(`✓ Purged ${n} expired refresh token(s)`))
          .catch((err) => console.error(`✗ Refresh token purge failed: ${err.message}`));
      purge();
      setInterval(purge, 24 * 60 * 60 * 1000).unref();
    } catch (err) {
      console.error(`✗ Could not prepare RefreshToken table: ${err.message}`);
    }
  }
});