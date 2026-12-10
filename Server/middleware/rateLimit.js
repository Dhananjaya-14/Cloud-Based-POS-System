// Simple fixed-window rate limiter kept in memory.
// Good for a single server process; with several instances behind a load
// balancer each instance counts separately (use a shared store such as Redis then).
//
// Behind a reverse proxy, set TRUST_PROXY so req.ip is the real client IP.

export function rateLimit({ windowMs, max, keyGenerator, message }) {
  const hits = new Map(); // key -> { count, resetAt }

  // Drop expired windows so the map does not grow forever.
  const sweeper = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }, windowMs);
  sweeper.unref?.();

  return (req, res, next) => {
    const key = keyGenerator ? keyGenerator(req) : req.ip;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;

    res.setHeader("RateLimit-Limit", String(max));
    res.setHeader("RateLimit-Remaining", String(Math.max(max - entry.count, 0)));
    res.setHeader("RateLimit-Reset", String(Math.ceil((entry.resetAt - now) / 1000)));

    if (entry.count > max) {
      res.setHeader("Retry-After", String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({
        message: message || "Too many requests. Please try again later.",
        code: "RATE_LIMITED",
      });
    }
    return next();
  };
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

// Login: per IP + email, so one attacker can't lock out a whole office NAT
// and one account can't be brute-forced.
export const loginRateLimit = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: Number(process.env.LOGIN_RATE_LIMIT) || 10,
  keyGenerator: (req) =>
    `${req.ip}|${String(req.body?.u_email || "").trim().toLowerCase()}`,
  message: "Too many login attempts. Please wait 15 minutes and try again.",
});

// Refresh: generous (several tabs/devices per IP), only stops abuse.
export const refreshRateLimit = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: Number(process.env.REFRESH_RATE_LIMIT) || 300,
  message: "Too many session refresh requests. Please try again later.",
});

// Forgot / reset password.
export const passwordResetRateLimit = rateLimit({
  windowMs: FIFTEEN_MINUTES,
  max: Number(process.env.PASSWORD_RESET_RATE_LIMIT) || 5,
  message: "Too many password reset requests. Please wait 15 minutes and try again.",
});
