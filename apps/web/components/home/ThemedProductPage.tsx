"use client";

import { ProductPage, type ProductPageData } from "@krizaka/ui/product-page";
import { useSyncExternalStore } from "react";

const LIGHT_CLASS = "light";

/** The page's theme is the `light` class of <html> (set by the theme script, the toggle, or the system choice): watch it. */
function watchTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
}

const isLight = (): boolean => document.documentElement.classList.contains(LIGHT_CLASS);
const darkOnServer = (): boolean => false;

/**
 * The home with the recordings of the active theme: the server builds the page once per theme (the dark clips, the light clips),
 * this leaf picks the one that matches the theme and swaps it when the visitor's toggle changes it.
 */
export function ThemedProductPage({
  darkData,
  lightData,
}: Readonly<{ darkData: ProductPageData; lightData: ProductPageData }>) {
  const lightTheme = useSyncExternalStore(watchTheme, isLight, darkOnServer);
  return <ProductPage data={lightTheme ? lightData : darkData} />;
}
