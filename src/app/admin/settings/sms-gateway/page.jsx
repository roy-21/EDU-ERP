import ManagedArea from "../_components/ManagedArea";

export default function SMSGatewayPage() {
  return (
    <ManagedArea area="sms" title="SMS" description="Whether the server can send SMS.">
      <p>The SMS provider is set on the server by the people who run the platform, and its key is never shown or kept here.</p>
      <p>&ldquo;Set up&rdquo; means a provider is there. It does not say that a message has arrived.</p>
    </ManagedArea>
  );
}
