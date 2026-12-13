import CasesPage from "../_components/CasesPage";

export default function AppealPage() {
  return (
    <CasesPage
      kind="APPEAL"
      title="Appeals"
      subtitle="Appeals against a decided case, allowed once within 30 days of the decision. The person who decided the original case cannot decide its appeal."
      empty="No appeals match."
    />
  );
}
