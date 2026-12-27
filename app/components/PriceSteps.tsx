import {useRouteLoaderData} from 'react-router';
import type {RootLoader} from '~/root';
import {formatPrice} from '~/lib/catalog';
import type {Locale} from '~/lib/i18n';
import {stepPrice, type PriceStep} from '~/lib/price-steps';

const COPY: Record<Locale, {title: string; pieces: string; each: string; off: string; percent: string}> = {
  en: {title: 'Quantity prices', pieces: 'Pieces', each: 'Each', off: 'Off', percent: '%'},
  nl: {title: 'Staffelprijzen', pieces: 'Stuks', each: 'Per stuk', off: 'Korting', percent: '%'},
  fr: {title: 'Prix par quantité', pieces: 'Pièces', each: 'À l’unité', off: 'Remise', percent: ' %'},
};

/** The price per piece at each quantity step (app/lib/price-steps.ts), with the step the chosen quantity reaches marked. */
export function PriceSteps({
  steps,
  current,
  price,
}: {
  steps: PriceStep[];
  current: PriceStep | null;
  price: {amount: string; currencyCode: string};
}) {
  const locale = useRouteLoaderData<RootLoader>('root')?.geo?.locale ?? 'en';
  if (!steps.length) return null;
  const words = COPY[locale];
  const mark = (step: PriceStep) => (step === current ? 'is-current' : undefined);
  return (
    <table className="price-steps" lang={locale} aria-label={words.title}>
      <thead>
        <tr>
          <th scope="row">{words.pieces}</th>
          {steps.map((step) => (
            <th key={step.from} scope="col" className={mark(step)} aria-current={step === current || undefined}>{step.from}+</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row">{words.each}</th>
          {steps.map((step) => (
            <td key={step.from} className={mark(step)}>{formatPrice(stepPrice(Number(price.amount), step.off), price.currencyCode)}</td>
          ))}
        </tr>
        <tr className="price-steps-off">
          <th scope="row">{words.off}</th>
          {steps.map((step) => <td key={step.from} className={mark(step)}>{step.off}{words.percent}</td>)}
        </tr>
      </tbody>
    </table>
  );
}
