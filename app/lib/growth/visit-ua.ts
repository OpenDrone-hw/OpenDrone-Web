/**
 * The browser, system and kind of device of a User-Agent, under the names
 * Plausible shows, and whether it is a machine. The string itself is never
 * stored. Order matters: every Chromium browser also says Chrome and Safari.
 */
export type Agent = {device: 'Desktop' | 'Mobile' | 'Tablet'; browser: string | null; os: string | null};

/** Crawlers, previews, monitors, scripts and headless browsers: never counted. (Cubot is a phone.) */
const MACHINE =
  /(?<!cu)bots?(?![a-z])|crawl|spider|slurp|scrape|headless|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|preview|facebookexternalhit|meta-external|^whatsapp|embedly|quora link|vkshare|validator|archiver|ia_archive|httrack|phantomjs|selenium|puppeteer|playwright|cypress|electron|curl|wget|libwww|python|java\/|okhttp|go-http|node-fetch|undici|axios|ruby|perl|php\/|guzzle|postman|insomnia|bingpreview|mediapartners|google-inspectiontool|googleother|google-extended|google-read-aloud|adsbot|apis-google|feedfetcher|duckduckgo-favicons|chatgpt-user|claude-user|claude-web|anthropic|perplexity|bytespider|yandex(?!browser|search)|baidu(?!browser|boxapp)|sogou web|semrush|ahrefs|mj12|dataforseo|barkrowler|censys|zgrab|masscan|nmap|nikto/i;

/** In-app browsers that name themselves; Android webviews say `; wv)`. */
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|GSA\/|YouTube|GmailAndroid|com\.google\.|Snapchat|musical_ly|TikTok|BytedanceWebview|Twitter|LinkedInApp|Pinterest|Reddit\/|Discord|Line\/|MicroMessenger|; wv\)/i;

const BROWSERS: Array<[RegExp, string]> = [
  [/SamsungBrowser\//, 'Samsung Browser'],
  [/Edg(?:e|A|iOS)?\//, 'Microsoft Edge'],
  [/OPR\/|Opera|OPiOS\/|OPT\//, 'Opera'],
  [/Vivaldi\//, 'Vivaldi'],
  [/YaBrowser\//, 'Yandex Browser'],
  [/DuckDuckGo\/|Ddg\//, 'DuckDuckGo Privacy Browser'],
  [/UCBrowser\//, 'UC Browser'],
  [/HuaweiBrowser\//, 'Huawei Browser'],
  [/MiuiBrowser\//, 'MIUI Browser'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\/|Chromium\//, 'Chrome'],
  [/Version\/[\d.]+.*Safari\//, 'Safari'],
  // WebKit sends the beacon of a page it leaves for another site without the Version and Safari part.
  [/Macintosh.*AppleWebKit\/[\d.]+ \(KHTML, like Gecko\)$/, 'Safari'],
];

export function isMachine(userAgent: string | null | undefined): boolean {
  return !userAgent?.trim() || MACHINE.test(userAgent);
}

export function parseAgent(userAgent: string): Agent {
  const ua = userAgent.slice(0, 1000);
  const ipad = /iPad/.test(ua);
  const iphone = /iPhone|iPod/.test(ua);
  const android = /Android/.test(ua);
  const os = ipad
    ? 'iPadOS'
    : iphone
      ? 'iOS'
      : android
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /CrOS/.test(ua)
            ? 'Chrome OS'
            : /Macintosh|Mac OS X/.test(ua)
              ? 'Mac'
              : /Linux|X11/.test(ua)
                ? 'GNU/Linux'
                : null;
  // An iPhone app shows pages in a webview that leaves Safari out of its name.
  const webview = IN_APP.test(ua) || ((ipad || iphone) && /AppleWebKit/.test(ua) && !/Safari\//.test(ua));
  return {
    device: ipad || /Tablet|Silk\//.test(ua) || (android && !/Mobile/.test(ua)) ? 'Tablet' : iphone || android || /Mobile/.test(ua) ? 'Mobile' : 'Desktop',
    browser: webview ? 'Mobile App' : (BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? null),
    os,
  };
}
