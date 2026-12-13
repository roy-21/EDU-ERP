// Which admin pages a signed-in user may open, decided from the permissions the server resolved for them
// (role + their own overrides, limited to the subscription). The server enforces every request anyway;
// this keeps the menu and the pages honest so nobody sees a page they cannot use.

// Pages every signed-in staff member may open, whatever their role.
// Guardian messages: the page itself tells staff without a teacher record that it is for teachers.
const SELF_SERVICE = ["/admin/certificate/sign", "/admin/document/teacher-documents", "/admin/voting/vote", "/admin/transport/drive", "/admin/hr/me", "/admin/teacher/mine", "/admin/classroom/messages", "/admin/account"];

// Modules whose main page is everyone's own: Application Management lists the applications a
// person made and the ones waiting for their signature, so anyone may be asked to sign.
export const SELF_SERVICE_MODULES = ["application"];
// The request pages show a "not for you" message to people who do not process that kind.
const APPLICATION_PAGE = /^\/admin\/application(\/(leave|approval|transcript|certificate|id-card|hostel|scholarship|objection)|\/[0-9a-f-]{36})?$/;

// Pages that need a particular permission, not just any permission in their module.
const PAGE_RULES = [
  { prefix: "/admin/student/admission-form", any: ["student.manage_admission_form"] },
  { prefix: "/admin/student/promotion", any: ["student.promote"] },
  { prefix: "/admin/student/transfer", any: ["student.transfer", "student.create"] },
  { prefix: "/admin/student/id-management", any: ["student.manage_cards"] },
  { prefix: "/admin/teacher/workload", any: ["teacher.view_workload"] },
  { prefix: "/admin/teacher/evaluation", any: ["teacher.manage_feedback"] },
  { prefix: "/admin/student/admission", any: ["student.create", "student.update"] },
  { prefix: "/admin/system/users", any: ["system.manage_users"] },
  { prefix: "/admin/settings/security", any: ["system.manage_users"] },
  { prefix: "/admin/system/role-permission", any: ["system.manage_roles", "system.manage_users", "system.read"] },
  { prefix: "/admin/system/form-builder", any: ["system.manage_forms"] },
  { prefix: "/admin/system/features", any: ["system.manage_features"] },
  { prefix: "/admin/research/moderation", any: ["research.manage_papers"] },
  { prefix: "/admin/research/access", any: ["research.manage_access"] },
  { prefix: "/admin/monitoring", any: ["monitoring.read"] },
  { prefix: "/admin/workflow", any: ["workflow.read"] },
  { prefix: "/admin/voice-ai/routing/callbacks", any: ["voice-ai.manage_callbacks"] },
  { prefix: "/admin/classroom/routine", any: ["classroom.manage_routine", "classroom.read", "attendance.read"] },
  { prefix: "/admin/attendance/calendar", any: ["attendance.manage_calendar", "attendance.read", "classroom.read"] },
];

// Pages anyone may open once their institution subscribes to the module, without its permissions.
const MODULE_ONLY = [
  { path: "/admin/voice-ai", moduleId: "voice-ai" },
  { path: "/admin/voice-ai/assistant/ask", moduleId: "voice-ai" },
];

const under = (pathname, prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`);

// Any one permission inside the module opens it. Built-in admin roles hold every permission of their subscription.
export const hasModuleAccess = (me, moduleId) => !me || (me.permissions || []).some((key) => key.startsWith(`${moduleId}.`));

// { ok: true } or { ok: false, reason } for an /admin path.
export const pathAccess = (me, pathname) => {
  if (!me || !pathname?.startsWith("/admin")) return { ok: true };
  const path = pathname.split("?")[0].replace(/\/$/, "");
  if (path === "/admin" || SELF_SERVICE.some((prefix) => under(path, prefix)) || APPLICATION_PAGE.test(path)) return { ok: true };
  const open = MODULE_ONLY.find((item) => item.path === path);
  if (open) return !me.modules || me.modules.includes(open.moduleId) ? { ok: true } : { ok: false, notSubscribed: true, reason: "Your institution's subscription does not include this module." };
  const [, , section, moduleId, featureKey] = path.split("/");
  if (section === "platform") return me.role === "SUPER_ADMIN" ? { ok: true } : { ok: false, reason: "Only the platform's super admin can open this page." };
  if (section === "features") {
    if (!moduleId || !featureKey) return { ok: true };
    return (me.permissions || []).includes(`${moduleId}.feature.${featureKey}.read`) ? { ok: true } : { ok: false, reason: "You do not have permission to open this feature." };
  }
  if (me.modules && !me.modules.includes(section)) return { ok: false, notSubscribed: true, reason: "Your institution's subscription does not include this module." };
  const rule = PAGE_RULES.find((item) => under(path, item.prefix));
  if (rule) return rule.any.some((key) => (me.permissions || []).includes(key)) ? { ok: true } : { ok: false, reason: "You do not have permission to open this page." };
  return hasModuleAccess(me, section) ? { ok: true } : { ok: false, reason: "You do not have permission to open this module." };
};
