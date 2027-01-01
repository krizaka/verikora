import { refuse } from "@/lib/http";
import { appSettings } from "@/lib/settings/instance";

/**
 * Who a deployment that is not production may mail (ADR-033, decision 8): the addresses of the setting `mail.testAddresses`, nobody else.
 * `@krizaka/mail` holds the same rule for the products that send through it; this file leaves when Verikora does.
 */
export const settingTestAddresses = (): Promise<string> => appSettings().get("mail.testAddresses");

const normalize = (address: string): string => address.trim().toLowerCase();

/**
 * Refuses an address this deployment may not mail; production mails everyone. The mailer calls it for every mail, and a route calls it first when
 * it writes before it mails, so that a refusal leaves nothing behind and answers the same whether the address has an account or not.
 *
 * @throws HttpError 403 MAIL_TEST_ONLY; the address is never in the message.
 */
export async function assertMayMail(
  environment: string | undefined,
  to: string,
  testAddresses: () => Promise<string> = settingTestAddresses,
): Promise<void> {
  if (environment === "prod") return;
  const allowed = (await testAddresses()).split(",").map(normalize).filter(Boolean);
  if (!allowed.includes(normalize(to))) {
    throw refuse(403, "MAIL_TEST_ONLY", "This deployment mails its test addresses only");
  }
}
