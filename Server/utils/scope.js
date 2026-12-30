// utils/scope.js
//
// One shared place for "does this record belong to the logged-in user?".
// Company and branch always come from the login token (req.user), never from
// the request body or query string.
//
//   Super Admin   → everything
//   Admin         → every branch of their own company
//   everyone else → their own branch only
//
// All helpers throw an error with a status code, which errorHandler turns
// into the response (404 is used for other companies' records so that IDs
// cannot be probed).

import pool from "../config/database.js";
import { ROLES } from "../middleware/authMiddleware.js";

export function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

export const roleOf = (req) => Number(req.user?.role_id);
export const isSuperAdmin = (req) => roleOf(req) === ROLES.SUPER_ADMIN;
export const isAdmin = (req) => roleOf(req) === ROLES.ADMIN;

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

// { role, com_id, b_id } taken from the token only
export function getScope(req) {
  return {
    role: roleOf(req),
    com_id: req.user?.com_id ?? null,
    b_id: req.user?.b_id ?? null,
  };
}

// Company of a branch (null when the branch does not exist)
export async function getBranchCompanyId(branchId, db = pool) {
  if (branchId == null || branchId === "") return null;
  const { rows } = await db.query('SELECT com_id FROM "Branch" WHERE "B_id" = $1', [branchId]);
  return rows[0]?.com_id ?? null;
}

// Throws unless the user may work with this company
export function assertCompanyAccess(req, companyId) {
  if (isSuperAdmin(req)) return;
  const { com_id } = getScope(req);
  if (!sameId(companyId, com_id)) throw httpError(404, "Record not found");
}

// Throws unless the user may work with this branch
export async function assertBranchAccess(req, branchId, db = pool) {
  if (isSuperAdmin(req)) return;
  const { role, com_id, b_id } = getScope(req);

  if (role === ROLES.ADMIN) {
    const branchCom = await getBranchCompanyId(branchId, db);
    if (branchCom == null || !sameId(branchCom, com_id)) throw httpError(404, "Record not found");
    return;
  }

  if (!sameId(branchId, b_id)) throw httpError(404, "Record not found");
}

// The branch a request should act on.
//  - branch-level roles: always their own branch (a different one is refused)
//  - Admin / Super Admin: the requested branch, after the access check
export async function resolveBranchId(req, requested, db = pool) {
  const { role, b_id } = getScope(req);
  const hasRequested = requested !== undefined && requested !== null && requested !== "";

  if (role !== ROLES.ADMIN && role !== ROLES.SUPER_ADMIN) {
    if (b_id == null) throw httpError(403, "No branch is assigned to this account.");
    if (hasRequested && !sameId(requested, b_id)) throw httpError(403, "You can only use your own branch.");
    return b_id;
  }

  if (!hasRequested) return null;
  await assertBranchAccess(req, requested, db);
  return requested;
}

// SQL fragment limiting a query to what the user may see.
//   branchCol: column holding the branch id, e.g. `o.b_id` or `o."B_id"`
// Returns { sql, params } where sql is "" (Super Admin) or "AND ..." using
// placeholders that start at `startIndex`.
export function branchScopeSql(req, branchCol, startIndex = 1) {
  if (isSuperAdmin(req)) return { sql: "", params: [] };
  const { role, com_id, b_id } = getScope(req);

  if (role === ROLES.ADMIN) {
    if (com_id == null) return { sql: "AND FALSE", params: [] };
    return {
      sql: `AND ${branchCol} IN (SELECT "B_id" FROM "Branch" WHERE com_id = $${startIndex})`,
      params: [com_id],
    };
  }

  if (b_id == null) return { sql: "AND FALSE", params: [] };
  return { sql: `AND ${branchCol} = $${startIndex}`, params: [b_id] };
}

// Loads an order and checks the user may access its branch.
export async function assertOrderAccess(req, orderId, db = pool) {
  const { rows } = await db.query('SELECT or_id, b_id FROM "ORDER" WHERE or_id = $1', [orderId]);
  if (rows.length === 0) throw httpError(404, "Order not found");
  await assertBranchAccess(req, rows[0].b_id, db);
  return rows[0];
}

// ── Express middleware ──────────────────────────────────────────────────────

// For POST bodies that carry b_id: branch-level roles are pinned to their own
// branch, Admins must name a branch of their company.
export function scopeBodyBranch(req, res, next) {
  resolveBranchId(req, req.body?.b_id)
    .then((branchId) => {
      if (branchId != null) req.body = { ...req.body, b_id: branchId };
      next();
    })
    .catch(next);
}

// For POST bodies that carry com_id: only a Super Admin can choose the company.
export function scopeBodyCompany(req, res, next) {
  if (!isSuperAdmin(req)) {
    const own = req.user?.com_id ?? null;
    if (own == null) return next(httpError(403, "No company is assigned to this account."));
    if (req.body?.com_id != null && !sameId(req.body.com_id, own)) {
      return next(httpError(403, "You can only use your own company."));
    }
    req.body = { ...req.body, com_id: own };
  }
  next();
}
