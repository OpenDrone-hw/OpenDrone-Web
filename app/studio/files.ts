/**
 * Every file of the studio in one place, for all its tabs.
 *
 * A change is written half a second after the last key, so the preview beside
 * it is always the real page. Until it is on disk it also stands in this
 * browser, apart for each tab: a closed tab, a reload or a stopped server
 * loses nothing. What somebody else changed in the same file stays
 * (studio/merge.ts); the same text changed twice waits for a person.
 */
import {createContext, useContext, useSyncExternalStore} from 'react';
import type {Settled} from '../../studio/merge.ts';
import {changesIn, setAt, type Change} from './leaves.ts';

export type Conflict = {path: string; theirs: string; mine: string};
export type StudioFile = {
  /** The text this browser last saw on disk: what `text` was made from. */
  from: string;
  /** The text as it is in the editor now. */
  text: string;
  /** As it is in the shop, and as it is in the pull request. */
  base: string;
  head: string;
  /** Why it is not on disk. */
  problem?: string;
  conflicts?: Conflict[];
  disk?: string;
  /** What a person chose for the conflicts, until it is saved. */
  settled?: Settled;
};
export type FileChange = Change & {file: string; sent: boolean};

type Answer = {status: number; body: {text?: string; error?: string; disk?: string; conflicts?: Conflict[]}};
type StateAnswer = {own: boolean; folder: string; shopAdmin: string | null; files: Record<string, {text: string; base: string; head: string}>};
export type Server = {
  state(): Promise<StateAnswer>;
  save(file: string, from: string, to: string, settled: Settled | undefined, folder: string): Promise<Answer>;
};

export async function call<T>(path: string, body?: unknown): Promise<{status: number; body: T & {error?: string}}> {
  const res = await fetch(`/__studio${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : {'content-type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {status: res.status, body: (await res.json()) as T & {error?: string}};
}

const HTTP: Server = {
  state: async () => {
    const {status, body} = await call<StateAnswer>('/state');
    if (status !== 200) throw new Error(body.error);
    return body;
  },
  save: (file, from, to, settled, folder) => call('/save', {file, from, to, settled, folder}),
};

/** Half-typed JSON waits in the editor: it can be on no page. */
function notJson(name: string, text: string): string | undefined {
  if (!name.endsWith('.json')) return undefined;
  try {
    JSON.parse(text);
    return undefined;
  } catch (error) {
    return `This is not valid JSON: ${(error as Error).message}`;
  }
}

const KEPT = 'opendrone-studio';
type Kept = Record<string, {from: string; text: string}>;
/** The open tabs of the studio: each holds a lock of its own name until it closes. */
type Tabs = {hold(name: string): () => void; open(): Promise<string[]>};
const TABS: Tabs = {
  hold: (name) => {
    let release = () => {};
    const closed = new Promise<void>((done) => (release = done));
    void navigator.locks.request(name, () => closed);
    return release;
  },
  open: async () => ((await navigator.locks.query()).held ?? []).map((lock) => lock.name ?? ''),
};

export class StudioFiles {
  files: Record<string, StudioFile> = {};
  own = false;
  shopAdmin: string | null = null;
  loaded = false;
  offline = false;
  private version = 0;
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private saving = new Set<string>();

  private server: Server;
  private storage: Record<string, string> | null;
  private delay: number;
  private tabs: Tabs;
  /** The folder the server runs in: the same address can be another checkout tomorrow. */
  private folder = '';
  /** What this tab keeps in the browser stands under its own name and that of the folder. */
  private tab = '';
  private release = () => {};

  constructor(server: Server = HTTP, storage: Record<string, string> | null = typeof localStorage === 'undefined' ? null : localStorage, delay = 500, tabs = TABS) {
    this.server = server;
    this.storage = storage;
    this.delay = delay;
    this.tabs = tabs;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  snapshot = () => this.version;

  private changed() {
    this.version++;
    this.keep(this.tab, Object.fromEntries(this.waiting().map((name) => [name, {from: this.files[name]!.from, text: this.files[name]!.text}])));
    for (const listener of this.listeners) listener();
  }

  private keep(tab: string, kept: Kept) {
    if (!this.storage || !tab) return;
    if (Object.keys(kept).length) this.storage[tab] = JSON.stringify(kept);
    else delete this.storage[tab];
  }

  /** Read every file again. Texts that are not on disk yet stay in the editor, and those of a closed tab come back. */
  async load() {
    try {
      const {files, own, shopAdmin, folder} = await this.server.state();
      if (folder !== this.folder) {
        // What was typed for another folder waits in the browser until that one runs again.
        this.release();
        Object.assign(this, {folder, files: {}, tab: `${KEPT} ${folder} ${crypto.randomUUID()}`});
        if (this.storage) this.release = this.tabs.hold(this.tab);
      }
      const open = this.storage ? await this.tabs.open() : [];
      const closed = Object.keys(this.storage ?? {}).filter((key) => key.startsWith(`${KEPT} ${folder} `) && key !== this.tab && !open.includes(key));
      const kept: Kept = {};
      const left = closed.map((tab) => {
        const all = Object.entries(JSON.parse(this.storage![tab]!) as Kept);
        // One text of a file at a time: another one waits in the browser until this one is on disk.
        const now = all.filter(([name]) => !kept[name] && !this.waiting().includes(name));
        Object.assign(kept, Object.fromEntries(now));
        return [tab, Object.fromEntries(all.filter((one) => !now.includes(one)))] as const;
      });
      // Taken away on disk while there is something of it here: a person decides, at the next save.
      const gone = [...Object.keys(kept), ...this.waiting()].filter((name) => !files[name]);
      const missing = gone.map((name) => [name, {text: '', base: this.files[name]?.base ?? '', head: this.files[name]?.head ?? ''}] as const);
      this.files = Object.fromEntries(
        [...Object.entries(files), ...missing].map(([name, {text, base, head}]) => {
          const mine = kept[name] ?? this.files[name];
          const waits = mine && mine.text !== mine.from;
          return [name, waits ? {...mine, base, head} : {from: text, text, base, head}];
        }),
      );
      Object.assign(this, {own, shopAdmin, loaded: true, offline: false});
      this.changed();
      for (const [tab, rest] of left) this.keep(tab, rest);
      for (const name of Object.keys(kept)) this.saveSoon(name, 0);
    } catch {
      this.offline = true;
      this.changed();
    }
  }

  edit(name: string, text: string) {
    const file = this.files[name];
    if (!file || file.text === text) return;
    this.files = {...this.files, [name]: {...file, text, problem: notJson(name, text), conflicts: undefined, settled: undefined}};
    this.changed();
    this.saveSoon(name, this.delay);
  }

  /** Change one value of a JSON file. */
  set(name: string, path: string, value: unknown) {
    const file = this.files[name];
    if (file) this.edit(name, setAt(file.text, path, value));
  }

  /** Both sides changed the same text: go on with mine, or with what is on disk. The other changes of both stay. */
  settle(name: string, mine: boolean) {
    const file = this.files[name];
    if (!file?.conflicts || file.disk === undefined) return;
    if (!mine && !file.disk) {
      // Theirs is that the file is gone.
      this.files = Object.fromEntries(Object.entries(this.files).filter(([other]) => other !== name));
      return this.changed();
    }
    const settled: Settled = {keep: mine ? 'mine' : 'theirs', disk: file.disk};
    this.files = {...this.files, [name]: {...file, settled, problem: undefined, conflicts: undefined, disk: undefined}};
    this.changed();
    this.saveSoon(name, 0);
  }

  private saveSoon(name: string, delay: number) {
    clearTimeout(this.timers.get(name));
    this.timers.set(name, setTimeout(() => void this.save(name), delay));
  }

  private async save(name: string) {
    const file = this.files[name];
    if (!file || file.text === file.from || file.conflicts) return;
    const problem = notJson(name, file.text);
    if (problem) {
      if (problem === file.problem) return;
      this.files = {...this.files, [name]: {...file, problem}};
      return this.changed();
    }
    if (this.saving.has(name)) return this.saveSoon(name, this.delay);
    this.saving.add(name);
    const sent = file.text;
    const {folder} = this;
    try {
      const {status, body} = await this.server.save(name, file.from, sent, file.settled, folder);
      if (folder !== this.folder) return;
      const now = this.files[name]!;
      let next: StudioFile;
      if (status === 200) {
        // Typed on while it was saved: the rest goes with the next one.
        const same = now.text === sent;
        next = {...now, from: same ? body.text! : sent, text: same ? body.text! : now.text, problem: same ? undefined : now.problem, settled: undefined};
      } else next = {...now, problem: body.error, conflicts: body.conflicts, disk: body.disk, settled: undefined};
      this.offline = false;
      this.files = {...this.files, [name]: next};
      this.changed();
      if (status === 200 && next.text !== next.from) this.saveSoon(name, this.delay);
    } catch {
      this.offline = true;
      this.changed();
      this.saveSoon(name, 3000);
    } finally {
      this.saving.delete(name);
    }
  }

  /** What stands only in the editor. */
  waiting(): string[] {
    return Object.keys(this.files).filter((name) => this.files[name]!.text !== this.files[name]!.from);
  }

  /** Whether the pull request has something else than the disk: a new change, or one that was taken back. */
  unsent(): boolean {
    return Object.values(this.files).some((f) => f.head !== f.from);
  }

  /** Files that are as in the shop again, while the pull request still has the change. */
  takenBack(): string[] {
    return Object.keys(this.files).filter((name) => this.files[name]!.base === this.files[name]!.from && this.files[name]!.head !== this.files[name]!.from);
  }

  /** Every change that is not in the shop, old and new, with whether the pull request has it. */
  changes(): FileChange[] {
    return Object.entries(this.files).flatMap(([file, {base, head, from}]) => {
      if (base === from) return [];
      if (!file.endsWith('.json') || !base) return [{file, path: '', from: base, to: from, sent: head === from}];
      const inPr = new Set(changesIn(JSON.parse(base), JSON.parse(head || '{}')).map((c) => JSON.stringify([c.path, c.to])));
      return changesIn(JSON.parse(base), JSON.parse(from)).map((c) => ({...c, file, sent: inPr.has(JSON.stringify([c.path, c.to]))}));
    });
  }

  undo({file, path, from}: FileChange) {
    if (path && file.endsWith('.json')) this.set(file, path, from);
    else this.edit(file, this.files[file]!.base);
  }
}

export type Place = {tab: string; file?: string; path?: string};
export const StudioContext = createContext<{store: StudioFiles; open: (place: Place) => void} | null>(null);

/** The files, drawn again on every change. */
export function useStudio() {
  const studio = useContext(StudioContext);
  if (!studio) throw new Error('outside the studio');
  useSyncExternalStore(studio.store.subscribe, studio.store.snapshot, studio.store.snapshot);
  return studio;
}
