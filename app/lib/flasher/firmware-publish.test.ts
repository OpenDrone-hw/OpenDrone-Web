/**
 * OpenFC-Lite published same-origin (2026-11-03): the asset in public/, its
 * pin, the size + SHA-256 check before any parse/write, and the per-board
 * direct-install gate (Lite only; the Mini and the ESCs stay copy-only).
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs';
import {sep} from 'node:path';
import {describe, it} from 'node:test';
import {directInstallEnabled, flowGatesOn} from './direct-install.ts';
import {boardGatedText, continueUpdate, startUpdate, type FlowDeps, type PicobootLike, type Prepared} from './fc-update.ts';
import type {RebootConnection} from './fc-reboot.ts';
import {FIRMWARE_MANIFEST, LITE_PIN, pinToRelease, targetPublished} from './firmware-manifest.ts';
import {fcDirectWriteGate, fcTargetProblems, knownFcNamesIn} from './gates.ts';
import {fetchVerifiedFirmware, isAllowedFirmwareUrl, isPublished, isSameOriginFirmwareUrl, type FirmwareRelease} from './manifest.ts';
import {Picoboot} from './picoboot.ts';
import {
  boardDirectInstallVerified,
  CHIP_PACKAGE_VERIFIED,
  effectiveFcGates,
  FLASHER_TARGETS,
  PICOBOOT_WRITE_VERIFIED,
  type FlasherTarget,
} from './targets.ts';
import {imageContainsAscii, parseUf2} from './uf2.ts';

const SHA = 'af840beae0e4e5ccea949f0722ec63b84a0ae0f315dae8a0e967e30d757c6a45';
const SIZE = 894464;
const FILE = 'OpenFC-Lite_betaflight-2026.6.3-d6939ca_cfg-3b9d568_OPENFC_LITE.uf2';
const LITE = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_RP2350B')!;
const MINI = FLASHER_TARGETS.find((t) => t.target === 'OPENFC_LITE_MINI_RP2350A')!;
const PAGE = 'https://opendrone.be/guides/flash';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url));
const asset = new Uint8Array(read(`../../../public/firmware/openfc-lite/${FILE}`));
const lite = FIRMWARE_MANIFEST.find((r) => r.target === LITE.target)!;
const mini = FIRMWARE_MANIFEST.find((r) => r.target === MINI.target)!;
/**
 * The 2026.12.0-alpha image the one-button install was bench-verified with (2026-11-02, DIRECT_INSTALL_VERIFIED).
 * No longer published (the 2026.6.3 builds replaced it); kept as a test fixture so the direct-write machinery,
 * which the staging bench still uses, keeps its tests against a real verified image.
 */
const ALPHA_SHA = 'cf94838a4207f89c196ff3ba5c4e0136eb6e9920eb68033876b90c0b6f4b4196';
const ALPHA_SIZE = 899584;
const ALPHA_FILE = 'OpenFC-Lite_betaflight-2026.12.0-alpha-d593400_cfg-a2b6666_OPENFC_LITE_RP2350B.uf2';
const alphaAsset = new Uint8Array(read(`../../../test/fixtures/firmware/${ALPHA_FILE}`));
const alpha: FirmwareRelease = pinToRelease('OPENFC_LITE_RP2350B', {
  version: 'Betaflight 2026.12.0-alpha (d593400)',
  url: `/firmware/openfc-lite/${ALPHA_FILE}`,
  sha256: ALPHA_SHA,
  size: ALPHA_SIZE,
  channel: 'alpha',
});
/** A Mini release as if it were pinned (any SHA): still no per-board evidence. */
const miniPinned: FirmwareRelease = pinToRelease('OPENFC_LITE_MINI_RP2350A', {...LITE_PIN, sha256: 'b'.repeat(64), url: '/firmware/openfc-lite-mini/x.uf2'});

function fetcher(bytes: Uint8Array, seen: string[] = []): typeof fetch {
  return (async (url: string) => {
    seen.push(String(url));
    return new Response(bytes.slice());
  }) as unknown as typeof fetch;
}

describe('the asset and its pin', () => {
  it('public/firmware/openfc-lite/<file> is the FC QC image byte for byte (testing fc_images)', () => {
    assert.equal(asset.length, SIZE);
    assert.equal(createHash('sha256').update(asset).digest('hex'), SHA);
  });

  it('the manifest pins it same-origin with size, SHA-256, version and config ref', () => {
    assert.equal(lite.url, `/firmware/openfc-lite/${FILE}`);
    assert.equal(lite.size, SIZE);
    assert.equal(lite.sha256, SHA);
    assert.equal(lite.version, 'Betaflight 2026.6.3');
    assert.equal(lite.channel, 'beta');
    assert.equal(lite.source?.configRef, '3b9d568');
    assert.equal(lite.source?.buildTarget, 'OPENFC_LITE');
    assert.equal(lite.source?.firmwareUrl, 'https://github.com/OpenDrone-hw/betaflight/tree/d6939ca84d');
    assert.equal(lite.source?.configUrl, 'https://github.com/OpenDrone-hw/betaflight-config/tree/3b9d568418');
    assert.equal(mini.source?.buildTarget, 'OPENFC_LITE_MINI_RP2350A');
    assert.equal(mini.sha256.slice(0, 7), 'd489c7a', 'the Mini image that passed FC QC');
    assert.ok(isPublished(lite) && isPublished(mini));
    assert.ok(targetPublished(LITE.target) && targetPublished(MINI.target));
    for (const t of ['OPENESC_20_F421', 'OPENESC_30X30']) assert.equal(targetPublished(t), false, t);
  });

  it('the URL is same-origin, so connect-src \'self\' covers it (CSP unchanged)', () => {
    assert.ok(isSameOriginFirmwareUrl(lite.url));
    assert.equal(isAllowedFirmwareUrl(lite.url), false, 'not an external host');
    assert.equal(new URL(lite.url!, PAGE).origin, 'https://opendrone.be');
    const entry = read('../../entry.server.tsx').toString();
    const connect = /connectSrc:\s*\[([^\]]*)\]/.exec(entry)?.[1] ?? '';
    assert.deepEqual(
      connect.split(',').map((s) => s.trim()).filter(Boolean),
      [`"'self'"`, "'https://cdn.shopify.com'", "'https://challenges.cloudflare.com'", "'https://plausible.io'"],
    );
  });

  it('the same-origin rule refuses anything but a plain /firmware/<board>/<file> path', () => {
    for (const u of [
      '/firmware/openfc-lite/../x.uf2',
      '/firmware/openfc-lite/.x.uf2',
      '/firmware/x.uf2',
      '//evil.example/firmware/a/b.uf2',
      'https://evil.example/firmware/a/b.uf2',
      '/firmware/openfc-lite/a.uf2?x=1',
      '/firmware-staging/a.uf2',
    ]) {
      assert.equal(isSameOriginFirmwareUrl(u), false, u);
    }
  });

  it('every same-origin pin has its file in public/, matching size and SHA-256; every file there is pinned', () => {
    const pinned = FIRMWARE_MANIFEST.filter((r) => isSameOriginFirmwareUrl(r.url));
    assert.ok(pinned.length > 0);
    for (const r of pinned) {
      const path = new URL(`../../../public${r.url}`, import.meta.url);
      assert.ok(existsSync(path), `${r.target}: ${r.url} is missing from public/`);
      const bytes = readFileSync(path);
      assert.equal(bytes.length, r.size, r.url!);
      assert.equal(createHash('sha256').update(bytes).digest('hex'), r.sha256, `${r.url}: a new build needs a new file name and a new pin`);
    }
    const root = new URL('../../../public/firmware/', import.meta.url);
    const files = (readdirSync(root, {recursive: true}) as string[])
      .map((f) => f.split(sep).join('/'))
      .filter((f) => statSync(new URL(f, root)).isFile())
      .map((f) => `/firmware/${f}`);
    assert.deepEqual(files.sort(), pinned.map((r) => r.url).sort(), 'every file under public/firmware/ is pinned');
  });

  it('the static assets get immutable caching for /firmware/*', () => {
    assert.match(read('../../../public/_headers').toString(), /\/firmware\/\*\r?\n\s+Cache-Control: public, max-age=31536000, immutable/);
  });
});

describe('size + SHA-256 before any parse or write', () => {
  it('fetches same-origin and accepts the exact bytes', async () => {
    const seen: string[] = [];
    const r = await fetchVerifiedFirmware(lite, PAGE, fetcher(asset, seen));
    assert.equal(r.sha256, SHA);
    assert.deepEqual(seen, [`https://opendrone.be/firmware/openfc-lite/${FILE}`]);
  });

  it('one flipped byte: refused with a checksum message', async () => {
    const bad = asset.slice();
    bad[1000] = bad[1000]! ^ 0xff;
    await assert.rejects(fetchVerifiedFirmware(lite, PAGE, fetcher(bad)), /checksum does not match the pinned SHA-256/);
  });

  it('wrong size: refused with a size message', async () => {
    await assert.rejects(fetchVerifiedFirmware(lite, PAGE, fetcher(asset.slice(0, SIZE - 512))), new RegExp(`size ${SIZE - 512} does not match the pinned size \\(${SIZE}\\)`));
  });
});

// A minimal flow rig: prepare runs the real fetch + verify + parse, like FcFlasher's prepareFor.
function rig(o: {board: string; maker?: string; bytes: Uint8Array; installed?: string[]; pkg?: 'QFN60' | 'QFN80'}) {
  const log: string[] = [];
  const flashedWith: unknown[] = [];
  const pb: PicobootLike = {
    chipInfo: async () => ({chipPackage: o.pkg ?? 'QFN80', deviceId: 1, flashBytes: null}),
    exclusive: async () => {},
    exitXip: async () => {},
    findInstalledTargets: async () => o.installed ?? [LITE.target],
    flashImage: async (_img, cb, release) => {
      log.push('flash');
      flashedWith.push(release);
      cb('reboot', 1, 1);
    },
    close: async () => {},
  };
  const conn: RebootConnection = {
    identify: async () => ({fcVariant: 'BTFL', fcVersion: '', apiVersion: '', boardIdentifier: '', targetName: '', boardName: o.board, manufacturerId: o.maker ?? 'OPFC'}),
    rebootToBootloader: async () => void log.push('bl rom'),
    close: async () => {},
  };
  const deps: FlowDeps = {
    // As FcFlasher wires it, with the browser able to reach USB and the staging switch off.
    // As production would gate it if the verified alpha were the published Lite release.
    gatesOn: (b?: {target: string}) => !b || boardDirectInstallVerified(b.target === LITE.target ? alpha : {target: b.target, sha256: ''}),
    openSerial: async () => conn,
    prepare: async (t: FlasherTarget): Promise<Prepared> => {
      log.push(`prepare:${t.target}`);
      const release = t.target === LITE.target ? alpha : FIRMWARE_MANIFEST.find((r) => r.target === t.target && isPublished(r));
      if (!release) throw new Error('not published');
      const {bytes, sha256} = await fetchVerifiedFirmware(release, PAGE, fetcher(o.bytes));
      log.push('verified');
      const image = parseUf2(bytes, {familyId: t.uf2Family, flashSize: t.flashSize});
      return {target: t, release, image, bytes, sha256, fileName: ALPHA_FILE};
    },
    findBootsel: async () => ({id: 'boot'}),
    openPicoboot: async () => pb,
    onStage: () => {},
  };
  return {deps, log, flashedWith};
}

describe('per-board direct install', () => {
  it('production: no published SHA has one-button evidence, so direct install is off; the alpha SHA keeps its record', () => {
    assert.equal(CHIP_PACKAGE_VERIFIED, false);
    assert.equal(PICOBOOT_WRITE_VERIFIED, false);
    assert.equal(directInstallEnabled(false, LITE.target), false);
    assert.equal(directInstallEnabled(false), false, 'no board can use the button');
    assert.equal(boardDirectInstallVerified(lite), false, 'the 2026.6.3 Lite SHA is not verified');
    assert.equal(boardDirectInstallVerified(alpha), true, 'the bench-verified alpha SHA');
    assert.deepEqual(effectiveFcGates(alpha), {CHIP_PACKAGE_VERIFIED: true, PICOBOOT_WRITE_VERIFIED: true});
    assert.deepEqual(effectiveFcGates(lite), {CHIP_PACKAGE_VERIFIED: false, PICOBOOT_WRITE_VERIFIED: false});
    assert.deepEqual(effectiveFcGates(), {CHIP_PACKAGE_VERIFIED: false, PICOBOOT_WRITE_VERIFIED: false});
  });

  it('the alpha with any other SHA is unverified again', () => {
    assert.equal(boardDirectInstallVerified({...alpha, sha256: 'c'.repeat(64)}), false);
  });

  it('Mini and the ESCs: copy-only, direct install disabled', () => {
    assert.equal(mini.published, true, 'the Mini file is published for the copy method');
    assert.equal(boardDirectInstallVerified(mini), false);
    for (const t of ['OPENFC_LITE_MINI_RP2350A', 'OPENESC_20_F421', 'OPENESC_30X30']) assert.equal(directInstallEnabled(false, t), false, t);
    assert.equal(boardDirectInstallVerified(miniPinned), false);
    assert.equal(boardDirectInstallVerified({target: MINI.target, sha256: ALPHA_SHA}), false, 'the Lite ALPHA_SHA does not verify the Mini');
    assert.deepEqual(effectiveFcGates(miniPinned), {CHIP_PACKAGE_VERIFIED: false, PICOBOOT_WRITE_VERIFIED: false});
    const gate = fcDirectWriteGate({
      chosen: MINI,
      release: miniPinned,
      verifiedFor: MINI.target,
      imageStart: 0x10000000,
      imageEnd: 0x10001000,
      chipPackage: {status: 'ok', value: 'QFN60'},
      flashBytes: null,
      installed: [MINI.target],
    });
    assert.equal(gate.allowed, false);
    assert.equal(gate.reasons.filter((r) => /not verified on hardware/.test(r)).length, 2);
  });

  it('the write gate allows the Lite with its pinned image and default (false) flags', () => {
    const gate = fcDirectWriteGate({
      chosen: LITE,
      release: alpha,
      verifiedFor: LITE.target,
      imageStart: 0x10000000,
      imageEnd: 0x10000000 + ALPHA_SIZE / 2,
      chipPackage: {status: 'ok', value: 'QFN80'},
      flashBytes: null,
      installed: [LITE.target],
    });
    assert.deepEqual(gate, {allowed: true, reasons: []});
  });

  it('flashImage: with the Lite release the flag check passes (fails on the image); without it, disabled', async () => {
    const pb = Object.create(Picoboot.prototype) as Picoboot;
    await assert.rejects(pb.flashImage({start: 0} as never, () => {}, alpha), /does not start at the beginning of flash/);
    await assert.rejects(pb.flashImage({start: 0} as never, () => {}), /disabled until it is verified/);
    await assert.rejects(pb.flashImage({start: 0} as never, () => {}, miniPinned), /disabled until it is verified/);
  });

  it('flow: Lite board + correct file installs; the write gate gets the computed digest', async () => {
    const r = rig({board: LITE.target, bytes: alphaAsset});
    assert.deepEqual(await startUpdate(r.deps), {kind: 'done'});
    assert.deepEqual(r.log, [`prepare:${LITE.target}`, 'verified', 'bl rom', 'flash']);
    assert.deepEqual(r.flashedWith, [{target: LITE.target, sha256: ALPHA_SHA}]);
  });

  it('gatesOn wiring (flowGatesOn, as FcFlasher uses it)', () => {
    assert.equal(flowGatesOn(false, false)(), false, 'no USB support: nothing');
    assert.equal(flowGatesOn(false, true)(LITE), false);
    const prod = flowGatesOn(true, false);
    assert.equal(prod(LITE), false, 'production: the published Lite SHA has no evidence');
    assert.equal(prod(MINI), false);
    for (const t of ['OPENESC_20_F421', 'OPENESC_30X30']) assert.equal(prod({target: t}), false, t);
    assert.equal(flowGatesOn(true, true)(MINI), true, 'staging bench: every board');
  });

  it('continueUpdate (resume) with the Mini chosen: refused with boardGatedText, nothing prepared or written', async () => {
    const r = rig({board: MINI.target, bytes: alphaAsset, pkg: 'QFN60', installed: [MINI.target]});
    assert.deepEqual(await continueUpdate(r.deps, {board: MINI, prepared: null, device: {id: 'boot'}}), {kind: 'refused', text: boardGatedText(MINI)});
    assert.deepEqual(r.log, []);
  });

  it('fallback flow: Lite chosen, but a QFN60 chip with no firmware installed: refused, no write', async () => {
    const r = rig({board: LITE.target, bytes: alphaAsset, pkg: 'QFN60', installed: []});
    const res = await continueUpdate(r.deps, {board: LITE, prepared: null, device: {id: 'boot'}});
    assert.equal(res.kind, 'refused');
    assert.ok(!r.log.includes('flash'));
    assert.deepEqual(r.flashedWith, []);
  });

  it('flow: ALPHA_SHA mismatch refuses before parse, restart or write', async () => {
    const bad = alphaAsset.slice();
    bad[ALPHA_SIZE - 1] = bad[ALPHA_SIZE - 1]! ^ 1;
    const r = rig({board: LITE.target, bytes: bad});
    const res = await startUpdate(r.deps);
    assert.equal(res.kind, 'failed');
    assert.match((res as {text: string}).text, /checksum does not match/);
    assert.deepEqual(r.log, [`prepare:${LITE.target}`]);
  });

  it('flow: size mismatch refuses before parse, restart or write', async () => {
    const r = rig({board: LITE.target, bytes: alphaAsset.slice(0, ALPHA_SIZE - 1)});
    const res = await startUpdate(r.deps);
    assert.equal(res.kind, 'failed');
    assert.match((res as {text: string}).text, /does not match the pinned size/);
    assert.deepEqual(r.log, [`prepare:${LITE.target}`]);
  });

  it('flow: a Mini board is refused before anything is downloaded or restarted', async () => {
    const r = rig({board: MINI.target, bytes: alphaAsset});
    assert.deepEqual(await startUpdate(r.deps), {kind: 'refused', text: boardGatedText(MINI)});
    assert.equal(boardGatedText(MINI), "Direct install isn't available for the OpenFC Lite 20×20 yet. Use Other ways.");
    assert.deepEqual(r.log, []);
  });

  it('flow: a Lite-reporting board that actually runs Mini firmware is refused at the write gate', async () => {
    const r = rig({board: LITE.target, bytes: alphaAsset, installed: [MINI.target]});
    const res = await startUpdate(r.deps);
    assert.equal(res.kind, 'refused');
    assert.match((res as {text: string}).text, /this board is OpenFC Lite 20×20, not OpenFC Lite 30×30/);
    assert.ok(!r.log.includes('flash'));
  });

  it('flow: a 30x30 on the shipped 2026.6.3 build (OPENFC_LITE, ODRO) is identified as the Lite', async () => {
    const r = rig({board: 'OPENFC_LITE', maker: 'ODRO', bytes: alphaAsset});
    await startUpdate(r.deps);
    assert.equal(r.log[0], `prepare:${LITE.target}`);
  });

  it('flow: a 20x20 on the shipped 2026.6.3 build (OPDR) is identified as the Mini', async () => {
    const r = rig({board: MINI.target, maker: 'OPDR', bytes: alphaAsset});
    assert.deepEqual(await startUpdate(r.deps), {kind: 'refused', text: boardGatedText(MINI)});
  });

  it('each published file names only its own board, so the page accepts it', () => {
    for (const release of [lite, mini]) {
      const board = FLASHER_TARGETS.find((t) => t.target === release.target)!;
      const image = parseUf2(new Uint8Array(read(`../../../public${release.url}`)), {familyId: board.uf2Family, flashSize: board.flashSize});
      const names = knownFcNamesIn((n) => imageContainsAscii(image, n));
      assert.deepEqual(names, [board.target], release.url!);
      assert.deepEqual(fcTargetProblems({chosen: board, manifestTarget: release.target, imageNames: names}), [], release.url!);
    }
  });

  it('Mini board + the Lite image: refused (identity, image name, write gate)', () => {
    const image = parseUf2(alphaAsset, {familyId: LITE.uf2Family, flashSize: LITE.flashSize});
    const names = knownFcNamesIn((n) => imageContainsAscii(image, n));
    assert.deepEqual(names, [LITE.target], 'the real file names only the Lite target');
    const problems = fcTargetProblems({chosen: MINI, manifestTarget: alpha.target, imageNames: names});
    assert.ok(problems.some((p) => /entry is for OPENFC_LITE_RP2350B/.test(p)));
    assert.ok(problems.some((p) => /does not contain the target name OPENFC_LITE_MINI_RP2350A/.test(p)));
    const gate = fcDirectWriteGate({
      chosen: MINI,
      release: alpha,
      verifiedFor: LITE.target,
      imageStart: image.start,
      imageEnd: image.end,
      chipPackage: {status: 'ok', value: 'QFN60'},
      flashBytes: null,
      installed: [MINI.target],
    });
    assert.equal(gate.allowed, false);
    assert.equal(gate.reasons.filter((r) => /not verified on hardware/.test(r)).length, 2, 'Lite evidence never counts for a Mini');
    assert.ok(gate.reasons.some((r) => /entry is for OPENFC_LITE_RP2350B/.test(r)));
  });

  it('Lite board + a Mini report or Mini chip: refused', () => {
    assert.ok(fcTargetProblems({chosen: LITE, reported: {boardName: MINI.target, targetName: '', manufacturerId: 'OPFC'}}).length > 0);
    const gate = fcDirectWriteGate({
      chosen: LITE,
      release: alpha,
      verifiedFor: LITE.target,
      imageStart: 0x10000000,
      imageEnd: 0x10001000,
      chipPackage: {status: 'ok', value: 'QFN60'},
      flashBytes: null,
      installed: [LITE.target],
    });
    assert.equal(gate.allowed, false);
    assert.ok(gate.reasons.some((r) => /Chip package QFN60 does not match/.test(r)));
  });
});
