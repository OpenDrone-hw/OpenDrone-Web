import {data, redirect, type AppLoadContext} from 'react-router';
import type {Route} from './+types/review.$token';
import {InvalidLink, LinkDown, ReviewForm, ReviewFrame} from '~/components/ReviewForm';
import {copyText} from '~/lib/copy';
import {loadReviewForm, openItems, ownReviewsEnabled, startValues, submitReviewForm, type ReviewFormData} from '~/lib/review-form';

/**
 * /review/<token>: the review form of one order, from the link in our mail.
 * No sign-in: the link is the key. server.ts sets no-store, no-referrer and
 * noindex on every answer under it (app/lib/review-path.ts).
 */
export const meta: Route.MetaFunction = () => [
  {title: `${copyText('review-form.meta_title') ?? 'Review your order'} | OpenDrone`},
  {name: 'robots', content: 'noindex, nofollow'},
  {name: 'referrer', content: 'no-referrer'},
];

/** The shop's own picture of a product the app sends none for. */
async function fillImages(form: ReviewFormData, context: AppLoadContext) {
  if (form.items.every((i) => i.image)) return;
  const catalog = await context.catalog.forBuyer().catch(() => null);
  for (const item of form.items) item.image ??= catalog?.products.find((p) => p.handle === item.handle)?.images[0] ?? null;
}

export async function loader({request, params, context}: Route.LoaderArgs) {
  const saved = new URL(request.url).searchParams.get('saved') === '1';
  const loaded = ownReviewsEnabled(context.env) ? await loadReviewForm(context.env, params.token) : {state: 'invalid' as const};
  if (loaded.state === 'ok') await fillImages(loaded.form, context);
  return data({...loaded, saved}, {status: loaded.state === 'ok' ? 200 : loaded.state === 'invalid' ? 404 : 503});
}

const STATUS = {none_rated: 422, check_fields: 422, refused: 422, reload: 403, too_many: 429, already_published: 409, rest_saved: 200, down: 503} as const;

export async function action({request, params, context}: Route.ActionArgs) {
  const out = ownReviewsEnabled(context.env) ? await submitReviewForm(request, context.env, params.token) : {state: 'invalid' as const};
  if (out.state === 'saved') throw redirect(`/review/${params.token}?saved=1`, 303);
  if (out.state === 'form') {
    await fillImages(out.view.form, context);
    return data(out, {status: out.view.problem ? STATUS[out.view.problem] : 200});
  }
  return data(out, {status: out.state === 'invalid' ? 404 : 503});
}

export default function ReviewOrder({loaderData, actionData}: Route.ComponentProps) {
  return <ReviewFrame>{content(loaderData, actionData)}</ReviewFrame>;
}

/** One object, so a form without errors is the same on every render. */
const NONE = {};

function content(loaded: Route.ComponentProps['loaderData'], acted: Route.ComponentProps['actionData']) {
  // The answer to a POST is drawn from what it carried: the app may be the thing that is down.
  if (acted?.state === 'form') {
    const {form, values, problem, errors, unsaved} = acted.view;
    const open = Object.keys(values.items).map(Number);
    return <ReviewForm form={form} open={open} values={values} editing={open.some((i) => form.items[i]?.review)} saved={false} problem={problem} errors={errors} unsaved={unsaved} />;
  }
  const state = acted?.state ?? loaded.state;
  if (state === 'invalid') return <InvalidLink />;
  if (state === 'down' || loaded.state !== 'ok') return <LinkDown saved={loaded.saved} />;
  const open = openItems(loaded.form);
  return <ReviewForm form={loaded.form} open={open} values={startValues(loaded.form, open)} editing={false} saved={loaded.saved} problem={null} errors={NONE} unsaved={NONE} />;
}
