import CasesPage from "../_components/CasesPage";

export default function PaymentIssuePage() {
  return (
    <CasesPage
      kind="PAYMENT"
      title="Payment issues"
      subtitle="Money the family says they paid that does not show, or shows on the wrong invoice. The transaction ID is looked up in recorded and online payments."
      empty="No payment issues match."
    />
  );
}
