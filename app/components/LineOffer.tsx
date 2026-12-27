import {useRouteLoaderData} from 'react-router';
import type {RootLoader} from '~/root';
import type {Locale} from '~/lib/i18n';
import type {LineOffer as Offer} from '~/lib/line-offer';

const COPY: Record<Locale, {off: (off: number) => string; next: (more: number, off: number) => string}> = {
  en: {off: (off) => `${off}% off`, next: (more, off) => `${more} more for ${off}% off`},
  nl: {off: (off) => `${off}% korting`, next: (more, off) => `Nog ${more} voor ${off}% korting`},
  fr: {off: (off) => `${off} % de remise`, next: (more, off) => `Encore ${more} pour ${off} % de remise`},
};

/** The discount of one cart line, on the cart page and in the drawer. The next step shows on the cart page only. */
export function LineOffer({off = 0, next = null}: Partial<Offer>) {
  const locale = useRouteLoaderData<RootLoader>('root')?.geo?.locale ?? 'en';
  if (!off && !next) return null;
  const words = COPY[locale];
  return (
    <span className="line-offer" lang={locale}>
      {off ? <span className="line-offer-off">{words.off(off)}</span> : null}
      {next ? <span>{words.next(next.more, next.off)}</span> : null}
    </span>
  );
}
