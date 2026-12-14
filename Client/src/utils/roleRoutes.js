// Home page for each role, used after login and when a route is not allowed.
const ROLE_HOME = {
  6: "/dashboard", // Super Admin
  2: "/admin/dashboard", // Company Admin
  1: "/branch-admin/dashboard", // Branch Admin
  3: "/cashier/dashboard", // Cashier
  9: "/kitchen/orders", // Kitchen Staff
  8: "/waiter/pos", // Waiter
};

export const getRoleHome = (roleId) => ROLE_HOME[Number(roleId)] ?? null;

// Only same-app paths are accepted as a post-login destination.
export const isSafeRedirect = (path) =>
  typeof path === "string" &&
  path.startsWith("/") &&
  !path.startsWith("//") &&
  !["/", "/login"].includes(path.split(/[?#]/)[0]);
