/**
 * The review form behind a mailed link, /review/<token>: reads the order from
 * the app (`reviews.form`), checks what the buyer sent, and passes it on
 * (`reviews.submit`, `reviews.optout`). The app decides everything else: who
 * may review, when a review is published, and whether it can still be edited.
 *
 * The form works as a plain POST. It carries the order it was drawn from in a
 * hidden field, so an answer that fails can be drawn again with every typed
 * word even when the app does not answer.
 *
 * The token is never logged: only operation names and error codes are.
 */
import {appOp, AppUnavailable, type AppEnv, type Envelope} from './commerce/app-api.ts';
import {cleanTags, EXPERIENCE, FLOWN, reviewsSource, USE, type ReviewTags} from './reviews.ts';

export const LIMITS = {name: 40, body: 4000, firmware: 40} as const;

export type FormReview = {
  /** The name on this review; null when the app does not say. */
  name: string | null;
  rating: number;
  title: string;
  body: string;
  tags: ReviewTags & {problem?: boolean};
  /** `closed`: published or removed, so it can no longer be edited. */
  state: 'waiting' | 'published' | 'closed';
  publishOn: string | null;
};
export type FormItem = {
  sku: string;
  handle: string | null;
  title: string;
  variant: string | null;
  image: string | null;
  revision: string | null;
  review: FormReview | null;
};
export type QuestionKey = 'experience' | 'use' | 'flown' | 'firmware' | 'problem';
export type ReviewFormData = {order: string; name: string; items: FormItem[]; questions: QuestionKey[]};

export type ItemValues = {rating: number; body: string; flown: string; firmware: string; problem: boolean};
/** What the buyer typed. `items` holds the open products only, by their place in the form. */
export type FormValues = {name: string; experience: string; use: string; items: Record<number, ItemValues>};

export type Problem = 'none_rated' | 'check_fields' | 'too_many' | 'already_published' | 'rest_saved' | 'refused' | 'reload' | 'down';
export type FieldError = 'rating_missing' | 'body_long' | 'firmware_long' | 'name_long' | 'name_email';
/**
 * The form as an answer to a POST draws it. `unsaved` holds, by place, what
 * was typed for a review that turned out to be published already.
 */
export type FormView = {
  problem: Problem | null;
  errors: Record<string, FieldError>;
  values: FormValues;
  form: ReviewFormData;
  unsaved: Record<number, string>;
};

export type Loaded = {state: 'ok'; form: ReviewFormData} | {state: 'invalid'} | {state: 'down'};
export type Submitted = {state: 'saved'} | {state: 'invalid'} | {state: 'down'} | {state: 'form'; view: FormView};

type ReviewFormEnv = AppEnv & {REVIEWS_SOURCE?: string};

/** The form exists only while our own reviews are on and the app has an address. */
export function ownReviewsEnabled(env: Partial<ReviewFormEnv>): boolean {
  return reviewsSource(env) !== 'judgeme' && Boolean(env.APP_API_URL?.trim());
}

/** The shape of a link the app could have made; anything else is refused without asking it. */
export function tokenShaped(token: string | undefined): token is string {
  return typeof token === 'string' && /^r1\.[\w-]{1,64}\.[\w-]{20,100}$/.test(token);
}

/** Same-origin browser POST. A form POST without JavaScript gets its origin back in server.ts (`withReviewOrigin`). */
export function reviewPostOk(request: Request): boolean {
  return request.method === 'POST' && request.headers.get('Origin') === new URL(request.url).origin;
}

const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Only images the page may show (its CSP): Shopify's CDN or this site. */
function imageUrl(v: unknown): string | null {
  const url = str(v, 2000);
  return url.startsWith('https://cdn.shopify.com/') || /^\/(?![/\\])/.test(url) ? url : null;
}

const QUESTIONS: readonly QuestionKey[] = ['experience', 'use', 'flown', 'firmware', 'problem'];

function cleanReview(raw: unknown): FormReview | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const rating = Number(r.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  const publishOn = str(r.publish_on);
  return {
    name: typeof r.name === 'string' ? str(r.name, 80) : null,
    rating,
    title: str(r.title),
    body: str(r.body, LIMITS.body * 2),
    tags: {...cleanTags(r.tags), ...((r.tags as {problem?: unknown} | null)?.problem === true ? {problem: true} : {})},
    state: r.state === 'published' ? 'published' : r.state === 'removed' || r.state === 'closed' ? 'closed' : 'waiting',
    publishOn: Number.isNaN(Date.parse(publishOn)) ? null : publishOn,
  };
}

/** An answer of `reviews.form` (or the copy the page carries) as the form draws it; null when it holds no product. */
export function cleanForm(raw: unknown): ReviewFormData | null {
  const d = (raw ?? {}) as Record<string, unknown>;
  const items = (Array.isArray(d.items) ? (d.items as Array<Record<string, unknown> | null>) : []).slice(0, 50).flatMap((i): FormItem[] => {
    const sku = str(i?.sku, 100);
    if (!i || !sku) return [];
    return [
      {
        sku,
        handle: str(i.handle) || null,
        title: str(i.title) || sku,
        variant: str(i.variant) || null,
        image: imageUrl(i.image),
        revision: str(i.revision, 60) || null,
        review: cleanReview(i.review),
      },
    ];
  });
  if (!items.length) return null;
  const asked = (Array.isArray(d.questions) ? d.questions : []).map((q) => (q as {key?: unknown} | null)?.key);
  return {
    order: str(d.order_ref_short, 40),
    name: str(d.name, 80),
    items,
    questions: QUESTIONS.filter((k) => asked.includes(k)),
  };
}

/** The form in the app's own shape, for the hidden field: `cleanForm` reads it back. */
export function packForm(form: ReviewFormData): string {
  return JSON.stringify({
    order_ref_short: form.order,
    name: form.name,
    items: form.items.map(({review, ...i}) => ({...i, review: review && {...review, publish_on: review.publishOn}})),
    questions: form.questions.map((key) => ({key})),
  });
}

/** Firmware is asked only of a board that runs any. */
export function asksFirmware(form: ReviewFormData, item: FormItem): boolean {
  return form.questions.includes('firmware') && /^open(fc|esc|rx)/.test(item.handle ?? '');
}

/** The products drawn as fields until one is edited: all not reviewed yet. */
export function openItems(form: ReviewFormData): number[] {
  return form.items.flatMap((item, i) => (item.review ? [] : [i]));
}

/** The fields before the buyer touches them: the answers of the review being edited, else earlier ones, or empty. */
export function startValues(form: ReviewFormData, open: readonly number[]): FormValues {
  const edited = open.map((i) => form.items[i]!.review).find(Boolean);
  const tags = edited ? [edited.tags] : form.items.map((i) => i.review?.tags);
  return {
    name: edited?.name ?? form.name,
    experience: tags.find((t) => t?.experience)?.experience ?? '',
    use: tags.find((t) => t?.use)?.use ?? '',
    items: Object.fromEntries(
      open.map((i) => {
        const r = form.items[i]!.review;
        return [i, {rating: r?.rating ?? 0, body: r?.body ?? '', flown: r?.tags.flown ?? '', firmware: r?.tags.firmware ?? '', problem: r?.tags.problem === true}];
      }),
    ),
  };
}

/** Typed text as the app takes it: one kind of line break, no control, text-direction or replacement characters. */
function typed(v: FormDataEntryValue | null, lines = false): string {
  const s = (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/\t/g, ' ');
  // eslint-disable-next-line no-control-regex
  const clean = s.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffd]/g, '');
  return (lines ? clean : clean.replace(/\n/g, ' ')).trim();
}

const length = (s: string) => [...s].length;
const pick = (v: FormDataEntryValue | null, list: readonly string[]) => (typeof v === 'string' && list.includes(v) ? v : '');

/** The posted form: the order it was drawn from and what was typed, or null when it is not our form. */
export function readPost(data: FormData): {form: ReviewFormData; values: FormValues; unsaved: Record<number, string>} | null {
  let form: ReviewFormData | null;
  try {
    form = cleanForm(JSON.parse(String(data.get('form') ?? '')));
  } catch {
    return null;
  }
  if (!form) return null;
  const items: Record<number, ItemValues> = {};
  const unsaved: Record<number, string> = {};
  form.items.forEach((_, i) => {
    if (data.has(`unsaved_${i}`)) unsaved[i] = typed(data.get(`unsaved_${i}`), true);
    if (!data.has(`open_${i}`)) return;
    const rating = Number(data.get(`rating_${i}`) ?? 0);
    items[i] = {
      rating: Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : 0,
      body: typed(data.get(`body_${i}`), true),
      flown: pick(data.get(`flown_${i}`), FLOWN),
      firmware: typed(data.get(`firmware_${i}`)),
      problem: data.get(`problem_${i}`) === '1',
    };
  });
  return {
    form,
    unsaved,
    values: {name: typed(data.get('name')), experience: pick(data.get('experience'), EXPERIENCE), use: pick(data.get('use'), USE), items},
  };
}

/** What is wrong with the typed values, by field name; empty when they can go. A product left alone is skipped. */
export function checkValues(values: FormValues): {problem: Problem | null; errors: Record<string, FieldError>} {
  const errors: Record<string, FieldError> = {};
  const open = Object.entries(values.items);
  for (const [i, v] of open) {
    if (!v.rating && (v.body || v.firmware || v.problem)) errors[`rating_${i}`] = 'rating_missing';
    if (length(v.body) > LIMITS.body) errors[`body_${i}`] = 'body_long';
    if (length(v.firmware) > LIMITS.firmware) errors[`firmware_${i}`] = 'firmware_long';
  }
  if (length(values.name) > LIMITS.name) errors.name = 'name_long';
  // The name is published: the app takes no mail address for one.
  else if (values.name.includes('@')) errors.name = 'name_email';
  if (Object.keys(errors).length) return {problem: 'check_fields', errors};
  if (!open.some(([, v]) => v.rating)) return {problem: 'none_rated', errors: open[0] ? {[`rating_${open[0][0]}`]: 'rating_missing'} : {}};
  return {problem: null, errors};
}

/**
 * The errors still standing once the fields in `changed` were touched again:
 * a field's own error goes, and any stars answer "rate at least one product".
 */
export function standingErrors(problem: Problem | null, errors: Record<string, FieldError>, changed: readonly string[]): Record<string, FieldError> {
  if (problem === 'none_rated' && changed.some((name) => name.startsWith('rating_'))) return {};
  return Object.fromEntries(Object.entries(errors).filter(([name]) => !changed.includes(name)));
}

/** The message above the form: one about fields goes with the last field error, any other stays until the next answer. */
export function standingProblem(problem: Problem | null, standing: Record<string, FieldError>): Problem | null {
  return (problem === 'none_rated' || problem === 'check_fields') && !Object.keys(standing).length ? null : problem;
}

/** The rated products as `reviews.submit` takes them. */
export function submitItems(form: ReviewFormData, values: FormValues) {
  return Object.entries(values.items)
    .filter(([, v]) => v.rating)
    .map(([i, v]) => ({
      sku: form.items[Number(i)]!.sku,
      rating: v.rating,
      title: form.items[Number(i)]!.review?.title ?? '',
      body: v.body,
      tags: {
        ...(values.experience ? {experience: values.experience} : {}),
        ...(values.use ? {use: values.use} : {}),
        ...(v.flown ? {flown: v.flown} : {}),
        ...(v.firmware ? {firmware: v.firmware} : {}),
        // Said outright, so unticking it in an edit takes it back.
        ...(form.questions.includes('problem') ? {problem: v.problem} : {}),
      },
    }));
}

/** One call for a link: `invalid` is the app's one answer for an unknown, forged or expired link. */
async function call<T>(env: ReviewFormEnv, name: string, args: Record<string, unknown>, fetcher: typeof fetch): Promise<Envelope<T> | 'invalid' | 'down'> {
  try {
    const out = await appOp<T>(env, name, args, fetcher);
    if (!out.ok && out.error?.code === 'not_found') return 'invalid';
    if (!out.ok) console.warn('[review]', name, out.error?.code ?? 'no code');
    return out;
  } catch (error) {
    console.warn('[review]', name, error instanceof AppUnavailable ? 'unreachable' : 'bad answer');
    return 'down';
  }
}

export async function loadReviewForm(env: ReviewFormEnv, token: string | undefined, fetcher: typeof fetch = fetch): Promise<Loaded> {
  if (!tokenShaped(token)) return {state: 'invalid'};
  const out = await call<unknown>(env, 'reviews.form', {token}, fetcher);
  if (out === 'invalid' || out === 'down') return {state: out};
  const form = out.ok ? cleanForm(out.data) : null;
  return form ? {state: 'ok', form} : {state: 'down'};
}

const PROBLEM_OF: Record<string, Problem> = {rate_limited: 'too_many', too_many_requests: 'too_many', invalid: 'refused', bad_args: 'refused'};

const untouched = (v: ItemValues) => !v.rating && !v.body && !v.flown && !v.firmware && !v.problem;

/**
 * "Edit" on a sent review: its fields open with its own answers. What was
 * typed for other products stays in the form, and so does a shared answer the
 * buyer changed; products left alone step aside until the edit is done.
 */
export function openEdit(form: ReviewFormData, values: FormValues, sku: string): FormValues {
  const at = form.items.findIndex((i) => i.sku === sku && i.review?.state === 'waiting');
  if (at < 0) return values;
  const was = startValues(form, Object.keys(values.items).map(Number));
  const own = startValues(form, [at]);
  const shared = (key: 'name' | 'experience' | 'use') => (values[key] === was[key] ? own[key] : values[key]);
  const typedItems = Object.entries(values.items).filter(([, v]) => !untouched(v));
  return {name: shared('name'), experience: shared('experience'), use: shared('use'), items: {...Object.fromEntries(typedItems), ...own.items}};
}

/** "Cancel": the edited review closes unchanged, every other product is back with what was typed for it. */
export function closeEdit(form: ReviewFormData, values: FormValues): FormValues {
  const open = openItems(form);
  return {...values, items: {...startValues(form, open).items, ...Object.fromEntries(Object.entries(values.items).filter(([i]) => open.includes(Number(i))))}};
}

/** The same products by place in `to`, a newer answer for the same order. */
function moved<T>(byPlace: Record<number, T>, from: ReviewFormData, to: ReviewFormData): Record<number, T> {
  return Object.fromEntries(
    Object.entries(byPlace).flatMap(([i, v]) => {
      const at = to.items.findIndex((x) => x.sku === from.items[Number(i)]!.sku);
      return at < 0 ? [] : [[at, v] as const];
    }),
  );
}

/** The form after `reviews.submit` took `values`: those products show the review that now waits. */
function withSaved(form: ReviewFormData, values: FormValues, answer: unknown): ReviewFormData {
  const saved = (answer as {saved?: Array<{sku?: unknown; publish_on?: unknown}>} | null)?.saved;
  const sent = new Map(submitItems(form, values).map((i) => [i.sku, i]));
  return {
    ...form,
    name: values.name,
    items: form.items.map((item) => {
      const s = sent.get(item.sku);
      if (!s) return item;
      const publishOn = (Array.isArray(saved) ? saved : []).find((x) => x.sku === item.sku)?.publish_on ?? item.review?.publishOn;
      return {...item, review: cleanReview({...s, name: values.name, state: 'waiting', publish_on: publishOn})};
    }),
  };
}

/** POST /review/<token>: edit, cancel or send. Whatever goes wrong, the answer carries the typed values back. */
export async function submitReviewForm(request: Request, env: ReviewFormEnv, token: string | undefined, fetcher: typeof fetch = fetch): Promise<Submitted> {
  if (!tokenShaped(token)) return {state: 'invalid'};
  const data = await request.formData();
  const post = readPost(data);
  if (!post) return {state: 'down'};
  const {form, values, unsaved} = post;
  const draw = (view: Partial<FormView>): Submitted => ({state: 'form', view: {problem: null, errors: {}, values, form, unsaved, ...view}});
  if (!reviewPostOk(request)) return draw({problem: 'reload'});
  const edit = data.get('edit');
  if (typeof edit === 'string') return draw({values: openEdit(form, values, edit)});
  if (data.has('cancel')) return draw({values: closeEdit(form, values)});

  const check = checkValues(values);
  if (check.problem) return draw(check);
  const send = (f: ReviewFormData, v: FormValues) => call<unknown>(env, 'reviews.submit', {token, name: v.name, items: submitItems(f, v)}, fetcher);
  const problemOf = (out: Envelope<unknown> | 'down'): Problem => (out === 'down' ? 'down' : (PROBLEM_OF[out.error?.code ?? ''] ?? 'down'));
  const out = await send(form, values);
  if (out === 'invalid') return {state: 'invalid'};
  if (out !== 'down' && out.ok) return {state: 'saved'};
  if (out === 'down' || out.error?.code !== 'conflict') return draw({problem: problemOf(out)});

  // The app takes all or nothing, and a review in here was published meanwhile. Leave those out, send the rest.
  const fresh = await loadReviewForm(env, token, fetcher);
  if (fresh.state !== 'ok') return draw({problem: 'down'});
  const typedNow = moved(values.items, form, fresh.form);
  const gone = (i: string) => (fresh.form.items[Number(i)]!.review?.state ?? 'waiting') !== 'waiting';
  const kept: FormValues = {...values, items: Object.fromEntries(Object.entries(typedNow).filter(([i]) => !gone(i)))};
  const lost = {...moved(unsaved, form, fresh.form), ...Object.fromEntries(Object.entries(typedNow).filter(([i]) => gone(i)).map(([i, v]) => [i, v.body]))};
  const again = (problem: Problem, now: ReviewFormData, v: FormValues): Submitted => {
    const editing = Object.keys(v.items).some((i) => now.items[Number(i)]!.review);
    return draw({problem, form: now, values: editing ? v : closeEdit(now, v), unsaved: lost});
  };
  if (!submitItems(fresh.form, kept).length) return again('already_published', fresh.form, kept);
  const rest = await send(fresh.form, kept);
  if (rest === 'invalid') return {state: 'invalid'};
  if (rest === 'down' || !rest.ok) return again(rest !== 'down' && rest.error?.code === 'conflict' ? 'already_published' : problemOf(rest), fresh.form, kept);
  return again('rest_saved', withSaved(fresh.form, kept, rest.data), {...kept, items: {}});
}

/** POST /review/<token>/stop: no more review mails. Doing it twice is the same as once. */
export async function stopReviews(request: Request, env: ReviewFormEnv, token: string | undefined, fetcher: typeof fetch = fetch): Promise<'done' | 'invalid' | 'down' | 'reload'> {
  if (!tokenShaped(token)) return 'invalid';
  if (!reviewPostOk(request)) return 'reload';
  const out = await call<unknown>(env, 'reviews.optout', {token}, fetcher);
  if (out === 'invalid' || out === 'down') return out;
  return out.ok ? 'done' : 'down';
}
