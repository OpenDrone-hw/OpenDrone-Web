import {firmwareFacts} from '~/lib/flasher/firmware-manifest';
import {SITE_ORIGIN} from '~/lib/seo';

/**
 * GET /api/firmware.json: the firmware facts of every board (family, the build
 * boards ship with, the file /guides/flash offers, the matching upstream file,
 * advice), generated from the flasher data (app/lib/flasher/firmware-manifest.ts
 * BOARDS and PINNED; for a product in content/firmware.json, its README). Read-only.
 *
 * Cache: 600 s, like /api/status/<repo>.json: a deploy that changes a pin is
 * served here within ten minutes.
 */
export function loader() {
  return new Response(JSON.stringify(firmwareFacts(SITE_ORIGIN), null, 2), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
