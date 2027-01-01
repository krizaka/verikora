import { withBlockingLock } from "./db";

/** The documents of an application change one at a time: an upload, a late reading and an erasure that meet run one after the other (krizaka-internal#8153). */
export const withApplicationDocuments = <T>(screeningId: string, work: () => Promise<T>): Promise<T> =>
  withBlockingLock(`applicant-file:${screeningId}`, work);
