import type {Catalog} from './catalog';

/** The shop photo of each SKU, as the product cards show it. A catalog that does not answer gives none: the cards then stand without a photo. */
export async function partPhotos(catalog: {get: () => Promise<Catalog>}, skus: readonly string[]): Promise<Record<string, string>> {
  try {
    const {products} = await catalog.get();
    const variants = products.flatMap((p) => p.variants.map((v) => ({sku: v.sku, image: v.image ?? p.images[0] ?? null})));
    return Object.fromEntries(variants.flatMap((v) => (v.image && skus.includes(v.sku) ? [[v.sku, v.image]] : [])));
  } catch {
    return {};
  }
}
