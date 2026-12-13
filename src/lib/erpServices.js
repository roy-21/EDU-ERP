import api from "./api";

// System configuration & RBAC (All 32 Modules)
export const systemService = {
  getModules: async () => {
    try {
      const res = await api.get("/system/modules");
      return res.data?.modules || res.modules || [];
    } catch {
      return [];
    }
  },
  getSettingsSection: (section) => api.get(`/settings/${section}?full=1`),
  saveSettingsSection: (section, data) => api.put(`/settings/${section}`, data),
  deleteTable: (slug) => api.delete(`/system/tables/${slug}`),
  getSettingsOverview: () => api.get("/settings/overview"),
  getRoles: async () => {
    try {
      return await api.get("/system/roles");
    } catch {
      return [];
    }
  },
  createRole: (data) => api.post("/system/roles", data),
  updateRole: (id, data) => api.put(`/system/roles/${id}`, data),

  // Dynamic Form Builder APIs
  getForms: async () => {
    try {
      const res = await api.get("/system/forms");
      return res.data || res || [];
    } catch {
      return [];
    }
  },
  saveForm: (data) => api.post("/system/forms", data),
  submitForm: (slug, payload) => api.post(`/system/forms/${slug}/submissions`, { payload }),

  // Dynamic Table Builder APIs
  getTables: async () => {
    try {
      const res = await api.get("/system/tables");
      return res.data || res || [];
    } catch {
      return [];
    }
  },
  saveTableSchema: (data) => api.post("/system/tables/schema", data),

  // Academic Grading Configuration APIs
  getGradingConfig: async () => {
    try {
      const res = await api.get("/system/grading-config");
      return res.data || res;
    } catch {
      return null;
    }
  },
  updateGradingConfig: (data) => api.put("/system/grading-config", data)
};

// Hostel Management
const hostelQuery = (filters = {}) => {
  const entries = Object.entries(filters).filter(([, value]) => value);
  return entries.length > 0 ? `?${new URLSearchParams(entries)}` : "";
};

export const hostelService = {
  getSummary: () => api.get("/hostel/summary"),

  getRooms: () => api.get("/hostel/rooms"),
  getRoomDetail: (id) => api.get(`/hostel/rooms/${id}`),
  createRoom: (room) => api.post("/hostel/rooms", room),
  bulkCreateRooms: (rooms) => api.post("/hostel/rooms/bulk", { rooms }),
  updateRoom: (id, room) => api.put(`/hostel/rooms/${id}`, room),
  setRoomStatus: (id, status) => api.post(`/hostel/rooms/${id}/status`, { status }),
  deleteRoom: (id) => api.delete(`/hostel/rooms/${id}`),

  getSeats: () => api.get("/hostel/seats"),
  getSeatRent: (id) => api.get(`/hostel/seats/${id}/rent`),
  setSeatRent: (id, rent) => api.put(`/hostel/seats/${id}/rent`, rent),
  resendAllocationEmail: (id) => api.post(`/hostel/allocations/${id}/confirmation`, {}),
  updateSeat: (id, seat) => api.put(`/hostel/seats/${id}`, seat),

  getAllocations: () => api.get("/hostel/allocations"),
  createAllocation: (allocation) => api.post("/hostel/allocations", allocation),
  updateAllocation: (id, allocation) => api.put(`/hostel/allocations/${id}`, allocation),
  assignSeat: (id, details) => api.post(`/hostel/allocations/${id}/assign`, details),
  rejectAllocation: (id, reason) => api.post(`/hostel/allocations/${id}/reject`, { reason }),
  vacateAllocation: (id, endDate) => api.post(`/hostel/allocations/${id}/vacate`, { endDate }),
  deleteAllocation: (id) => api.delete(`/hostel/allocations/${id}`),

  getTickets: () => api.get("/hostel/tickets"),
  createTicket: (ticket) => api.post("/hostel/tickets", ticket),
  updateTicket: (id, ticket) => api.put(`/hostel/tickets/${id}`, ticket),
  deleteTicket: (id) => api.delete(`/hostel/tickets/${id}`),

  getAudit: (limit) => api.get(`/hostel/audit?limit=${limit}`),

  getMyPermissions: () => api.get("/hostel/me/permissions"),

  getAllocation: (id) => api.get(`/hostel/allocations/${id}`),
  getDocuments: (allocationId) => api.get(`/hostel/allocations/${allocationId}/documents`),
  uploadDocument: (allocationId, file) => api.post(`/hostel/allocations/${allocationId}/documents`, file),
  getDocument: (id) => api.get(`/hostel/documents/${id}`),

  getRentConfig: () => api.get("/hostel/rent/config"),
  updateRentSettings: (settings) => api.put("/hostel/rent/settings", settings),
  setBuildingDueDay: (id, dueDay) => api.put(`/hostel/rent/buildings/${id}`, { dueDay }),
  setSeatDueDay: (id, dueDay) => api.put(`/hostel/rent/seats/${id}`, { dueDay }),
  saveTemplate: (scenario, template) => api.put(`/hostel/rent/templates/${scenario}`, template),
  runRentCycle: () => api.post("/hostel/jobs/run", {}),

  getInvoices: (filters) => api.get(`/hostel/invoices${hostelQuery(filters || {})}`),
  getInvoice: (id) => api.get(`/hostel/invoices/${id}`),
  getInvoicePdf: (id) => api.get(`/hostel/invoices/${id}/pdf`),
  emailInvoice: (id) => api.post(`/hostel/invoices/${id}/email`, {}),

  getMeals: () => api.get("/hostel/meals"),
  getMeal: (id) => api.get(`/hostel/meals/${id}`),
  getMealImage: (id) => api.get(`/hostel/meals/${id}/image`),
  getRefunds: (status) => api.get(`/hostel/refunds${status ? `?status=${status}` : ""}`),
  payRefund: (id, details) => api.post(`/hostel/refunds/${id}/pay`, details),
  getPortalAccount: (allocationId) => api.get(`/hostel/allocations/${allocationId}/account`),
  createPortalAccount: (allocationId) => api.post(`/hostel/allocations/${allocationId}/account`, {}),
  createMeal: (meal) => api.post("/hostel/meals", meal),
  updateMeal: (id, meal) => api.put(`/hostel/meals/${id}`, meal),
  publishMeal: (id) => api.post(`/hostel/meals/${id}/publish`, {}),
  cancelMeal: (id, reason) => api.post(`/hostel/meals/${id}/cancel`, { reason }),
  bookMeal: (id, booking) => api.post(`/hostel/meals/${id}/bookings`, booking),
  changeMealBooking: (id, quantity) => api.put(`/hostel/meal-bookings/${id}`, { quantity }),
  cancelMealBooking: (id) => api.post(`/hostel/meal-bookings/${id}/cancel`, {}),
  markMealCollected: (id) => api.post(`/hostel/meal-bookings/${id}/collected`, {}),
  getMemberMeals: (allocationId) => api.get(`/hostel/meals/members/${allocationId}`),
  getMealDues: () => api.get("/hostel/meals/dues"),
  remindMealDues: (allocationIds) => api.post("/hostel/meals/dues/remind", { allocationIds }),

  getVisitors: () => api.get("/hostel/visitors"),
  getVisitor: (id) => api.get(`/hostel/visitors/${id}`),
  findVisitorTicket: (ticket) => api.get(`/hostel/visitors/ticket/${encodeURIComponent(ticket)}`),
  createVisitor: (visitor) => api.post("/hostel/visitors", visitor),
  checkInVisitor: (id) => api.post(`/hostel/visitors/${id}/check-in`, {}),
  checkOutVisitor: (id) => api.post(`/hostel/visitors/${id}/check-out`, {}),
  setVisitorStatus: (id, status, reason) => api.post(`/hostel/visitors/${id}/status`, { status, reason }),
  getVisitorDocument: (id) => api.get(`/hostel/visitor-documents/${id}`),

  getFees: () => api.get("/hostel/fees"),
  createFee: (fee) => api.post("/hostel/fees", fee),
  updateFee: (id, fee) => api.put(`/hostel/fees/${id}`, fee),
  assignFee: (assignment) => api.post("/hostel/fee-assignments", assignment),
  stopFeeAssignment: (id, reason) => api.post(`/hostel/fee-assignments/${id}/stop`, { reason }),
  getFeeGroups: () => api.get("/hostel/fee-groups"),
  createFeeGroup: (group) => api.post("/hostel/fee-groups", group),
  updateFeeGroup: (id, group) => api.put(`/hostel/fee-groups/${id}`, group),
  deleteFeeGroup: (id) => api.delete(`/hostel/fee-groups/${id}`),
  generateInvoices: () => api.post("/hostel/invoices/generate", {}),
  adjustInvoice: (id, adjustment) => api.post(`/hostel/invoices/${id}/adjustments`, adjustment),
  recordPayment: (invoiceId, payment) => api.post(`/hostel/invoices/${invoiceId}/payments`, payment),
  reversePayment: (id, reason) => api.post(`/hostel/payments/${id}/reverse`, { reason }),

  getLedger: (allocationId) => api.get(`/hostel/ledger/${allocationId}`),
  getDueRentCount: () => api.get("/hostel/due-rent/count"),
  getDueRent: (filters) => api.get(`/hostel/due-rent${hostelQuery(filters)}`),
  exportDueRent: (filters) => api.get(`/hostel/due-rent/export${hostelQuery(filters)}`),

  sendReminder: (allocationId) => api.post(`/hostel/notifications/remind/${allocationId}`, {}),
  getNotifications: () => api.get("/hostel/notifications"),
  retryNotification: (id) => api.post(`/hostel/notifications/${id}/retry`, {}),

  getGatewayConfig: () => api.get("/hostel/gateway/config"),
  saveGatewayConfig: (config) => api.put("/hostel/gateway/config", config),
  testGateway: () => api.post("/hostel/gateway/test", {}),
  getGatewayTransactions: () => api.get("/hostel/gateway/transactions"),
  verifyGatewayTransaction: (id) => api.post(`/hostel/gateway/transactions/${id}/verify`, {}),
  getPaymentMethods: () => api.get("/hostel/payment-methods"),
  setPaymentMethod: (method, enabled) => api.put(`/hostel/payment-methods/${method}`, { enabled }),
  createPaymentLink: (invoiceId) => api.post(`/hostel/invoices/${invoiceId}/payment-link`, {}),
  getReceiptPdf: (paymentId) => api.get(`/hostel/payments/${paymentId}/receipt-pdf`),
  emailReceipt: (paymentId) => api.post(`/hostel/payments/${paymentId}/email-receipt`, {}),
  getRentDashboard: (filters) => api.get(`/hostel/rent/dashboard${hostelQuery(filters)}`),
  getJobs: () => api.get("/hostel/jobs"),
  sendTestEmail: (to) => api.post("/hostel/email/test", { to })
};
