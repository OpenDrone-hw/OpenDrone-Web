import {useRouteLoaderData} from 'react-router';
import type {RootLoader} from '~/root';
import {formatPrice} from '~/lib/catalog';
import type {Locale} from '~/lib/i18n';
import {stepPrice, type PriceStep} from '~/lib/price-steps';

const COPY: Record<Locale, {title: string; pieces: string; each: string; off: string}> = {
  en: {title: 'Quantity prices, all versions together', pieces: 'Pieces', each: 'Each', off: 'Off'},
  nl: {title: 'Staffelprijzen, alle versies samen', pieces: 'Stuks', each: 'Per stuk', off: 'Korting'},
  fr: {title: 'Prix par quantité, toutes versions confondues', pieces: 'Pièces', each: 'À l’unité', off: 'Remise'},
};

/** The price per piece at each quantity step Shopify applies to this version (app/lib/price-steps.ts). */
export function PriceSteps({
  steps,
  sku,
  price,
}: {
  steps: PriceStep[];
  sku: string | null | undefined;
  price: {amount: string; currencyCode: string};
}) {
  const locale = useRouteLoaderData<RootLoader>('root')?.geo?.locale ?? 'en';
  const shown = steps.filter((step) => !step.skus || (sku && step.skus.includes(sku)));
  if (!shown.length) return null;
  const words = COPY[locale];
  return (
    <table className="price-steps" lang={locale}>
      <caption>{words.title}</caption>
      <thead>
        <tr>
          <th scope="row">{words.pieces}</th>
          {shown.map((step) => <th key={step.from} scope="col">{step.from}+</th>)}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">{words.each}</th>
          {shown.map((step) => <td key={step.from}>{formatPrice(stepPrice(Number(price.amount), step.off), price.currencyCode)}</td>)}
        </tr>
        <tr className="price-steps-off">
          <th scope="row">{words.off}</th>
          {shown.map((step) => <td key={step.from}>{step.off}%</td>)}
        </tr>
      </tbody>
    </table>
  );
}
