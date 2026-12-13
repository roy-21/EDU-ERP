import api from "./api";

// The cookie tells the route protection that someone is signed in. With "Keep me signed in" it stays for
// 30 days; without it the browser drops it when it is closed, and the session is over with it.
const cookie = (token, remember) => {
  document.cookie = `erp_access_token=${token}; path=/; SameSite=Lax${remember ? "; max-age=2592000" : ""}`;
};
const hasCookie = () => /(^|; )erp_access_token=[^;]/.test(document.cookie);

const clearSession = () => {
  localStorage.removeItem("erp_access_token");
  localStorage.removeItem("erp_user");
  localStorage.removeItem("erp_must_change_password");
  document.cookie = "erp_access_token=; path=/; max-age=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
};

// Keeps the session in the browser.
export const storeSession = (res) => {
  if (!res?.token || typeof window === "undefined") return;
  localStorage.setItem("erp_access_token", res.token);
  localStorage.setItem("erp_user", JSON.stringify(res.user));
  cookie(res.token, res.remember);
  if (res.mustChangePassword) localStorage.setItem("erp_must_change_password", "true");
  else localStorage.removeItem("erp_must_change_password");
};

export const authService = {
  login: async ({ username, email, password, remember }) => {
    const res = await api.post("/auth/login", { username, email, password, remember });
    storeSession(res);
    return res;
  },

  // The second step, for an account that asks for a code after the password.
  twoStep: async (ticket, code) => {
    const res = await api.post("/auth/two-step", { ticket, code });
    storeSession(res);
    return res;
  },

  logout: () => {
    if (typeof window !== "undefined") {
      clearSession();
      window.location.href = "/login";
    }
  },

  getCurrentUser: () => {
    if (typeof window !== "undefined") {
      const userStr = localStorage.getItem("erp_user");
      if (userStr) {
        try {
          return JSON.parse(userStr);
        } catch {
          return null;
        }
      }
    }
    return null;
  },

  isAuthenticated: () => {
    if (typeof window === "undefined") return false;
    if (localStorage.getItem("erp_access_token") && hasCookie()) return true;
    // Half a session, for example after the browser was closed, is no session.
    clearSession();
    return false;
  },

  forgotPassword: (identifier) => api.post("/auth/forgot-password", { identifier }),
  lookAtResetLink: (token) => api.post("/auth/reset-password/look", { token }),
  resetPassword: (token, newPassword) => api.post("/auth/reset-password", { token, newPassword }),

  // A password change ends older sessions, so the new token replaces the old one.
  changePassword: async ({ username, currentPassword, newPassword }) => {
    const res = await api.post("/auth/change-password", { username, currentPassword, newPassword });
    storeSession(res);
    return res;
  }
};
