/**
 * The pages behind a mailed review link (/review/<token>, app/lib/review-form.ts):
 * their bare frame, the form, the reviews already sent, and the plain messages.
 *
 * Real radio inputs, selects and text fields in one form: everything works
 * without JavaScript. Forms and links are plain HTML, never React Router's: a
 * client-side navigation would ask /__manifest for the path, token included,
 * and that answer is cached for a year (review-form.test.ts holds this).
 */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {useRouteLoaderData} from 'react-router';
import {Notice} from '~/components/Notice';
import {ReviewStars} from '~/components/ProductReviews';
import {SiteWordmark} from '~/components/SiteWordmark';
import {copyFill, copyText} from '~/lib/copy';
import {asksFirmware, LIMITS, packForm, standingErrors, standingProblem, type FieldError, type FormItem, type FormValues, type ItemValues, type Problem, type ReviewFormData} from '~/lib/review-form';
import {EXPERIENCE, FLOWN, USE} from '~/lib/reviews';
import {shopifyImageUrl} from '~/lib/shopify-image';
import type {RootLoader} from '~/root';
import '../styles/routes/review.css';

const t = (key: string, vars: Record<string, string | number> = {}) => copyFill(`review-form.${key}`, '', vars);

/** "19 December 2026" where the shop is, the same on server and browser. */
const DAY = new Intl.DateTimeFormat('en-GB', {timeZone: 'Europe/Brussels', day: 'numeric', month: 'long', year: 'numeric'});

export function ReviewFrame({children}: {children: ReactNode}) {
  const company = useRouteLoaderData<RootLoader>('root')?.company;
  return (
    <div className="rv-frame">
      <header className="rv-top">
        <a href="/" aria-label="OpenDrone">
          <SiteWordmark className="rv-wordmark" />
        </a>
      </header>
      <main className="rv-main">{children}</main>
      <footer className="rv-foot">
        {company ? <span>{company.name}</span> : null}
        {company ? <span>{company.vat}</span> : null}
        <a href="/en/legal">{copyText('review-form.footer_legal')}</a>
        <a href="/en/privacy">{copyText('review-form.footer_privacy')}</a>
      </footer>
    </div>
  );
}

/** One heading, one line, at most one thing to do. */
export function ReviewMessage({title, body, children}: {title: string; body: string; children?: ReactNode}) {
  return (
    <div className="rv-message">
      <h1 className="page-title">{title}</h1>
      <p>{body}</p>
      {children}
    </div>
  );
}

export function InvalidLink() {
  return (
    <ReviewMessage title={t('invalid_title')} body={t('invalid_body')}>
      <a className="od-btn od-btn-secondary" href="/support">{t('invalid_support')}</a>
    </ReviewMessage>
  );
}

export function LinkDown({saved}: {saved: boolean}) {
  return (
    <ReviewMessage title={saved ? t('title_waiting') : t('down_title')} body={saved ? t('saved_down') : t('down_body')}>
      <a className="od-btn od-btn-secondary" href="?">{t('down_retry')}</a>
    </ReviewMessage>
  );
}

function Stars({index, product, value, clearable, error}: {index: number; product: string; value: number; clearable: boolean; error: string | null}) {
  const name = `rating_${index}`;
  return (
    <fieldset className="rv-stars" role="radiogroup" aria-invalid={error ? true : undefined} aria-describedby={error ? `${name}-error` : undefined} data-invalid={error ? '' : undefined}>
      <legend className="sr-only">{t('stars_legend', {product})}</legend>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className="rv-star">
          <input type="radio" name={name} value={n} defaultChecked={value === n} />
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.45L12 17.45 6.2 20.5l1.1-6.45-4.7-4.6 6.5-.95z" />
          </svg>
          <span className="sr-only">{n === 1 ? t('star_one') : t('star_many', {n})}</span>
        </label>
      ))}
      {clearable ? (
        <label className="rv-clear">
          <input type="radio" name={name} value="0" />
          {t('star_clear')}
        </label>
      ) : null}
      {error ? <p id={`${name}-error`} className="rv-error">{error}</p> : null}
    </fieldset>
  );
}

function Pick({id, label, value, options}: {id: string; label: string; value: string; options: Array<[string, string]>}) {
  return (
    <div className="sp-field">
      <label className="sp-label" htmlFor={id}>{label}</label>
      <select className="sp-input rv-select" id={id} name={id} defaultValue={value}>
        <option value="">{t('no_answer')}</option>
        {options.map(([v, words]) => (
          <option key={v} value={v}>{words}</option>
        ))}
      </select>
    </div>
  );
}

function Product({item, children}: {item: FormItem; children?: ReactNode}) {
  const facts = [item.variant, item.revision ? t('revision', {revision: item.revision}) : null].filter((f) => f !== null);
  return (
    <div className="rv-product">
      <span className="rv-thumb">
        {item.image ? <img src={shopifyImageUrl(item.image, 160)} alt="" width={72} height={72} decoding="async" /> : null}
      </span>
      <div className="rv-product-text">
        <h2>{item.title}</h2>
        {facts.length ? <ul className="review-tags">{facts.map((f) => <li key={f}>{f}</li>)}</ul> : null}
      </div>
      {children}
    </div>
  );
}

function OpenItem({form, item, index, values, errors, editing}: {form: ReviewFormData; item: FormItem; index: number; values: ItemValues; errors: Record<string, FieldError>; editing: boolean}) {
  const error = (field: string) => (errors[`${field}_${index}`] ? t(`error_${errors[`${field}_${index}`]}`) : null);
  const firmware = asksFirmware(form, item);
  const flown = form.questions.includes('flown');
  return (
    <li className="rv-card" id={`product-${index}`}>
      <input type="hidden" name={`open_${index}`} value="1" />
      <Product item={item} />
      <Stars index={index} product={item.title} value={values.rating} clearable={!editing} error={error('rating')} />
      <div className="rv-more">
        <div className="sp-field">
          <label className="sp-label" htmlFor={`body_${index}`}>
            {t('body_label')} <span className="rv-optional">{t('optional')}</span>
          </label>
          <textarea
            className="sp-input rv-body"
            id={`body_${index}`}
            name={`body_${index}`}
            rows={4}
            maxLength={LIMITS.body}
            placeholder={t('body_placeholder')}
            defaultValue={values.body}
            aria-invalid={error('body') ? true : undefined}
            aria-describedby={error('body') ? `body_${index}-error` : undefined}
          />
          {error('body') ? <p id={`body_${index}-error`} className="rv-error">{error('body')}</p> : null}
        </div>
        {flown || firmware ? (
          <div className="rv-row">
            {flown ? <Pick id={`flown_${index}`} label={t('flown_label')} value={values.flown} options={FLOWN.map((v) => [v, t(`flown_${v}`)])} /> : null}
            {firmware ? (
              <div className="sp-field">
                <label className="sp-label" htmlFor={`firmware_${index}`}>{t('firmware_label')}</label>
                <input
                  className="sp-input"
                  id={`firmware_${index}`}
                  name={`firmware_${index}`}
                  maxLength={LIMITS.firmware}
                  placeholder={t('firmware_placeholder')}
                  autoComplete="off"
                  defaultValue={values.firmware}
                  aria-invalid={error('firmware') ? true : undefined}
                  aria-describedby={error('firmware') ? `firmware_${index}-error` : undefined}
                />
                {error('firmware') ? <p id={`firmware_${index}-error`} className="rv-error">{error('firmware')}</p> : null}
              </div>
            ) : null}
          </div>
        ) : null}
        {form.questions.includes('problem') ? (
          <label className="rv-check">
            <input type="checkbox" name={`problem_${index}`} value="1" defaultChecked={values.problem} />
            {t('problem_label')}
          </label>
        ) : null}
      </div>
    </li>
  );
}

function SentItem({item, index, unsaved}: {item: FormItem; index: number; unsaved: string | undefined}) {
  const r = item.review!;
  return (
    <li className="rv-card rv-sent" id={`product-${index}`}>
      <Product item={item}>
        {r.state === 'waiting' ? (
          <button type="submit" className="rv-edit" name="edit" value={item.sku} formAction={`#product-${index}`} aria-label={t('edit_product', {product: item.title})}>
            {t('edit')}
          </button>
        ) : null}
      </Product>
      <p className="rv-when">
        <ReviewStars rating={r.rating} />
        <span>
          {r.state === 'waiting'
            ? r.publishOn
              ? t('appears', {date: DAY.format(new Date(r.publishOn))})
              : t('appears_soon')
            : r.state === 'published'
              ? t('published')
              : t('closed')}
        </span>
      </p>
      <p className={r.body ? 'review-body' : 'review-body rv-none'}>{r.body || t('no_text')}</p>
      {unsaved && unsaved !== r.body ? (
        <div className="rv-unsaved">
          <p>{t('unsaved')}</p>
          <p className="review-body">{unsaved}</p>
          <input type="hidden" name={`unsaved_${index}`} value={unsaved} />
        </div>
      ) : null}
    </li>
  );
}

export function ReviewForm({
  form,
  open,
  values,
  editing,
  saved,
  problem: answered,
  errors: answeredErrors,
  unsaved,
}: {
  form: ReviewFormData;
  /** Products drawn as fields; the others show the review that was sent. */
  open: readonly number[];
  values: FormValues;
  editing: boolean;
  saved: boolean;
  problem: Problem | null;
  errors: Record<string, FieldError>;
  unsaved: Record<number, string>;
}) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // Back to this page from the browser's memory: it can be sent again.
    const ready = () => setBusy(false);
    window.addEventListener('pageshow', ready);
    return () => window.removeEventListener('pageshow', ready);
  }, []);
  // The fields touched since this answer: their errors are out of date. A new answer starts over.
  const [touched, setTouched] = useState<{since: object; names: string[]}>({since: answeredErrors, names: []});
  const changed = touched.since === answeredErrors ? touched.names : [];
  const errors = standingErrors(answered, answeredErrors, changed);
  const problem = standingProblem(answered, errors);
  const top = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const about = useRef<HTMLFieldSetElement>(null);
  // `answeredErrors` is a new object with every answer, so a second try moves the focus again; typing never does.
  useEffect(() => {
    if (!answered && !saved) return;
    const field = [list.current, about.current].map((el) => el?.querySelector<HTMLElement>('[data-invalid] input, input[aria-invalid], textarea[aria-invalid]')).find(Boolean);
    (answered && field ? field : top.current)?.focus();
  }, [answered, saved, answeredErrors]);

  const submit = editing ? t('submit_edit') : t(open.length === 1 ? 'submit_one' : 'submit_many');
  const cards = form.items.map((item, i) => {
    const v = values.items[i];
    // An edit is about one product; a product without a review is only ever a field.
    if (!open.includes(i) && (editing || !item.review)) return null;
    return open.includes(i) && v ? (
      <OpenItem key={`${item.sku}-open`} form={form} item={item} index={i} values={v} errors={errors} editing={item.review !== null} />
    ) : (
      <SentItem key={item.sku} item={item} index={i} unsaved={unsaved[i]} />
    );
  });
  const published = Object.keys(unsaved).map((i) => form.items[Number(i)]!.title).join(', ');
  const experience = form.questions.includes('experience');
  const use = form.questions.includes('use');

  return (
    <>
      <header className="rv-head">
        {form.order ? <p className="page-eyebrow">{t('eyebrow', {order: form.order})}</p> : null}
        <h1 className="page-title">{open.length && !saved ? t('title') : t('title_waiting')}</h1>
        {open.length > 1 && !saved && !editing ? <p className="rv-lead">{t('lead')}</p> : null}
      </header>
      {problem || saved ? (
        <div ref={top} tabIndex={-1} className="rv-notice">
          <Notice tone={problem ? 'error' : 'info'}>{problem ? t(`problem_${problem === 'already_published' && !published ? 'published_unknown' : problem}`, {products: published}) : t('saved')}</Notice>
        </div>
      ) : null}
      <form
        method="post"
        noValidate
        className={open.length > 1 ? 'rv-form is-many' : 'rv-form'}
        onSubmit={(e) => {
          if (busy) e.preventDefault();
          setBusy(true);
        }}
        onChange={(e) => {
          const {name} = e.target as unknown as {name?: string};
          if (answered && name) setTouched({since: answeredErrors, names: [...changed, name]});
        }}
      >
        {/* Enter in a field presses the first submit button: this one sends, where "Edit" would come first. */}
        {open.length ? <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true" /> : null}
        <input type="hidden" name="form" value={packForm(form)} />
        <ul className="rv-list" ref={list}>{cards}</ul>
        {open.length ? (
          <>
          <fieldset className="rv-about" ref={about}>
            <legend className="sr-only">{t('about_title')}</legend>
            <div className="sp-field">
              <label className="sp-label" htmlFor="name">{t('name_label')}</label>
              <input
                className="sp-input"
                id="name"
                name="name"
                maxLength={LIMITS.name}
                autoComplete="nickname"
                defaultValue={values.name}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? 'name-error' : 'name-hint'}
              />
              {errors.name ? <p id="name-error" className="rv-error">{t(`error_${errors.name}`)}</p> : <p id="name-hint" className="sp-hint">{t('name_hint')}</p>}
            </div>
            {experience ? <Pick id="experience" label={t('experience_label')} value={values.experience} options={EXPERIENCE.map((v) => [v, t(`experience_${v}`)])} /> : null}
            {use ? <Pick id="use" label={t('use_label')} value={values.use} options={USE.map((v) => [v, t(`use_${v}`)])} /> : null}
          </fieldset>
          <div className="rv-actions">
            <button type="submit" className="od-btn od-btn-primary" aria-disabled={busy || undefined}>{busy ? t('sending') : submit}</button>
            {editing ? <button type="submit" className="od-btn od-btn-ghost" name="cancel" value="1">{t('cancel')}</button> : null}
            <p className="sp-hint">{t('note')}</p>
          </div>
          </>
        ) : null}
      </form>
    </>
  );
}
