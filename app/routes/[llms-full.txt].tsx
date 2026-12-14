import type {Route} from './+types/[llms-full.txt]';
import {agentFeed} from '~/lib/llms-feed';

/** /llms-full.txt: the agent index with every product's spec sheet, box
 *  contents and design files (app/lib/llms-feed.ts). */
export function loader(args: Route.LoaderArgs) {
  return agentFeed(args, true);
}
