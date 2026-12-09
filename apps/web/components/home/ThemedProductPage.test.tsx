// @vitest-environment jsdom
import type { ProductPageData } from "@krizaka/ui/product-page";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@krizaka/ui/product-page", () => ({
  ProductPage: ({ data }: { data: { brand: string } }) => createElement("div", { "data-testid": "page" }, data.brand),
}));

import { ThemedProductPage } from "./ThemedProductPage";

const page = (brand: string) => ({ brand }) as unknown as ProductPageData;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("the home plays the clip of the active theme", () => {
  afterEach(() => {
    document.documentElement.classList.remove("light");
    document.body.innerHTML = "";
  });

  const mount = async () => {
    const host = document.createElement("div");
    document.body.append(host);
    await act(async () =>
      createRoot(host).render(<ThemedProductPage darkData={page("dark-clips")} lightData={page("light-clips")} />),
    );
    return host;
  };

  it("shows the dark clips on the dark theme", async () => {
    const host = await mount();
    expect(host.textContent).toBe("dark-clips");
  });

  it("shows the light clips on the light theme, and switches when the theme toggle changes it", async () => {
    document.documentElement.classList.add("light");
    const host = await mount();
    expect(host.textContent).toBe("light-clips");
    await act(async () => document.documentElement.classList.remove("light"));
    expect(host.textContent).toBe("dark-clips");
    await act(async () => document.documentElement.classList.add("light"));
    expect(host.textContent).toBe("light-clips");
  });
});
