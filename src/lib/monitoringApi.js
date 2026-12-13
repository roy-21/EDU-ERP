import api from "./api";

const qs = (params) => {
  const search = new URLSearchParams(Object.entries(params || {}).filter(([, value]) => value !== undefined && value !== null && value !== ""));
  const text = search.toString();
  return text ? `?${text}` : "";
};

export const monitoringApi = {
  overview: () => api.get("/monitoring/overview"),
  server: (hours) => api.get(`/monitoring/server${qs({ hours })}`),
  database: () => api.get("/monitoring/database"),
  backups: () => api.get("/monitoring/backups"),
  makeBackup: () => api.post("/monitoring/backups", {}),
  cache: () => api.get("/monitoring/cache"),
  queues: () => api.get("/monitoring/queues"),
  jobs: () => api.get("/monitoring/jobs"),
  storage: () => api.get("/monitoring/storage"),
  requests: (hours) => api.get(`/monitoring/requests${qs({ hours })}`),
  errors: (filters) => api.get(`/monitoring/errors${qs(filters)}`),
  setErrorStatus: (id, status, note) => api.put(`/monitoring/errors/${id}/status`, { status, note }),
};
