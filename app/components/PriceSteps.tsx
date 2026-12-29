import {Txt} from '~/components/Txt';
import {formatPrice} from '~/lib/catalog';
import {copyText} from '~/lib/copy';
import {stepPrice, type PriceStep} from '~/lib/price-steps';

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
  if (!steps.length) return null;
  const mark = (step: PriceStep) => (step === current ? 'is-current' : undefined);
  return (
    <table className="price-steps" aria-label={copyText('product-chrome.steps_title') ?? 'Quantity prices'}>
      <thead>
        <tr>
          <th scope="row"><Txt id="product-chrome.steps_pieces" fallback="Pieces" /></th>
          {steps.map((step) => (
            <th key={step.from} scope="col" className={mark(step)} aria-current={step === current || undefined}>{step.from}+</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          <th scope="row"><Txt id="product-chrome.steps_each" fallback="Each" /></th>
          {steps.map((step) => (
            <td key={step.from} className={mark(step)}>{formatPrice(stepPrice(Number(price.amount), step.off), price.currencyCode)}</td>
          ))}
        </tr>
        <tr className="price-steps-off">
          <th scope="row"><Txt id="product-chrome.steps_off" fallback="Off" /></th>
          {steps.map((step) => <td key={step.from} className={mark(step)}>{step.off}%</td>)}
        </tr>
      </tbody>
    </table>
  );
}
