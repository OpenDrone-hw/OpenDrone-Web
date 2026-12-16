import {data} from 'react-router';
import type {Route} from './+types/review.$token_.$';
import {InvalidLink, ReviewFrame} from '~/components/ReviewForm';
import {copyText} from '~/lib/copy';

/**
 * Anything else under a review link: the plain "not valid" page. Without this
 * route the site's 404 page would show, whose chrome navigates client-side and
 * would carry the token along.
 */
export const meta: Route.MetaFunction = () => [
  {title: `${copyText('review-form.meta_title') ?? 'Review your order'} | OpenDrone`},
  {name: 'robots', content: 'noindex, nofollow'},
  {name: 'referrer', content: 'no-referrer'},
];

export const loader = () => data(null, {status: 404});
export const action = () => data(null, {status: 404});

export default function NoReviewPage() {
  return <ReviewFrame><InvalidLink /></ReviewFrame>;
}
