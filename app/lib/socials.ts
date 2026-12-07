import {DISCORD_INVITE_URL} from './company.ts';

/**
 * Where OpenDrone is online, in the order the page shows them. Adding one is a
 * line here plus its mark in components/Socials.tsx (a new `icon`).
 */
export type Social = {
  id: string;
  label: string;
  /** What the visitor finds there, one short line. */
  line: string;
  url: string;
  icon: 'discord' | 'youtube' | 'github';
};

export const SOCIALS: Social[] = [
  {id: 'discord', label: 'Discord', line: 'Fly, build and ask', url: DISCORD_INVITE_URL, icon: 'discord'},
  {id: 'youtube', label: 'YouTube', line: 'How it works, how we built it', url: 'https://www.youtube.com/@opendrone', icon: 'youtube'},
  {id: 'github', label: 'GitHub', line: 'Every design file', url: 'https://github.com/OpenDrone-hw', icon: 'github'},
];
