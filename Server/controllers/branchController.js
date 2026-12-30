// Server/controllers/branchController.js
import pool from "../config/database.js";
import { ROLES } from "../middleware/authMiddleware.js";
import { BRANCH_SOCKET_ROOM, emitSocketEvent, SOCKET_EVENTS } from "../utils/socket.js";
import { assertBranchAccess, isSuperAdmin } from "../utils/scope.js";

import { isUuid, parseId } from "../utils/ids.js";
function getActorMeta(req) {
  return {
    actor_id: req.user?.u_id ?? null,
    actor_name: [req.user?.u_fname, req.user?.u_lname].filter(Boolean).join(" ") || req.user?.u_email || "Admin",
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9\s\-().]{7,25}$/;

function isValidPhone(val) {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  if (!PHONE_RE.test(trimmed)) return false;
  if (trimmed.includes("+") && !trimmed.startsWith("+")) return false;
  if ((trimmed.match(/\+/g) || []).length > 1) return false;

  const normalized = trimmed.replace(/[\s\-().]/g, "");
  const digits = trimmed.replace(/\D/g, "");

  if (normalized.startsWith("+94")) {
    return digits.length === 11;
  }
  if (normalized.startsWith("0")) {
    return digits.length === 10;
  }
  return false;
}

function sanitizeStr(val, max = 255) {
  if (typeof val !== "string") return null;

  const t = val.trim();

  return t.length > 0 && t.length <= max ? t : null;
}

function validateBranchFields({
  B_name,
  B_email,
  B_conNo,
  B_address,
  com_id,
}) {
  const errors = [];

  if (!sanitizeStr(B_name)) {
    errors.push(
      "Branch name is required and must be under 255 characters.",
    );
  }

  if (!B_email || !EMAIL_RE.test(B_email.trim())) {
    errors.push("A valid branch email address is required.");
  }

  if (!B_conNo || !isValidPhone(B_conNo)) {
    errors.push("A valid contact number is required: must start with +94 (11 digits) or 0 (10 digits).");
  }

  if (!sanitizeStr(B_address)) {
    errors.push(
      "Branch address is required and must be under 255 characters.",
    );
  }

  if (!com_id || !isUuid(com_id)) {
    errors.push("A valid company (com_id) is required.");
  }

  return errors;
}

const BRANCH_COLS = `"B_id", "B_name", "B_email", "B_conNo", "B_address", "com_id", "B_status"`;

// GET /api/branches
export async function getBranches(req, res, next) {
  try {
    const { role_id, com_id, b_id } = req.user;

    let query = `
      SELECT b.*, c."com_name",
             (SELECT u."u_id"   FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "U_id",
             (SELECT u."u_fname" FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "u_fname",
             (SELECT u."u_lname" FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "u_lname"
      FROM "Branch" b
      LEFT JOIN "Company" c ON b."com_id" = c."com_id"
    `;

    const params = [];

    if (role_id === ROLES.SUPER_ADMIN) {
      // all companies
    } else if (role_id === ROLES.ADMIN) {
      query += ` WHERE b."com_id" = $1`;
      params.push(com_id ?? null);
    } else {
      // Branch Admin, Cashier, ...: only their own branch
      query += ` WHERE b."B_id" = $1`;
      params.push(b_id ?? null);
    }

    query += ` ORDER BY b."B_id"`;

    const result = await pool.query(query, params);

    res.json(result.rows);
  } catch (err) {
    next(err);
  }
}

// GET /api/branches/:id
export async function getBranchById(req, res, next) {
  try {
    const { id } = req.params;
    const { role_id, b_id, com_id } = req.user || {};

    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid branch ID.");
    }

    const branchId = parseId(id);

    // Check permissions for non-admin roles
    if (
      role_id === ROLES.BRANCH_ADMIN ||
      role_id === ROLES.CASHIER ||
      role_id === ROLES.WAITER ||
      role_id === ROLES.KITCHEN_STAFF
    ) {
      if (b_id == null || parseId(b_id) !== branchId) {
        return res.status(403).json({
          message: "You can only access your assigned branch.",
        });
      }
    }

    // Build query with optional company filter for admin
    let query = `
      SELECT b.*, c."com_name",
             (SELECT u."u_id"   FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "U_id",
             (SELECT u."u_fname" FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "u_fname",
             (SELECT u."u_lname" FROM "User" u WHERE u."B_id" = b."B_id" AND u."role_id" = 1 LIMIT 1) AS "u_lname"
      FROM "Branch" b
      LEFT JOIN "Company" c ON b."com_id" = c."com_id"
      WHERE b."B_id" = $1
    `;

    const queryParams = [branchId];

    // Admins only see branches of their own company
    if (role_id === ROLES.ADMIN) {
      query += ` AND b."com_id" = $2`;
      queryParams.push(com_id ?? null);
    }

    const result = await pool.query(query, queryParams);

    if (result.rows.length === 0) {
      res.status(404);
      throw new Error(
        "Branch not found. It may have been removed or never existed.",
      );
    }

    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
}

// POST /api/branches
export async function createBranch(req, res, next) {
  try {
    const { B_name, B_email, B_conNo, B_address } = req.body;
    // An Admin can only create branches in their own company
    const com_id = isSuperAdmin(req) ? req.body.com_id : req.user?.com_id;

    const errors = validateBranchFields({
      B_name,
      B_email,
      B_conNo,
      B_address,
      com_id,
    });

    if (errors.length > 0) {
      return res.status(400).json({
        message:
          "Please fix the following issues before creating the branch.",
        errors,
      });
    }

    // Verify that the company is active
    const companyCheck = await pool.query(
      'SELECT "c_status" FROM "Company" WHERE "com_id" = $1',
      [com_id]
    );

    if (companyCheck.rows.length === 0) {
      return res.status(404).json({
        message: "Please fix the following issues before creating the branch.",
        errors: ["The selected company does not exist."],
      });
    }

    if (!companyCheck.rows[0].c_status) {
      return res.status(400).json({
        message: "Please fix the following issues before creating the branch.",
        errors: ["Cannot create or assign a branch to an inactive company."],
      });
    }

    const result = await pool.query(
      `
      INSERT INTO "Branch"
      ("B_name", "B_email", "B_conNo", "B_address", "com_id")
      VALUES ($1, $2, $3, $4, $5)
      RETURNING ${BRANCH_COLS}
      `,
      [
        sanitizeStr(B_name),
        B_email.trim().toLowerCase(),
        B_conNo.trim(),
        sanitizeStr(B_address),
        parseId(com_id),
      ],
    );

    const newBranch = result.rows[0];
    const actorMeta = getActorMeta(req);

    // Emit realtime event to BRANCH_UPDATE_ROOM
    try {
      emitSocketEvent(SOCKET_EVENTS.BRANCH_CREATED, { 
        ...newBranch, 
        ...actorMeta,
        timestamp: new Date().toISOString()
      }, {
        room: BRANCH_SOCKET_ROOM,
      });
      
      // Also emit to company-specific room
      if (newBranch.com_id) {
        // Import dynamically to avoid circular dependency
        const { getCompanyRoom } = await import("../utils/socket.js");
        emitSocketEvent(SOCKET_EVENTS.BRANCH_CREATED, { 
          ...newBranch, 
          ...actorMeta,
          timestamp: new Date().toISOString()
        }, {
          room: getCompanyRoom(newBranch.com_id),
        });
      }
      
      console.log(`✅ Branch created event emitted: ${newBranch.B_name}`);
    } catch (e) {
      console.error("❌ Failed to emit branch:created", e);
    }

    res.status(201).json({
      ...newBranch,
      socketEmitted: true
    });
  } catch (err) {
    if (err?.code === "23505") {
      res.status(409);

      return next(
        new Error(
          "A branch with this email or contact number already exists.",
        ),
      );
    }

    if (err?.code === "23503") {
      res.status(400);

      return next(
        new Error(
          "The selected company no longer exists. Please check and try again.",
        ),
      );
    }

    next(err);
  }
}

// PUT /api/branches/:id
export async function updateBranch(req, res, next) {
  try {
    const { id } = req.params;

    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid branch ID.");
    }

    await assertBranchAccess(req, id); // must be a branch of the user's company

    const { B_name, B_email, B_conNo, B_address, status, B_status } = req.body;
    // Only a Super Admin may move a branch to another company
    const com_id = isSuperAdmin(req) ? req.body.com_id : undefined;
    // Accept both 'status' and 'B_status' from the client
    const newStatus = B_status !== undefined ? B_status : status;

    // Must send at least one field
    const hasAnyField = [
      B_name, B_email, B_conNo, B_address, com_id,
    ].some((v) => v !== undefined && v !== null && v !== "") || newStatus !== undefined;

    if (!hasAnyField) {
      return res.status(400).json({
        message: "Please provide at least one field to update.",
      });
    }

    // Validate only provided fields
    const fieldErrors = [];

    if (B_email !== undefined && !EMAIL_RE.test(B_email.trim())) {
      fieldErrors.push("A valid email address is required.");
    }

    if (B_conNo !== undefined && !isValidPhone(B_conNo)) {
      fieldErrors.push(
        "A valid contact number is required: must start with +94 (11 digits) or 0 (10 digits).",
      );
    }

    if (B_name !== undefined && !sanitizeStr(B_name)) {
      fieldErrors.push(
        "Branch name must be between 1 and 255 characters.",
      );
    }

    if (B_address !== undefined && !sanitizeStr(B_address)) {
      fieldErrors.push(
        "Branch address must be between 1 and 255 characters.",
      );
    }

    if (com_id !== undefined && !isUuid(com_id)) {
      fieldErrors.push("A valid company (com_id) is required.");
    }

    if (fieldErrors.length > 0) {
      return res.status(400).json({
        message:
          "Please fix the following issues before updating the branch.",
        errors: fieldErrors,
      });
    }

    if (com_id !== undefined && com_id !== null) {
      const companyCheck = await pool.query(
        'SELECT "c_status" FROM "Company" WHERE "com_id" = $1',
        [com_id]
      );

      if (companyCheck.rows.length === 0) {
        return res.status(404).json({
          message: "Please fix the following issues before updating the branch.",
          errors: ["The selected company does not exist."],
        });
      }

      if (!companyCheck.rows[0].c_status) {
        return res.status(400).json({
          message: "Please fix the following issues before updating the branch.",
          errors: ["Cannot create or assign a branch to an inactive company."],
        });
      }
    }

    const existing = await pool.query(
      `
      SELECT "B_id"
      FROM "Branch"
      WHERE "B_id" = $1
      `,
      [id],
    );

    if (existing.rows.length === 0) {
      res.status(404);

      throw new Error(
        "Branch not found. It may have been removed or never existed.",
      );
    }

    const result = await pool.query(
      `
      UPDATE "Branch"
      SET
        "B_name"    = COALESCE($1, "B_name"),
        "B_email"   = COALESCE($2, "B_email"),
        "B_conNo"   = COALESCE($3, "B_conNo"),
        "B_address" = COALESCE($4, "B_address"),
        "com_id"    = COALESCE($5, "com_id"),
        "B_status"  = CASE WHEN $7::boolean IS NOT NULL THEN $7::boolean ELSE "B_status" END
      WHERE "B_id" = $6
      RETURNING ${BRANCH_COLS}
      `,
      [
        B_name ? sanitizeStr(B_name) : null,
        B_email ? B_email.trim().toLowerCase() : null,
        B_conNo ? B_conNo.trim() : null,
        B_address ? sanitizeStr(B_address) : null,
        com_id ? parseId(com_id) : null,
        id,
        newStatus !== undefined ? Boolean(newStatus) : null,
      ],
    );

    const updatedBranch = result.rows[0];
    const actorMeta = getActorMeta(req);

    // Emit realtime update event
    try {
      emitSocketEvent(SOCKET_EVENTS.BRANCH_UPDATED, { 
        ...updatedBranch, 
        ...actorMeta,
        timestamp: new Date().toISOString()
      }, {
        room: BRANCH_SOCKET_ROOM,
      });
      
      // Also emit to company-specific room
      if (updatedBranch.com_id) {
        const { getCompanyRoom } = await import("../utils/socket.js");
        emitSocketEvent(SOCKET_EVENTS.BRANCH_UPDATED, { 
          ...updatedBranch, 
          ...actorMeta,
          timestamp: new Date().toISOString()
        }, {
          room: getCompanyRoom(updatedBranch.com_id),
        });
      }
      
      console.log(`✅ Branch updated event emitted: ${updatedBranch.B_name}`);
    } catch (e) {
      console.error("❌ Failed to emit branch:updated", e);
    }

    res.json({
      ...updatedBranch,
      socketEmitted: true
    });
  } catch (err) {
    if (err?.code === "23505") {
      res.status(409);

      return next(
        new Error(
          "A branch with this email or contact number already exists.",
        ),
      );
    }

    if (err?.code === "23503") {
      res.status(400);

      return next(
        new Error(
          "The selected company no longer exists. Please check and try again.",
        ),
      );
    }

    next(err);
  }
}

// DELETE /api/branches/:id
export async function deleteBranch(req, res, next) {
  try {
    const { id } = req.params;

    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid branch ID.");
    }

    await assertBranchAccess(req, id); // must be a branch of the user's company

    // Get branch info before deleting for emitting event
    const branchInfo = await pool.query(
      `
      SELECT "B_id", "B_name", "com_id" 
      FROM "Branch" 
      WHERE "B_id" = $1
      `,
      [id],
    );

    if (branchInfo.rows.length === 0) {
      res.status(404);
      throw new Error(
        "Branch not found. It may have been removed or never existed.",
      );
    }

    const result = await pool.query(
      `
      DELETE FROM "Branch"
      WHERE "B_id" = $1
      RETURNING "B_id"
      `,
      [id],
    );

    const actorMeta = getActorMeta(req);
    const branchData = branchInfo.rows[0];

    // Emit realtime delete event
    try {
      emitSocketEvent(
        SOCKET_EVENTS.BRANCH_DELETED,
        { 
          B_id: parseId(id), 
          ...branchData,
          ...actorMeta,
          timestamp: new Date().toISOString()
        },
        {
          room: BRANCH_SOCKET_ROOM,
        },
      );
      
      // Also emit to company-specific room
      if (branchData.com_id) {
        const { getCompanyRoom } = await import("../utils/socket.js");
        emitSocketEvent(
          SOCKET_EVENTS.BRANCH_DELETED,
          { 
            B_id: parseId(id), 
            ...branchData,
            ...actorMeta,
            timestamp: new Date().toISOString()
          },
          {
            room: getCompanyRoom(branchData.com_id),
          },
        );
      }
      
      console.log(`✅ Branch deleted event emitted: ${branchData.B_name}`);
    } catch (e) {
      console.error("❌ Failed to emit branch:deleted", e);
    }

    res.status(204).send();
  } catch (err) {
    if (err?.code === "23503") {
      res.status(400);

      return next(
        new Error(
          "This branch cannot be deleted because it still has active records linked to it.",
        ),
      );
    }

    next(err);
  }
}