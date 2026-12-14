/**
 * The words a product is described by, shared by the product page (meta
 * description, JSON-LD) and the agent feeds (/llms.txt, /llms-full.txt), so
 * they cannot drift apart.
 */
import {ACCESSORY_SPECS, PRODUCT_CONTENT} from './product-content.ts';

/**
 * Whether a product's design files are public: an open-hardware content file
 * with a repo link on the product or on one of its variants.
 */
export function hasPublicRepo(handle: string | null | undefined): boolean {
  const content = handle ? PRODUCT_CONTENT[handle] : undefined;
  if (!content || content.editorial === false) return false;
  return (
    Boolean(content.repoUrl) ||
    Object.values(content.variants ?? {}).some((v) => Boolean(v.repoUrl))
  );
}

/** Use the page copy when a catalog description could imply a design licence. */
export function pageDescription(
  handle: string | null | undefined,
  shopify: string | null | undefined,
): string | undefined {
  const content = handle ? PRODUCT_CONTENT[handle] : undefined;
  if (content && !hasPublicRepo(handle)) {
    return content.whatIsThis?.intro || content.hero.lead || undefined;
  }
  const own = handle ? ACCESSORY_SPECS[handle]?.metaDescription : undefined;
  if (own && (shopify?.trim().length ?? 0) < 70) return own;
  return shopify || undefined;
}
