import {ArrowUpRight} from 'lucide-react';
import {useMatch} from 'react-router';
import {InfoHint} from '~/components/InfoHint';
import {Link} from '~/components/nav';
import {Txt} from '~/components/Txt';
import {copyText} from '~/lib/copy';
import type {HeroBuild} from '~/lib/hero-build';
import {heroCaption} from '~/lib/product-content';

export function HeroBuildHelp({build, canInspect}: {build: HeroBuild; canInspect: boolean}) {
  const guide = useMatch('/') && !canInspect;
  const label = guide
    ? copyText('home.build_explain') ?? 'Parts guide'
    : copyText('home.build_help_label') ?? 'About this build';
  return (
    <InfoHint label={label} iconOnly={!guide}>
      {guide ? (
        <div className="hero-part-guide">
          {build.parts.map((part) => (
            <Link key={part.sku} to={part.url} prefetch="intent">
              <strong>{part.title} <ArrowUpRight size={14} aria-hidden="true" /></strong>
              {heroCaption(part.handle) ?? copyText(`home.build_explain_${part.role}`)}
            </Link>
          ))}
        </div>
      ) : null}
      <Txt id="home.build_help" />
    </InfoHint>
  );
}
