// Allowed browser origins for the API and Socket.IO.
//
// Requests carry credentials (the refresh-token cookie), so the server must
// answer with the exact origin, never "*". CLIENT_URL may list several
// origins separated by commas, e.g. "https://pos.example.com,http://localhost:3000".

const allowedOrigins = String(process.env.CLIENT_URL || "")
  .split(",")
  .map((origin) => origin.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const isProduction = process.env.NODE_ENV === "production";

if (allowedOrigins.length === 0) {
  if (isProduction) {
    console.error(
      "✗ CLIENT_URL is not set: cross-origin browser requests will be refused. " +
        "Set CLIENT_URL to the client's origin (e.g. https://pos.example.com).",
    );
  } else {
    console.warn("⚠ CLIENT_URL is not set: allowing any origin (development only).");
  }
}

/** Origin check in the (origin, callback) form both `cors` and Socket.IO accept. */
export function corsOrigin(origin, callback) {
  // Same-origin requests and non-browser clients (curl, Postman) send no Origin.
  if (!origin) return callback(null, true);
  if (allowedOrigins.includes(origin)) return callback(null, true);
  if (allowedOrigins.length === 0 && !isProduction) return callback(null, true);
  return callback(null, false);
}

export const corsOriginsLabel = allowedOrigins.length
  ? allowedOrigins.join(", ")
  : isProduction
    ? "(none - set CLIENT_URL)"
    : "(any - development)";
