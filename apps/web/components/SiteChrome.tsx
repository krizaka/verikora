import { SiteBar, type SiteBarProps } from "@/components/SiteBar";
import { productClosed } from "@/lib/access/access";
import { PRODUCT_NAME } from "@/lib/brand";
import { publicBuild } from "@/lib/build-target";

/** The bar of the public pages, from the server: it gives the browser the product's name, never the organisation's record it comes from (krizaka-internal#8083), and whether the product is closed: then the bar shows no way in and asks nobody who is signed in. */
export function SiteHeader(props: Omit<SiteBarProps, "product" | "closed">) {
  return <SiteBar {...props} product={PRODUCT_NAME} closed={!publicBuild && productClosed()} />;
}
