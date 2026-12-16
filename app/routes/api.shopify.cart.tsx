import {addCartLines, createCart, getCart, removeCartLines, updateCartAttributes, updateCartDiscountCodes, updateCartLines} from '~/lib/shopify-storefront';
import {
  createCartInCountry,
  handleShopifyCartAction,
  handleShopifyCartLoader,
  setCartCountry,
} from '~/lib/shopify-cart-action';
import {appCommerceEnabled} from '~/lib/commerce/app-api';
import {handleAppCartAction, handleAppCartLoader} from '~/lib/commerce/app-cart';
import {recordCheckoutStart} from '~/lib/growth/visit-server';
import {visitStatsOn} from '~/lib/growth/visit-shared';
import {DEALER_SESSION_KEY} from '~/lib/wholesale-codes';
import type {Route} from './+types/api.shopify.cart';

export const CART_KEY = 'shopifyCartId';

export async function action({request, context}: Route.ActionArgs) {
  if (appCommerceEnabled(context.env)) {
    return handleAppCartAction(request, context.env, await context.catalog.fresh.forBuyer());
  }
  return handleShopifyCartAction(request, context.env, {
    // The campaign-aware catalog for this request's destination: the same
    // ship promise and price the page showed, and campaign SKUs closed when
    // paid counts cannot be verified.
    fetchCatalog: (region, country, exportStock) => (region ? context.catalog.fresh.forRegion(region, country, exportStock) : context.catalog.fresh.forBuyer()),
    setDealer: (code) => (code ? context.session.set(DEALER_SESSION_KEY, code) : context.session.unset(DEALER_SESSION_KEY)),
    setCountry: (id, code) => setCartCountry(context.env, id, code),
    // The visitor's country goes on the cart, so checkout opens in that
    // market (shipping rate, VAT treatment) instead of the primary one.
    createCart: (lines, countryCode) =>
      createCartInCountry(lines, countryCode, {
        create: (l) => createCart(context.env, l),
        setCountry: (id, code) => setCartCountry(context.env, id, code),
        getCart: (id) => getCart(context.env, id),
        logError: (message) => console.error('[shopify-cart]', message),
      }),
    getCartId: () => context.session.get(CART_KEY) as string | undefined,
    setCartId: (id) => context.session.set(CART_KEY, id),
    unsetCartId: () => context.session.unset(CART_KEY),
    getCart: (id) => getCart(context.env, id),
    addCartLines: (id, lines) => addCartLines(context.env, id, lines),
    updateCartLines: (id, lines) => updateCartLines(context.env, id, lines),
    removeCartLines: (id, lineIds) => removeCartLines(context.env, id, lineIds),
    setAttributes: (id, attributes) => {
      const write = updateCartAttributes(context.env, id, attributes);
      // The buyer stops waiting for a slow write (ATTRIBUTES_WAIT_MS): it still finishes after the answer.
      context.waitUntil(write.catch(() => undefined));
      return write;
    },
    ...(visitStatsOn(context.env)
      ? {visits: {checkoutStart: (start) => context.waitUntil(recordCheckoutStart(request, context.env, start, context.cf))}}
      : {}),
    defer: context.waitUntil,
    setDiscountCodes: (id, codes) => updateCartDiscountCodes(context.env, id, codes),
    logError: (message) => console.error('[shopify-cart] cart operation failed', message),
  });
}

export function loader({request, context}: Route.LoaderArgs) {
  if (appCommerceEnabled(context.env)) {
    return handleAppCartLoader(request, context.env, () => context.catalog.forBuyer());
  }
  return handleShopifyCartLoader(request, context.env, {
    getCartId: () => context.session.get(CART_KEY) as string | undefined,
    unsetCartId: () => context.session.unset(CART_KEY),
    getCart: (id) => getCart(context.env, id),
    removeCartLines: (id, lineIds) => removeCartLines(context.env, id, lineIds),
    logError: (message) => console.error('[shopify-cart] cart read failed', message),
  });
}
