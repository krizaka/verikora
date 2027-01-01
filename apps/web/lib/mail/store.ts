import { dbMailStore, emailPorts } from "@krizaka/mail";

import { systemClock } from "../../app/system-clock";
import { query } from "../db";

/** The memory of `@krizaka/mail` in the app's own database (schema `mail`): the delivery log, the addresses never mailed again, the links already mailed. No address is in it, only its hash. */
export const mailStore = dbMailStore(query);

/** The suppression list as the provider's webhook fills it: a hard bounce, a complaint, an unsubscribe. */
export const pgSuppression = emailPorts(mailStore, systemClock).suppression;
