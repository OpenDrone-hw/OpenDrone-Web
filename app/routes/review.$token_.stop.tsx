import {data, Form, useNavigation} from 'react-router';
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
  if (!ownReviewsEnabled(context.env)) throw new Response(null, {status: 404});
  return null;
}

export async function action({request, params, context}: Route.ActionArgs) {
  if (!ownReviewsEnabled(context.env)) throw new Response(null, {status: 404});
  const state = await stopReviews(request, context.env, params.token);
  return data({state}, {status: {done: 200, invalid: 404, reload: 403, down: 503}[state]});
}

export default function StopReviews({actionData}: Route.ComponentProps) {
  const busy = useNavigation().state !== 'idle';
  const state = actionData?.state;
  if (state === 'invalid') return <ReviewFrame><InvalidLink /></ReviewFrame>;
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
        <Form method="post">
          <button type="submit" className="od-btn od-btn-primary" disabled={busy}>{copyText('review-form.stop_submit')}</button>
        </Form>
      </ReviewMessage>
    </ReviewFrame>
  );
}
