import {data} from 'react-router';
import type {Route} from './+types/review.$token_.stop';
import {InvalidLink, ReviewFrame, ReviewMessage} from '~/components/ReviewForm';
import {Notice} from '~/components/Notice';
import {copyText} from '~/lib/copy';
import {ownReviewsEnabled, stopReviews} from '~/lib/review-form';

/**
 * /review/<token>/stop: no more review mails. Opening it does nothing and asks
 * the app nothing, since mail scanners open links; only the button does.
 */
export const meta: Route.MetaFunction = () => [
  {title: `${copyText('review-form.stop_meta_title') ?? 'Stop review emails'} | OpenDrone`},
  {name: 'robots', content: 'noindex, nofollow'},
  {name: 'referrer', content: 'no-referrer'},
];

export function loader({context}: Route.LoaderArgs) {
  const open = ownReviewsEnabled(context.env);
  return data({open}, {status: open ? 200 : 404});
}

export async function action({request, params, context}: Route.ActionArgs) {
  const state = ownReviewsEnabled(context.env) ? await stopReviews(request, context.env, params.token) : 'invalid';
  return data({state}, {status: {done: 200, invalid: 404, reload: 403, down: 503}[state]});
}

export default function StopReviews({loaderData, actionData}: Route.ComponentProps) {
  const state = actionData?.state;
  if (state === 'invalid' || !loaderData.open) return <ReviewFrame><InvalidLink /></ReviewFrame>;
  if (state === 'done') {
    return (
      <ReviewFrame>
        <div role="status">
          <ReviewMessage title={copyText('review-form.stop_done_title') ?? ''} body={copyText('review-form.stop_done_body') ?? ''} />
        </div>
      </ReviewFrame>
    );
  }
  return (
    <ReviewFrame>
      <ReviewMessage title={copyText('review-form.stop_title') ?? ''} body={copyText('review-form.stop_body') ?? ''}>
        {state ? <Notice tone="error">{copyText('review-form.stop_down')}</Notice> : null}
        <form method="post">
          <button type="submit" className="od-btn od-btn-primary">{copyText('review-form.stop_submit')}</button>
        </form>
      </ReviewMessage>
    </ReviewFrame>
  );
}
