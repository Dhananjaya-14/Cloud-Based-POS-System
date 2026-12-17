// Express 4 ignores rejected promises, so an error thrown outside try/catch in
// an async handler would leave the request hanging. This forwards it to
// errorHandler instead. Not needed after upgrading to Express 5.
import Layer from "express/lib/router/layer.js";

Layer.prototype.handle_request = function handleRequest(req, res, next) {
  const handler = this.handle;
  if (handler.length > 3) return next(); // error handler: skip on normal requests

  try {
    const result = handler(req, res, next);
    if (typeof result?.catch === "function") result.catch(next);
  } catch (err) {
    next(err);
  }
};
