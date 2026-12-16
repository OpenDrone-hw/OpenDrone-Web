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
  if (!ownReviewsEnabled(context.env)) throw new Response(null, {status: 404});
  const search = new URL(request.url).searchParams;
  const loaded = await loadReviewForm(context.env, params.token);
  if (loaded.state === 'ok') await fillImages(loaded.form, context);
  const answer = {...loaded, saved: search.get('saved') === '1', edit: search.get('edit')};
  return data(answer, {status: loaded.state === 'ok' ? 200 : loaded.state === 'invalid' ? 404 : 503});
}

const STATUS = {none_rated: 422, check_fields: 422, refused: 422, reload: 403, too_many: 429, already_published: 409, down: 503} as const;

export async function action({request, params, context}: Route.ActionArgs) {
  if (!ownReviewsEnabled(context.env)) throw new Response(null, {status: 404});
  const out = await submitReviewForm(request, context.env, params.token);
  if (out.state === 'saved') throw redirect(`/review/${params.token}?saved=1`, 303);
  if (out.state === 'failed') await fillImages(out.failure.form, context);
  return data(out, {status: out.state === 'failed' ? STATUS[out.failure.problem] : out.state === 'invalid' ? 404 : 503});
}

export default function ReviewOrder({loaderData, actionData}: Route.ComponentProps) {
  return <ReviewFrame>{content(loaderData, actionData)}</ReviewFrame>;
}

/** One object, so a form without errors is the same on every render. */
const NO_ERRORS = {};

function content(loaded: Route.ComponentProps['loaderData'], acted: Route.ComponentProps['actionData']) {
  // A failed POST is drawn from what it carried: the app may be the thing that is down.
  if (acted?.state === 'failed') {
    const {form, values, problem, errors} = acted.failure;
    const open = Object.keys(values.items).map(Number);
    return <ReviewForm form={form} open={open} values={values} editing={open.some((i) => form.items[i]?.review)} saved={false} problem={problem} errors={errors} />;
  }
  const state = acted?.state ?? loaded.state;
  if (state === 'invalid') return <InvalidLink />;
  if (state === 'down' || loaded.state !== 'ok') return <LinkDown saved={loaded.saved} />;
  const {form} = loaded;
  const open = openItems(form, loaded.edit);
  return <ReviewForm form={form} open={open} values={startValues(form, open)} editing={open.some((i) => form.items[i]!.review)} saved={loaded.saved} problem={null} errors={NO_ERRORS} />;
}
