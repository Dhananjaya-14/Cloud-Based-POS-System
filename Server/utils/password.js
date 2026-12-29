// Shared password rules, used when a password is created, changed or reset.
export const MIN_PASSWORD_LENGTH = 8;

export function passwordProblem(password) {
  if (typeof password !== "string" || password.length === 0) return "Password is required";
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > 72) return "Password must be 72 characters or fewer"; // bcrypt limit
  return null;
}

export const normalizeEmail = (email) =>
  typeof email === "string" ? email.trim().toLowerCase() : email;
