import { refuse } from "@/lib/http";
import { appSettings } from "@/lib/settings/instance";

/**
 * Who a deployment that is not production may mail (ADR-033, decision 8): the addresses of the setting `mail.testAddresses`, nobody else.
 * `@krizaka/mail` holds the same rule for the products that send through it; this file leaves when Verikora does.
 */
export const settingTestAddresses = (): Promise<string> => appSettings().get("mail.testAddresses");

const normalize = (address: string): string => address.trim().toLowerCase();

/** @throws HttpError 403 MAIL_TEST_ONLY when the address is not one of the test addresses; the address is never in the message. */
export async function assertMayMail(to: string, testAddresses: () => Promise<string>): Promise<void> {
  const allowed = (await testAddresses()).split(",").map(normalize).filter(Boolean);
  if (!allowed.includes(normalize(to))) {
    throw refuse(403, "MAIL_TEST_ONLY", "This deployment mails its test addresses only");
  }
}
