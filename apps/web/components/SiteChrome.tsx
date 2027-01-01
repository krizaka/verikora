import { SiteBar, type SiteBarProps } from "@/components/SiteBar";
import { PRODUCT_NAME } from "@/lib/brand";

/** The bar of the public pages, from the server: it gives the browser the product's name, never the organisation's record it comes from (krizaka-internal#8083). */
export function SiteHeader(props: Omit<SiteBarProps, "product">) {
  return <SiteBar {...props} product={PRODUCT_NAME} />;
}
