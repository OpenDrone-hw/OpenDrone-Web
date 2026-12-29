import {AluminiumArt, CarbonArt, DrawnStairs, MotorArt, PlaceHeadArt, TestArt} from '~/components/Drawn';
import {copyText} from '~/lib/copy';

const say = (key: string, fallback: string) => copyText(`preorder.${key}`) ?? fallback;

const why = (key: string) => copyText(`production.stair_${key}_line`) ?? undefined;

/** What we do ourselves now, and what we want to do next, cheapest first (/preorder and /production). */
export function CapabilityStairs({lines = false}: {lines?: boolean}) {
  return (
    <DrawnStairs
      stairs={[
        {key: 'now', line: lines ? why('now') : undefined, art: <TestArt />, tag: say('stair_now_tag', 'Now'), title: say('stair_now', 'Design, test, ship'), state: 'now'},
        {key: 'pcba', line: lines ? why('pcba') : undefined, art: <PlaceHeadArt />, tag: say('stair_next_tag', 'Next'), title: say('stair_pcba', 'PCB assembly'), state: 'next'},
        {key: 'carbon', line: lines ? why('carbon') : undefined, art: <CarbonArt />, title: say('stair_carbon', 'Carbon'), state: 'later'},
        {key: 'alu', line: lines ? why('alu') : undefined, art: <AluminiumArt />, title: say('stair_alu', 'Aluminium'), state: 'later'},
        {key: 'motor', line: lines ? why('motor') : undefined, art: <MotorArt />, tag: say('stair_motor_tag', 'One can dream'), title: say('stair_motor', 'Motors'), state: 'later'},
      ]}
    />
  );
}
