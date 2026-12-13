import CasesPage from "../_components/CasesPage";

export default function ResolutionCentrePage() {
  return (
    <CasesPage
      byDue
      title="Resolution centre"
      subtitle="Every case still being handled, of every kind, with what is due first. Overdue cases are marked."
      empty="Nothing is waiting. Every case is decided."
    />
  );
}
