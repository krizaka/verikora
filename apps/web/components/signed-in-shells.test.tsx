// @vitest-environment jsdom
import { KrizakaQueryProvider } from "@krizaka/query";
import { VerikoraLogo } from "@krizaka/ui";
import { defaultAvatarUrl } from "@krizaka/ui/avatar";
import { ThemeProvider } from "@krizaka/ui/theme";
import { act } from "react";
import { createRoot } from "react-dom/client";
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

const framed = (shell: React.ReactNode) => (
  <ThemeProvider>
    <I18nProvider locale="fr" messages={{ console: fr.console } as never}>
      <KrizakaQueryProvider>{shell}</KrizakaQueryProvider>
    </I18nProvider>
  </ThemeProvider>
);
const draw = (shell: React.ReactNode) => renderToStaticMarkup(framed(shell));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("the signed-in shells draw the name the server gives them, the mark and the avatars", async () => {
  const NAME = "A name from the server";
  const signedIn = { locale: "fr", productName: NAME, email: "eric.persona@example.test", children: null } as const;
  const shells = [
    [draw(<AdminShell {...signedIn} />), 24],
    [draw(<ConsoleShell {...signedIn} role="USER" />), 28],
  ] as const;
  for (const [html, size] of shells) {
    expect(html).toContain(NAME);
    expect(html).toContain(renderToStaticMarkup(<VerikoraLogo size={size} animated={false} />));
  }

  const asked: string[] = [];
  // jsdom loads no picture: what the avatar asks for is what it would show.
  class Picture extends EventTarget {
    set src(address: string) {
      asked.push(address);
    }
  }
  vi.stubGlobal("Image", Picture);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      framed(
        <ConsoleShell locale="fr" productName="Verikora" email="eric.persona@example.test" role="USER">
          <CollectionAvatar id="c1" name="Immeuble" avatar={null} />
        </ConsoleShell>,
      ),
    ),
  );
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  expect(asked).toContain(defaultAvatarUrl({ brand: "verikora", seed: "eric.persona@example.test" }));
  expect(asked).toContain(defaultAvatarUrl({ brand: "verikora", kind: "folder", seed: "c1" }));
});
