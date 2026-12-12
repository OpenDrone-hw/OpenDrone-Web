import {redirect} from 'react-router';
import type {Route} from './+types/account.billing';
import {appAccountsEnabled, billingRoute} from '~/lib/commerce/app-account';
import {customerBillingRoute, shopifyInvoicesEnabled} from '~/lib/commerce/customer-invoices';
import '../styles/routes/account.css';

/** The billing details are part of an order in My account. */
export function loader({context}: Route.LoaderArgs) {
  if (!appAccountsEnabled(context.env) && !shopifyInvoicesEnabled(context.env)) throw new Response('Not found', {status: 404});
  throw redirect('/account');
}

/** The billing form: the app's account session (app mode) or the signed-in Shopify customer's email (Shopify-account mode). */
export async function action({request, context}: Route.ActionArgs) {
  if (appAccountsEnabled(context.env)) return billingRoute(request, context.env);
  if (shopifyInvoicesEnabled(context.env)) return customerBillingRoute(request, context.env);
  throw new Response('Not found', {status: 404});
}
