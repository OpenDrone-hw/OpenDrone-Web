import type {ReactNode} from 'react';
import type {Route} from './+types/open-source';
import {Link} from 'react-router';
import {buildSeoMeta, SITE_ORIGIN} from '~/lib/seo';
import {EditorialShell} from '~/components/EditorialShell';
import {TeamStrip} from '~/components/TeamStrip';
import {Txt} from '~/components/Txt';
import {copy, copyText} from '~/lib/copy';
import {
  BranchArt,
  ClassArt,
  CopiesArt,
  DrawnFlow,
  DrawnPair,
  DrawnPanels,
  DrawnParts,
  EditArt,
  ForkArt,
  OpenBoxArt,
  PassOnArt,
  RecordArt,
  SheetArt,
  ShipArt,
  TestArt,
} from '~/components/Drawn';

/**
 * Every word on this page comes from `content/copy/open-source.json`, edited in
 * the studio. What stays in this file is structure: which sections exist, in
 * what order, and which drawing each one carries.
 *
 * That split is the whole point. Copy changes are a JSON edit with no code
 * review; layout changes are a code change with one.
 */
export const meta: Route.MetaFunction = () =>
  buildSeoMeta({
    title: copyText('open-source.meta_title') ?? 'Open Source',
    description: copyText('open-source.meta_description') ?? '',
    canonical: `${SITE_ORIGIN}/open-source`,
  });

export async function loader(_args: Route.LoaderArgs) {
  return {};
}

const say = (key: string) => copyText(`open-source.${key}`) ?? '';
const parts = copy('open-source.s3_parts');
const PARTS = Array.isArray(parts) ? parts : [];
const step = (key: string, art: ReactNode) => ({key, art, title: say(`${key}_title`), line: say(`${key}_line`)});

function Section({n, children, after}: {n: number; children?: ReactNode; after?: ReactNode}) {
  return (
    <section className="editorial-section">
      <Txt id={`open-source.s${n}_title`} as="h2" className="section-title" />
      {children}
      {n === 5 ? null : <Txt id={`open-source.s${n}_body`} as="p" />}
      {after}
    </section>
  );
}

export default function OpenSourceRoute() {
  return (
    <EditorialShell slug="open-source" pageClassName="is-wide">
      <header className="editorial-hero">
        <Txt id="open-source.title" as="h1" className="page-title" />
        <Txt id="open-source.lead" as="p" className="editorial-lead" />
      </header>

      <Section n={1}>
        <DrawnPair
          left={step('s1_left', <BranchArt />)}
          right={step('s1_right', <TestArt />)}
          over={say('s1_over')}
          back={say('s1_return')}
        />
      </Section>
      <Section n={2} after={<TeamStrip />} />
      <Section n={3}>
        <DrawnParts art={<OpenBoxArt />} parts={PARTS} />
      </Section>
      <Section n={4}>
        <DrawnFlow
          steps={[
            step('s4_step1', <SheetArt />),
            step('s4_step2', <EditArt />),
            step('s4_step3', <PassOnArt />),
          ]}
        />
      </Section>
      <Section n={5}>
        <DrawnPanels
          panels={[
            step('s5_a', <CopiesArt />),
            step('s5_b', <ForkArt />),
            step('s5_c', <ClassArt />),
          ]}
        />
      </Section>
      <Section n={6}>
        <DrawnFlow
          steps={[
            step('s6_step1', <SheetArt up />),
            step('s6_step2', <RecordArt />),
            step('s6_step3', <ShipArt />),
          ]}
        />
      </Section>

      <section className="editorial-cta">
        <Link prefetch="viewport" to="/roadmap" className="btn-primary">
          <Txt id="open-source.cta_primary" />
        </Link>
        <a
          href="https://github.com/OpenDrone-hw"
          target="_blank"
          rel="noopener noreferrer"
          className="btn-secondary"
        >
          <Txt id="open-source.cta_secondary" />
        </a>
      </section>
    </EditorialShell>
  );
}
