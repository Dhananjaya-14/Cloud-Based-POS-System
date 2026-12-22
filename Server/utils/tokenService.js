import crypto from "crypto";
import jwt from "jsonwebtoken";
import pool from "../config/database.js";

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
export const ACCESS_TOKEN_EXPIRE = process.env.JWT_ACCESS_EXPIRE || "15m";
const REFRESH_TOKEN_DAYS = Number(process.env.REFRESH_TOKEN_EXPIRE_DAYS) || 7;
const REFRESH_TOKEN_TTL_MS = REFRESH_TOKEN_DAYS * 24 * 60 * 60 * 1000;

export const REFRESH_COOKIE_NAME = "refreshToken";
const REFRESH_COOKIE_PATH = "/api/auth";

function getAccessSecret() {
  if (!process.env.JWT_SECRET) {
    const err = new Error("JWT_SECRET is not configured");
    err.statusCode = 500;
    throw err;
  }
  return process.env.JWT_SECRET;
}

// ─────────────────────────────────────────────
// DB TABLE (created on first use if missing)
// ─────────────────────────────────────────────
let tableReady = null;

export function ensureRefreshTokenTable() {
  if (!tableReady) {
    tableReady = pool
      .query(`
        CREATE TABLE IF NOT EXISTS "RefreshToken" (
          rt_id        UUID PRIMARY KEY DEFAULT uuidv7(),
          u_id         UUID    NOT NULL REFERENCES "User"(u_id) ON DELETE CASCADE,
          token_hash   CHAR(64) NOT NULL UNIQUE,
          family_id    UUID NOT NULL,
          expires_at   TIMESTAMPTZ NOT NULL,
          revoked_at   TIMESTAMPTZ,
          replaced_by  CHAR(64),
          user_agent   TEXT,
          ip_address   TEXT,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_refresh_token_user   ON "RefreshToken"(u_id);
        CREATE INDEX IF NOT EXISTS idx_refresh_token_family ON "RefreshToken"(family_id);
      `)
      .catch((err) => {
        tableReady = null; // allow retry on next call
        throw err;
      });
  }
  return tableReady;
}

// ─────────────────────────────────────────────
// ACCESS TOKEN (short-lived JWT)
// ─────────────────────────────────────────────
export function signAccessToken(payload) {
  return jwt.sign({ ...payload, type: "access" }, getAccessSecret(), {
    expiresIn: ACCESS_TOKEN_EXPIRE,
  });
}

export function verifyAccessToken(token) {
  const decoded = jwt.verify(token, getAccessSecret());
  // Reject other JWTs signed with the same secret (e.g. password-reset tokens).
  // Tokens without a `type` are legacy access tokens issued before this change.
  if (decoded.purpose || (decoded.type && decoded.type !== "access")) {
    const err = new Error("Invalid token type");
    err.name = "JsonWebTokenError";
    throw err;
  }
  return decoded;
}

// ─────────────────────────────────────────────
// REFRESH TOKEN (opaque, stored hashed, rotated on use)
// ─────────────────────────────────────────────
function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function newRefreshTokenValue() {
  return crypto.randomBytes(48).toString("base64url");
}

function requestMeta(req) {
  return {
    userAgent: req?.headers?.["user-agent"]?.slice(0, 500) ?? null,
    ip: req?.ip ?? null,
  };
}

async function insertRefreshToken(db, { u_id, familyId, req }) {
  const token = newRefreshTokenValue();
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);
  const { userAgent, ip } = requestMeta(req);

  await db.query(
    `INSERT INTO "RefreshToken" (u_id, token_hash, family_id, expires_at, user_agent, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [u_id, tokenHash, familyId, expiresAt, userAgent, ip],
  );

  return { token, tokenHash, expiresAt };
}

/** Issue a refresh token for a brand-new login session. */
export async function issueRefreshToken(u_id, req) {
  await ensureRefreshTokenTable();
  return insertRefreshToken(pool, { u_id, familyId: crypto.randomUUID(), req });
}

export class RefreshTokenError extends Error {
  constructor(message) {
    super(message);
    this.name = "RefreshTokenError";
    this.statusCode = 401;
  }
}

/**
 * Validate a refresh token and replace it with a new one (rotation).
 * If an already-rotated token is presented again, it is treated as stolen
 * and every token in that session family is revoked.
 * Returns { u_id, token, expiresAt }.
 */
export async function rotateRefreshToken(rawToken, req) {
  if (!rawToken) throw new RefreshTokenError("Refresh token is required");
  await ensureRefreshTokenTable();

  const tokenHash = hashToken(rawToken);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const { rows } = await client.query(
      `SELECT rt_id, u_id, family_id, expires_at, revoked_at
       FROM "RefreshToken" WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash],
    );
    const stored = rows[0];

    if (!stored) {
      await client.query("ROLLBACK");
      throw new RefreshTokenError("Invalid refresh token");
    }

    if (stored.revoked_at) {
      // Reuse of a rotated/revoked token → kill the whole session family.
      await client.query(
        `UPDATE "RefreshToken" SET revoked_at = NOW()
         WHERE family_id = $1 AND revoked_at IS NULL`,
        [stored.family_id],
      );
      await client.query("COMMIT");
      throw new RefreshTokenError("Refresh token has been revoked. Please log in again.");
    }

    if (new Date(stored.expires_at) <= new Date()) {
      await client.query(
        `UPDATE "RefreshToken" SET revoked_at = NOW() WHERE rt_id = $1`,
        [stored.rt_id],
      );
      await client.query("COMMIT");
      throw new RefreshTokenError("Your session has expired. Please log in again.");
    }

    const next = await insertRefreshToken(client, {
      u_id: stored.u_id,
      familyId: stored.family_id,
      req,
    });

    await client.query(
      `UPDATE "RefreshToken" SET revoked_at = NOW(), replaced_by = $2 WHERE rt_id = $1`,
      [stored.rt_id, next.tokenHash],
    );

    await client.query("COMMIT");
    return { u_id: stored.u_id, token: next.token, expiresAt: next.expiresAt };
  } catch (err) {
    if (!(err instanceof RefreshTokenError)) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Revoke a single refresh token (logout from this device). */
export async function revokeRefreshToken(rawToken) {
  if (!rawToken) return;
  await ensureRefreshTokenTable();
  await pool.query(
    `UPDATE "RefreshToken" SET revoked_at = NOW()
     WHERE token_hash = $1 AND revoked_at IS NULL`,
    [hashToken(rawToken)],
  );
}

/** Revoke every refresh token for a user (logout everywhere / password change). */
export async function revokeAllUserRefreshTokens(u_id) {
  await ensureRefreshTokenTable();
  await pool.query(
    `UPDATE "RefreshToken" SET revoked_at = NOW()
     WHERE u_id = $1 AND revoked_at IS NULL`,
    [u_id],
  );
}

/**
 * Delete refresh tokens that have expired. Rotated/revoked tokens are kept
 * until their natural expiry so that reuse of a stolen token is still detected.
 * Returns the number of rows deleted.
 */
export async function purgeExpiredRefreshTokens() {
  await ensureRefreshTokenTable();
  const { rowCount } = await pool.query(
    `DELETE FROM "RefreshToken" WHERE expires_at < NOW()`,
  );
  return rowCount;
}

// ─────────────────────────────────────────────
// COOKIE HELPERS
// ─────────────────────────────────────────────
// Secure cookies need HTTPS. Decide from COOKIE_SECURE if set, otherwise from
// whether the client is served over HTTPS (not from NODE_ENV, which is often
// "production" on dev machines too and would break cookies on http://localhost).
function isSecureCookie() {
  if (process.env.COOKIE_SECURE != null && process.env.COOKIE_SECURE !== "") {
    return process.env.COOKIE_SECURE === "true";
  }
  return String(process.env.CLIENT_URL || "")
    .split(",")
    .some((origin) => origin.trim().startsWith("https://"));
}

function cookieOptions() {
  const secure = isSecureCookie();
  return {
    httpOnly: true,
    secure,
    // Cross-site (client and API on different sites) needs None, which requires Secure.
    sameSite: secure ? "none" : "lax",
    path: REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(res, token, expiresAt) {
  res.cookie(REFRESH_COOKIE_NAME, token, { ...cookieOptions(), expires: expiresAt });
}

export function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, cookieOptions());
}

/** The mobile app has no use for cookies, so it identifies itself with X-Client: mobile. */
export function isMobileClient(req) {
  return String(req.headers?.["x-client"] || "").toLowerCase() === "mobile";
}

/** Refresh token sent in the request body { refreshToken } (mobile app), if any. */
export function readBodyRefreshToken(req) {
  const bodyToken = req.body?.refreshToken;
  return typeof bodyToken === "string" && bodyToken.length > 0 ? bodyToken : null;
}

/**
 * Read the refresh token from the request body (mobile app) or the httpOnly
 * cookie (web). The body wins: a native cookie store may still hold an older,
 * already-rotated token, and using that one would revoke the whole session.
 */
export function readRefreshToken(req) {
  const bodyToken = readBodyRefreshToken(req);
  if (bodyToken) return bodyToken;

  const cookieHeader = req.headers?.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      if (part.slice(0, idx).trim() === REFRESH_COOKIE_NAME) {
        const value = decodeURIComponent(part.slice(idx + 1).trim());
        if (value) return value;
      }
    }
  }
  return null;
}
