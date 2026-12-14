/**
 * The body of /robots.txt (`app/routes/[robots.txt].tsx`). Bundler-free so
 * `agent-facts.test.ts` can read it.
 */

export function robotsTxtData({url}: {url?: string}) {
  const sitemapUrl = url ? `${url}/sitemap.xml` : undefined;

  return `
# AI assistants: agent guide at /llms.txt (full product facts at
# /llms-full.txt), catalog feed at /products.json
User-agent: *
${generalDisallowRules({sitemapUrl})}

# AI search and assistant crawlers: welcome, under the same rules as
# everyone. Each is named so a blanket bot block upstream cannot be
# mistaken for this site's choice.
${AI_CRAWLERS.map((agent) => `User-agent: ${agent}`).join('\n')}
${generalDisallowRules({sitemapUrl})}

# Google adsbot ignores robots.txt unless specifically named!
User-agent: adsbot-google
Disallow: /account
Disallow: /api/

User-agent: Nutch
Disallow: /

User-agent: AhrefsBot
Crawl-delay: 10
${generalDisallowRules({sitemapUrl})}

User-agent: AhrefsSiteAudit
Crawl-delay: 10
${generalDisallowRules({sitemapUrl})}

User-agent: MJ12bot
Crawl-Delay: 10

User-agent: Pinterest
Crawl-delay: 1
`.trim();
}

/**
 * The robots.txt tokens of the AI crawlers this site allows: search and
 * answer engines (OpenAI, Anthropic, Perplexity, Apple, Google, Meta,
 * Amazon, DuckDuckGo, Mistral) and Common Crawl, the corpus most models read.
 */
const AI_CRAWLERS = [
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
  'Google-Extended',
  'Applebot-Extended',
  'meta-externalagent',
  'Amazonbot',
  'DuckAssistBot',
  'MistralAI-User',
  'CCBot',
] as const;

/**
 * Disallow rules for the routes that carry no indexable content: the
 * account redirects into the shop portal, the JSON APIs, and the support
 * desk (per-visitor ticket state). The cart, collections, Shopify blog
 * and policy rules are gone with those routes.
 */
function generalDisallowRules({sitemapUrl}: {sitemapUrl?: string}) {
  return `Disallow: /account
Disallow: /api/
Disallow: /support
Disallow: /support/
Disallow: /hero-preview
${sitemapUrl ? `Sitemap: ${sitemapUrl}` : ''}`;
}
