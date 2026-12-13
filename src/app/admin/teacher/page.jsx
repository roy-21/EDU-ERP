import ModuleHome from "@/components/erp/ModuleHome";

export default function TeacherHome() {
  return <ModuleHome pages={["/admin/teacher/profile", "/admin/teacher/workload", "/admin/teacher/evaluation", "/admin/teacher/mine"]} />;
}
