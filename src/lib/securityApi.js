import api from "./api";
import { storeSession } from "./auth";

const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value)).toString();
  return text ? `?${text}` : "";
};

// Ending the other sessions ends this one too, so the server sends a new one to go on with.
const keeping = async (request) => {
  const result = await request;
  storeSession(result.session);
  return result;
};

export const securityApi = {
  overview: () => api.get("/security/overview"),
  people: (filter) => api.get(`/security/people${qs({ filter })}`),
  signIns: (filters) => api.get(`/security/sign-ins${qs(filters)}`),
  signOut: (id) => api.post(`/security/people/${id}/sign-out`, {}),
  removeTwoStep: (id) => api.delete(`/security/people/${id}/two-step`),
};

export const mySecurityApi = {
  view: () => api.get("/account/security"),
  start: (password) => api.post("/account/security/two-step", { password }),
  confirm: (code) => keeping(api.post("/account/security/two-step/confirm", { code })),
  turnOff: (password, code) => api.post("/account/security/two-step/off", { password, code }),
  newCodes: (password, code) => api.post("/account/security/two-step/codes", { password, code }),
  signOutOthers: () => keeping(api.post("/account/security/sign-out-others", {})),
};

export const integrationsApi = {
  overview: () => api.get("/integrations/overview"),
  rest: () => api.get("/integrations/rest"),
};
