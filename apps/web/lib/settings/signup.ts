import { DOOR, doorOpen, parseAccess } from "@krizaka/auth";

import { appSettings } from "./instance";

/**
 * Whether the public sign-up is open right now: the access lets it (`APP_ACCESS=open`, krizaka-internal#8029), the setting `signup.open` AND the verification e-mail
 * can be sent — no mail, no accounts nobody can confirm. The server decides; a page only reflects it.
 */
export async function signupOpenNow(env: {
  APP_ACCESS?: string;
  MAIL_PROVIDER?: string;
  MAIL_API_KEY?: string;
  MAIL_DOMAIN?: string;
}): Promise<boolean> {
  if (!doorOpen(parseAccess(env.APP_ACCESS), DOOR.signUp)) {
    return false;
  }
  return (await appSettings().get("signup.open")) && !!env.MAIL_PROVIDER && !!env.MAIL_API_KEY && !!env.MAIL_DOMAIN;
}
