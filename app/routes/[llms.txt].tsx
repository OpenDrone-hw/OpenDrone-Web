import type {Route} from './+types/[llms.txt]';
import {agentFeed} from '~/lib/llms-feed';

/** /llms.txt: the agent index (app/lib/llms-feed.ts). */
export function loader(args: Route.LoaderArgs) {
  return agentFeed(args);
}
