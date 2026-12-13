import api from "./api";

const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== "")).toString();
  return text ? `?${text}` : "";
};

// Module 11: scholarships.
export const scholarshipApi = {
  summary: () => api.get("/scholarships/summary"),
  programs: () => api.get("/scholarships/programs"),
  saveProgram: (id, body) => (id ? api.put(`/scholarships/programs/${id}`, body) : api.post("/scholarships/programs", body)),
  deleteProgram: (id) => api.delete(`/scholarships/programs/${id}`),
  candidates: (id, filters) => api.get(`/scholarships/programs/${id}/candidates${qs(filters)}`),
  give: (id, body) => api.post(`/scholarships/programs/${id}/awards`, body),
  applications: (filters) => api.get(`/scholarships/applications${qs(filters)}`),
  awards: (filters) => api.get(`/scholarships/awards${qs(filters)}`),
  endAward: (id, reason) => api.post(`/scholarships/awards/${id}/end`, { reason }),
  payments: (filters) => api.get(`/scholarships/payments${qs(filters)}`),
  pay: (body) => api.post("/scholarships/payments/pay", body),
  undo: (id, reason) => api.post(`/scholarships/payments/${id}/undo`, { reason }),
  sponsors: () => api.get("/scholarships/sponsors"),
  sponsor: (id) => api.get(`/scholarships/sponsors/${id}`),
  saveSponsor: (id, body) => (id ? api.put(`/scholarships/sponsors/${id}`, body) : api.post("/scholarships/sponsors", body)),
  addFund: (id, body) => api.post(`/scholarships/sponsors/${id}/funds`, body),
  cancelFund: (id, fundId, reason) => api.post(`/scholarships/sponsors/${id}/funds/${fundId}/cancel`, { reason }),
  mine: (student) => api.get(`/portal/scholarships${qs({ student })}`),
};
