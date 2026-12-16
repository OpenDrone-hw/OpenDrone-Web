import {useEffect, useState} from 'react';
import {useLoaderData} from 'react-router';
import type {Route} from './+types/cookie-settings';
import {visitStatsOn} from '~/lib/growth/visit-shared';
import {buildSeoMeta} from '~/lib/seo';
import {alternateLocaleTags, getLocaleFromRequest, legalLabels, localeFromPathname, seoLocaleTag, type Locale} from '~/lib/i18n';

export const meta: Route.MetaFunction = ({data}) => {
  const locale = data?.locale ?? 'en';
  const labels = legalLabels('cookie-settings', locale);
  return buildSeoMeta({
    title: labels.title,
    description: labels.description,
    locale: seoLocaleTag(locale),
    alternateLocales: alternateLocaleTags(locale),
    robots: 'noindex',
  });
};

export async function loader({request, context}: Route.LoaderArgs) {
  const url = new URL(request.url);
  const locale: Locale =
    localeFromPathname(url.pathname) ?? getLocaleFromRequest(request);
  // The statistics switch shows only while the statistics run.
  return {locale, ...(visitStatsOn(context.env) ? {visitStats: true} : {})};
}

type CookieRow = {name: string; value: string};

function readCookies(): CookieRow[] {
  if (typeof document === 'undefined') return [];
  return document.cookie
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => {
      const eq = c.indexOf('=');
      return {
        name: eq >= 0 ? c.slice(0, eq) : c,
        value: eq >= 0 ? c.slice(eq + 1) : '',
      };
    });
}

type CookieEntry = {name: string; en: string; nl: string; fr: string};

const KNOWN: CookieEntry[] = [
  {
    name: 'cart',
    en: 'Links your cart to your browser session. Strictly necessary.',
    nl: 'Koppelt uw winkelwagen aan uw browsersessie. Strikt noodzakelijk.',
    fr: 'Associe votre panier \u00e0 votre session de navigateur. Strictement n\u00e9cessaire.',
  },
  {
    name: 'cart_sig',
    en: 'Security signature for the cart cookie.',
    nl: 'Beveiligingshandtekening voor de winkelwagen-cookie.',
    fr: 'Signature de s\u00e9curit\u00e9 pour le cookie du panier.',
  },
  {
    name: '_secure_session_id',
    en: 'Session security for Shopify checkout. Strictly necessary.',
    nl: 'Sessiebeveiliging bij Shopify checkout. Strikt noodzakelijk.',
    fr: 'S\u00e9curit\u00e9 de session pour le checkout Shopify. Strictement n\u00e9cessaire.',
  },
  {
    name: 'localization',
    en: 'Remembers selected language/region for the storefront.',
    nl: 'Onthoudt de gekozen taal/regio voor de storefront.',
    fr: 'M\u00e9morise la langue/r\u00e9gion s\u00e9lectionn\u00e9e pour la boutique.',
  },
  {
    name: 'opendrone_lang',
    en: 'Remembers your NL/FR/EN preference for regulatory pages.',
    nl: 'Onthoudt uw NL/FR/EN-voorkeur voor juridische pagina\u2019s.',
    fr: 'M\u00e9morise votre pr\u00e9f\u00e9rence linguistique pour les pages l\u00e9gales.',
  },
  {
    name: 'od_ship_country',
    en: 'Remembers the delivery country you picked, so prices, shipping and availability are shown for it. Set only when you pick a country; 1 year. Strictly necessary.',
    nl: 'Onthoudt het leverland dat u koos, zodat prijzen, verzending en beschikbaarheid ervoor worden getoond. Enkel geplaatst wanneer u een land kiest; 1 jaar. Strikt noodzakelijk.',
    fr: 'M\u00e9morise le pays de livraison que vous avez choisi, afin d\u2019afficher les prix, l\u2019exp\u00e9dition et la disponibilit\u00e9 pour ce pays. Plac\u00e9 uniquement lorsque vous choisissez un pays ; 1 an. Strictement n\u00e9cessaire.',
  },
  {
    name: 'od_support',
    en: 'Remembers which support tickets this browser may open. Set only when you open or find a ticket.',
    nl: 'Onthoudt welke supporttickets deze browser mag openen. Enkel geplaatst wanneer u een ticket opent of terugvindt.',
    fr: 'Retient les tickets de support que ce navigateur peut ouvrir. Plac\u00e9 uniquement lorsque vous ouvrez ou retrouvez un ticket.',
  },
  {
    name: '__Host-od_sid',
    en: 'Keeps you signed in to your OpenDrone account (also used for chatfpv.com sign-in). Set only when you sign in; 30 days. Strictly necessary.',
    nl: 'Houdt u aangemeld bij uw OpenDrone-account (ook gebruikt voor aanmelding op chatfpv.com). Enkel geplaatst wanneer u zich aanmeldt; 30 dagen. Strikt noodzakelijk.',
    fr: 'Vous garde connect\u00e9 \u00e0 votre compte OpenDrone (aussi utilis\u00e9 pour la connexion \u00e0 chatfpv.com). Plac\u00e9 uniquement lorsque vous vous connectez ; 30 jours. Strictement n\u00e9cessaire.',
  },
  {
    name: '__Host-od_oauth',
    en: 'Protects a sign-in in progress against forgery. Set when you click Sign in; 10 minutes. Strictly necessary.',
    nl: 'Beschermt een lopende aanmelding tegen vervalsing. Geplaatst wanneer u op Aanmelden klikt; 10 minuten. Strikt noodzakelijk.',
    fr: 'Prot\u00e8ge une connexion en cours contre la falsification. Plac\u00e9 lorsque vous cliquez sur Se connecter ; 10 minutes. Strictement n\u00e9cessaire.',
  },
  {
    name: '__Host-od_logout',
    en: 'Finishes a sign-out started on chatfpv.com. Set only during that sign-out; 5 minutes. Strictly necessary.',
    nl: 'Rondt een afmelding af die op chatfpv.com begon. Enkel geplaatst tijdens die afmelding; 5 minuten. Strikt noodzakelijk.',
    fr: 'Termine une d\u00e9connexion commenc\u00e9e sur chatfpv.com. Plac\u00e9 uniquement pendant cette d\u00e9connexion ; 5 minutes. Strictement n\u00e9cessaire.',
  },
];

const STRINGS = {
  en: {
    eyebrow: 'Legal',
    intro: [
      'The OpenDrone webshop uses ',
      {strong: 'no marketing cookies'},
      ' and does not ask for consent; only strictly-necessary cookies are set for cart and checkout. Analytics runs via Plausible, which is cookieless. See also the ',
      {link: ['cookie policy', '/cookies']},
      '.',
    ],
    statsHeading: 'Visit statistics',
    statsBody:
      'This shop counts its own visits: the pages you open, how long and how far you read, the buttons you use and the site that sent you here, for one visit at a time. No cookie, no IP address and no profile across days is kept. If you place an order, we link the visit in which you added a product to your cart and the visit in which you checked out to that order. You can switch this off for this browser; Plausible then stops counting it too.',
    statsLabel: 'Count my visits in this browser',
    statsFailed: 'Your browser did not let us save this choice. It counts until you close or reload this page.',
    strictHeading: 'Strictly necessary cookies',
    currentHeading: 'Cookies currently in your browser',
    colName: 'Name',
    colPurpose: 'Purpose',
    colValue: 'Value (truncated)',
    none: 'No cookies visible for this domain from the client.',
    clearButton: 'Clear all session cookies',
    disclaimer:
      'HttpOnly cookies cannot be cleared from the client. Use your browser privacy settings for a full reset.',
  },
  nl: {
    eyebrow: 'Juridisch',
    intro: [
      'De OpenDrone-webshop gebruikt ',
      {strong: 'geen marketingcookies'},
      ' en vraagt geen toestemming; alleen strikt noodzakelijke cookies worden geplaatst voor winkelwagen en checkout. Analytics loopt via Plausible, dat cookieless is. Zie ook het ',
      {link: ['cookiebeleid', '/cookies']},
      '.',
    ],
    statsHeading: 'Bezoekstatistieken',
    statsBody:
      'Deze winkel telt de eigen bezoeken: de pagina’s die u opent, hoe lang en hoe ver u leest, de knoppen die u gebruikt en de site waar u vandaan komt, per bezoek. Er wordt geen cookie, geen IP-adres en geen profiel over meerdere dagen bewaard. Plaatst u een bestelling, dan koppelen wij het bezoek waarin u een product in uw winkelmandje legde en het bezoek waarin u afrekende aan die bestelling. U kunt dit voor deze browser uitschakelen; Plausible telt ze dan ook niet meer.',
    statsLabel: 'Mijn bezoeken in deze browser meetellen',
    statsFailed: 'Uw browser liet niet toe deze keuze te bewaren. Ze geldt tot u deze pagina sluit of herlaadt.',
    strictHeading: 'Strikt noodzakelijke cookies',
    currentHeading: 'Cookies die momenteel in uw browser staan',
    colName: 'Naam',
    colPurpose: 'Doel',
    colValue: 'Waarde (afgekapt)',
    none: 'Geen cookies zichtbaar voor dit domein vanaf de client.',
    clearButton: 'Alle sessiecookies wissen',
    disclaimer:
      'HttpOnly-cookies kunnen niet vanuit de client gewist worden. Gebruik uw browser-privacy-instellingen voor een volledige reset.',
  },
  fr: {
    eyebrow: 'Mentions légales',
    intro: [
      'La boutique OpenDrone n’utilise ',
      {strong: 'aucun cookie marketing'},
      ' et ne demande pas de consentement ; seuls des cookies strictement nécessaires sont utilisés pour le panier et le checkout. Les statistiques passent par Plausible, sans cookies. Voir aussi la ',
      {link: ['politique en matière de cookies', '/cookies']},
      '.',
    ],
    statsHeading: 'Statistiques de visite',
    statsBody:
      'Cette boutique compte ses propres visites : les pages ouvertes, la durée et la profondeur de lecture, les boutons utilisés et le site d’où vous venez, une visite à la fois. Aucun cookie, aucune adresse IP et aucun profil sur plusieurs jours n’est conservé. Si vous passez commande, nous relions à cette commande la visite où vous avez ajouté un produit au panier et celle où vous êtes passé en caisse. Vous pouvez désactiver ce comptage pour ce navigateur ; Plausible cesse alors aussi de le compter.',
    statsLabel: 'Compter mes visites dans ce navigateur',
    statsFailed: 'Votre navigateur n’a pas permis d’enregistrer ce choix. Il vaut jusqu’à ce que vous fermiez ou rechargiez cette page.',
    strictHeading: 'Cookies strictement nécessaires',
    currentHeading: 'Cookies actuellement dans votre navigateur',
    colName: 'Nom',
    colPurpose: 'Usage',
    colValue: 'Valeur (tronquée)',
    none: 'Aucun cookie visible pour ce domaine depuis le client.',
    clearButton: 'Effacer tous les cookies de session',
    disclaimer:
      'Les cookies HttpOnly ne peuvent pas être effacés depuis le client. Utilisez les réglages de confidentialité de votre navigateur pour une réinitialisation complète.',
  },
} as const;

function renderIntro(parts: readonly (string | {strong: string} | {link: readonly [string, string]})[]) {
  return parts.map((p, i) => {
    if (typeof p === 'string') return p;
    if ('strong' in p) return <strong key={i}>{p.strong}</strong>;
    if ('link' in p)
      return (
        <a key={i} href={p.link[1]}>
          {p.link[0]}
        </a>
      );
    return null;
  });
}

/** Our own statistics (app/lib/growth/visits.ts) and the key Plausible's script documents for the same choice. */
const OPT_OUT: ReadonlyArray<[key: string, off: string]> = [
  ['od-no-stats', '1'],
  ['plausible_ignore', 'true'],
];

function visitsCounted(): boolean {
  try {
    return window.localStorage.getItem('od-no-stats') !== '1';
  } catch {
    return true;
  }
}

/** Keep the choice, for our statistics and Plausible's, and tell the running statistics (app/lib/growth/visits.ts). False when the browser kept nothing. */
function countVisits(on: boolean): boolean {
  try {
    for (const [key, off] of OPT_OUT) {
      if (on) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, off);
    }
  } catch {
    // Reported below.
  }
  window.dispatchEvent(new CustomEvent('od:visit-stats', {detail: {counted: on}}));
  return visitsCounted() === on;
}

/** The right to object: switches the shop's own visit statistics off for this browser. */
function StatisticsSwitch({locale}: {locale: Locale}) {
  const t = STRINGS[locale];
  // Unknown until the browser is read; the box then shows the stored choice.
  const [counted, setCounted] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => setCounted(visitsCounted()), []);
  return (
    <>
      <h2>{t.statsHeading}</h2>
      <p>{t.statsBody}</p>
      <p>
        <label>
          <input
            type="checkbox"
            checked={counted ?? true}
            disabled={counted === null}
            onChange={(event) => {
              const on = event.currentTarget.checked;
              setCounted(on);
              setFailed(!countVisits(on));
            }}
          />{' '}
          {t.statsLabel}
        </label>
      </p>
      {failed ? <p role="alert">{t.statsFailed}</p> : null}
    </>
  );
}

export default function CookieSettingsRoute() {
  const {locale, visitStats} = useLoaderData<typeof loader>() as {locale: Locale; visitStats?: boolean};
  const labels = legalLabels('cookie-settings', locale);
  const t = STRINGS[locale];
  const [cookies, setCookies] = useState<CookieRow[]>([]);

  useEffect(() => {
    setCookies(readCookies());
  }, []);

  function clearAll() {
    if (typeof document === 'undefined') return;
    for (const c of cookies) {
      document.cookie = `${c.name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
    try {
      // Clearing everything must not switch refused statistics back on.
      const refused = !visitsCounted();
      window.localStorage.clear();
      if (refused) for (const [key, off] of OPT_OUT) window.localStorage.setItem(key, off);
      window.sessionStorage.clear();
    } catch {
      // ignore
    }
    setCookies(readCookies());
  }

  return (
    <div className="cookie-settings page-shell">
      <header className="page-header">
        <p className="page-eyebrow">{t.eyebrow}</p>
        <h1 className="page-title">{labels.title}</h1>
        <p className="page-description">{renderIntro(t.intro)}</p>
      </header>

      <div className="rich-content">
        <h2>{t.strictHeading}</h2>
        <table className="cookie-settings-table">
          <thead>
            <tr>
              <th>{t.colName}</th>
              <th>{t.colPurpose}</th>
            </tr>
          </thead>
          <tbody>
            {KNOWN.map((k) => (
              <tr key={k.name}>
                <td>
                  <code>{k.name}</code>
                </td>
                <td>{k[locale]}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {visitStats ? <StatisticsSwitch locale={locale} /> : null}

        <h2>{t.currentHeading}</h2>
        {cookies.length === 0 ? (
          <p>{t.none}</p>
        ) : (
          <table className="cookie-settings-table">
            <thead>
              <tr>
                <th>{t.colName}</th>
                <th>{t.colValue}</th>
              </tr>
            </thead>
            <tbody>
              {cookies.map((c) => (
                <tr key={c.name}>
                  <td>
                    <code>{c.name}</code>
                  </td>
                  <td>
                    <code>{c.value.slice(0, 48)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <p>
          <button
            type="button"
            onClick={clearAll}
            className="account-button"
          >
            {t.clearButton}
          </button>
        </p>
        <p style={{color: 'var(--color-text-muted)', fontSize: '0.75rem'}}>
          {t.disclaimer}
        </p>
      </div>
    </div>
  );
}
