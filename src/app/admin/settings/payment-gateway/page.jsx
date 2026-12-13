import ManagedArea from "../_components/ManagedArea";

export default function PaymentGatewayPage() {
  return (
    <ManagedArea area="payment" title="Online Payment" description="Whether people can pay your institution online."
      link={{ href: "/admin/api/payment-gateway", label: "Open the bKash set-up" }}>
      <p>bKash is the only online payment CERIMS has. Your institution&apos;s bKash details are kept encrypted, and are entered in API &amp; Integration.</p>
    </ManagedArea>
  );
}
