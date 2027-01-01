"use client";

import { krizakaFetch, useMutation } from "@krizaka/query";
import { Alert } from "@krizaka/ui/alert";
import { createKrizakaForm } from "@krizaka/ui/form";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";

import { errorKey } from "@/lib/client";
import { useSay } from "@/lib/i18n-client";

const signUp = createKrizakaForm({
  schema: z.object({ email: z.string().trim().min(1).email(), pilotCode: z.string().trim().max(80) }),
  defaultValues: { email: "", pilotCode: "" },
});

/**
 * The address, and a pilot code when the person was given one, on @krizaka/ui's form; the server mails the link. The password and the consents are asked on the link's
 * page (`OpenAccountForm`): this form can be filled by someone who does not own the address.
 */
export function SignUpForm() {
  const { say, locale } = useSay();
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const request = useMutation({
    mutationFn: (body: { email: string; pilotCode?: string; locale: string }) =>
      krizakaFetch("/api/auth/sign-up", { method: "POST", json: body }),
  });
  const form = signUp.useForm({
    i18n: { t: (key, vars) => say(key, vars as Record<string, string | number> | undefined), locale },
    onSubmit: async ({ email, pilotCode }) => {
      setProblem(null);
      const code = pilotCode.trim();
      try {
        await request.mutateAsync({ email, ...(code ? { pilotCode: code } : {}), locale });
        setSent(true);
      } catch (error) {
        setProblem(say(`errors.${errorKey(error)}`));
      }
    },
  });
  if (sent) {
    return (
      <Alert tone="success" title={say("signUp.sentTitle")}>
        {say("signUp.sent")}
      </Alert>
    );
  }
  return (
    <form.Form aria-label={say("signUp.title")} className="flex flex-col gap-4">
      <form.TextField name="email" label={say("signUp.email")} type="email" autoComplete="email" />
      <form.TextField
        name="pilotCode"
        label={say("signUp.pilotCode")}
        hint={say("signUp.pilotCodeHint")}
        autoComplete="off"
      />
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <form.Submit size="lg" shimmer className="w-full">
        {say("signUp.submitEmail")}
      </form.Submit>
      <p className="text-sm text-fg-secondary">
        {say("signUp.emailUse")}{" "}
        <Link className="underline" href={`/${locale}/privacy`} target="_blank">
          {say("signUp.privacyNotice")}
        </Link>
      </p>
    </form.Form>
  );
}
