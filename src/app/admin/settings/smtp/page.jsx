import ManagedArea from "../_components/ManagedArea";

export default function SMTPPage() {
  return (
    <ManagedArea area="smtp" title="Email" description="Whether the server can send email.">
      <p>All institutions send from the server&apos;s own email account. The people who run the platform set it on the server, and its password is never shown or kept here.</p>
      <p>&ldquo;Set up&rdquo; means an account is there. It does not say that a message has arrived.</p>
    </ManagedArea>
  );
}
