import api from "./api";

// Dynamic Workflow Engine: the dashboard, the institution's own workflows and automation rules.
// The flows of built-in kinds, signing and deciding are in applicationsApi.
export const workflowApi = {
  overview: () => api.get("/workflow/overview"),
  group: (group) => api.get(`/workflow/groups/${group}`),
  workflows: () => api.get("/workflow/definitions"),
  workflow: (id) => api.get(`/workflow/definitions/${id}`),
  saveWorkflow: (id, body) => (id ? api.put(`/workflow/definitions/${id}`, body) : api.post("/workflow/definitions", body)),
  setStatus: (id, status) => api.put(`/workflow/definitions/${id}/status`, { status }),
  removeWorkflow: (id) => api.delete(`/workflow/definitions/${id}`),
  rules: () => api.get("/workflow/rules"),
  ruleOptions: () => api.get("/workflow/rules/options"),
  runs: (rule) => api.get(`/workflow/rules/runs${rule ? `?rule=${encodeURIComponent(rule)}` : ""}`),
  saveRule: (id, body) => (id ? api.put(`/workflow/rules/${id}`, body) : api.post("/workflow/rules", body)),
  removeRule: (id) => api.delete(`/workflow/rules/${id}`),
};
