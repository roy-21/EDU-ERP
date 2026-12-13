import api from "./api";

// Module 14: voting. `mine` is what the signed-in person may vote in.
export const votingApi = {
  summary: () => api.get("/voting/summary"),
  list: (kind, secret) => api.get(`/voting/ballots?kind=${kind || ""}${secret ? "&secret=1" : ""}`),
  get: (id) => api.get(`/voting/ballots/${id}`),
  save: (id, body) => (id ? api.put(`/voting/ballots/${id}`, body) : api.post("/voting/ballots", body)),
  remove: (id) => api.delete(`/voting/ballots/${id}`),
  publish: (id) => api.post(`/voting/ballots/${id}/publish`, {}),
  change: (id, body) => api.post(`/voting/ballots/${id}/change`, body),
  roll: (id, search) => api.get(`/voting/ballots/${id}/roll?search=${encodeURIComponent(search || "")}`),
  updateRoll: (id) => api.post(`/voting/ballots/${id}/roll`, {}),
  remind: (id) => api.post(`/voting/ballots/${id}/remind`, {}),
  results: (id) => api.get(`/voting/ballots/${id}/results`),
  publishResults: (id, publish) => api.post(`/voting/ballots/${id}/results`, { publish }),
  mine: () => api.get("/my/votes"),
  paper: (id) => api.get(`/my/votes/${id}`),
  vote: (id, answers) => api.post(`/my/votes/${id}`, { answers }),
  receipt: (id, code) => api.get(`/my/votes/${id}/receipt?code=${encodeURIComponent(code)}`),
};
