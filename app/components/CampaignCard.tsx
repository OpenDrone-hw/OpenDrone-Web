import {useRouteLoaderData} from 'react-router';
import type {RootLoader} from '~/root';
import {Link} from '~/components/nav';
import {assetUrl} from '~/lib/asset-url';
import {copyFill} from '~/lib/copy';

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whether /preorder has a batch to show: once nothing is on pre-order it sends its visitors to the products. */
export function useBatchOpen(): boolean {
  const root = useRouteLoaderData<RootLoader>('root');
  return Boolean(root && !root.comingSoon && !root.ordinaryShop);
}

/** The way to /preorder from the home hero and the product pages. Gone once nothing is on pre-order, as that page is. */
export function CampaignCard({className = ''}: {className?: string}) {
  if (!useBatchOpen()) return null;
  return (
    <Link to="/preorder" prefetch="intent" className={`campaign-card${className ? ` ${className}` : ''}`}>
      <img src={assetUrl('/campaign/s-quads-480.webp')} alt="" width={84} height={63} loading="lazy" decoding="async" />
      <span className="campaign-card-text">
        <strong>{capital(copyFill('preorder.card_title', '{batch} is open', {batch: copyFill('preorder.batch_now', '{{preorder_batch}}')}))}</strong>
        <span>{copyFill('preorder.card_line', 'See how it works and where we are')}</span>
      </span>
      <span className="campaign-card-arrow" aria-hidden="true">→</span>
    </Link>
  );
}
