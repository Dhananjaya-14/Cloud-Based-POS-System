import pool from "../../config/database.js";
import { emitSocketEvent, KITCHEN_SOCKET_ROOM } from "../../utils/socket.js";
import { validateStatusTransition } from "../../controllers/orderController.js";
import {
  deductIngredients,
  restoreIngredients,
  shouldDeductIngredients,
  shouldRestoreIngredients,
} from "../../utils/orderStock.js";
import { assertBranchAccess } from "../../utils/scope.js";

// PATCH /api/kitchen/orders/:id/status
//
// Uses the same status rules and the same ingredient deduction as
// PATCH /api/orders/:id/status, so the two endpoints cannot disagree.
export const updateKitchenOrderStatus = async (req, res, next) => {
  const { id } = req.params;
  const { status } = req.body;

  if (!status) {
    return res.status(400).json({ success: false, error: "status field is required" });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const orderRes = await client.query(
      `SELECT or_status, b_id FROM "ORDER" WHERE or_id = $1 FOR UPDATE`,
      [id],
    );
    if (orderRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ success: false, error: "Order not found" });
    }

    // Kitchen staff only work on their own branch's orders
    await assertBranchAccess(req, orderRes.rows[0].b_id, client);

    const currentStatus = orderRes.rows[0].or_status;

    // Held orders are parked by the cashier — the kitchen can't act on them
    if (currentStatus === "hold") {
      await client.query("ROLLBACK");
      return res.status(400).json({
        success: false,
        error: "Order is on hold — the cashier must resume it before the kitchen can update it",
      });
    }

    // Same transition rules as the order endpoint (no going back from completed, etc.)
    if (status === currentStatus) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: `Order is already "${currentStatus}"` });
    }
    const transitionError = validateStatusTransition(currentStatus, status);
    if (transitionError) {
      await client.query("ROLLBACK");
      return res.status(400).json({ success: false, error: transitionError });
    }

    const { rows } = await client.query(
      `UPDATE "ORDER" SET or_status = $1 WHERE or_id = $2 RETURNING *`,
      [status, id],
    );
    const updatedOrder = rows[0];

    let stockShortages = [];
    if (shouldDeductIngredients(currentStatus, status)) {
      stockShortages = await deductIngredients(client, id);
    } else if (shouldRestoreIngredients(currentStatus, status)) {
      await restoreIngredients(client, id);
    }

    await client.query("COMMIT");

    // event name first, then data, then the room; delivered to this order's company and branch
    emitSocketEvent("order:updated", updatedOrder, { room: KITCHEN_SOCKET_ROOM });

    return res.json({ success: true, data: updatedOrder, stock_warnings: stockShortages });
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    return next(err);
  } finally {
    client.release();
  }
};
