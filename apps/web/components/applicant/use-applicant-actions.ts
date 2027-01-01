import { krizakaFetch } from "@krizaka/query";
import { useRef, useState } from "react";

import type { ConsentState } from "@/lib/applicant-consent";
import type { ConsentPurpose } from "@/lib/applicant-file-rules";
import type { ApplicantFileState } from "@/lib/applicant-page";
import { errorKey } from "@/lib/client";

/** What `/api/applicant` answers: the consents and the file as they stand after the action, or that it was sent or erased. */
interface ApplicantAnswer {
  purposes?: { purpose: ConsentPurpose; granted: boolean }[];
  withdrawals?: number;
  file?: ApplicantFileState;
  submitted?: boolean;
  erased?: boolean;
}

/**
 * The actions of the applicant's page, one at a time (krizaka-internal#8145): each waits for the one before it, and the page is
 * busy until the state it led to is shown. So a click is always a choice made on the recorded state, and an older answer never
 * replaces a newer one: a consent withdrawn right after it was given is a withdrawal, never a second consent.
 */
export function useApplicantActions({
  token,
  initial,
  onError,
}: {
  token: string;
  initial: { file: ApplicantFileState; consents: ConsentState };
  /** Says the failure of an action, or `null` when a new one starts. */
  onError: (error: unknown) => void;
}) {
  const [file, setFile] = useState(initial.file);
  const [consents, setConsents] = useState(initial.consents);
  const [erased, setErased] = useState(false);
  const [waiting, setWaiting] = useState(0);
  const last = useRef<Promise<void>>(Promise.resolve());

  const post = async (body: Record<string, unknown>) =>
    krizakaFetch("/api/applicant", { method: "POST", json: { token, ...body } }) as Promise<ApplicantAnswer>;
  const adopt = (answer: ApplicantAnswer) => {
    if (answer.erased) {
      return setErased(true);
    }
    const { purposes, withdrawals } = answer;
    if (purposes && withdrawals !== undefined) {
      setConsents({ active: purposes.filter((p) => p.granted).map((p) => p.purpose), withdrawals });
    }
    if (answer.file) {
      setFile(answer.file);
    }
  };
  const readAgain = async () => adopt(await post({ action: "view" }));

  const inTurn = (work: () => Promise<void>): Promise<void> => {
    setWaiting((n) => n + 1);
    last.current = last.current.then(work).finally(() => setWaiting((n) => n - 1));
    return last.current;
  };
  /** True when the server refused because the file is erased: that is a state to show, never a failure. */
  const tellsErased = (error: unknown): boolean => {
    const gone = errorKey(error) === "APPLICATION_ERASED";
    if (gone) {
      setErased(true);
    }
    return gone;
  };
  const refresh = () =>
    inTurn(() =>
      readAgain().catch((error) => {
        if (!tellsErased(error)) {
          onError(error);
        }
      }),
    );
  const act = (body: Record<string, unknown>, then: (answer: ApplicantAnswer) => void | Promise<void> = adopt) =>
    inTurn(async () => {
      onError(null);
      try {
        await then(await post(body));
      } catch (error) {
        if (tellsErased(error)) {
          return;
        }
        onError(error);
        // The server may have recorded an action whose answer was lost: the page shows what stands. When this reading fails too,
        // the failure already said is the one that matters, unless it says that the file is erased.
        await readAgain().catch(tellsErased);
      }
    });

  return { file, consents, erased, busy: waiting > 0, act, refresh, readAgain };
}
