import {useEffect, useRef, useState, type FormEvent} from 'react';
import {data, Form, Link, redirect, useActionData, useLoaderData, useNavigate, useRouteLoaderData} from 'react-router';
import {Search, Sparkles, Zap} from 'lucide-react';
import type {Route} from './+types/support';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {copyText} from '~/lib/copy';
import {DISCORD_INVITE_URL, getCompanyIdentity} from '~/lib/company';
import {legalHref} from '~/components/LangToggle';
import {Txt} from '~/components/Txt';
import {StagingBenchText} from '~/lib/flasher/ui/status';
import {DiscordLink, DiscordMark} from '~/components/Discord';
import {
  FilePicker,
  fill,
  guardSubmit,
  usePost,
  MessageBox,
  SupportError,
  TicketList,
  TurnstileBox,
  useDraft,
} from '~/components/SupportUi';
import {AskChatFPV} from '~/components/support/AskChatFPV';
import {askEnabled} from '~/lib/support/chatfpv';
import {COMMUNITY_CONSENT_LABEL} from '~/lib/support/community';
import {communityEnabled} from '~/lib/support/flags';
import {handleCreate, type CreateResult} from '~/lib/support/handlers';
import {notifyEnabled} from '~/lib/support/notify';
import {originOf, supportDeps, supportReady, supportHeaders} from '~/lib/support/server';
import {publicTicket, type FieldError, type NewTicketInput} from '~/lib/support/tickets';
import type {FileProblem} from '~/lib/support/uploads';
import {readTicketCookie} from '~/lib/support/tokens';
import {TOPIC_FIELDS, TOPICS, type TicketTopic} from '~/lib/support/form';
import {faqEntries, faqLedeKey} from '~/lib/support/faq';
import {selfServiceLive} from '~/lib/orders/self-service';
import {invoicesLive} from '~/lib/commerce/customer-invoices';
import '../styles/routes/support.css';

/**
 * The support front door. The ticket topic picker is the hero (founder:
 * "the support page is about getting help from the TEAM"): pick a topic,
 * fill in the few fields it needs, the ticket opens in the team's Discord,
 * and the customer lands on the ticket page (support_.t.$ref.tsx). Below
 * it: tickets this browser opened (only when there are any), then three
 * equal tiles - find a lost ticket, the Discord community, and (only while
 * CHATFPV_ASK_ENABLED is "1") an optional "Quick answer: ChatFPV" tile that
 * expands `AskChatFPV` in place. A hard text budget applies outside the
 * form and the ChatFPV answer: no block longer than one line. Words in
 * content/copy/support.json; rules in app/lib/support/tickets.ts.
 */
/** Private, never cached, never indexed; keeps loader and action headers. */
export const headers = supportHeaders;

export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('support.meta_title') ?? 'Support',
    description: copyText('support.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/support`,
  });

const t = (key: string, vars: Record<string, string> = {}) => fill(copyText(`support.${key}`), vars);

const HELP_LINKS: Array<{to: string; key: string}> = [
  {to: '/preorder#questions', key: 'topic_preorder'},
  {to: '/shipping', key: 'topic_shipping'},
  {to: '/herroepingsrecht', key: 'topic_returns'},
  {to: '/warranty', key: 'topic_warranty'},
  // Every paid order's invoice, and the company details form, are in the account: shown while it has them (invoicesLive).
  {to: '/account', key: 'topic_invoices'},
  {to: '/algemene-voorwaarden', key: 'topic_terms'},
];

/**
 * Scrolls an id into view, optionally opening its ancestor `<details>`
 * first (native fragment navigation already does this in evergreen
 * browsers; called explicitly here so the JS-enhanced path is instant and
 * does not depend on it). Used both ways on this page: the "quick answer"
 * hint under the "Product or build" topic opens and scrolls down to the
 * ChatFPV tile, and its own "open a ticket" escalation scrolls back up to
 * the topic picker.
 */
function scrollToId(id: string, openDetails = false) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(id);
  if (!el) return;
  if (openDetails) {
    const details = el.closest('details');
    if (details && !details.open) details.open = true;
  }
  el.scrollIntoView({behavior: 'smooth', block: 'start'});
  window.setTimeout(() => {
    const focusable = el.matches('input,button,a,textarea,select,summary')
      ? el
      : el.querySelector<HTMLElement>('input,button,a,textarea,select,summary');
    focusable?.focus({preventScroll: true});
  }, 320);
}

/** Hands the Ask ChatFPV question to the ticket form through its saved draft (SupportUi `useDraft`). */
function prefillTicket(question: string) {
  if (!question) return;
  try {
    const key = 'od-support-draft:new';
    const saved = JSON.parse(sessionStorage.getItem(key) ?? '{}') as Record<string, string>;
    sessionStorage.setItem(key, JSON.stringify({...saved, message: question}));
  } catch {
    // Storage blocked: the form opens empty.
  }
}

export async function loader({request, context}: Route.LoaderArgs) {
  const env = context.env;
  const company = getCompanyIdentity(env as unknown as Record<string, string | undefined>);
  const ready = supportReady(env);
  const topic = new URL(request.url).searchParams.get('topic');
  // The optional ChatFPV tile; off unless CHATFPV_ASK_ENABLED is "1".
  const ask = askEnabled(env);
  // A product a link named (e.g. "still need help?" from a product page):
  // opens the ChatFPV tile straight away, with this as its context.
  const askProductParam = new URL(request.url).searchParams.get('product');
  const initialProduct = askProductParam && /^[\w .'-]{1,80}$/.test(askProductParam) ? askProductParam : null;

  let products: string[] = [];
  try {
    const catalog = await context.catalog.get();
    products = [...new Set(catalog.products.map((p) => p.title).filter(Boolean))].sort();
  } catch {
    products = [];
  }

  let yours: ReturnType<typeof publicTicket>[] = [];
  if (ready) {
    try {
      const deps = supportDeps(env, originOf(request));
      const cookie = await readTicketCookie(env, request);
      const found = await deps.store.ticketsByRefs(cookie.map((c) => c.r));
      yours = cookie
        .map((c) => found.find((f) => f.ref === c.r && f.linkVersion === c.k))
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .map(publicTicket);
    } catch {
      yours = [];
    }
  }

  // Both follow customer.status (one ask, shared): the self-service FAQ and the "Invoices" link to the account.
  const defer = context.waitUntil?.bind(context);
  const [selfService, invoices] = await Promise.all([selfServiceLive(env, {defer}), invoicesLive(env, {defer})]);

  return data(
    {
      ready,
      ask,
      notify: notifyEnabled(env),
      // The consent checkbox; null (no box) while SUPPORT_COMMUNITY_ROUTE is off. Wording is a TODO-LEGAL placeholder.
      communityLabel: communityEnabled(env) ? COMMUNITY_CONSENT_LABEL : null,
      products,
      yours,
      initialTopic: TOPICS.includes(topic as TicketTopic) ? (topic as TicketTopic) : null,
      initialProduct,
      salesEmail: company.email,
      // The self-service FAQ entries describe the account's order pages: shown only while the site has the app's
      // settings and the app's customer API is on (customer.status; selfServiceLive says how long an answer stands).
      selfService,
      // The "Invoices" link points to the account only while the account has the invoices (customer-invoices.ts).
      invoices,
      discordInvite: env.DISCORD_SUPPORT_INVITE ?? env.PUBLIC_DISCORD_INVITE ?? DISCORD_INVITE_URL,
    },
    {headers: {'Cache-Control': 'private, no-store'}},
  );
}

type ActionResult = CreateResult;

export async function action({request, context}: Route.ActionArgs) {
  const o = await handleCreate(request, context);
  if (o.body.ok) return redirect(o.body.url, {headers: o.cookie ? {'Set-Cookie': o.cookie} : {}});
  return data<ActionResult>(o.body, {status: o.status});
}

function FieldError({error, field}: {error?: FieldError; field: string}) {
  if (!error) return null;
  const key =
    error === 'invalid' ? (field === 'email' ? 'err_invalid_email' : 'err_invalid_order') : `err_${error}`;
  return (
    <span className="sp-field-error" id={`sp-${field}-error`}>
      {t(key)}
    </span>
  );
}

/** `onTryChatFpv` is only passed when the ChatFPV tile exists (`ask`); its one-line
 *  hint under "Product or build" opens that tile and scrolls to it. */
function TicketForm({onTryChatFpv}: {onTryChatFpv?: () => void}) {
  const {products, notify, initialTopic, communityLabel} = useLoaderData<typeof loader>();
  const root = useRouteLoaderData('root') as {turnstileSiteKey?: string | null} | undefined;
  // Without JavaScript the page's action answers; with it, the fetch below.
  const actionResult = useActionData<ActionResult>();
  const [fetched, setFetched] = useState<ActionResult | null>(null);
  const result = fetched ?? actionResult;
  const {busy, sendingFiles, post} = usePost<ActionResult>();
  const navigate = useNavigate();
  const [topic, setTopic] = useState<TicketTopic | null>(initialTopic);
  const [touched, setTouched] = useState(false);
  const [clientProblem, setClientProblem] = useState<string | null>(null);
  // The banner of an answer goes once the files change: it may no longer apply.
  const [bannerDismissed, setBannerDismissed] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  useDraft(formRef, 'new', initialTopic ? ['topic'] : []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const problem = guardSubmit(event);
    setClientProblem(problem);
    if (problem) return;
    event.preventDefault();
    const form = event.currentTarget;
    const body = await post('/api/support/new', form);
    if (body?.ok) {
      void navigate(body.url);
      return;
    }
    // No answer at all: the connection dropped. Everything typed and chosen stays.
    setFetched(body ?? {ok: false, failure: 'send', at: Date.now()});
  }

  // A field's error clears once it is edited after this answer; the next
  // submit decides again. Tied to the answer, so a new answer starts clean
  // in the same render (the focus below then finds the invalid field).
  const [edited, setEdited] = useState<{at: number; names: Set<string>}>({at: 0, names: new Set()});
  const editedNow = edited.at === result?.at ? edited.names : new Set<string>();
  const errors = Object.fromEntries(
    Object.entries((result && !result.ok ? result.errors : undefined) ?? {}).filter(([k]) => !editedNow.has(k === 'orderNumber' ? 'order' : k)),
  ) as NonNullable<Extract<ActionResult, {ok: false}>['errors']>;
  const fields = topic ? TOPIC_FIELDS[topic] : null;

  function choose(next: TicketTopic) {
    const first = topic === null;
    setTopic(next);
    setTouched(true);
    if (first) window.setTimeout(() => detailsRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'}), 60);
  }

  // After an answer: move to the first invalid field, else to the message.
  useEffect(() => {
    if (!result) return;
    const target =
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? bannerRef.current ?? null;
    target?.scrollIntoView({block: 'center', behavior: 'smooth'});
    target?.focus({preventScroll: true});
  }, [result?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  const failed = result && !result.ok ? result : null;
  const failure = failed?.failure;
  const invalid = (k: keyof NewTicketInput) => (errors[k] ? {'aria-invalid': true, 'aria-describedby': `sp-${k}-error`} : {});
  const answerBanner =
    !failed || bannerDismissed === failed.at
      ? null
      : failure
        ? failure === 'files'
          ? t(`file_${failed.file?.problem ?? ('type' satisfies FileProblem)}`, {file: failed.file?.name ?? ''})
          : t(`err_${failure}`)
        : Object.keys(errors).length
          ? t('err_check')
          : null;
  const bannerText = clientProblem ?? answerBanner;

  return (
    <Form
      ref={formRef}
      method="post"
      encType="multipart/form-data"
      className="sp-form"
      noValidate
      onFocus={() => setTouched(true)}
      onSubmit={(e) => void submit(e)}
      onInput={(e) => {
        const name = (e.target as HTMLInputElement).name;
        if (!name || !result) return;
        setEdited((cur) => {
          const names = new Set(cur.at === result.at ? cur.names : []);
          names.add(name);
          return {at: result.at, names};
        });
      }}
    >
      <fieldset className="sp-topics" id="sp-topic">
        <legend className="sp-step">
          <span className="sp-step-num">1</span>
          {t('step_topic')}
        </legend>
        <div className="sp-topic-grid">
          {TOPICS.map((key) => (
            <label key={key} className={`sp-topic${topic === key ? ' is-selected' : ''}`}>
              <input
                type="radio"
                name="topic"
                value={key}
                checked={topic === key}
                onChange={() => choose(key)}
                className="sp-visually-hidden"
              />
              <span className="sp-topic-title">{t(`topic_${key}_title`)}</span>
              {copyText(`support.topic_${key}_hint`) ? (
                <span className="sp-topic-hint">{t(`topic_${key}_hint`)}</span>
              ) : null}
            </label>
          ))}
        </div>
        {errors.topic ? <span className="sp-field-error">{t('err_required')}</span> : null}
        {onTryChatFpv && topic === 'product' ? (
          <button type="button" className="sp-hint-cta sp-try-ask" onClick={onTryChatFpv}>
            {t('try_chatfpv_hint')}
          </button>
        ) : null}
      </fieldset>

      {topic && fields ? (
        <div className="sp-details" ref={detailsRef}>
          <h2 className="sp-step">
            <span className="sp-step-num">2</span>
            {t('step_details')}
          </h2>

          {bannerText ? (
            <p ref={bannerRef} role="alert" tabIndex={-1} className="sp-banner sp-banner-error">
              {bannerText}
            </p>
          ) : null}

          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="sp-honeypot" />

          <div className="sp-row">
            <label className="sp-field">
              <span className="sp-label">{t('field_name')}</span>
              <input name="name" autoComplete="name" maxLength={80} required className="sp-input" {...invalid('name')} />
              <FieldError error={errors.name} field="name" />
            </label>
            <div className="sp-field">
              <label className="sp-label" htmlFor="sp-email">
                {t('field_email')}
              </label>
              <input
                id="sp-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                required
                className="sp-input"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={[errors.email ? 'sp-email-error' : '', 'sp-email-hint'].filter(Boolean).join(' ')}
              />
              <FieldError error={errors.email} field="email" />
              <span id="sp-email-hint" className="sp-hint">
                {t(notify ? 'email_hint_notify' : 'email_hint')}
              </span>
            </div>
          </div>

          {fields.order || fields.product ? (
            <div className="sp-row">
              {fields.order ? (
                <div className="sp-field">
                  <label className="sp-label" htmlFor="sp-order">
                    {t('field_order')}
                    {fields.order === 'optional' ? <span className="sp-optional"> ({t('optional')})</span> : null}
                  </label>
                  <input
                    id="sp-order"
                    name="order"
                    inputMode="numeric"
                    placeholder="#1042"
                    maxLength={20}
                    required={fields.order === 'required'}
                    className="sp-input"
                    aria-invalid={errors.orderNumber ? true : undefined}
                    aria-describedby={[errors.orderNumber ? 'sp-orderNumber-error' : '', 'sp-order-hint'].filter(Boolean).join(' ')}
                  />
                  <FieldError error={errors.orderNumber} field="orderNumber" />
                  <span id="sp-order-hint" className="sp-hint">
                    {t('order_hint')}
                  </span>
                </div>
              ) : null}
              {fields.product ? (
                <label className="sp-field">
                  <span className="sp-label">{t('field_product')}</span>
                  {products.length ? (
                    <select name="product" defaultValue="" required className="sp-input" {...invalid('product')}>
                      <option value="" disabled>
                        {t('product_choose')}
                      </option>
                      {products.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                      <option value="Other">{t('product_other')}</option>
                    </select>
                  ) : (
                    <input name="product" maxLength={80} required className="sp-input" {...invalid('product')} />
                  )}
                  <FieldError error={errors.product} field="product" />
                </label>
              ) : null}
            </div>
          ) : null}

          {fields.firmware ? (
            <label className="sp-field sp-field-half">
              <span className="sp-label">
                {t('field_firmware')}
                <span className="sp-optional"> ({t('optional')})</span>
              </span>
              <input name="firmware" maxLength={60} placeholder={t('firmware_placeholder')} className="sp-input" />
            </label>
          ) : null}

          <div>
            <MessageBox
              label={t('field_message')}
              placeholder={t(`message_placeholder_${topic}`)}
              invalid={Boolean(errors.message)}
              describedBy={errors.message ? 'sp-message-error' : undefined}
            />
            <FieldError error={errors.message} field="message" />
          </div>

          <div className="sp-field">
            <span className="sp-label">
              {t('field_files')}
              <span className="sp-optional"> ({t('optional')})</span>
            </span>
            <FilePicker
              disabled={busy}
              onChange={() => {
                setClientProblem(null);
                if (result) setBannerDismissed(result.at);
              }}
            />
          </div>

          {communityLabel && (topic === 'product' || topic === 'other') ? (
            <label className="sp-consent">
              <input type="checkbox" name="community" value="on" />
              <span>{communityLabel}</span>
            </label>
          ) : null}

          <TurnstileBox siteKey={root?.turnstileSiteKey ?? null} active={touched} resetKey={result?.at} />

          <div className="sp-submit-row">
            <button type="submit" className="od-btn od-btn-primary" disabled={busy}>
              {busy ? t('submitting') : t('submit')}
            </button>
            <p className="sp-hint">
              {sendingFiles ? t('uploading') : <Txt id="support.privacy_note" />}
            </p>
          </div>
        </div>
      ) : null}
    </Form>
  );
}

export function ErrorBoundary() {
  return <SupportError />;
}

export default function SupportRoute() {
  const {ready, ask, yours, salesEmail, discordInvite, initialProduct, selfService, invoices} = useLoaderData<typeof loader>();

  function openAskTile() {
    scrollToId('sp-ask-tile', true);
  }

  function escalateToTicket(question: string) {
    prefillTicket(question);
    scrollToId('sp-topic');
  }

  return (
    <div className="page-shell sp-page">
      <header className="page-header sp-header">
        <div className="sp-header-row">
          <Txt id="support.title" as="h1" className="page-title" />
          <span className="sp-lang-chip" title={copyText('support.languages')}>
            {t('languages_chip')}
          </span>
        </div>
        <Txt id="support.lede" as="p" className="page-description" />
      </header>

      {ready ? (
        <TicketForm onTryChatFpv={ask ? openAskTile : undefined} />
      ) : (
        <p role="status" className="sp-banner">
          {t('unavailable')}
        </p>
      )}

      {yours.length ? (
        <section className="sp-card sp-mytickets" aria-labelledby="sp-yours-title">
          <h2 id="sp-yours-title" className="sp-card-title">
            {t('yours_title')}
          </h2>
          <TicketList tickets={yours} />
        </section>
      ) : null}

      <div className={`sp-tiles${ask ? '' : ' sp-tiles-2'}`}>
        <Link to="/support/find" className="sp-tile">
          <Search size={18} className="sp-tile-icon" aria-hidden="true" />
          <span className="sp-tile-title">{t('find_cta')}</span>
          <span className="sp-tile-line">{t('find_line')}</span>
        </Link>

        {/* A full document load: /guides/flash has its own Permissions-Policy. */}
        <Link to="/guides/flash" reloadDocument className="sp-tile">
          <Zap size={18} className="sp-tile-icon" aria-hidden="true" />
          <span className="sp-tile-title">{t('flash_title')}</span>
          <span className="sp-tile-line">
            <StagingBenchText normal={t('flash_line')} bench={t('flash_line_bench')} />
          </span>
        </Link>

        {/* Community help, not order support: orders go through the ticket above. */}
        <DiscordLink placement="support" href={discordInvite} className="sp-tile">
          <DiscordMark size={18} className="sp-tile-icon" />
          <span className="sp-tile-title">{t('community_title')}</span>
          <span className="sp-tile-line">{t('community_line')}</span>
        </DiscordLink>

        {ask ? (
          <details className="sp-tile sp-tile-ask" open={Boolean(initialProduct)}>
            <summary id="sp-ask-tile">
              <Sparkles size={18} className="sp-tile-icon" aria-hidden="true" />
              <span className="sp-tile-title">
                {t('tile_ask_title')} <span className="sp-badge-beta">Beta</span>
              </span>
            </summary>
            <div className="sp-tile-ask-panel">
              <AskChatFPV product={initialProduct ?? undefined} onEscalate={escalateToTicket} />
            </div>
          </details>
        ) : null}
      </div>

      <section className="sp-card sp-faq" aria-labelledby="sp-faq-title">
        <h2 id="sp-faq-title" className="sp-card-title">
          {t('faq_title')}
        </h2>
        <p className="sp-faq-lede">
          {t(faqLedeKey(selfService))} {selfService ? <Link to="/account">{t('faq_account_link')}</Link> : null}
        </p>
        <div className="sp-faq-list">
          {faqEntries(t, selfService).map((i) => (
            <details key={i} className="sp-faq-item">
              <summary>{t(`faq_${i}_q`)}</summary>
              <p>{t(`faq_${i}_a`)}</p>
            </details>
          ))}
        </div>
      </section>

      <div className="sp-quicklinks">
        <p className="sp-quickline">
          <span className="sp-quickline-label">{t('topics_title')}:</span>{' '}
          {HELP_LINKS.filter((l) => l.key !== 'topic_invoices' || invoices).map((l, i) => (
            <span key={l.key}>
              {i > 0 ? ', ' : ''}
              <Link prefetch="intent" to={legalHref(l.to, 'en')}>
                {t(l.key)}
              </Link>
            </span>
          ))}
        </p>
        <p className="sp-quickline">
          <span className="sp-quickline-label">{t('sales_title')}:</span>{' '}
          <Link to="/wholesale">{t('sales_trade_link')}</Link>, <a href={`mailto:${salesEmail}`}>{salesEmail}</a>
        </p>
      </div>
    </div>
  );
}
