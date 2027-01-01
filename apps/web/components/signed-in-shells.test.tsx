import { KrizakaQueryProvider } from "@krizaka/query";
import { ThemeProvider } from "@krizaka/ui/theme";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

import { I18nProvider } from "@/lib/i18n-client";
import fr from "@/messages/fr.json";

import { AdminShell } from "./admin/AdminShell";
import { CollectionAvatar } from "./console/CollectionAvatar";
import { ConsoleShell } from "./console/ConsoleShell";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push() {}, replace() {}, refresh() {} }),
  usePathname: () => "/fr/app",
  useSearchParams: () => new URLSearchParams(),
}));

const draw = (shell: React.ReactNode) =>
  renderToStaticMarkup(
    <ThemeProvider>
      <I18nProvider locale="fr" messages={{ console: fr.console } as never}>
        <KrizakaQueryProvider>{shell}</KrizakaQueryProvider>
      </I18nProvider>
    </ThemeProvider>,
  );

it("the signed-in shells draw the name the server gives them, the mark and the avatars", () => {
  const NAME = "A name from the server";
  const signedIn = { locale: "fr", productName: NAME, email: "eric.persona@example.test", children: null } as const;
  for (const html of [draw(<AdminShell {...signedIn} />), draw(<ConsoleShell {...signedIn} role="USER" />)]) {
    expect(html).toContain(NAME);
    expect(html).toContain("<svg");
  }
  expect(draw(<ConsoleShell {...signedIn} role="USER" />)).toMatch(/data-slot="avatar|data-avatar|data-name=/);
  expect(draw(<CollectionAvatar id="c1" name="Immeuble" avatar={null} />)).not.toBe("");
});
