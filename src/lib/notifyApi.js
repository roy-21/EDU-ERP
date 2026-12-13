import api from "./api";

// Module 25: messages over many channels, alerts, and each person's own channels.
const qs = (params) => {
  const text = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value)).toString();
  return text ? `?${text}` : "";
};
export const notifyApi = {
  channels: () => api.get("/notify/channels"),
  saveChannel: (channel, body) => api.put(`/notify/channels/${channel}`, body),
  removeChannel: (channel) => api.delete(`/notify/channels/${channel}`),
  test: (channel) => api.post(`/notify/channels/${channel}/test`, {}),
  preview: (audience) => api.post("/notify/preview", { audience }),
  messages: (filters) => api.get(`/notify/messages${qs(filters)}`),
  message: (id) => api.get(`/notify/messages/${id}`),
  send: (body) => api.post("/notify/messages", body),
  cancel: (id) => api.post(`/notify/messages/${id}/cancel`, {}),
  retry: (id) => api.post(`/notify/messages/${id}/retry`, {}),
  alerts: () => api.get("/notify/alerts"),
  saveAlert: (kind, body) => api.put(`/notify/alerts/${kind}`, body),
  runAlerts: () => api.post("/notify/alerts/run", {}),
  me: () => api.get("/notify/me"),
  addBrowser: (body) => api.post("/notify/me/browser", body),
  telegramCode: () => api.post("/notify/me/telegram", {}),
  telegramCheck: () => api.post("/notify/me/telegram/check", {}),
  removeLink: (id) => api.delete(`/notify/me/links/${id}`),
};
