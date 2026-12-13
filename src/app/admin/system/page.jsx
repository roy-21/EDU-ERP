import ModuleHome from "@/components/erp/ModuleHome";

const PAGES = [
  "/admin/system/users",
  "/admin/system/role-permission",
  "/admin/system/form-builder",
  "/admin/system/features",
  "/admin/system/grading-config",
];

export default function SystemHome() {
  return <ModuleHome pages={PAGES} />;
}
