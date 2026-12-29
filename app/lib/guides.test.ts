import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {test} from 'node:test';
import {
  BOARD_NAMES,
  buildHowToJsonLd,
  ESC_FIRMWARE,
  FC_VERSION,
  GUIDES,
  guidePaths,
  jsonLd,
  LITE_TARGET,
  MINI_TARGET,
  oldGuideTarget,
  OPENESC_GUIDE,
  OPENFC_GUIDE,
  plainText,
} from './guides.ts';
import type {Guide} from './guides.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** Every string a guide renders, for content-wide checks. */
const strings = (g: Guide): string[] => [
  g.title,
  g.sub,
  g.description,
  ...g.lead,
  ...g.need,
  g.safety,
  ...g.steps.flatMap((s) => [s.title, ...s.text, s.see ?? '', s.code ?? '', s.noDrive ?? '']),
  ...g.trouble.flatMap((t) => [t.problem, ...t.fix, t.code ?? '']),
];
const text = (g: Guide) => plainText(strings(g).join('\n'));
const fix = (g: Guide, problem: RegExp) => {
  const item = g.trouble.find((t) => problem.test(plainText(t.problem)));
  assert.ok(item, String(problem));
  return plainText(item.fix.join(' '));
};

test('one page per job: the index, Betaflight and the ESC settings', () => {
  assert.deepEqual(guidePaths(), ['/guides', '/guides/flash', '/guides/openesc']);
});

test('every guide has steps, a safety line, a list of what goes wrong and a way to a person', () => {
  for (const g of GUIDES) {
    assert.ok(g.steps.length >= 5 && g.steps.length <= 6, g.path);
    assert.match(g.safety, /props off/i, g.path);
    assert.match(g.safety, /battery/i, g.path);
    assert.ok(g.trouble.length >= 8, g.path);
    assert.match(g.trouble.at(-1)!.fix.join(' '), /\]\(\/support\)/, g.path);
    assert.ok(g.need.length > 0, g.path);
    assert.equal(new Set(g.trouble.map((t) => t.problem)).size, g.trouble.length, g.path);
  }
});

test('meta descriptions fit a search snippet', () => {
  for (const g of GUIDES) assert.ok(g.description.length >= 70 && g.description.length <= 160, `${g.path}: ${g.description.length}`);
});

test('internal links point at real routes', () => {
  const known = new Set([...guidePaths(), '/support']);
  for (const g of GUIDES) {
    for (const s of strings(g)) {
      for (const m of s.matchAll(/\]\((\/[^)\s#]*)/g)) assert.ok(known.has(m[1]), `unknown internal link ${m[1]} in: ${s.slice(0, 60)}`);
    }
  }
});

test('an old guide URL lands on the step that has its content now', () => {
  const anchors = (g: Guide) => new Set(['', 'trouble', ...g.steps.map((_, i) => `step-${i + 1}`)]);
  for (const [family, g] of [['flash-openfc', OPENFC_GUIDE], ['flash-openesc', OPENESC_GUIDE]] as const) {
    assert.equal(oldGuideTarget(family), g.path);
    for (const step of [family === 'flash-openfc' ? 'boot-mode' : 'connect', 'flash', 'verify', 'recovery']) {
      const [path, hash = ''] = (oldGuideTarget(family, step) ?? '').split('#');
      assert.equal(path, g.path, step);
      assert.ok(anchors(g).has(hash), `${family}/${step} #${hash}`);
    }
    assert.equal(oldGuideTarget(family, 'nope'), null);
  }
  assert.match(OPENFC_GUIDE.steps[1].title, /boot mode/);
  assert.match(OPENFC_GUIDE.steps[4].title, /Check/);
  assert.match(OPENESC_GUIDE.steps[4].title, /Change/);
  assert.match(OPENESC_GUIDE.steps[5].title, /test the motors/);
  for (const bad of ['nope', 'constructor', '__proto__']) assert.equal(oldGuideTarget(bad), null, bad);
  assert.equal(oldGuideTarget('flash-openfc', 'toString'), null);
  for (const f of ['guides.$family._index.tsx', 'guides.$family.$step.tsx']) assert.match(read(`../routes/${f}`), /redirect\(target, 301\)/, f);
});

test('OpenFC: the whole update is on the page, for both sizes', () => {
  const t = text(OPENFC_GUIDE);
  for (const s of ['diff all', 'bl rom', 'RP2350', 'BOOT', '.uf2', 'board_name', 'manufacturer_id', 'save', 'version', 'Board-ID: RP2350', '20 mm or 30.5 mm']) assert.ok(t.includes(s), s);
  assert.match(t, new RegExp(FC_VERSION.replaceAll('.', '\\.')));
  assert.match(OPENFC_GUIDE.lead.join(' '), /wipes your settings/);
  assert.match(OPENFC_GUIDE.steps[0].title, /Back up/, 'the backup comes before the update');
  assert.match(OPENFC_GUIDE.steps[2].text.join(' '), /Leave the cable and the battery in until the drive disappears/);
  assert.match(OPENFC_GUIDE.steps[3].text.join(' '), /`board_name` or `manufacturer_id`/);
  assert.match(OPENFC_GUIDE.steps[4].text.join(' '), /receiver and your motor direction/);
  assert.match(fix(OPENFC_GUIDE, /cable came out/), /isn't broken.*ROM.*hold BOOT/);
  assert.doesNotMatch(t, /not published yet|comes later|switched off|one button|\bbeta\b|alpha|bench|pending|Betaflight app/i);
});

test('OpenFC: the table tells the published builds from other builds for the same size', () => {
  assert.equal(LITE_TARGET, 'OPENFC_LITE');
  assert.equal(MINI_TARGET, 'OPENFC_LITE_MINI_RP2350A');
  assert.deepEqual(
    BOARD_NAMES.map((b) => [b.size, b.from, b.name, b.maker]),
    [
      ['30x30', 'Our file', 'OPENFC_LITE', 'ODRO'],
      ['30x30', 'Older backups', 'OPENFC_LITE_RP2350B', 'OPDR'],
      ['20x20', 'Our file', 'OPENFC_LITE_MINI_RP2350A', 'OPDR'],
      ['20x20', "Betaflight's own config", 'OPENFC_LITE_MINI', 'ODRO'],
    ],
  );
  assert.ok(OPENFC_GUIDE.trouble.some((t) => t.names));
});

test('the Linux udev rule matches the RP2350 bootloader USB id', () => {
  assert.match(text(OPENFC_GUIDE), /ATTRS\{idVendor\}=="2e8a", ATTRS\{idProduct\}=="000f"/);
});

test('OpenESC: both sizes run the same AM32 build and the settings need no update', () => {
  const t = text(OPENESC_GUIDE);
  assert.ok(t.includes(ESC_FIRMWARE));
  assert.match(OPENESC_GUIDE.sub, /20x20 and 30x30/);
  assert.match(t, /don't need to update the firmware/);
  assert.doesNotMatch(t, /coming after bench verification|not listed yet|coming soon|no newer build|latest firmware/i);
  const update = fix(OPENESC_GUIDE, /Flash firmware/);
  assert.doesNotMatch(update, /https?:|\.hex\b|\.bin\b/i);
  assert.ok(update.includes(ESC_FIRMWARE));
  assert.match(update, /pick the newest release/);
  assert.match(update, /leave "Ignore current mcu layout" off/);
});

test('OpenESC: no step flashes, and nobody is told to use a file from elsewhere', () => {
  for (const s of OPENESC_GUIDE.steps) assert.doesNotMatch(`${s.title} ${s.text.join(' ')}`, /click the button to flash|Flash All|Select file|use a file from your computer|flash firmware/i);
  assert.match(fix(OPENESC_GUIDE, /did not respond/), /Don't flash files from somewhere else/);
});

/** Every time a line lets USB go in, the last thing said about the battery is that it goes in. */
const batteryFirst = (line: string) => {
  const words = plainText(line);
  return [...words.matchAll(/(?<!un)plug (?:in )?USB|then USB|USB after that/gi)].every((m) => {
    const last = [...words.slice(0, m.index).matchAll(/(un)?plug (?:in )?(?:the battery|both)|battery in\b/gi)].at(-1);
    return Boolean(last) && !last![1];
  });
};

test('USB never goes in before the battery: without one it can break an FC before rev3.4', () => {
  for (const g of GUIDES) {
    assert.match(plainText([g.safety, ...g.steps[0].text].join(' ')), /plug in the battery first, then USB/i, g.path);
    for (const line of [...g.steps.flatMap((s) => [s.text.join(' '), s.noDrive ?? '']), ...g.trouble.map((t) => t.fix.join(' '))]) assert.ok(batteryFirst(line), `${g.path}: ${line}`);
  }
  for (const wrong of ['Plug in USB, open Betaflight.', 'Unplug USB and the battery, wait five seconds and plug USB back in.', 'Hold BOOT, plug in USB, then the battery.', 'Unplug the battery, then plug in USB.', 'Plug in the battery. Unplug the battery, then plug in USB.']) assert.ok(!batteryFirst(wrong), wrong);
  // The chip looks at BOOT when it gets power, and that is the battery now.
  assert.match(OPENFC_GUIDE.steps[1].noDrive!, /Hold the BOOT button, plug in the battery and let go\. Then plug in USB/);
});

test('OpenESC: the battery goes in only when a step says so, and the reader gets out of passthrough', () => {
  const at = (re: RegExp) => OPENESC_GUIDE.steps.findIndex((s) => re.test(`${s.title} ${s.text.join(' ')}`));
  assert.equal(at(/^Props off, plug in the battery/), 0);
  assert.equal(at(/^Plug in USB/), 1);
  assert.match(OPENESC_GUIDE.steps.at(-1)!.text.join(' '), /Disconnect.*unplug the battery/s);
  assert.match(fix(OPENESC_GUIDE, /won't connect anymore/), /still in ESC passthrough.*wait five seconds/);
  assert.match(fix(OPENESC_GUIDE, /don't beep/), /Unplug the battery right away/);
});

test('the photos of the guide pages exist', () => {
  for (const f of ['boot-30x30', 'boot-20x20', 'openfc-30x30', 'openfc-20x20', 'openesc-30x30', 'openesc-20x20']) {
    assert.ok(existsSync(new URL(`../../public/guide-photos/${f}.webp`, import.meta.url)), f);
  }
});

test('plainText strips links, emphasis and code', () => {
  assert.equal(plainText('Open [the page](/flash), type `version`, **then** *save*.'), 'Open the page, type version, then save.');
});

test('HowTo JSON-LD mirrors the visible steps', () => {
  for (const g of GUIDES) {
    const ld = buildHowToJsonLd(g, 'https://opendrone.be');
    assert.equal(ld['@type'], 'HowTo');
    assert.equal(ld.url, `https://opendrone.be${g.path}`);
    assert.equal(ld.step.length, g.steps.length);
    assert.equal(ld.step[0].url, `https://opendrone.be${g.path}#step-1`);
    for (const s of ld.step) assert.doesNotMatch(s.text, /\]\(|`|\*\*/);
  }
});

test('jsonLd cannot close the script element', () => {
  const out = jsonLd({x: '</script><script>alert(1)</script>'});
  assert.doesNotMatch(out, /</);
  assert.deepEqual(JSON.parse(out), {x: '</script><script>alert(1)</script>'});
});
