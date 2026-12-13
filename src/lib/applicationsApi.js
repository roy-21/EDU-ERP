import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// Application Management: applications, their signature and approval flow, and the decision.
export const applicationsApi = {
  summary: () => api.get("/applications/summary"),
  list: (scope, filters) => api.get(`/applications${qs({ scope, ...filters })}`),
  get: (id) => api.get(`/applications/${id}`),
  attachment: (id) => api.get(`/applications/${id}/attachment`),
  sign: (id, body) => api.post(`/applications/${id}/sign`, body),
  decline: (id, comment) => api.post(`/applications/${id}/decline`, { comment }),
  requestSignature: (id, body) => api.post(`/applications/${id}/request-signature`, body),
  skip: (id, stepId, reason) => api.post(`/applications/${id}/steps/${stepId}/skip`, { reason }),
  move: (id, stepId, body) => api.post(`/applications/${id}/steps/${stepId}/move`, body),
  decide: (id, body) => api.post(`/applications/${id}/decide`, body),
  cancel: (id) => api.post(`/applications/${id}/cancel`, {}),
  people: () => api.get("/applications/people"),
  flow: (type) => api.get(`/applications/flows/${type}`),
  // body: { steps, decision, gate }
  saveFlow: (type, body) => api.put(`/applications/flows/${type}`, body),
  startable: () => api.get("/applications/startable"),
  start: (workflowId, body) => api.post(`/applications/startable/${workflowId}`, body),
  requests: (kind, filters) => api.get(`/applications/requests/${kind}${qs(filters)}`),
  completeRequest: (id, note) => api.post(`/applications/requests/item/${id}/complete`, { note }),
};
