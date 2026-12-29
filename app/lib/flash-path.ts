/** Where the firmware page lives, and the old URLs that redirect to it (app/routes.ts). */
export const FLASH_PATH = '/guides/flash';

/** Old URLs that 301 to FLASH_PATH. */
export const LEGACY_FLASH_PATHS = ['/flash', '/en/flash', '/nl/flash', '/fr/flash'] as const;

/** The redirect target for an old URL: FLASH_PATH plus the original query. */
export function flashRedirectTarget(requestUrl: string): string {
  return `${FLASH_PATH}${new URL(requestUrl).search}`;
}
