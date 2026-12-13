// The modules a tenant can subscribe to, and the permission tree built from them.
// A permission key is "<module>.<action>", for example "hostel.manage_payments".

export type ModuleDefinition = {
  id: string;
  name: string;
  category: string;
  icon: string;
  monthlyPrice: number;
  isCore: boolean;
};

const m = (id: string, name: string, category: string, icon: string, monthlyPrice: number, isCore = false): ModuleDefinition => ({
  id, name, category, icon, monthlyPrice, isCore,
});

// Core modules come with every subscription. Prices are defaults; a platform admin can change them.
export const MODULES: ModuleDefinition[] = [
  m("system", "System Configuration & RBAC", "Governance", "⚙️", 0, true),
  m("institution", "Institution & Campus Setup", "Governance", "🏛️", 0, true),
  m("student", "Student Information & Profiles", "Academics", "🎓", 1500),
  m("guardian", "Guardian Management & Portal", "Academics", "👨‍👩‍👧", 800),
  m("teacher", "Teacher & Faculty Directory", "Academics", "👨‍🏫", 1000),
  m("classroom", "Classroom & Schedules", "Academics", "🏫", 800),
  m("application", "Admissions & Applications", "Enrollment", "📝", 1200),
  m("attendance", "Attendance & Biometrics", "Operations", "📋", 1200),
  m("examination", "Examination & Grading", "Academics", "📑", 1500),
  m("finance", "Finance, Billing & Fees", "Finance", "💳", 2000),
  m("hr", "HR Management & Payroll", "HR", "🧑‍💼", 1500),
  m("library", "Library & Digital Repository", "Academics", "📚", 800),
  m("hostel", "Hostel & Accommodation", "Operations", "🛏️", 2500),
  m("transport", "Transport & Fleet Management", "Operations", "🚌", 1200),
  m("notice", "Notice Board & Bulletins", "Communication", "📢", 0, true),
  m("notification", "Multi-Channel Notifications", "Communication", "🔔", 800),
  m("objection", "Objection & Grievance Cell", "Governance", "⚖️", 600),
  m("certificate", "Certificate & Transcript Generation", "Academics", "📜", 800),
  m("scholarship", "Scholarships & Financial Aid", "Finance", "🎗️", 800),
  m("inventory", "Inventory & Assets", "Operations", "📦", 1000),
  m("lms", "Learning Management (LMS)", "Academics", "💻", 2000),
  m("research", "Research Management", "Academics", "🔬", 1000),
  m("voting", "Voting & Elections", "Governance", "🗳️", 500),
  m("workflow", "Automated Workflow Engine", "Operations", "🔄", 1500),
  m("reports", "Institutional Reports & BI", "Analytics", "📊", 1500),
  m("ai-analytics", "AI Risk & Dropout Analytics", "AI & Intelligence", "🧠", 3000),
  m("voice-ai", "Voice & Message Assistant", "AI & Intelligence", "🎙️", 3000),
  m("api", "API Gateway & Integrations", "Infrastructure", "🔌", 1000),
  m("document", "Document Management Vault", "Operations", "📁", 800),
  m("import-export", "Data Import & Export Hub", "Infrastructure", "💾", 500),
  m("monitoring", "Live System Monitoring & Audit", "Infrastructure", "📈", 800),
  // For education authorities (ministry, boards, division/district/upazila offices) only.
  m("oversight", "Regional & National Oversight", "Authority", "🏛️", 5000),
  m("settings", "System & Security Settings", "Governance", "🔒", 0, true),
];

export const CORE_MODULES = MODULES.filter((item) => item.isCore).map((item) => item.id);
export const MODULE_IDS = MODULES.map((item) => item.id);

export const STANDARD_ACTIONS: { action: string; label: string; legacy: string }[] = [
  { action: "read", label: "View", legacy: "canRead" },
  { action: "create", label: "Create", legacy: "canCreate" },
  { action: "update", label: "Edit", legacy: "canUpdate" },
  { action: "delete", label: "Delete", legacy: "canDelete" },
  { action: "approve", label: "Approve", legacy: "canApprove" },
  { action: "export", label: "Export", legacy: "canExport" },
];

// Finer permissions inside a module, grouped by feature.
export const MODULE_FEATURES: Record<string, { feature: string; permissions: { action: string; label: string }[] }[]> = {
  hostel: [
    { feature: "Rooms and seats", permissions: [
      { action: "view_rooms", label: "View rooms and seats" },
      { action: "manage_rooms", label: "Manage rooms, seats and seat rent" },
    ] },
    { feature: "Students", permissions: [
      { action: "manage_allocations", label: "Allocate, transfer and vacate" },
      { action: "manage_students", label: "See full student details and NID" },
    ] },
    { feature: "Rent and payments", permissions: [
      { action: "configure_rent", label: "Configure rent and billing" },
      { action: "manage_payments", label: "Record and reverse payments" },
      { action: "view_due_rent", label: "View dues and ledgers" },
      { action: "send_reminders", label: "Send reminders" },
      { action: "export_reports", label: "Export reports" },
    ] },
    { feature: "Operations", permissions: [
      { action: "manage_meals", label: "Manage meals and orders" },
      { action: "manage_visitors", label: "Manage visitors" },
      { action: "manage_fees", label: "Manage fees and student groups" },
    ] },
  ],
  inventory: [
    { feature: "Stock", permissions: [
      { action: "manage_stock", label: "Receive, issue and take back stock" },
      { action: "adjust_stock", label: "Adjust counts and write off damage or loss" },
      { action: "transfer_stock", label: "Request and receive store transfers" },
      { action: "manage_kitchen", label: "Record kitchen use, wastage and meals served" },
    ] },
    { feature: "Requisitions", permissions: [
      { action: "request_items", label: "Ask the store for items (sees only their own requisitions)" },
    ] },
    { feature: "Purchasing", permissions: [
      { action: "manage_purchases", label: "Manage suppliers and draft purchase orders" },
    ] },
    { feature: "Assets", permissions: [
      { action: "manage_assets", label: "Assign, return, repair and dispose of assets" },
    ] },
  ],
  "ai-analytics": [
    { feature: "Early warning", permissions: [
      { action: "view_all", label: "See every student's early-warning score (a teacher always sees the students of their own classes)" },
    ] },
  ],
  oversight: [
    { feature: "Links with institutions", permissions: [
      { action: "manage_links", label: "Ask institutions to link, and withdraw or end links (institutions always decide whether to accept)" },
      { action: "allocate", label: "Run the resource allocator and approve its results" },
    ] },
  ],
  library: [
    { feature: "Digital library", permissions: [
      { action: "manage_digital", label: "Upload, edit and publish e-books and repository items, and review submissions (anyone who can view the library may submit)" },
    ] },
    { feature: "Stock", permissions: [
      { action: "stock_check", label: "Run stock checks with the scanner and mark unseen copies missing" },
    ] },
  ],
  // document.read opens the files of departments and the office.
  document: [
    { feature: "Personal documents", permissions: [
      { action: "view_people", label: "See and keep the documents of students and teachers (each look is logged)" },
    ] },
  ],
  scholarship: [
    { feature: "Money", permissions: [
      { action: "manage_payments", label: "Record sponsors' money and mark scholarship payments paid" },
    ] },
  ],
  lms: [
    { feature: "Assignments and quizzes", permissions: [
      { action: "manage_all", label: "Run every class's assignments, quizzes and gradebook (a class's own teacher always runs it)" },
      { action: "view_all", label: "See every class's assignments, quizzes, marks and similarity reports" },
    ] },
  ],
  classroom: [
    { feature: "Digital classroom", permissions: [
      { action: "manage_content", label: "Manage the lessons of every class (a class's own teacher always manages it)" },
      { action: "moderate", label: "Moderate every class's discussion: pin, close and hide" },
      { action: "view_analytics", label: "See every class's progress and learning analytics" },
    ] },
    { feature: "Class routine", permissions: [
      { action: "manage_routine", label: "Set each section's weekly class routine" },
    ] },
  ],
  attendance: [
    { feature: "Academic calendar", permissions: [
      { action: "manage_calendar", label: "Set holidays, exam days, events and the weekly off days" },
    ] },
  ],
  teacher: [
    { feature: "Teachers' work", permissions: [
      { action: "view_workload", label: "See every teacher's workload and set the limits" },
      { action: "manage_feedback", label: "Run students' feedback about teaching and see the answers (never who wrote them)" },
    ] },
  ],
  student: [
    { feature: "Student identity", permissions: [
      { action: "verify", label: "Verify a student's identity and issue the permanent Student ID; correct a verified identity" },
      { action: "view_sensitive", label: "See birth registration, NID, medical details and admission papers (each look is logged)" },
      { action: "manage_admission_form", label: "Choose required admission fields and add the institution's own fields" },
    ] },
    { feature: "Skills and portfolio", permissions: [
      { action: "verify_portfolio", label: "Verify students' skills and achievements, and record ones the institution awarded" },
    ] },
    { feature: "Health records", permissions: [
      { action: "health", label: "See and record health records: allergies, conditions, vaccinations and checkups (each look is logged)" },
    ] },
    { feature: "Transfers", permissions: [
      { action: "transfer", label: "Release students on transfer (decide transfer requests), issue transfer codes, and decide other institutions' requests to see a record" },
    ] },
    { feature: "ID cards", permissions: [
      { action: "manage_cards", label: "Design, issue, print and replace student ID cards" },
    ] },
    { feature: "Promotion", permissions: [
      { action: "promote", label: "Decide promotions (promote, on condition, detain, graduate) and set the promotion rules" },
    ] },
  ],
  // Anyone signed in sees their own applications and the steps waiting for them; these go further.
  application: [
    { feature: "Application Management", permissions: [
      { action: "view_all", label: "See every application and its flow" },
      { action: "manage_flows", label: "Set up the signature and approval flow of each application type" },
    ] },
    { feature: "Student requests", permissions: [
      { action: "process_documents", label: "Decide and issue transcript, certificate and ID card requests" },
      { action: "process_scholarships", label: "Decide scholarship applications and mark them awarded" },
      { action: "handle_grievances", label: "Decide and resolve grievances (objections)" },
    ] },
  ],
  // Anyone signed in to an institution that subscribes can ask the assistant; these cover running it.
  "voice-ai": [
    { feature: "Responsible person's workspace", permissions: [
      { action: "answer_questions", label: "Receive forwarded questions, answer and correct them, see their own workflow, and apply for leave" },
    ] },
    { feature: "Knowledge and review", permissions: [
      { action: "manage_knowledge", label: "Upload and remove the assistant's documents" },
      { action: "review_knowledge", label: "Review answers: accept them or ask for a correction, before the assistant learns them" },
      { action: "verify_answers", label: "Mark the assistant's answers correct or incorrect (internal check)" },
    ] },
    { feature: "Forwarding and assignment", permissions: [
      { action: "manage_escalations", label: "Set up responsible persons and categories, and handle forwarded questions" },
      { action: "reassign_questions", label: "Forward and reassign questions to another responsible person" },
      { action: "view_history", label: "See the workflow history of every question" },
      { action: "manage_leave", label: "Approve or reject leave applications of responsible persons" },
    ] },
    { feature: "Phone calls", permissions: [
      { action: "manage_callbacks", label: "See callers who asked to be called back, with their numbers, and record the calls" },
    ] },
    { feature: "Analytics and settings", permissions: [
      { action: "view_analytics", label: "See assistant analytics, team performance and every question asked" },
      { action: "view_token_usage", label: "See AI token usage" },
      { action: "manage_settings", label: "Change the assistant's settings" },
    ] },
  ],
  // workflow.read: see workflows, rules and the dashboard. workflow.create/update/delete: design them.
  // workflow.approve: decide requests of a workflow that names no one else to decide.
  workflow: [
    { feature: "Requests", permissions: [
      { action: "view_requests", label: "See every request made through the institution's own workflows (people always see their own and the ones waiting for them)" },
      { action: "reassign", label: "Give a waiting step to someone else, for example when its person is away or has left" },
    ] },
  ],
  // research.read: read everyone's posted papers. research.create: post one's own papers.
  research: [
    { feature: "Running the research module", permissions: [
      { action: "manage_papers", label: "Hide (block) or delete anyone's research paper" },
      { action: "manage_access", label: "Give people access, and block anyone from the module, from posting, or from reading" },
    ] },
  ],
  system: [
    { feature: "Users and roles", permissions: [
      { action: "manage_users", label: "Create and edit users" },
      { action: "manage_roles", label: "Create and edit roles" },
      { action: "manage_forms", label: "Build forms" },
      { action: "manage_features", label: "Build custom features" },
    ] },
  ],
};

export const permissionKey = (moduleId: string, action: string) => `${moduleId}.${action}`;
export const moduleOf = (key: string) => key.split(".")[0];

// Every permission that exists, before custom features are added.
export const ALL_PERMISSION_KEYS: string[] = MODULES.flatMap((module) => [
  ...STANDARD_ACTIONS.map((item) => permissionKey(module.id, item.action)),
  ...(MODULE_FEATURES[module.id] || []).flatMap((group) => group.permissions.map((item) => permissionKey(module.id, item.action))),
]);

// Built-in roles. They cannot be edited or deleted; custom roles cover everything else.
export const SYSTEM_ROLES: Record<string, { name: string; portalType: string; description: string; permissions: "ALL" | string[]; canLogIn: boolean }> = {
  SUPER_ADMIN: { name: "Super Admin", portalType: "ADMIN", description: "Runs the platform: every permission, plus tenants and subscriptions.", permissions: "ALL", canLogIn: true },
  ADMIN: { name: "Institution Admin", portalType: "ADMIN", description: "Every permission inside this institution.", permissions: "ALL", canLogIn: true },
  HOSTEL_WARDEN: {
    name: "Hostel Warden", portalType: "STAFF", description: "Runs the hostel day to day.", canLogIn: true,
    permissions: ["hostel.read", "hostel.view_rooms", "hostel.manage_rooms", "hostel.manage_allocations", "hostel.manage_students",
      "hostel.manage_payments", "hostel.view_due_rent", "hostel.send_reminders", "hostel.manage_meals", "hostel.manage_visitors"],
  },
  ACCOUNTANT: {
    name: "Accountant", portalType: "STAFF", description: "Bills fees and records payments for tuition and the hostel.", canLogIn: true,
    permissions: ["hostel.read", "hostel.view_rooms", "hostel.manage_payments", "hostel.view_due_rent", "hostel.send_reminders",
      "hostel.export_reports", "hostel.manage_fees", "finance.read", "finance.create", "finance.update", "finance.export", "scholarship.read", "scholarship.manage_payments", "notice.read"],
  },
  TEACHER: {
    name: "Teacher", portalType: "TEACHER", description: "Teaching staff.", canLogIn: true,
    permissions: ["student.read", "classroom.read", "attendance.read", "attendance.create", "attendance.update", "examination.read",
      "examination.create", "library.read", "lms.read", "notice.read", "inventory.request_items", "ai-analytics.read"],
  },
  STOREKEEPER: {
    name: "Storekeeper", portalType: "STAFF", description: "Runs the stores: receives, issues and transfers stock, records kitchen use and looks after assets.", canLogIn: true,
    permissions: ["inventory.read", "inventory.manage_stock", "inventory.transfer_stock", "inventory.manage_assets", "inventory.manage_kitchen",
      "inventory.request_items", "inventory.export", "notice.read"],
  },
  LIBRARIAN: {
    name: "Librarian", portalType: "STAFF", description: "Runs the library: catalogue, desk, reservations, fines, stock checks and the digital library.", canLogIn: true,
    permissions: ["library.read", "library.create", "library.update", "library.export", "library.approve", "library.manage_digital", "library.stock_check", "notice.read"],
  },
  RESEARCH_COORDINATOR: {
    name: "Research Coordinator", portalType: "STAFF", description: "Runs the research module: reads and posts papers, hides or deletes papers, and decides who may post or read.", canLogIn: true,
    permissions: ["research.read", "research.create", "research.manage_papers", "research.manage_access", "notice.read"],
  },
  STAFF: { name: "Staff", portalType: "STAFF", description: "General staff: notices, and asking the store for items.", permissions: ["notice.read", "inventory.request_items"], canLogIn: true },
  STUDENT: { name: "Student", portalType: "STUDENT", description: "Uses the student portal for their own records.", permissions: [], canLogIn: true },
  GUARDIAN: { name: "Guardian", portalType: "GUARDIAN", description: "Uses the guardian portal.", permissions: [], canLogIn: true },
  NOT_SYSTEM_USER: {
    name: "Not System User", portalType: "NONE", canLogIn: false, permissions: [],
    description: "A person kept on record who cannot sign in, such as a contact or a guardian without portal access.",
  },
};

export const isSystemRole = (role: string) => Object.prototype.hasOwnProperty.call(SYSTEM_ROLES, role);

// The tree an admin ticks through: module, then feature, then action.
export const permissionTree = (entitled: Set<string>, extra: { moduleId: string; feature: string; permissions: { action: string; label: string }[] }[] = []) =>
  MODULES.map((module) => ({
    id: module.id,
    name: module.name,
    category: module.category,
    icon: module.icon,
    entitled: entitled.has(module.id),
    groups: [
      { feature: "Standard actions", permissions: STANDARD_ACTIONS.map((item) => ({ key: permissionKey(module.id, item.action), label: item.label })) },
      ...[...(MODULE_FEATURES[module.id] || []), ...extra.filter((item) => item.moduleId === module.id)].map((group) => ({
        feature: group.feature,
        permissions: group.permissions.map((item) => ({ key: permissionKey(module.id, item.action), label: item.label })),
      })),
    ],
  }));

// The old screen sends one row of tick boxes per module. These convert both ways.
export const keysFromLegacy = (rows: any[]): string[] => {
  const keys = new Set<string>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || typeof row.moduleId !== "string") continue;
    if (row.moduleId === "all") {
      ALL_PERMISSION_KEYS.forEach((key) => keys.add(key));
      continue;
    }
    if (!MODULE_IDS.includes(row.moduleId)) continue;
    STANDARD_ACTIONS.forEach((item) => row[item.legacy] === true && keys.add(permissionKey(row.moduleId, item.action)));
    const finer = row.featurePermissions ?? row.hostelPermissions;
    if (Array.isArray(finer)) {
      const allowed = (MODULE_FEATURES[row.moduleId] || []).flatMap((group) => group.permissions.map((item) => item.action));
      finer.filter((action: unknown) => typeof action === "string" && allowed.includes(action)).forEach((action: string) => keys.add(permissionKey(row.moduleId, action)));
    } else if (row.moduleId === "hostel" && row.canRead === true) {
      keys.add("hostel.view_rooms");
    }
  }
  return [...keys];
};

export const legacyFromKeys = (keys: string[]) => {
  const set = new Set(keys);
  return MODULES.map((module) => {
    const row: Record<string, any> = { moduleId: module.id };
    STANDARD_ACTIONS.forEach((item) => (row[item.legacy] = set.has(permissionKey(module.id, item.action))));
    const finer = (MODULE_FEATURES[module.id] || []).flatMap((group) => group.permissions.map((item) => item.action));
    if (finer.length > 0) {
      row.featurePermissions = finer.filter((action) => set.has(permissionKey(module.id, action)));
      if (module.id === "hostel") row.hostelPermissions = row.featurePermissions;
    }
    return row;
  }).filter((row) => Object.entries(row).some(([key, value]) => key !== "moduleId" && (value === true || (Array.isArray(value) && value.length > 0))));
};
