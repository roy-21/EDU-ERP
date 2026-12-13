import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

// The office's guardian management.
export const guardiansApi = {
  list: (filters) => api.get(`/guardians${qs(filters)}`),
  get: (id) => api.get(`/guardians/${id}`),
  update: (id, body) => api.put(`/guardians/${id}`, body),
  sendSignIn: (id) => api.post(`/guardians/${id}/send-sign-in`, {}),
  createAccount: (studentId) => api.post("/guardians/accounts", { studentId }),
  searchStudents: (search) => api.get(`/guardians/students${qs({ search })}`),
  addLink: (id, studentNo, relationship) => api.post(`/guardians/${id}/links`, { studentNo, relationship }),
  updateLink: (id, studentNo, body) => api.put(`/guardians/${id}/links/${encodeURIComponent(studentNo)}`, body),
  removeLink: (id, studentNo) => api.delete(`/guardians/${id}/links/${encodeURIComponent(studentNo)}`),
  audience: () => api.get("/guardians/audience"),
  preview: (audience) => api.post("/guardians/audience/preview", { audience }),
  messages: () => api.get("/guardians/messages"),
  sendMessage: (body) => api.post("/guardians/messages", body),
  meetings: () => api.get("/guardians/meetings"),
  meeting: (id) => api.get(`/guardians/meetings/${id}`),
  createMeeting: (body) => api.post("/guardians/meetings", body),
  cancelMeeting: (id, reason) => api.post(`/guardians/meetings/${id}/cancel`, { reason }),
};

// The guardian's side, in the portal.
export const schoolInboxApi = {
  get: () => api.get("/portal/school"),
  read: (id) => api.post(`/portal/school/messages/${id}/read`, {}),
  answer: (id, response, note) => api.post(`/portal/school/meetings/${id}/answer`, { response, note }),
};

export const RESPONSE = {
  YES: ["Coming", "bg-green-100 text-green-800"],
  MAYBE: ["Maybe", "bg-amber-100 text-amber-800"],
  NO: ["Not coming", "bg-red-100 text-red-800"],
  PENDING: ["No answer yet", "bg-slate-100 text-slate-600"],
};

export const ACCOUNT_STATUS = {
  ACTIVE: ["Portal account", "bg-green-100 text-green-800"],
  INACTIVE: ["Account turned off", "bg-slate-200 text-slate-700"],
  NO_ACCOUNT: ["No portal account", "bg-amber-100 text-amber-800"],
};
