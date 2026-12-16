// middleware/errorHandler.js

// 404 Not Found middleware
export function notFound(req, res, next) {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  res.status(404);
  next(error);
}

// General error handling middleware
export function errorHandler(err, req, res, next) {
  // Postgres 22P02: a malformed value such as a non-UUID id ("1", "abc").
  // That is a bad request, not a server fault, so do not report a 500.
  if (err?.code === "22P02") {
    return res.status(400).json({
      message: /uuid/i.test(err.message || "") ? "Invalid id: must be a valid UUID" : "Invalid input value",
    });
  }

  const statusCode =
    res.statusCode && res.statusCode !== 200
      ? res.statusCode
      : err.status || 500;

  res.status(statusCode).json({
    message: err.message || "Server error",
  });
}
