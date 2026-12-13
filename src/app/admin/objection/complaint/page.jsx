import CasesPage from "../_components/CasesPage";

export default function ComplaintsPage() {
  return (
    <CasesPage
      kind="COMPLAINT"
      title="Complaints"
      subtitle="Complaints from guardians and students, raised in the portal. They see your replies and status changes; internal notes stay with staff."
      empty="No complaints match."
    />
  );
}
