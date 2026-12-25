import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {
  PRODUCT_CONTENT,
  PRODUCT_CONTENT_FALLBACK,
  hiddenWhileSoldOut,
  isPausedVariant,
  pausedAccessory,
  canonicalOptionValue,
  currentVariantName,
  orderVariantName,
  isInternalSku,
  pausedNotifyHandle,
  variantDisplayName,
  lineDisplayName,
  specSheet,
  terseSpecValue,
  columnSpecs,
  isPlaceholderSpec,
  pageContent,
  ACCESSORY_SPECS,
  shortShipPromise,
  shipMonth,
  PLUG_KINDS,
  PLUG_PIN_KINDS,
  type BoxItem,
  type Plug,
  type PlugRevisions,
  type ChapterPin,
  type DownloadAsset,
  type ProductContent,
  type VariantContent,
} from './product-content.ts';
import {normalise, sizes, termWords} from './catalog-search.ts';

// Run with:
//   node --experimental-strip-types --test app/lib/product-content.test.ts
//
// Pins the JSON loading in `product-content.ts`. The editorial data moved to
// `content/products/*.json` so the studio can edit it, which means a typo in a
// file the compiler no longer reads can now reach a product page. These tests
// are that compiler.

const CONTENT_DIR = new URL('../../content/products/', import.meta.url);

/** Handles with a file on disk, `_fallback` excluded: it is not a product. */
const HANDLES_ON_DISK = readdirSync(CONTENT_DIR)
  .filter((name) => name.endsWith('.json'))
  .map((name) => name.slice(0, -'.json'.length))
  .filter((handle) => handle !== '_fallback');

const DOWNLOAD_KINDS = new Set([
  'schematic',
  'step',
  'bom',
  'gerber',
  'manual',
  'wiring',
  'flash',
  'changelog',
  'sbom',
  'doc',
  'firmware_manifest',
  'other',
]);

function assertSpecRows(
  rows: Array<[string, string | null]>,
  where: string,
  nullable: boolean,
) {
  assert.ok(Array.isArray(rows), `${where}: specs must be an array`);
  for (const [i, row] of rows.entries()) {
    assert.ok(Array.isArray(row), `${where}: specs[${i}] must be a pair`);
    assert.equal(row.length, 2, `${where}: specs[${i}] must have 2 cells`);
    const [label, value] = row;
    assert.equal(typeof label, 'string', `${where}: specs[${i}] label`);
    assert.notEqual(label, '', `${where}: specs[${i}] label is empty`);
    if (nullable && value === null) continue;
    assert.equal(typeof value, 'string', `${where}: specs[${i}] value`);
  }
}

function assertBoxItems(items: BoxItem[], where: string) {
  for (const [i, item] of items.entries()) {
    assert.equal(typeof item.item, 'string', `${where}: inTheBox[${i}].item`);
    assert.notEqual(item.item, '', `${where}: inTheBox[${i}].item is empty`);
    assert.deepEqual(
      Object.keys(item).filter((k) => k !== 'qty' && k !== 'item'),
      [],
      `${where}: inTheBox[${i}] carries only qty and item`,
    );
  }
}

function assertDownloads(downloads: DownloadAsset[], where: string) {
  for (const [i, asset] of downloads.entries()) {
    assert.ok(
      DOWNLOAD_KINDS.has(asset.kind),
      `${where}: downloads[${i}].kind "${asset.kind}" is not a DownloadKind`,
    );
    assert.notEqual(asset.label, '', `${where}: downloads[${i}].label`);
    assert.match(asset.href, /^https?:\/\/|^\//, `${where}: downloads[${i}].href`);
  }
}

function assertPins(pins: ChapterPin[], where: string) {
  for (const [i, pin] of pins.entries()) {
    assert.equal(typeof pin.ref, 'string', `${where}: pins[${i}].ref`);
    assert.equal(typeof pin.part, 'string', `${where}: pins[${i}].part`);
    assert.notEqual(pin.part, '', `${where}: pins[${i}].part is empty`);
    if (pin.box !== undefined) {
      assert.ok(
        pin.box === 'each' || pin.box === 'union',
        `${where}: pins[${i}].box "${pin.box}"`,
      );
    }
    // `chips` is a subdivision of `refs`, and BoardArt matches the union for
    // spotlighting, so a chip ref that is not in `refs` silently never lights.
    for (const chip of pin.chips ?? []) {
      for (const ref of chip.refs) {
        assert.ok(
          pin.refs?.includes(ref),
          `${where}: pins[${i}] chip "${chip.label}" ref ${ref} missing from refs`,
        );
      }
    }
  }
}

function assertPlugs(plugs: Plug[], where: string) {
  assert.ok(Array.isArray(plugs), `${where}: plugs must be an array`);
  for (const [i, plug] of plugs.entries()) {
    const at = `${where}: plugs[${i}]`;
    assert.equal(typeof plug.name, 'string', `${at}.name`);
    assert.notEqual(plug.name, '', `${at}.name is empty`);
    assert.ok(PLUG_KINDS.includes(plug.kind), `${at}.kind "${plug.kind}"`);
    if (plug.kind === 'rail') {
      assert.ok(plug.rails?.length, `${at}: a rail entry needs rails`);
      assert.equal(plug.pins, undefined, `${at}: a rail entry has no pins`);
      for (const [j, rail] of plug.rails.entries()) {
        for (const key of ['voltage', 'mode', 'current'] as const) {
          assert.equal(typeof rail[key], 'string', `${at}.rails[${j}].${key}`);
          assert.notEqual(rail[key], '', `${at}.rails[${j}].${key} is empty`);
        }
      }
      continue;
    }
    assert.ok(plug.pins && plug.pins.length >= 2, `${at}: a plug needs its pins`);
    assert.equal(plug.rails, undefined, `${at}: a plug has no rails`);
    for (const [j, pin] of plug.pins.entries()) {
      assert.equal(typeof pin.label, 'string', `${at}.pins[${j}].label`);
      assert.notEqual(pin.label, '', `${at}.pins[${j}].label is empty`);
      assert.ok(PLUG_PIN_KINDS.includes(pin.kind), `${at}.pins[${j}].kind "${pin.kind}"`);
      if (pin.title !== undefined) assert.equal(typeof pin.title, 'string', `${at}.pins[${j}].title`);
    }
  }
}

function assertPlugRevisions(set: {plugs?: Plug[]; plugRevisions?: PlugRevisions}, where: string) {
  const r = set.plugRevisions;
  if (!r) return;
  const names = (set.plugs ?? []).map((p) => p.name);
  assert.match(r.current, /^rev\d+\.\d+(\.\d+)?$/, `${where}: plugRevisions.current`);
  assert.notEqual(r.printed, '', `${where}: say where the revision is printed`);
  assert.ok(existsSync(`public${r.image}`), `${where}: ${r.image} is missing`);
  assert.ok(r.before.length, `${where}: plugRevisions without an older revision`);
  for (const b of r.before) {
    assert.match(b.revision, /^rev\d+\.\d+(\.\d+)?$/, `${where}: before ${b.revision}`);
    assert.notEqual(b.revision, r.current, `${where}: ${b.revision} is the current one`);
    assertPlugs(b.plugs, `${where} ${b.revision}`);
    for (const p of b.plugs) {
      assert.ok(names.includes(p.name), `${where} ${b.revision}: no "${p.name}" to stand for`);
      assert.notDeepEqual(p, set.plugs?.find((q) => q.name === p.name), `${where} ${b.revision}: "${p.name}" is not different`);
    }
  }
}

function assertVariant(variant: VariantContent, where: string) {
  assert.ok(Array.isArray(variant.highlights), `${where}: highlights`);
  for (const [i, row] of variant.highlights.entries()) {
    assert.equal(row.length, 2, `${where}: highlights[${i}] must be a pair`);
    assert.equal(typeof row[0], 'string', `${where}: highlights[${i}] label`);
    assert.equal(typeof row[1], 'string', `${where}: highlights[${i}] value`);
  }
  if (variant.specs) assertSpecRows(variant.specs, where, true);
  if (variant.inTheBox) assertBoxItems(variant.inTheBox, where);
  if (variant.pins) assertPins(variant.pins, where);
  if (variant.plugs) assertPlugs(variant.plugs, where);
  assertPlugRevisions(variant, where);
}

/** The fields {@link ProductContent} declares without `?`. */
function assertRequiredFields(content: ProductContent, where: string) {
  assert.equal(typeof content.fileNumber, 'string', `${where}: fileNumber`);
  assert.equal(typeof content.family, 'string', `${where}: family`);
  assert.notEqual(content.family, '', `${where}: family is empty`);
  for (const key of ['line1', 'line2Italic', 'line3', 'lead'] as const) {
    assert.equal(typeof content.hero[key], 'string', `${where}: hero.${key}`);
  }
  assert.equal(typeof content.firmware.project, 'string', `${where}: firmware`);
  assert.equal(typeof content.repoUrl, 'string', `${where}: repoUrl`);
  assert.ok(Array.isArray(content.inTheBox), `${where}: inTheBox`);
  assert.ok(Array.isArray(content.downloads), `${where}: downloads`);
  assert.ok(Array.isArray(content.specs), `${where}: specs`);
}

describe('product content loading', () => {
  it('loads every file in content/products', () => {
    assert.ok(HANDLES_ON_DISK.length > 0, 'no product JSON files found');
    assert.deepEqual(
      Object.keys(PRODUCT_CONTENT).sort(),
      [...HANDLES_ON_DISK].sort(),
    );
  });

  it('has no empty or reserved handle', () => {
    for (const handle of Object.keys(PRODUCT_CONTENT)) {
      assert.notEqual(handle, '', 'empty product handle');
      assert.ok(
        !handle.startsWith('_'),
        `"${handle}" is reserved: leading _ marks a non-product file`,
      );
    }
  });

  it('orders entries by fileNumber, not by filename', () => {
    const numbers = Object.values(PRODUCT_CONTENT).map((c) => c.fileNumber);
    assert.deepEqual(numbers, [...numbers].sort());
  });

  it('loads the fallback', () => {
    assertRequiredFields(PRODUCT_CONTENT_FALLBACK, '_fallback');
    assert.equal(PRODUCT_CONTENT_FALLBACK.family, 'Product');
    assert.deepEqual(PRODUCT_CONTENT_FALLBACK.specs, []);
  });
});

describe('product content shape', () => {
  for (const handle of HANDLES_ON_DISK) {
    describe(handle, () => {
      const content = PRODUCT_CONTENT[handle];

      it('has every required field', () => {
        assertRequiredFields(content, handle);
      });

      it('has specs as [label, value] string pairs', () => {
        assertSpecRows(content.specs, handle, false);
      });

      it('has usable inTheBox and downloads entries', () => {
        assertBoxItems(content.inTheBox, handle);
        assertDownloads(content.downloads, handle);
      });

      it('has a complete whatIsThis when present', () => {
        const wit = content.whatIsThis;
        if (!wit) return;
        assert.equal(typeof wit.intro, 'string', `${handle}: whatIsThis.intro`);
        assert.notEqual(wit.intro, '', `${handle}: whatIsThis.intro is empty`);
        assert.equal(typeof wit.fit, 'string', `${handle}: whatIsThis.fit`);
        assert.notEqual(wit.fit, '', `${handle}: whatIsThis.fit is empty`);
        assert.ok(
          Array.isArray(wit.needs) && wit.needs.length > 0,
          `${handle}: whatIsThis.needs must be a non-empty array`,
        );
        for (const [i, line] of wit.needs.entries()) {
          assert.equal(typeof line, 'string', `${handle}: needs[${i}]`);
          assert.notEqual(line, '', `${handle}: needs[${i}] is empty`);
        }
      });

      it('has well-formed plugs and no legacy connector rows', () => {
        if (content.plugs) assertPlugs(content.plugs, handle);
        assertPlugRevisions(content, handle);
        const legacy = (o: object) => ['connectors', 'connectorsNote'].filter((k) => k in o);
        assert.deepEqual(legacy(content), [], `${handle}: connectors were replaced by plugs`);
        for (const [key, variant] of Object.entries(content.variants ?? {})) {
          assert.deepEqual(legacy(variant), [], `${handle}/${key}: connectors were replaced by plugs`);
        }
      });

      it('has a coherent teardown', () => {
        if (!content.teardown) return;
        assertPins(content.teardown.pins, handle);
      });

      it('has a variant ladder wired to an option axis', () => {
        if (!content.variants) return;
        assert.equal(
          typeof content.optionAxis,
          'string',
          `${handle}: variants without an optionAxis never match a catalog option`,
        );
        for (const [key, variant] of Object.entries(content.variants)) {
          assert.notEqual(key, '', `${handle}: empty variant key`);
          assertVariant(variant, `${handle}/${key}`);
        }
      });
    });
  }
});

describe('hiddenWhileSoldOut', () => {
  const card = (handle: string, open: boolean[]) => ({
    handle,
    variants: {nodes: open.map((availableForSale) => ({availableForSale}))},
  });
  it('hides a sold-out part with no editorial file', () => {
    assert.equal(hiddenWhileSoldOut(card('battery-strap', [false])), true);
  });
  it('lists that part once a variant can be bought', () => {
    assert.equal(hiddenWhileSoldOut(card('openframe-spares', [false, true])), false);
  });
  it('keeps an editorial product listed when sold out', () => {
    assert.equal(hiddenWhileSoldOut(card('openmotor', [false, false])), false);
  });
});

describe('frame sizes 3F and 5F', () => {
  it('reads every older name of a frame as 3F or 5F', () => {
    for (const size of ['3', '5']) {
      for (const name of [`${size}" Freestyle`, `${size}"`, size, `${size}in`, `${size}-inch`, `${size} inch`, `${size}f`]) {
        assert.equal(canonicalOptionValue('openframe', name), `${size}F`, name);
      }
      assert.equal(canonicalOptionValue('openframe', `${size}F`), null);
    }
    assert.equal(canonicalOptionValue('openframe', '7F'), null);
  });

  it('names a cart line made with the old value 3F or 5F', () => {
    assert.equal(lineDisplayName('openframe', 'OpenFrame', currentVariantName('openframe', '5" Freestyle')), 'OpenFrame 5F');
    assert.equal(currentVariantName('openframe-spares', 'Arm / 3"'), 'Arm / 3F');
    assert.equal(currentVariantName('openframe-spares', 'Battery pad / 3" and 5"'), 'Battery pad / 3F and 5F');
  });

  it('names an order line by its SKU, and leaves other products as they are', () => {
    assert.equal(orderVariantName('OPENFRAME-3', '3" Freestyle'), '3F');
    assert.equal(orderVariantName('OPENMOTOR-2306', '2306 / 6S'), '2306 / 6S');
    assert.equal(orderVariantName('OPENESC-3030', '30×30'), '30×30');
    assert.equal(orderVariantName(null, '5" Freestyle'), '5" Freestyle');
    // Every spare SKU the shop sells, the older combined battery pad included.
    const spares = Object.keys((JSON.parse(readFileSync(new URL('../../content/preorders.json', import.meta.url), 'utf8')) as {shipsWith: object}).shipsWith).filter((s) => s.startsWith('ACC-FRM-'));
    assert.equal(spares.length, 17);
    for (const sku of spares) {
      const size = sku.endsWith('-3') ? '3' : sku.endsWith('-5') ? '5' : null;
      assert.equal(orderVariantName(sku, size ? `Arm / ${size}"` : 'Battery pad / 3" and 5"'), size ? `Arm / ${size}F` : 'Battery pad / 3F and 5F', sku);
    }
    // The app's order history carries the product title only.
    assert.equal(orderVariantName(undefined, '5" Freestyle', 'OpenFrame'), '5F');
    assert.equal(orderVariantName(undefined, 'Arm / 3"', 'OpenFrame spare parts'), 'Arm / 3F');
    assert.equal(orderVariantName(undefined, '5 inch', 'HQProp 5x4.3x3 V2S propeller set'), '5 inch');
  });

  it('is found by its size in inches', () => {
    for (const size of ['3', '5']) {
      const words = sizes(normalise((PRODUCT_CONTENT.openframe.variants![`${size}F`].keywords ?? []).join(' ')));
      for (const term of [`${size} inch`, `${size}-inch`, `${size}"`, `${size}in`]) {
        assert.ok(termWords(term).every((w) => words.includes(w)), term);
      }
    }
  });
});

describe('openmotor 5-inch variant', () => {
  it('shows the option value "2306" as 5" (2306) with its SKU public', () => {
    assert.equal(variantDisplayName('openmotor', '2306'), '5" (2306)');
    assert.equal(isInternalSku('openmotor', '2306'), false);
    assert.equal(canonicalOptionValue('openmotor', '2207'), '2306');
    assert.equal(isInternalSku('openmotor', '1604'), false);
    assert.equal(variantDisplayName('openesc', '30×30'), '30x30');
    assert.equal(variantDisplayName(null, 'Lite'), 'Lite');
  });

  it('names the 5" motor 2306 in a cart line name', () => {
    assert.equal(lineDisplayName('openmotor', 'OpenMotor', '2306'), 'OpenMotor 5" (2306)');
    assert.equal(lineDisplayName('openesc', 'OpenESC', 'Default Title'), 'OpenESC');
  });
});

describe('openmotor 4S and 6S windings', () => {
  const content = PRODUCT_CONTENT.openmotor;
  const cell = (sheet: ReturnType<typeof specSheet>, key: string) =>
    sheet.rows.find((r) => r.key === key)?.values;
  it('lists and illustrates four mounting screws and two propeller screws per 1604', () => {
    const screws = content.variants?.['1604'].inTheBox;
    assert.deepEqual(screws, [
      {qty: '4×', item: 'Mounting screws, M2 × 6 mm'},
      {qty: '2×', item: 'Propeller screws, M2 × 7 mm'},
    ]);
    const spec = new URL('../../scripts/in-the-box/specs/openmotor-1604.json', import.meta.url);
    const {groups} = JSON.parse(readFileSync(spec, 'utf8')) as {groups: {item: string; count: number}[]};
    assert.deepEqual(groups.slice(1).map(({item, count}) => ({qty: `${count}×`, item})), screws);
  });
  it('shows the mounting pattern of both motor bases', () => {
    for (const cells of ['4S', '6S']) {
      assert.deepEqual(cell(specSheet(content, cells), 'Mount'), ['9x9, M2', '16x16, M3']);
    }
  });
  it('shows a Cells axis after the Model ladder, 6S before 4S', () => {
    assert.equal(content.optionAxis, 'Model');
    assert.equal(content.secondAxis, 'Cells');
    assert.deepEqual(content.secondOrder, ['6S', '4S']);
  });
  it('carries the quoted KV per size and winding', () => {
    assert.deepEqual(cell(specSheet(content, '6S'), 'KV'), ['2850', '1950']);
    assert.deepEqual(cell(specSheet(content, '4S'), 'KV'), ['3800', '2550']);
    assert.deepEqual(cell(specSheet(content, '4S'), 'Rated cells'), ['4S', '4S']);
    assert.deepEqual(cell(specSheet(content, '6S'), 'Rated cells'), ['6S', '6S']);
  });
  it('shows a complete spec for both sizes without carrying over sample ratings', () => {
    for (const cells of [undefined, '4S', '6S']) {
      const sheet = specSheet(content, cells);
      assert.deepEqual(cell(sheet, 'Stator'), ['1604', '2306']);
      assert.deepEqual(cell(sheet, 'Shaft'), ['1.5 mm', 'M5']);
      assert.deepEqual(cell(sheet, 'Prop mount'), ['2 × M2', 'M5 locknut']);
      for (const row of sheet.rows) {
        assert.ok(row.values.every(Boolean), row.key);
        for (const col of sheet.columns) assert.equal(isPlaceholderSpec(content, col, row.key, cells), false);
      }
      for (const key of ['Weight', 'Max current', 'Max power']) assert.equal(cell(sheet, key), undefined);
    }
  });
  it('is unchanged without a second axis value', () => {
    assert.deepEqual(specSheet(content), specSheet(content, undefined));
    assert.deepEqual(columnSpecs(content, '1604').find(([k]) => k === 'KV'), ['KV', '2850']);
  });
  it('names a two-axis variant title with its combined short name', () => {
    assert.equal(variantDisplayName('openmotor', '2306 / 4S'), '5" 4S (2306, 2550KV)');
    assert.equal(variantDisplayName('openmotor', '1604 / 6S'), '3" 6S (1604, 2850KV)');
    assert.equal(lineDisplayName('openmotor', 'OpenMotor', '1604 / 4S'), 'OpenMotor 3" 4S (1604, 3800KV)');
    assert.equal(variantDisplayName('openmotor', 'Unknown / 4S'), 'Unknown / 4S');
  });
  it('flattens the two axes into four cards whose labels match the cart names', () => {
    assert.equal(content.flatPicker, true);
    const labels: string[] = [];
    for (const [size, v] of Object.entries(content.variants ?? {})) {
      for (const cells of content.secondOrder ?? []) {
        const b = v.bySecond?.[cells];
        assert.ok(b?.label && b?.name, `${size} ${cells}`);
        // Card "3" 6S · 2850KV" and cart name "3" 6S (1604, 2850KV)" agree.
        const [head, kv] = b.label.split(' · ');
        assert.equal(b.name, `${head} (${size}, ${kv})`);
        labels.push(b.label);
      }
    }
    assert.deepEqual(labels, ['3" 6S · 2850KV', '3" 4S · 3800KV', '5" 6S · 1950KV', '5" 4S · 2550KV']);
  });
  it('gives every winding of every size a subtitle', () => {
    for (const [size, v] of Object.entries(content.variants ?? {})) {
      for (const cells of content.secondOrder ?? []) {
        assert.match(v.bySecond?.[cells]?.subtitle ?? '', new RegExp(`^${size}, \\d+KV, ${cells},`), `${size} ${cells}`);
      }
    }
  });
});

describe('short ship promise', () => {
  const target =
    'ships about 10 weeks after its target is reached: by 11 March 2027 if the target is reached by 31 December 2026, otherwise you choose a refund or to wait';
  it('turns a funding-target promise into one short line', () => {
    assert.deepEqual(shortShipPromise(target, false), {
      kind: 'target',
      label: 'Funding target',
      text: 'ships by 11 March 2027 if reached',
    });
  });
  it('reads the confirmed batch, and an order sold on its target, without a condition', () => {
    const plain = {kind: 'target', label: null, text: 'ships by 31 March 2027'};
    assert.deepEqual(shortShipPromise('ships by 31 March 2027'), plain);
    assert.deepEqual(
      shortShipPromise('ships by 31 March 2027 if the target is reached by 15 December 2026, otherwise you choose a refund or to wait'),
      plain,
    );
    assert.equal(shortShipPromise('in stock in Belgium, ships to EU addresses within a week')?.kind, 'date');
  });
  it('keeps a dated promise, capitalised', () => {
    assert.deepEqual(shortShipPromise('ships early November 2026'), {
      kind: 'date',
      label: null,
      text: 'Ships early November 2026',
    });
    assert.equal(shortShipPromise(null), null);
  });
  it('shortens a dated promise to month and year', () => {
    assert.equal(shipMonth('ships early November 2026'), 'Nov 2026');
    assert.equal(shipMonth('ships after its target is reached'), null);
    assert.equal(shipMonth(null), null);
  });
});

describe('spec sheet', () => {
  it('writes mirrored values the way a spec sheet does', () => {
    assert.equal(terseSpecValue('Input', '3–6S LiPo (9.0–25.2 V)'), '3-6S');
    assert.equal(terseSpecValue('Current sensor', 'On-board, 165 A'), '0-165A');
    assert.equal(terseSpecValue('BEC', '10 V switchable + 5 V always-on, 3.5 A'), '5V + 10V, 3.5A');
    assert.equal(terseSpecValue('MCU', 'AT32F421, one per motor'), '4x AT32F421');
    assert.equal(terseSpecValue('General-purpose I/O', '4 PWM-capable pads (DShot, bidirectional)'), '4 PWM-capable pads (bidir DShot)');
    assert.equal(terseSpecValue('Size', '26.9 × 26.9 mm'), '26.9x26.9 mm');
  });
  it('names the grommet screw size from the box on the mounting row', () => {
    const box: BoxItem[] = [{qty: '4x', item: 'M2 soft-mount grommets'}];
    assert.equal(terseSpecValue('Mounting', '20 × 20 mm, 3.0 mm holes', box), '20x20, M2');
    assert.equal(terseSpecValue('Mounting', '20 × 20 mm, 3.0 mm holes'), '20x20');
  });
  it('keeps every spec cell short', () => {
    for (const handle of ['openframe', 'openesc', 'openfc-lite', 'openmotor', 'openrx']) {
      for (const row of specSheet(PRODUCT_CONTENT[handle]!).rows) {
        for (const value of row.values) assert.ok((value ?? '').length <= 34, `${handle} ${row.key}: ${value}`);
      }
    }
  });
  it('lists every video system the frame takes', () => {
    const row = specSheet(PRODUCT_CONTENT.openframe).rows.find((r) => r.key === 'Video systems');
    assert.deepEqual(row?.values, Array(2).fill('Analog, DJI, Walksnail, HDZero'));
  });
  it('puts one column per variant and drops rows with no value', () => {
    const sheet = specSheet({
      specs: [['Barometer', 'None'], ['Input', '3–8S LiPo'], ['IMU', 'BMI270'], ['KV', '2850']],
      inTheBox: [],
      variants: {
        a: {specs: [['Input', '3–6S LiPo']]},
        b: {specs: [['KV', null]]},
      } as unknown as ProductContent['variants'],
    });
    assert.deepEqual(sheet.columns, ['a', 'b']);
    assert.deepEqual(
      sheet.rows.map((r) => [r.label, r.values]),
      [
        ['Gyro', ['BMI270', 'BMI270']],
        ['Input', ['3-6S', '3-8S']],
        ['KV', ['2850', null]],
      ],
    );
  });
  it('adds the Install row after PCB in every column', () => {
    const sheet = specSheet({
      specs: [['PCB', '6-layer'], ['Input', '3–6S LiPo']],
      inTheBox: [],
      install: 'Solder',
    });
    assert.deepEqual(
      sheet.rows.map((r) => [r.label, r.values]),
      [
        ['Input', ['3-6S']],
        ['PCB', ['6-layer']],
        ['Install', ['Solder']],
      ],
    );
  });
  it('never shows the retired 2207 name for the 5" motor', () => {
    assert.doesNotMatch(variantDisplayName('openmotor', '2306'), /2207/);
    assert.ok(!JSON.stringify(PRODUCT_CONTENT.openmotor).replace(/"2207"/, '').includes('2207'));
  });
});

describe('EU launch claims', () => {
  it('uses the EU firmware setting for each OpenRX model sold', () => {
    const c = PRODUCT_CONTENT.openrx;
    for (const [model, power] of [
      ['Lite-UFL', 'Fixed in EU firmware'],
      ['Mono', 'Fixed per band in EU firmware'],
    ] as const) {
      const specs = new Map(columnSpecs(c, model));
      assert.equal(specs.get('ELRS version'), '4.1.0+');
      assert.equal(specs.get('Telemetry power'), power);
      assert.equal(new Map(c.variants![model].highlights).get('Telemetry power'), power);
    }
    assert.doesNotMatch(JSON.stringify(c), /22 dBm|158 mW/);
  });

  it('does not claim updates over Wi-Fi on OpenRX', () => {
    const c = PRODUCT_CONTENT.openrx;
    const rows = [...(c.specs ?? []), ...Object.values(c.variants ?? {}).flatMap((v) => v.specs ?? [])];
    const flashing = rows.filter(([k]) => k === 'Flashing').map(([, v]) => v);
    assert.deepEqual([...new Set(flashing)], ['Betaflight passthrough or UART']);
    assert.doesNotMatch(c.whatIsThis?.intro ?? '', /Wi-?Fi/i);
  });
});

describe('storefront spec rows and placeholders', () => {
  it('merges specsExtra after the mirrored rows and tier deltas', () => {
    const content = {
      specs: [['MCU', 'One per motor'], ['Input', '3–8S LiPo']],
      specsExtra: [['MCU', 'AT32F421, one per motor'], ['Weight', '7 g']],
      placeholders: ['Weight'],
      inTheBox: [],
      variants: {
        a: {specs: [['Input', '3–6S LiPo']], specsExtra: [['Weight', '4 g']], placeholders: ['Weight']},
        b: {},
      },
    } as unknown as ProductContent;
    assert.deepEqual(columnSpecs(content, 'a'), [
      ['MCU', 'AT32F421, one per motor'],
      ['Input', '3–6S LiPo'],
      ['Weight', '4 g'],
    ]);
    assert.equal(isPlaceholderSpec(content, 'a', 'Weight'), true);
    assert.equal(isPlaceholderSpec(content, 'b', 'Weight'), true);
    assert.equal(isPlaceholderSpec(content, 'a', 'MCU'), false);
    const sheet = specSheet(content);
    assert.deepEqual(sheet.rows.find((r) => r.key === 'Weight')?.paths, [
      'variants.a.specsExtra.0',
      'specsExtra.1',
    ]);
    assert.deepEqual(sheet.rows.find((r) => r.key === 'Weight')?.values, ['4 g (est.)', '7 g (est.)']);
    assert.ok(!sheet.rows.find((r) => r.key === 'MCU')?.values.some((v) => v?.includes('(est.)')));
  });
  it('names only keys the same level carries as placeholders', () => {
    const keysOf = (...layers: Array<Array<[string, string | null]> | undefined>) =>
      new Set(layers.flatMap((l) => (l ?? []).filter(([, v]) => v !== null).map(([k]) => k)));
    for (const [handle, c] of Object.entries(PRODUCT_CONTENT)) {
      const own = keysOf(c.specs, c.specsExtra);
      for (const key of c.placeholders ?? []) assert.ok(own.has(key), `${handle}: placeholder ${key}`);
      for (const [tier, v] of Object.entries(c.variants ?? {})) {
        const mine = keysOf(v.specs, v.specsExtra);
        for (const key of v.placeholders ?? []) assert.ok(mine.has(key), `${handle} ${tier}: placeholder ${key}`);
      }
    }
    for (const [handle, a] of Object.entries(ACCESSORY_SPECS)) {
      const own = keysOf(a.specs);
      for (const key of a.placeholders ?? []) assert.ok(own.has(key), `${handle}: placeholder ${key}`);
      assertSpecRows(a.specs, handle, false);
      assert.equal(PRODUCT_CONTENT[handle], undefined, `${handle} has an editorial file`);
    }
  });
  it('gives an accessory page its spec rows on the fallback content', () => {
    const [handle, a] = Object.entries(ACCESSORY_SPECS)[0] ?? [];
    assert.ok(handle && a);
    assert.deepEqual(pageContent(handle).specs, a.specs);
    assert.deepEqual(pageContent('no-such-handle').specs, []);
  });
});

describe('stack plug pin order', () => {
  // The FC's ESC plug and the ESC's FC plug are the two ends of one cable:
  // every pin but 4 carries the same signal (checked against both
  // schematics). Pin 4 is ESC telemetry on the FC and not connected on the
  // ESC, which sends telemetry over bidir DShot.
  it('matches between the FC and the ESC', () => {
    const esc = PRODUCT_CONTENT.openesc?.plugs?.find((p) => p.name === 'FC plug');
    const fcs = [
      PRODUCT_CONTENT['openfc-lite']?.plugs,
      ...Object.values(PRODUCT_CONTENT['openfc-lite']?.variants ?? {}).map((v) => v.plugs),
    ]
      .filter((list): list is Plug[] => Boolean(list))
      .map((list) => list.find((p) => p.name === 'ESC plug'));
    assert.ok(esc?.pins, 'openesc has an FC plug');
    assert.ok(fcs.length > 0);
    for (const fc of fcs) {
      assert.ok(fc?.pins, 'openfc-lite has an ESC plug');
      assert.equal(fc.pins.length, esc.pins.length);
      fc.pins.forEach((pin, i) => {
        if (i === 3) return;
        assert.equal(pin.label, esc.pins![i].label, `pin ${i + 1}`);
      });
      assert.equal(esc.pins[3].kind, 'nc');
    }
  });
});

describe('paused tiers', () => {
  it('pauses OpenRX Lite and Gemini and keeps Lite-UFL and Mono for sale', () => {
    const tiers = PRODUCT_CONTENT.openrx?.variants ?? {};
    assert.deepEqual(Object.keys(tiers).filter((k) => tiers[k].paused), ['Lite', 'Gemini']);
    assert.deepEqual(Object.keys(tiers).filter((k) => !tiers[k].paused), ['Lite-UFL', 'Mono']);
  });

  it('names a notify tag per paused tier', () => {
    assert.equal(pausedNotifyHandle('openrx', 'Gemini'), 'openrx-gemini');
    assert.equal(pausedNotifyHandle('openrx', 'Lite'), 'openrx-lite');
    assert.equal(pausedNotifyHandle('openrx', 'Lite-UFL'), 'openrx-lite-ufl');
  });
});

describe('accessories no longer sold', () => {
  const gemfan3 = 'gemfan-3020-3-propeller-set-3-inch-t-mount';
  const gemfan5 = 'gemfan-hurricane-51466-v2-propeller-set-5-inch';
  const sold = {nodes: [{availableForSale: true}]};

  it('retires both Gemfan sets and names the HQProp set that replaces each', () => {
    const paused = Object.keys(ACCESSORY_SPECS).filter((h) => ACCESSORY_SPECS[h].paused);
    assert.deepEqual(paused.sort(), [gemfan3, gemfan5]);
    assert.equal(pausedAccessory(gemfan3)?.replacedBy?.handle, 'hqprop-durable-t3x2x3-propeller-set-3-inch-t-mount');
    assert.equal(pausedAccessory(gemfan5)?.replacedBy?.handle, 'hqprop-5x4-3x3-v2s-propeller-set-5-inch');
    assert.equal(pausedAccessory('hqprop-5x4-3x3-v2s-propeller-set-5-inch'), null);
  });

  it('points every replacement at a sold accessory of the same diameter class and mount', () => {
    for (const handle of [gemfan3, gemfan5]) {
      const to = pausedAccessory(handle)!.replacedBy!;
      const target = ACCESSORY_SPECS[to.handle];
      assert.ok(target && !target.paused, `${to.handle} is listed and sold`);
      const row = (h: string, key: string) => ACCESSORY_SPECS[h].specs.find(([k]) => k === key)?.[1];
      assert.equal(row(handle, 'Blades'), row(to.handle, 'Blades'));
      assert.equal(row(handle, 'Mount'), row(to.handle, 'Mount'));
      assert.equal(Math.round(parseFloat(row(handle, 'Diameter')!)), Math.round(parseFloat(row(to.handle, 'Diameter')!)));
    }
  });

  it('leaves a retired set out of listings, even while Shopify still sells it, and calls it not in production', () => {
    assert.equal(hiddenWhileSoldOut({handle: gemfan5, variants: sold}), true);
    assert.equal(hiddenWhileSoldOut({handle: 'hqprop-5x4-3x3-v2s-propeller-set-5-inch', variants: sold}), false);
    assert.equal(isPausedVariant(gemfan3, [{name: 'Title', value: 'Default Title'}]), true);
    assert.equal(isPausedVariant('hqprop-durable-t3x2x3-propeller-set-3-inch-t-mount', [{name: 'Title', value: 'Default Title'}]), false);
  });
});
