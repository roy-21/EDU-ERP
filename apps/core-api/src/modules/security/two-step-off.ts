import "../../config/environment";
import { postgresService } from "../../database/postgres";
import { audit } from "../identity/identity.service";

// npm run two-step:off -- <username>
// For someone nobody else can help: a super admin, or the owner of a subscription, who lost both
// the phone and the recovery codes. It needs access to the server itself.
const main = async () => {
  const username = (process.argv[2] || "").trim().toLowerCase();
  if (!username) throw new Error("Give the username: npm run two-step:off -- admin");
  if (!(await postgresService.initialize())) throw new Error("The database does not answer.");
  const { rows } = await postgresService.query(
    `UPDATE erp_users SET two_step_on_at = NULL, two_step_secret = '', two_step_waiting = '', two_step_codes = '{}'
     WHERE LOWER(username) = $1 AND two_step_on_at IS NOT NULL RETURNING id, institution_id, username`, [username]);
  if (!rows[0]) throw new Error(`There is no account "${username}" with two-step sign-in.`);
  await audit(postgresService, { institutionId: rows[0].institution_id, userId: "", email: "server" }, "Two-step Removed", "User", rows[0].id,
    `Switched off two-step sign-in for ${rows[0].username} with the server's command.`);
  console.log(`Two-step sign-in is off for ${rows[0].username}. The password still holds.`);
};

main().then(() => process.exit(0), (err) => {
  console.error(err.message);
  process.exit(1);
});
