/** The drone sizes of the home page: the slider, the build blocks and the phone home read them here. */
import {copyText} from '~/lib/copy';

/**
 * Phone layout: a narrow window, or a short landscape one (a phone on its
 * side is 844px wide but only 390px tall, too short for the pinned hero).
 */
export const MOBILE_HOME_QUERY =
  '(max-width: 768px), (max-height: 500px) and (orientation: landscape)';

/** In slider order; the first is the default. `key` is the `size` of a build in content/builds.json. */
export const HERO_AIRFRAMES: ReadonlyArray<{key: string; label: string}> = [
  {key: '5', label: 'OpenFrame 5F'},
  {key: '3', label: 'OpenFrame 3F'},
];

export const DEFAULT_HERO_SIZE = HERO_AIRFRAMES[0].key;

/** The size's display label, editable as `home.airframe_<key>_label`. */
export function airframeLabel(key: string): string {
  return copyText(`home.airframe_${key}_label`) ?? HERO_AIRFRAMES.find((a) => a.key === key)?.label ?? key;
}

/** The size a link asks the home build block for (`/?build=3#build`, from a
 *  product page's "See the full 3-inch build"), or null. */
export function buildSizeFromSearch(search: string): string | null {
  const size = new URLSearchParams(search).get('build');
  return HERO_AIRFRAMES.some((a) => a.key === size) ? size : null;
}
