"use client";

import { krizakaFetch, useMutation } from "@krizaka/query";
import { Alert } from "@krizaka/ui/alert";
import { createKrizakaForm } from "@krizaka/ui/form";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";

import { errorKey } from "@/lib/client";
import { useSay } from "@/lib/i18n-client";
import { PASSWORD_MIN_LENGTH } from "@/lib/password-policy";

const openAccount = createKrizakaForm({
  schema: z.object({
    email: z.string(),
    password: z.string().min(PASSWORD_MIN_LENGTH, "signUp.tooShort"),
    acceptTerms: z.boolean().refine((v) => v, "required"),
    acceptPrivacy: z.boolean().refine((v) => v, "required"),
  }),
  defaultValues: { email: "", password: "", acceptTerms: false, acceptPrivacy: false },
});

/** The invitation the page read on the server (`peek`): its token and the invited address, which the form shows locked. */
export interface SignUpInvitation {
  token: string;
  email: string;
}

/** The mailed link that proved the mailbox: a sign-up's, or an invitation's with its address. */
type MailedLink = { token: string; email?: undefined } | SignUpInvitation;

/**
 * The password and the two consents (terms, privacy notice — Loi 25) of the person a mailed link reached, on @krizaka/ui's form: they open the account, ready at once.
 * With an invitation (krizaka-internal#3230) the address is shown, locked.
 */
export function OpenAccountForm({ link }: Readonly<{ link: MailedLink }>) {
  const { say, locale } = useSay();
  const [problem, setProblem] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const invited = link.email !== undefined;
  const request = useMutation({
    mutationFn: (body: { password: string; locale: string; acceptTerms: true; acceptPrivacy: true }) =>
      krizakaFetch(invited ? "/api/auth/sign-up" : "/api/auth/verify-email", {
        method: "POST",
        json: { ...body, ...(invited ? { email: link.email, invite: link.token } : { token: link.token }) },
      }),
  });
  const form = openAccount.useForm({
    i18n: { t: (key, vars) => say(key, vars as Record<string, string | number> | undefined), locale },
    defaultValues: { email: link.email ?? "", password: "", acceptTerms: false, acceptPrivacy: false },
    onSubmit: async ({ password }) => {
      setProblem(null);
      try {
        await request.mutateAsync({ password, locale, acceptTerms: true, acceptPrivacy: true });
        setReady(true);
      } catch (error) {
        setProblem(say(`errors.${errorKey(error)}`));
      }
    },
  });
  if (ready) {
    return (
      <Alert tone="success" title={say("signUp.readyTitle")}>
        {say("signUp.ready")}{" "}
        <Link className="font-semibold underline" href={`/${locale}/sign-in?verified=1`}>
          {say("signUp.signIn")}
        </Link>
      </Alert>
    );
  }
  const terms = (
    <Link className="underline" href={`/${locale}/terms`} target="_blank">
      {say("signUp.termsLink")}
    </Link>
  );
  const privacy = (
    <Link className="underline" href={`/${locale}/privacy`} target="_blank">
      {say("signUp.privacyLink")}
    </Link>
  );
  const words = (key: string, a: string, link: React.ReactNode) => {
    const [before, after] = say(key, { [a]: "\u0000" }).split("\u0000");
    return (
      <>
        {before}
        {link}
        {after}
      </>
    );
  };
  return (
    <form.Form aria-label={say("signUp.title")} className="flex flex-col gap-4">
      {invited ? (
        <form.TextField
          name="email"
          label={say("signUp.email")}
          type="email"
          autoComplete="email"
          disabled
          hint={say("signUp.invitedEmailHint")}
        />
      ) : null}
      <form.TextField name="password" label={say("signUp.password")} type="password" autoComplete="new-password" />
      <form.Checkbox name="acceptTerms" label={words("signUp.acceptTerms", "terms", terms)} />
      <form.Checkbox name="acceptPrivacy" label={words("signUp.acceptPrivacy", "privacy", privacy)} />
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <form.Submit size="lg" shimmer className="w-full">
        {say("signUp.submit")}
      </form.Submit>
      <p className="text-sm text-fg-secondary">{say("signUp.notice")}</p>
    </form.Form>
  );
}
