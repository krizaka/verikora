import { EnvironmentNotice } from "@krizaka/ui/environment-notice";
import { connection } from "next/server";

import { publicBuild } from "@/lib/build-target";
import { appEnvironment } from "@/lib/env";
import { getDictionary, type Locale } from "@/lib/i18n";

/** The stage of this deployment, never baked in a page: one build serves dev and production (krizaka-internal#8042). The public export has no request and is only ever production. */
export async function deploymentStage(): Promise<string> {
  if (publicBuild) {
    return "prod";
  }
  await connection();
  return appEnvironment();
}

/**
 * « Development version, data can be reset, not a commercial offer » (verikora#364): the `EnvironmentNotice` of @krizaka/ui,
 * once, in the root layout, so every page of the deployment carries it. The stage is `APP_ENVIRONMENT`, read at each request by the layout (`deploymentStage`); `prod`
 * renders nothing — the stage of the public export, which is only ever production. Never a banner of our own, never an `if` per page. `data-top-chrome` tells the home's first-screen check that this block stands above the page in the flow. The site bar is `sticky` (zero height) right after it in the flow, so it starts under the notice and sticks to the top once the notice has scrolled away: CSS only, no layout listener (verikora#449).
 */
export function StageNotice({ locale, stage }: Readonly<{ locale: Locale; stage: string }>) {
  const { title, message } = getDictionary(locale).stage;
  return <EnvironmentNotice data-top-chrome stage={stage} title={title} message={message} />;
}
