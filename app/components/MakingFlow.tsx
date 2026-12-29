import {Link} from 'react-router';
import {DesignArt, DrawnFlow, MakeArt, PlaceArt, ShipArt, TestArt} from '~/components/Drawn';
import {copyText} from '~/lib/copy';

const say = (key: string, fallback: string) => copyText(`preorder.${key}`) ?? fallback;

/** From design to your door and back: the loop on /preorder and /production. */
export function MakingFlow() {
  const steps = [
    {key: 'design', art: <DesignArt />, title: say('step_design_title', 'We design it'), line: say('step_design_line', 'The files are on GitHub.')},
    {key: 'place', art: <PlaceArt />, title: say('step_place_title', 'You pre-order'), line: say('step_place_line', 'Your place in the next batch.')},
    {key: 'make', art: <MakeArt />, title: say('step_make_title', 'We make the batch'), line: say('step_make_line', 'All at once, in China.')},
    {key: 'test', art: <TestArt />, title: say('step_test_title', 'We test it'), line: say('step_test_line', 'Tested and inspected before it ships.')},
    {key: 'ship', art: <ShipArt />, title: say('step_ship_title', 'It ships'), line: say('step_ship_line', 'With a guide in the box.')},
  ];

  return (
    <DrawnFlow
      steps={steps}
      back={
        <span>
          <span className="drawn-revs">
            <span className="drawn-rev">rev3.3</span>
            <span aria-hidden="true">→</span>
            <span className="drawn-rev is-now">rev3.4</span>
          </span>
          {say('back_line', 'What we learn goes into the next batch')}
          <Link to="/changes" prefetch="intent" className="text-link">{say('back_link', 'See what changed')}</Link>
        </span>
      }
    />
  );
}
