import crypto from "crypto";
import pool from "../config/database.js";
import { getIO, getCashierSocketRoom } from "../utils/socket.js";
import { assertOrderAccess } from "../utils/scope.js";

const md5Upper = (str) =>
  crypto.createHash("md5").update(str).digest("hex").toUpperCase();

const PAYHERE_CHECKOUT_URL =
  process.env.PAYHERE_MODE?.trim() === "live"
    ? "https://www.payhere.lk/pay/checkout"
    : "https://sandbox.payhere.lk/pay/checkout";

// ─── Pending payment links (token → payment params, valid for 10 minutes) ─────
// Stored in the database so links survive a restart and work when more than
// one server is running.
export async function ensurePayherePendingTable() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS payhere_pending (
      token      UUID PRIMARY KEY,
      params     JSONB NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
}

const storeToken = async (token, data) => {
  await pool.query(
    `INSERT INTO payhere_pending (token, params, expires_at)
     VALUES ($1, $2, NOW() + INTERVAL '10 minutes')`,
    [token, JSON.stringify(data)],
  );
  // Remove links that have expired
  pool.query(`DELETE FROM payhere_pending WHERE expires_at < NOW()`).catch(() => {});
};

const getToken = async (token) => {
  // Not a UUID → cannot exist (and would make the query fail)
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const { rows } = await pool.query(
    `SELECT params FROM payhere_pending WHERE token = $1 AND expires_at > NOW()`,
    [token],
  );
  return rows[0]?.params ?? null;
};

// ─── POST /api/payhere/initiate ───────────────────────────────────────────────
// Called by the frontend cashier when PayHere is selected.
// Builds all PayHere form params, stores them with a short-lived token,
// and returns a QR-friendly URL that auto-submits the form when visited.
export async function initiatePayHerePayment(req, res, next) {
  try {
    // `amount` from the client is ignored — PayHere is charged the order's
    // server-calculated total (or_totalCostWtax).
    const { order_id, order_description } = req.body;
    // The cashier who gets the confirmation is the logged-in user, not a value from the request
    const cashier_uid = req.user?.u_id;

    if (!order_id || !cashier_uid) {
      return res.status(422).json({
        success: false,
        message: "order_id is required",
      });
    }

    // The order must belong to the user's branch / company
    await assertOrderAccess(req, order_id);

    const orderRes = await pool.query(
      `SELECT "or_totalCostWtax" FROM "ORDER" WHERE or_id = $1`,
      [order_id],
    );
    if (!orderRes.rows.length) {
      return res.status(404).json({ success: false, message: "Order not found" });
    }
    const amount = Number(orderRes.rows[0].or_totalCostWtax);
    if (!(amount > 0)) {
      return res.status(400).json({
        success: false,
        message: "Order total must be greater than 0 — add items before starting a payment",
      });
    }

    const merchantId     = process.env.PAYHERE_MERCHANT_ID?.trim();
    const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET?.trim();
    const notifyBase     = process.env.PAYHERE_NOTIFY_BASE_URL?.trim();
    const clientUrl      = process.env.CLIENT_URL?.trim() || "http://localhost:5173";

    if (!merchantId || !merchantSecret || !notifyBase) {
      console.error("[PayHere] Set PAYHERE_MERCHANT_ID, PAYHERE_MERCHANT_SECRET and PAYHERE_NOTIFY_BASE_URL in .env");
      return res.status(500).json({ success: false, message: "Online payment is not available right now." });
    }

    const formattedAmount = parseFloat(amount).toFixed(2);
    const currency        = "LKR";
    const hashedSecret = md5Upper(merchantSecret);
    const hash = md5Upper(
      `${merchantId}${order_id}${formattedAmount}${currency}${hashedSecret}`
    );

    // Build all PayHere form fields
    const payhereParams = {
      merchant_id: merchantId,
      return_url:  `${notifyBase}/api/payhere/success`,
      cancel_url:  `${notifyBase}/api/payhere/cancel`,
      notify_url:  `${notifyBase}/api/payhere/notify`,
      order_id:    String(order_id),
      items:       order_description || `Order #${order_id}`,
      currency,
      amount:      formattedAmount,
      hash,
      first_name:  "POS",
      last_name:   "Customer",
      email:       "pos@restaurant.com",
      phone:       "0000000000",
      address:     "POS Checkout",
      city:        "Colombo",
      country:     "Sri Lanka",
      custom_1:    String(cashier_uid),
      custom_2:    String(order_id),
    };

    // Create a short-lived token so the QR page can retrieve these params
    const token = crypto.randomUUID();
    await storeToken(token, payhereParams);

    // The QR will encode this URL — when scanned, it auto-submits the form to PayHere
    const payment_url = `${notifyBase}/api/payhere/pay/${token}`;

    return res.json({ success: true, payment_url, order_id });
  } catch (err) {
    next(err);
  }
}

// ------------- GET /api/payhere/pay/:token-----------------------
export async function getPayherePage(req, res) {
  const { token } = req.params;
  const data = await getToken(token);

  if (!data) {
    return res.status(410).send(`
      <!DOCTYPE html>
      <html>
        <head><meta charset="utf-8"><title>Payment Link Expired</title>
          <style>
            body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f8fafc}
            .box{text-align:center;padding:2rem;border-radius:1rem;background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.08)}
            h2{color:#ef4444;margin-bottom:.5rem}p{color:#64748b}
          </style>
        </head>
        <body>
          <div class="box">
            <h2>⏰ Payment Link Expired</h2>
            <p>This QR code has expired or already been used.<br>Please ask the cashier to generate a new one.</p>
          </div>
        </body>
      </html>
    `);
  }

  // Build hidden form fields from stored params
  const fields = Object.entries(data)
    .filter(([k]) => k !== "expiresAt")
    .map(
      ([key, value]) =>
        `<input type="hidden" name="${key}" value="${String(value).replace(/"/g, "&quot;")}">`
    )
    .join("\n        ");

  return res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Redirecting to PayHere...</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
            display: flex; align-items: center; justify-content: center;
            min-height: 100vh; background: #f0f4ff;
          }
          .card {
            text-align: center; padding: 2.5rem 2rem;
            background: #fff; border-radius: 1.5rem;
            box-shadow: 0 8px 32px rgba(14,109,207,0.12);
            max-width: 340px; width: 90%;
          }
          .logo { font-size: 2rem; font-weight: 900; color: #0e2c5e; margin-bottom: 1rem; }
          .logo span { color: #f59e0b; }
          .spinner {
            width: 48px; height: 48px; border: 4px solid #e0edff;
            border-top-color: #0E6DCF; border-radius: 50%;
            animation: spin .9s linear infinite; margin: 1.5rem auto;
          }
          @keyframes spin { to { transform: rotate(360deg); } }
          p { color: #64748b; font-size: .95rem; line-height: 1.5; }
          .amount { font-size: 1.5rem; font-weight: 700; color: #0E6DCF; margin: .75rem 0; }
        </style>
      </head>
      <body>
        <div class="card">
          <div class="logo">pay<span>here</span></div>
          <div class="amount">LKR ${data.amount}</div>
          <div class="spinner"></div>
          <p>Redirecting you to the secure<br>PayHere checkout page…</p>

          <form id="ph" action="${PAYHERE_CHECKOUT_URL}" method="POST" style="display:none">
            ${fields}
          </form>
        </div>
        <script>
          setTimeout(function() {
            document.getElementById('ph').submit();
          }, 800);
        </script>
      </body>
    </html>
  `);
}

// ---------- POST /api/payhere/notify -----------------
// Called directly by PayHere servers after a customer completes payment.
export async function payhereNotify(req, res) {
  try {
    const {
      merchant_id,
      order_id,
      payhere_amount,
      payhere_currency,
      status_code,
      md5sig,
      custom_1, // cashier_uid
    } = req.body;

    const merchantSecret = process.env.PAYHERE_MERCHANT_SECRET?.trim();
    if (!merchantSecret) {
      console.error("[PayHere] PAYHERE_MERCHANT_SECRET is not set; notification ignored");
      return res.status(200).send("OK");
    }

    // The notification must be for our own merchant account
    if (String(merchant_id) !== process.env.PAYHERE_MERCHANT_ID?.trim()) {
      console.warn("[PayHere] Notify for a different merchant ID ignored");
      return res.status(200).send("OK");
    }

    // ------ Verify the signature ---------
    const localHash = md5Upper(
      `${merchant_id}${order_id}${payhere_amount}${payhere_currency}${status_code}${md5Upper(merchantSecret)}`
    );

    if (localHash !== md5sig) {
      console.warn("[PayHere] Notify signature mismatch — possible spoofing");
      return res.status(200).send("OK");
    }

    // ------ Status code 2 = successful payment ------
    if (status_code === "2") {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");

        // Lock the order: repeated notifications for it are handled one at a time
        const orderRes = await client.query(
          `SELECT "or_totalCostWtax" AS total, or_status FROM "ORDER" WHERE or_id = $1 FOR UPDATE`,
          [order_id]
        );
        if (!orderRes.rows.length) {
          await client.query("ROLLBACK");
          console.warn(`[PayHere] Notify for unknown order ${order_id} ignored`);
          return res.status(200).send("OK");
        }

        const paidRes = await client.query(
          `SELECT COALESCE(SUM(pay_amount), 0) AS paid FROM "Payment" WHERE or_id = $1 AND pay_status = 'paid'`,
          [order_id]
        );
        const dueCents = Math.round(Number(orderRes.rows[0].total) * 100) - Math.round(Number(paidRes.rows[0].paid) * 100);
        const paidNowCents = Math.round(parseFloat(payhere_amount) * 100);

        // Already paid in full: this is a repeated notification, count it only once
        if (dueCents <= 0) {
          await client.query("ROLLBACK");
          console.log(`[PayHere] Duplicate notification for order ${order_id} ignored`);
          return res.status(200).send("OK");
        }
        // The amount and currency must match what the order is owed
        if (payhere_currency !== "LKR" || paidNowCents !== dueCents) {
          await client.query("ROLLBACK");
          console.warn(`[PayHere] Order ${order_id}: amount/currency mismatch (${payhere_amount} ${payhere_currency}, due ${(dueCents / 100).toFixed(2)}); not recorded`);
          return res.status(200).send("OK");
        }

        // A parked (held) order is released to the kitchen once it is paid
        await client.query(
          `UPDATE "ORDER" SET or_status = 'pending' WHERE or_id = $1 AND or_status = 'hold'`,
          [order_id]
        );

        const today = new Date().toISOString().split("T")[0];
        await client.query(
          `INSERT INTO "Payment" (pay_method, pay_status, pay_date, pay_amount, or_id)
           VALUES ($1, $2, $3, $4, $5)`,
          ["mobile_pay", "paid", today, parseFloat(payhere_amount), order_id]
        );

        await client.query("COMMIT");

        // ------ Notify the cashier screen via Socket.IO ------
        try {
          const io = getIO();
          const cashierUid = custom_1;
          if (cashierUid) {
            const room = getCashierSocketRoom(cashierUid);
            io.to(room).emit("payhere:payment_confirmed", {
              order_id,
              amount: payhere_amount,
              currency: payhere_currency,
            });
            console.log(`[PayHere] ✓ Payment confirmed — emitted to room: ${room}`);
          }
        } catch (socketErr) {
          console.error("[PayHere] Socket emit error:", socketErr.message);
        }
      } catch (dbErr) {
        await client.query("ROLLBACK").catch(() => {});
        console.error("[PayHere] DB error in notify:", dbErr.message);
      } finally {
        client.release();
      }
    } else {
      console.log(
        `[PayHere] Notify status_code=${status_code} for order ${order_id}`
      );
    }

    return res.status(200).send("OK");
  } catch (err) {
    console.error("[PayHere] Unexpected error in notify:", err.message);
    return res.status(200).send("OK");
  }
}

// ---------- GET /api/payhere/success -----------------
export function payhereSuccess(req, res) {
  res.send(`
    <!DOCTYPE html>
    <html>
      <head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment Successful</title>
      <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#f0fdf4;margin:0;text-align:center;} .box{background:#fff;padding:2rem;border-radius:1rem;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);} h1{color:#16a34a;margin-bottom:0.5rem;} p{color:#475569;}</style></head>
      <body><div class="box">
        <h1>✅ Payment Successful</h1>
        <p>Your payment was processed successfully.</p>
      </div></body>
    </html>
  `);
}

// ---------- GET /api/payhere/cancel -----------------
export function payhereCancel(req, res) {
  res.send(`
    <!DOCTYPE html>
    <html>
      <head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Payment Cancelled</title>
      <style>body{font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;background:#fff1f2;margin:0;text-align:center;} .box{background:#fff;padding:2rem;border-radius:1rem;box-shadow:0 10px 15px -3px rgba(0,0,0,0.1);} h1{color:#e11d48;margin-bottom:0.5rem;} p{color:#475569;}</style></head>
      <body><div class="box">
        <h1>❌ Payment Cancelled</h1>
        <p>You have cancelled the payment.</p>
        <p>Please ask the cashier if you wish to try again.</p>
      </div></body>
    </html>
  `);
}
