// Client/src/service   

import {
  SessionExpiredError,
  getValidAccessToken,
  redirectToLogin,
  refreshAccessToken,
} from "./authSession";

function withToken(init, token) {
  const headers = new Headers(init?.headers || {});
  if (token) headers.set("Authorization", `Bearer ${token}`);
  else headers.delete("Authorization");
  return { ...init, headers };
}

export async function authFetch(input, init = {}) {
  let token;
  try {
    token = await getValidAccessToken();
  } catch (err) {
    if (err instanceof SessionExpiredError) redirectToLogin();
    throw err;
  }

  const response = await fetch(input, withToken(init, token));
  if (response.status !== 401) return response;

  // Request bodies that are streams can't be replayed; let the caller handle it.
  if (init.body instanceof ReadableStream) return response;

  try {
    const fresh = await refreshAccessToken();
    return await fetch(input, withToken(init, fresh));
  } catch (err) {
    if (err instanceof SessionExpiredError) {
      redirectToLogin();
      return response;
    }
    throw err;
  }
}

export default authFetch;
