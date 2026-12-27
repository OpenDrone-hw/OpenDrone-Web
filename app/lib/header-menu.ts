/**
 * The pages behind the menu button: the panel on desktop and the drawer on
 * phones show the same groups. Structure only, the words are the `chrome.*`
 * copy ids. The product families are not here: the bar shows them, and the
 * drawer lists them above these groups. Legal pages, and pages that hang under
 * one of these (the firmware page under Guides, contributing under GitHub),
 * are in the footer.
 */
import {DISCORD_INVITE_URL} from './company.ts';

export type MenuLink = {to: string; copy: string};

export const HEADER_MENU_GROUPS: ReadonlyArray<{heading: string; links: readonly MenuLink[]}> = [
  {
    heading: 'chrome.menu_help',
    links: [
      {to: '/guides', copy: 'chrome.nav_guides'},
      {to: '/support', copy: 'chrome.nav_support'},
      {to: '/support/find', copy: 'chrome.nav_find_ticket'},
      {to: '/shipping', copy: 'chrome.nav_shipping'},
      {to: '/herroepingsrecht', copy: 'chrome.nav_returns'},
      {to: '/warranty', copy: 'chrome.nav_warranty'},
    ],
  },
  {
    heading: 'chrome.menu_shop',
    links: [
      {to: '/preorder', copy: 'chrome.nav_preorder'},
      {to: '/wholesale', copy: 'chrome.nav_trade'},
      {to: '/markets', copy: 'chrome.nav_markets'},
      {to: '/newsletter', copy: 'chrome.nav_newsletter'},
    ],
  },
  {
    heading: 'chrome.menu_community',
    links: [
      {to: DISCORD_INVITE_URL, copy: 'chrome.nav_discord'},
      {to: 'https://github.com/OpenDrone-hw', copy: 'chrome.nav_github'},
      {to: '/changes', copy: 'chrome.nav_feedback'},
      {to: '/reviews', copy: 'chrome.nav_reviews'},
      {to: '/owners', copy: 'chrome.nav_owners'},
    ],
  },
  {
    heading: 'chrome.menu_about',
    links: [
      {to: '/open-source', copy: 'chrome.nav_open_source_incutec'},
      {to: '/production', copy: 'chrome.nav_production'},
      {to: '/testing', copy: 'chrome.nav_testing'},
      {to: '/roadmap', copy: 'chrome.nav_roadmap'},
      {to: '/timeline', copy: 'chrome.nav_timeline'},
      {to: '/firmware-partners', copy: 'chrome.nav_firmware_partners'},
      {to: '/visit', copy: 'chrome.nav_visit'},
    ],
  },
];

/** The groups as this shop shows them: an ordinary shop (nothing on pre-order) has no Preorders page. */
export function headerMenuGroups(ordinaryShop: boolean): typeof HEADER_MENU_GROUPS {
  if (!ordinaryShop) return HEADER_MENU_GROUPS;
  return HEADER_MENU_GROUPS.map((g) => ({...g, links: g.links.filter((l) => l.to !== '/preorder')}));
}
