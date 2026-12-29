// Server/controllers/productController.js
import pool from "../config/database.js";
import { ROLES } from "../middleware/authMiddleware.js";
import { getIO, SOCKET_EVENTS, getBranchInventoryRoom } from "../utils/socket.js";

import { isUuid, parseId } from "../utils/ids.js";
function normalizeComId(body) {
  // Support both `com_id` (API-friendly) and `Com_id` (exact DB column).
  return body?.com_id ?? body?.Com_id;
}

function fieldOrNull(value) {
  // Convert `undefined` -> null (so COALESCE keeps the existing DB value),
  // but preserve valid falsy values like 0.
  return value === undefined ? null : value;
}

function isPositiveInt(value) {
  // Check if value is a valid positive integer.
  const n = Number(value);
  return Number.isInteger(n) && n > 0;
}

function isNonNegativeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0;
}

function getActorMeta(req) {
  return {
    actor_id: req.user?.u_id ?? null,
    actor_name: [req.user?.u_fname, req.user?.u_lname].filter(Boolean).join(" ") || req.user?.u_email || "Admin",
  };
}

// GET /api/products
export async function getProducts(req, res, next) {
  try {
    const { role_id, com_id } = req.user;
    
    let result;
    if (role_id === ROLES.SUPER_ADMIN) {
      result = await pool.query(
        `SELECT 
          p."pro_id", 
          p."pro_name", 
          p."pro_qty", 
          p."pro_price", 
          p." pro_image" AS "pro_image", 
          p."Com_id" AS "com_id", 
          p."cat_id", 
          c."cat_name", 
          p."add_ons", 
          p."stations", 
          p."product_type",
          COALESCE(disc.discount_value, 0) AS "discount_value",
          disc.value_type,
          disc.discount_name
        FROM "public"."Product" p 
        LEFT JOIN "public"."category" c ON p."cat_id" = c."cat_id"
        LEFT JOIN LATERAL (
          SELECT 
            d.discount_id,
            d.discount_name,
            d.discount_value,
            d.value_type,
            d.discount_type
          FROM "public"."discount" d
          JOIN "public"."Branch_Product" bp ON d."Bpro_id" = bp."Bpro_id"
          WHERE bp."pro_id" = p."pro_id"
            AND (d.discount_type = 'product' OR d.discount_type IS NULL)
            AND (d.is_active = true OR d.is_active IS NULL)
            AND (d.start_date IS NULL OR d.start_date <= CURRENT_DATE)
            AND (d.end_date IS NULL OR d.end_date >= CURRENT_DATE)
            AND (d.max_uses IS NULL OR d.uses_count < d.max_uses)
          ORDER BY 
            d.discount_value DESC, 
            d.discount_id DESC
          LIMIT 1
        ) disc ON true
        ORDER BY p."pro_id"`
      );
    } else {
      result = await pool.query(
        `SELECT 
          p."pro_id", 
          p."pro_name", 
          p."pro_qty", 
          p."pro_price", 
          p." pro_image" AS "pro_image", 
          p."Com_id" AS "com_id", 
          p."cat_id", 
          c."cat_name", 
          p."add_ons", 
          p."stations", 
          p."product_type",
          COALESCE(disc.discount_value, 0) AS "discount_value",
          disc.value_type,
          disc.discount_name
        FROM "public"."Product" p 
        LEFT JOIN "public"."category" c ON p."cat_id" = c."cat_id"
        LEFT JOIN LATERAL (
          SELECT 
            d.discount_id,
            d.discount_name,
            d.discount_value,
            d.value_type,
            d.discount_type
          FROM "public"."discount" d
          JOIN "public"."Branch_Product" bp ON d."Bpro_id" = bp."Bpro_id"
          WHERE bp."pro_id" = p."pro_id"
            AND (d.discount_type = 'product' OR d.discount_type IS NULL)
            AND (d.is_active = true OR d.is_active IS NULL)
            AND (d.start_date IS NULL OR d.start_date <= CURRENT_DATE)
            AND (d.end_date IS NULL OR d.end_date >= CURRENT_DATE)
            AND (d.max_uses IS NULL OR d.uses_count < d.max_uses)
          ORDER BY 
            d.discount_value DESC, 
            d.discount_id DESC
          LIMIT 1
        ) disc ON true
        WHERE p."Com_id" = $1 
        ORDER BY p."pro_id"`,
        [com_id]
      );
    }
    res.json(result.rows);
  } catch (err) {
    next(err);
  }
}

// GET /api/products/:id
export async function getProductById(req, res, next) {
  try {
    const { id } = req.params;
    const { role_id, com_id } = req.user;
    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid product id");
    }

    let query = `
      SELECT 
        p."pro_id", 
        p."pro_name", 
        p."pro_qty", 
        p."pro_price", 
        p." pro_image" AS "pro_image", 
        p."Com_id" AS "com_id", 
        p."cat_id", 
        c."cat_name", 
        p."add_ons", 
        p."stations",
        p."product_type",
        COALESCE(disc.discount_value, 0) AS "discount_value",
        disc.value_type,
        disc.discount_name
      FROM "public"."Product" p 
      LEFT JOIN "public"."category" c ON p."cat_id" = c."cat_id"
      LEFT JOIN LATERAL (
        SELECT 
          d.discount_id,
          d.discount_name,
          d.discount_value,
          d.value_type,
          d.discount_type
        FROM "public"."discount" d
        JOIN "public"."Branch_Product" bp ON d."Bpro_id" = bp."Bpro_id"
        WHERE bp."pro_id" = p."pro_id"
          AND (d.discount_type = 'product' OR d.discount_type IS NULL)
          AND (d.is_active = true OR d.is_active IS NULL)
          AND (d.start_date IS NULL OR d.start_date <= CURRENT_DATE)
          AND (d.end_date IS NULL OR d.end_date >= CURRENT_DATE)
          AND (d.max_uses IS NULL OR d.uses_count < d.max_uses)
        ORDER BY 
          d.discount_value DESC, 
          d.discount_id DESC
        LIMIT 1
      ) disc ON true
      WHERE p."pro_id" = $1
    `;

    let params = [id];

    if (role_id !== ROLES.SUPER_ADMIN) {
      query += ' AND p."Com_id" = $2';
      params.push(com_id);
    }

    const result = await pool.query(query, params);

    if (result.rows.length === 0) {
      res.status(404);
      throw new Error("Product not found");
    }

    res.json(result.rows[0]);
  } catch (err) {
    next(err);
  }
}

// POST /api/products
//create product
export async function createProduct(req, res, next) {
  try {
          const { pro_name, pro_price, pro_image, cat_id, add_ons, stations, product_type } = req.body;
      // Only a Super Admin may choose the company; everyone else uses their own
      const com_id =
        Number(req.user?.role_id) === ROLES.SUPER_ADMIN ? normalizeComId(req.body) : req.user?.com_id ?? undefined;

      if (
        !pro_name ||
        pro_price === undefined ||
        !pro_image ||
        com_id === undefined
      ) {
        res.status(400);
        throw new Error("pro_name, pro_price, pro_image and com_id are required");
      }

    if (typeof pro_name !== "string" || pro_name.trim().length === 0) {
      res.status(400);
      throw new Error("pro_name must be a non-empty string");
    }

    if (typeof pro_image !== "string" || pro_image.trim().length === 0) {
      res.status(400);
      throw new Error("pro_image must be a non-empty string");
    }

    if (!isNonNegativeNumber(pro_price)) {
      res.status(400);
      throw new Error("pro_price must be a non-negative number");
    }

    if (!isUuid(com_id)) {
      res.status(400);
      throw new Error("com_id must be a valid UUID");
    }

    // cat_id is optional — only insert if provided
    const resolvedCatId = cat_id != null && isUuid(cat_id) ? parseId(cat_id) : null;
    const finalAddOns = add_ons ? JSON.stringify(add_ons) : '{}';
      const finalStations = stations ? JSON.stringify(stations) : '{"Kitchen": true, "Bar": true}';
      const finalProductType = ['made_to_order', 'pre_made', 'finished'].includes(product_type)
        ? product_type
        : 'made_to_order';

   const insertQuery = resolvedCatId
  ? `INSERT INTO "public"."Product" ("pro_name", "pro_price", " pro_image", "Com_id", "cat_id", "add_ons", "stations", "product_type")
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING "pro_id", "pro_name", "pro_price", " pro_image" AS "pro_image", "Com_id" AS "com_id", "cat_id", "add_ons", "stations", "product_type"`
  : `INSERT INTO "public"."Product" ("pro_name", "pro_price", " pro_image", "Com_id", "add_ons", "stations", "product_type")
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING "pro_id", "pro_name", "pro_price", " pro_image" AS "pro_image", "Com_id" AS "com_id", "add_ons", "stations", "product_type"`;

const insertParams = resolvedCatId
  ? [pro_name, pro_price, pro_image, com_id, resolvedCatId, finalAddOns, finalStations, finalProductType]
  : [pro_name, pro_price, pro_image, com_id, finalAddOns, finalStations, finalProductType];

    const result = await pool.query(insertQuery, insertParams);
    const newProduct = result.rows[0];
    
    // Emit socket event for new product
    const io = getIO();
    if (io) {
      // Also fetch category name for the product if category exists
      let categoryName = null;
      if (resolvedCatId) {
        const catResult = await pool.query(
          'SELECT "cat_name" FROM "public"."category" WHERE "cat_id" = $1',
          [resolvedCatId]
        );
        if (catResult.rows.length > 0) {
          categoryName = catResult.rows[0].cat_name;
        }
      }
      
      const productData = {
        ...newProduct,
        cat_name: categoryName,
        add_ons: add_ons || { Cheese: true, Bacon: true },
        stations: stations || { Kitchen: true, Bar: true }
      };
      
      // Emit to company room for all users in the company
      io.to(`company_${com_id}`).emit(SOCKET_EVENTS.NEW_PRODUCT_ADDED, {
        product: productData,
        company_id: com_id,
        timestamp: new Date(),
        ...getActorMeta(req),
      });
      
      // Also emit to branch rooms for all branches in this company
      // Get all branches for this company
      try {
        const branchesResult = await pool.query(
          'SELECT "B_id" AS b_id FROM "public"."Branch" WHERE com_id = $1',
          [com_id]
        );
        
        branchesResult.rows.forEach(branch => {
          const branchRoom = getBranchInventoryRoom(branch.b_id);
          io.to(branchRoom).emit(SOCKET_EVENTS.BRANCH_PRODUCT_ADDED, {
            branch_product: {
              ...productData,
              // Add branch specific fields if needed
              branch_id: branch.b_id,
              Bpro_id: newProduct.pro_id // Use the product ID as branch product ID initially
            },
            branch_id: branch.b_id,
            company_id: com_id,
            timestamp: new Date(),
            ...getActorMeta(req),
          });
        });
      } catch (branchErr) {
        console.error('Error emitting to branch rooms:', branchErr);
      }
      
      console.log(`Socket event emitted: New product ${newProduct.pro_name} added to company ${com_id}`);
    }

    res.status(201).json(newProduct);
  } catch (err) {
    if (err?.code === "23505") {
      res.status(400);
      return next(new Error("Duplicate value: product already exists"));
    }
    if (err?.code === "23503") {
      res.status(400);
      return next(new Error("Invalid foreign key: com_id does not exist"));
    }
    next(err);
  }
}

// PUT /api/products/:id
//update product
export async function updateProduct(req, res, next) {
  try {
    const { id } = req.params;
    const { pro_name, pro_price, pro_image, cat_id, add_ons, stations } = req.body;
    const com_id = normalizeComId(req.body);
    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid product id");
    }

    if (pro_name !== undefined && (typeof pro_name !== "string" || pro_name.trim().length === 0)) {
      res.status(400);
      throw new Error("pro_name must be a non-empty string");
    }

    if (pro_image !== undefined && (typeof pro_image !== "string" || pro_image.trim().length === 0)) {
      res.status(400);
      throw new Error("pro_image must be a non-empty string");
    }

    if (pro_price !== undefined && !isNonNegativeNumber(pro_price)) {
      res.status(400);
      throw new Error("pro_price must be a non-negative number");
    }

    if (com_id !== undefined && !isUuid(com_id)) {
      res.status(400);
      throw new Error("com_id must be a valid UUID");
    }

    if (cat_id !== undefined && cat_id !== null && !isUuid(cat_id)) {
      res.status(400);
      throw new Error("cat_id must be a valid UUID");
    }

    const { role_id, com_id: userComId } = req.user;
    if (role_id !== ROLES.SUPER_ADMIN && com_id !== undefined && com_id !== userComId) {
      res.status(403);
      throw new Error("You do not have permission to assign this product to another company.");
    }

    let checkQuery = 'SELECT "pro_id", "Com_id" FROM "public"."Product" WHERE "pro_id" = $1';
    let checkParams = [id];
    if (role_id !== ROLES.SUPER_ADMIN) {
      checkQuery += ' AND "Com_id" = $2';
      checkParams.push(userComId);
    }
    const existing = await pool.query(checkQuery, checkParams);
    if (existing.rows.length === 0) {
      res.status(404);
      throw new Error("Product not found");
    }
    
    const originalComId = existing.rows[0].Com_id;

    const resolvedCatId = cat_id !== undefined ? (cat_id != null && isUuid(cat_id) ? parseId(cat_id) : null) : undefined;
    const finalAddOns = add_ons !== undefined ? (add_ons != null ? JSON.stringify(add_ons) : null) : undefined;
    const finalStations = stations !== undefined ? (stations != null ? JSON.stringify(stations) : null) : undefined;

      const updateQuery = `
    UPDATE "public"."Product"
    SET
      "pro_name" = COALESCE($1, "pro_name"),
      "pro_price" = COALESCE($2, "pro_price"),
      " pro_image" = COALESCE($3, " pro_image"),
      "Com_id" = COALESCE($4, "Com_id"),
      "cat_id" = COALESCE($5, "cat_id"),
      "add_ons" = COALESCE($6, "add_ons"),
      "stations" = COALESCE($7, "stations")
    WHERE "pro_id" = $8
    RETURNING "pro_id", "pro_name", "pro_price", " pro_image" AS "pro_image", "Com_id" AS "com_id", "cat_id", "add_ons", "stations"
  `;

  const result = await pool.query(updateQuery, [
    fieldOrNull(pro_name),
    fieldOrNull(pro_price),
    fieldOrNull(pro_image),
    fieldOrNull(com_id),
    fieldOrNull(resolvedCatId),
    fieldOrNull(finalAddOns),
    fieldOrNull(finalStations),
    id,
  ]);

    const updatedProduct = result.rows[0];
    
    // Emit socket event for product update
    const io = getIO();
    if (io && updatedProduct) {
      const targetComId = com_id || originalComId;
      
      // Emit to company room
      io.to(`company_${targetComId}`).emit(SOCKET_EVENTS.PRODUCT_UPDATED, {
        product: updatedProduct,
        company_id: targetComId,
        timestamp: new Date(),
        ...getActorMeta(req),
      });
      
      // Also emit to all branch rooms in this company
      try {
        const branchesResult = await pool.query(
          'SELECT "B_id" AS b_id FROM "public"."Branch" WHERE com_id = $1',
          [targetComId]
        );
        
        branchesResult.rows.forEach(branch => {
          const branchRoom = getBranchInventoryRoom(branch.b_id);
          io.to(branchRoom).emit(SOCKET_EVENTS.BRANCH_PRODUCT_UPDATED, {
            branch_product: {
              ...updatedProduct,
              branch_id: branch.b_id,
              Bpro_id: updatedProduct.pro_id
            },
            branch_id: branch.b_id,
            company_id: targetComId,
            timestamp: new Date(),
            ...getActorMeta(req),
          });
        });
      } catch (branchErr) {
        console.error('Error emitting product update to branch rooms:', branchErr);
      }
      
      console.log(`Socket event emitted: Product ${updatedProduct.pro_name} updated in company ${targetComId}`);
    }

    res.json(updatedProduct);
  } catch (err) {
    if (err?.code === "23503") {
      res.status(400);
      return next(new Error("Invalid foreign key: com_id does not exist"));
    }
    next(err);
  }
}

// DELETE /api/products/:id
// Query param: ?branch_id=X → delete from one branch only
export async function deleteProduct(req, res, next) {
  try {
    const { id } = req.params;
    const { branch_id } = req.query;

    if (!isUuid(id)) {
      res.status(400);
      throw new Error("Invalid product id");
    }

    const { role_id, com_id } = req.user;

    // Get the product first
    let getQuery = 'SELECT "pro_id", "pro_name", "Com_id" FROM "public"."Product" WHERE "pro_id" = $1';
    let getParams = [id];
    if (role_id !== ROLES.SUPER_ADMIN) {
      getQuery += ' AND "Com_id" = $2';
      getParams.push(com_id);
    }

    const productToDelete = await pool.query(getQuery, getParams);
    if (productToDelete.rows.length === 0) {
      res.status(404);
      throw new Error("Product not found");
    }

    const deletedProduct = productToDelete.rows[0];
    const targetComId = deletedProduct.Com_id;
    const productName = deletedProduct.pro_name;

    // Case 1 → Delete from specific branch only
    if (branch_id) {
      if (!isUuid(branch_id)) {
        res.status(400);
        throw new Error("Invalid branch_id");
      }

      const branchResult = await pool.query(
        'DELETE FROM "public"."Branch_Product" WHERE "pro_id" = $1 AND "B_id" = $2 RETURNING "Bpro_id"',
        [id, branch_id]
      );

      if (branchResult.rows.length === 0) {
        res.status(404);
        throw new Error("Product not found in this branch");
      }

      return res.status(204).send();
    }

    // Case 2 → Delete completely from system
    // Step 1 → Delete from Branch_Product first
    await pool.query(
      'DELETE FROM "public"."Branch_Product" WHERE "pro_id" = $1',
      [id]
    );

    // Step 2 → Delete from Product table
    let deleteQuery = 'DELETE FROM "public"."Product" WHERE "pro_id" = $1';
    let deleteParams = [id];
    if (role_id !== ROLES.SUPER_ADMIN) {
      deleteQuery += ' AND "Com_id" = $2';
      deleteParams.push(com_id);
    }
    deleteQuery += ' RETURNING "pro_id"';

    const result = await pool.query(deleteQuery, deleteParams);

    if (result.rows.length === 0) {
      res.status(404);
      throw new Error("Product not found");
    }

    // Emit socket event
    const io = getIO();
    if (io) {
      io.to(`company_${targetComId}`).emit(SOCKET_EVENTS.PRODUCT_DELETED, {
        pro_id: parseId(id),
        pro_name: productName,
        company_id: targetComId,
        timestamp: new Date(),
        ...getActorMeta(req),
      });
    }

    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
    
   
