// middleware/errorHandler.js
//
// Every error response has the same shape: { success: false, message, error }
// ("message" and "error" carry the same text; the client reads either one).
// Details of server faults are logged here and never sent to the client.

const SERVER_ERROR = "Something went wrong on our end. Please try again later.";
const DB_UNAVAILABLE = "The service is temporarily unavailable. Please try again shortly.";

// Postgres error codes that are caused by the request, not by the server
const PG_ERRORS = {
  "22001": [400, "A value is too long"],
  "22003": [400, "A number is out of range"],
  "22007": [400, "Invalid date or time"],
  "22008": [400, "Invalid date or time"],
  "22P02": [400, "Invalid input value"],
  "23502": [400, "A required field is missing"],
  "23503": [409, "A referenced record does not exist"],
  "23505": [409, "This record already exists"],
  "23514": [400, "A value is not allowed"],
  "40001": [409, "The record was changed by another request. Please try again."],
  "40P01": [409, "The record was changed by another request. Please try again."],
};

function isConnectionError(err) {
  return (
    ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "ETIMEDOUT", "53300", "57P01", "57P03"].includes(err?.code) ||
    /^08/.test(err?.code || "") ||
    /connection terminated|timeout exceeded when trying to connect/i.test(err?.message || "")
  );
}

function resolveError(err, res) {
  // A status set by the controller (res.status(404); throw ...) wins
  const explicit = res.statusCode >= 400 ? res.statusCode : err?.status || err?.statusCode;

  if (err?.type === "entity.parse.failed") return [400, "Request body is not valid JSON"];
  if (err?.type === "entity.too.large") return [413, "Request body is too large"];

  if (!explicit) {
    if (err?.code === "22P02" && /uuid/i.test(err.message || "")) {
      return [400, "Invalid id: must be a valid UUID"];
    }
    if (err?.code === "23503" && /still referenced/i.test(err.detail || "")) {
      return [409, "This record is in use and cannot be changed or deleted"];
    }
    if (PG_ERRORS[err?.code]) return PG_ERRORS[err.code];
    if (isConnectionError(err)) return [503, DB_UNAVAILABLE];
  }

  const status = explicit || 500;
  if (status >= 500) return [status, err?.publicMessage || SERVER_ERROR];
  return [status, err?.message || "Request failed"];
}

// 404 Not Found middleware
export function notFound(req, res, next) {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  res.status(404);
  next(error);
}

// General error handling middleware (must have four arguments)
export function errorHandler(err, req, res, next) {
  const [status, message] = resolveError(err, res);

  if (status >= 500) {
    console.error(`✗ ${req.method} ${req.originalUrl} → ${status}`, err);
  }

  // The response has already started: let Express close the connection
  if (res.headersSent) return next(err);

  res.status(status).json({ success: false, message, error: message });
}
