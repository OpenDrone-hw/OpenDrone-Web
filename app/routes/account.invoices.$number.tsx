import type {Route} from './+types/account.invoices.$number';
import {appAccountsEnabled, invoiceRoute} from '~/lib/commerce/app-account';
import {customerInvoiceRoute} from '~/lib/commerce/customer-invoices';
import '../styles/routes/account.css';

/**
 * GET /account/invoices/<doc>: an invoice or credit note of the signed-in customer's own order, in both account modes:
 * the app's account session (app mode), or the signed-in Shopify customer's email (Shopify-account mode; a 404 when
 * the app's customer API is not configured).
 */
export function loader({request, context, params}: Route.LoaderArgs) {
  if (appAccountsEnabled(context.env)) return invoiceRoute(request, context.env, params.number);
  return customerInvoiceRoute(request, context.env, params.number);
}
