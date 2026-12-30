import { verifyAccessToken } from "../utils/tokenService.js";

// ─────────────────────────────────────────────
// TOKEN EXTRACTION
// ─────────────────────────────────────────────
function extractToken(req) {
  const authHeader = req.headers.authorization;

  if (authHeader && typeof authHeader === "string") {
    if (authHeader.startsWith("Bearer ")) return authHeader.slice(7);
    return authHeader;
  }

  const headerToken = req.headers["x-access-token"];
  if (typeof headerToken === "string" && headerToken.length > 0)
    return headerToken;

  // Tokens in the URL (?token=) are not accepted: URLs end up in logs and history.

  return null;
}

// ─────────────────────────────────────────────
// AUTH MIDDLEWARE
// ─────────────────────────────────────────────
export function requireAuth(req, res, next) {
  const token = extractToken(req);

  if (!token) {
    return res.status(401).json({
      message: "Please log in to continue.",
    });
  }

  if (!process.env.JWT_SECRET) {
    console.error("[AUTH] JWT_SECRET is not set");
    return res.status(500).json({
      message: "Something went wrong on our end. Please try again later.",
    });
  }

  try {
    const decoded = verifyAccessToken(token);
    // Always a number, so every role check can compare with ===
    if (decoded.role_id != null) decoded.role_id = Number(decoded.role_id);
    req.user = decoded;
    return next();
  } catch (err) {
    const isExpired = err?.name === "TokenExpiredError";

    // code lets the client decide: TOKEN_EXPIRED → call /api/auth/refresh, else → log in
    return res.status(401).json({
      message: isExpired
        ? "Your session has expired. Please log in again."
        : "We couldn't verify your identity. Please log in again.",
      code: isExpired ? "TOKEN_EXPIRED" : "TOKEN_INVALID",
    });
  }
}

// ─────────────────────────────────────────────
// ROLE CONSTANTS
// ─────────────────────────────────────────────
export const ROLES = {
  SUPER_ADMIN: 6, //SLT
  ADMIN: 2, //company owner
  BRANCH_ADMIN: 1, // branch manager
  CASHIER: 3,
  WAITER: 8,
  KITCHEN_STAFF: 9,
};

// ─────────────────────────────────────────────
// ROLE MIDDLEWARE
// Super Admin (6) bypasses ALL role checks automatically.
// ─────────────────────────────────────────────
export function requireRole(allowedRoles, label) {
  return (req, res, next) => {
    // Coerce to Number in case JWT decoded role_id as a string
    const roleId = req.user?.role_id != null ? Number(req.user.role_id) : undefined;

    if (roleId === undefined || roleId === null || isNaN(roleId)) {
      return res.status(403).json({
        message:
          "Your account doesn't have a role assigned yet. Please contact your administrator.",
      });
    }

    // Super Admin can access every route — no further checks needed
    if (roleId === ROLES.SUPER_ADMIN) {
      return next();
    }

    if (!allowedRoles.includes(roleId)) {
      return res.status(403).json({
        message: `You don't have permission to perform this action. ${label} access is required.`,
      });
    }

    return next();
  };
}

// ─────────────────────────────────────────────
// READY-MADE HELPERS
// ─────────────────────────────────────────────

// Super Admin only
export const requireSuperAdmin = requireRole(
  [ROLES.SUPER_ADMIN],
  "Super Admin",
);

// Admin only
export const requireAdmin = requireRole([ROLES.ADMIN], "Admin");

// Branch Admin OR Admin
export const requireBranchAdminOrAdmin = requireRole(
  [ROLES.BRANCH_ADMIN, ROLES.ADMIN],
  "Branch Admin or Admin",
);

// Cashier OR Branch Admin OR Admin
export const requireCashierOrAbove = requireRole(
  [ROLES.CASHIER, ROLES.BRANCH_ADMIN, ROLES.ADMIN],
  "Cashier, Branch Admin, or Admin",
);

// Waiter OR Cashier OR Branch Admin OR Admin
export const requireWaiterOrAbove = requireRole(
  [ROLES.WAITER, ROLES.CASHIER, ROLES.KITCHEN_STAFF, ROLES.BRANCH_ADMIN, ROLES.ADMIN],
  "Waiter, Cashier, Kitchen Staff, Branch Admin, or Admin",
);
