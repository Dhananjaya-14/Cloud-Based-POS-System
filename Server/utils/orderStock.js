// utils/orderStock.js
//
// Raw-material stock changes that follow an order's status. Both order status
// endpoints (/orders/:id/status and /kitchen/:id/status) use these, so the
// stock always changes the same way.
//
//   - Ingredients are taken when the order starts being prepared (or is
//     completed straight from pending, which skips the kitchen).
//   - They are put back when an order that was already being prepared is cancelled.
//   - Only made-to-order products have ingredients; recipes and raw materials
//     are looked up for the order's own branch.

import { convertRecipeQty } from "./units.js";

// status the order is moving FROM → TO
export function shouldDeductIngredients(from, to) {
  return ["pending", "hold"].includes(from) && ["preparing", "completed"].includes(to);
}

export function shouldRestoreIngredients(from, to) {
  return from === "preparing" && to === "cancelled";
}

async function loadIngredientNeeds(client, orderId) {
  const { rows } = await client.query(
    `SELECT r."rawmaterial_ID" AS rm_id,
            r."quantity_req" * oi.pro_quantity AS recipe_qty,
            COALESCE(r."unit", rm."unit") AS recipe_unit,
            rm."unit" AS stock_unit,
            rm.rm_name
       FROM public."ORDER_ITEM" oi
       JOIN public."Branch_Product" bp ON bp."Bpro_id" = oi."Bpro_id"
       JOIN public."Product" p ON p.pro_id = bp.pro_id
       JOIN public."RECIPE" r ON r.pro_id = bp.pro_id AND r.b_id = bp."B_id"
       JOIN public."Raw_Material" rm ON rm.rm_id = r."rawmaterial_ID"
      WHERE oi.order_id = $1
        AND p.product_type = 'made_to_order'`,
    [orderId],
  );

  // One total per raw material
  const totals = new Map();
  for (const row of rows) {
    const qty = convertRecipeQty(Number(row.recipe_qty), row.recipe_unit, row.stock_unit);
    const entry = totals.get(row.rm_id) || { rm_id: row.rm_id, rm_name: row.rm_name, qty: 0 };
    entry.qty += qty;
    totals.set(row.rm_id, entry);
  }
  return [...totals.values()];
}

// Takes the ingredients out of stock. Stock never goes below zero; anything
// that could not be covered is returned so the caller can warn about it.
export async function deductIngredients(client, orderId) {
  const shortages = [];
  for (const need of await loadIngredientNeeds(client, orderId)) {
    const { rows } = await client.query(
      `SELECT stock_qty FROM public."Raw_Material" WHERE rm_id = $1 FOR UPDATE`,
      [need.rm_id],
    );
    const available = Number(rows[0]?.stock_qty ?? 0);
    await client.query(
      `UPDATE public."Raw_Material" SET stock_qty = GREATEST(0, stock_qty - $1) WHERE rm_id = $2`,
      [need.qty, need.rm_id],
    );
    if (need.qty > available) {
      shortages.push({
        rm_id: need.rm_id,
        ingredient: need.rm_name,
        required: Number(need.qty.toFixed(3)),
        available,
      });
    }
  }
  return shortages;
}

export async function restoreIngredients(client, orderId) {
  for (const need of await loadIngredientNeeds(client, orderId)) {
    await client.query(
      `UPDATE public."Raw_Material" SET stock_qty = stock_qty + $1 WHERE rm_id = $2`,
      [need.qty, need.rm_id],
    );
  }
}
