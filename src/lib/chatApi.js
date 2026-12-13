import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const notificationsApi = {
  list: () => api.get("/notifications"),
  read: (ids) => api.post("/notifications/read", ids ? { ids } : {}),
  preferences: () => api.get("/notifications/preferences"),
  setPreferences: (body) => api.put("/notifications/preferences", body),
};

// A guardian writing to their child's teachers.
export const guardianChatApi = {
  teachers: (student) => api.get(`/portal/chat/teachers${qs({ student })}`),
  thread: (teacherId, student, before) => api.get(`/portal/chat/teachers/${teacherId}${qs({ student, before })}`),
  send: (teacherId, student, body) => api.post(`/portal/chat/teachers/${teacherId}/messages${qs({ student })}`, { body }),
};

// A teacher writing to the guardians of their students.
export const teacherChatApi = {
  threads: () => api.get("/chat/threads"),
  contacts: () => api.get("/chat/contacts"),
  open: (studentNo, guardianUserId) => api.post("/chat/threads", { studentNo, guardianUserId }),
  thread: (id, before) => api.get(`/chat/threads/${id}${qs({ before })}`),
  send: (id, body) => api.post(`/chat/threads/${id}/messages`, { body }),
};
