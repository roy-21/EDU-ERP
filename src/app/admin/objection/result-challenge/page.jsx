import CasesPage from "../_components/CasesPage";

export default function ResultChallengePage() {
  return (
    <CasesPage
      kind="RESULT"
      title="Result challenges"
      subtitle="Guardians and students challenging a released exam mark, within 30 days of release. Each shows the mark when it was raised and the mark now. Deciding needs an outcome, and the family can appeal once."
      empty="No result challenges match."
    />
  );
}
