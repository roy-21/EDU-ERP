import api from "./api";

// Module 18: transport. `my...` calls are the driver's, `mine` the student's or guardian's.
const query = (values) => new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();
export const transportApi = {
  summary: () => api.get("/transport/summary"),
  buses: () => api.get("/transport/buses"),
  saveBus: (id, body) => (id ? api.put(`/transport/buses/${id}`, body) : api.post("/transport/buses", body)),
  device: (id, body) => api.post(`/transport/buses/${id}/device`, body),
  drivers: () => api.get("/transport/drivers"),
  driverAccounts: () => api.get("/transport/drivers/accounts"),
  saveDriver: (id, body) => (id ? api.put(`/transport/drivers/${id}`, body) : api.post("/transport/drivers", body)),
  routes: () => api.get("/transport/routes"),
  saveRoute: (id, body) => (id ? api.put(`/transport/routes/${id}`, body) : api.post("/transport/routes", body)),
  passes: (filters = {}) => api.get(`/transport/passes?${query(filters)}`),
  pass: (id) => api.get(`/transport/passes/${id}`),
  people: (search) => api.get(`/transport/people?search=${encodeURIComponent(search)}`),
  givePass: (body) => api.post("/transport/passes", body),
  decide: (id, body) => api.post(`/transport/passes/${id}/decide`, body),
  stopPass: (id, reason) => api.post(`/transport/passes/${id}/cancel`, { reason }),
  live: () => api.get("/transport/live"),
  trips: (filters = {}) => api.get(`/transport/trips?${query(filters)}`),
  trip: (id) => api.get(`/transport/trips/${id}`),
  driving: () => api.get("/my/driving"),
  start: (routeId, direction) => api.post("/my/trips", { routeId, direction }),
  position: (id, body) => api.post(`/my/trips/${id}/position`, body),
  board: (id, code) => api.post(`/my/trips/${id}/board`, { code }),
  end: (id, note) => api.post(`/my/trips/${id}/end`, { note }),
  mine: (student) => api.get(`/portal/transport${student ? `?student=${encodeURIComponent(student)}` : ""}`),
  ask: (body, student) => api.post(`/portal/transport/passes${student ? `?student=${encodeURIComponent(student)}` : ""}`, body),
  takeBack: (id, student) => api.post(`/portal/transport/passes/${id}/cancel${student ? `?student=${encodeURIComponent(student)}` : ""}`, {}),
};
