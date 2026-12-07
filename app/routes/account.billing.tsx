import {redirect} from 'react-router';
import type {Route} from './+types/account.billing';
import {billingRoute, requireAppAccounts} from '~/lib/commerce/app-account';
import '../styles/routes/account.css';

/** The billing details are part of an order in My account. */
export function loader({context}: Route.LoaderArgs) {
  requireAppAccounts(context.env);
  throw redirect('/account');
}

export async function action({request, context}: Route.ActionArgs) {
  requireAppAccounts(context.env);
  return billingRoute(request, context.env);
}
