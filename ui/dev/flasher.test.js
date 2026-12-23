/*
 * Tests for js/flasher.js against a pretend Car Thing (fake-carthing.js).
 *
 *   node --test ui/dev/flasher.test.js
 *
 * Needs Node 20 or newer and nothing else. No USB device is touched: the
 * flasher is loaded with a pretend navigator.usb, a pretend folder and a
 * pretend hub. What this proves and does not prove about a real Car Thing
 * is spelled out at the end of this file.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fake = require('./fake-carthing.js');

const BASE = '/homie/firmware/installer/';
const REPO = path.join(__dirname, '..', '..');
const RAW = fake.SMALL_LAYOUT.rawFile;
const RAW_BYTES = fake.SMALL_LAYOUT.rawSectors * 512;
const ROOT_AT = RAW_BYTES;          // the second image starts where the start of storage ends

/* The flasher is a browser script: give it a window and load it as one. */
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'flasher.js'), 'utf8'), { filename: 'flasher.js' });
const flasher = globalThis.Homie.flasher;
const inner = flasher._forTests;

const SLOW = Object.assign({}, inner.times);

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

const KEYS_AT = fake.SMALL_LAYOUT.keysAt;
const KEYS_END = KEYS_AT + fake.SMALL_LAYOUT.keysBytes;
const TABLE_AT = fake.SMALL_LAYOUT.tableAt;

/* The fingerprint a backup of this pretend Car Thing should carry. */
function unitOf(device) {
  return sha(device.partition('settings')).slice(0, 8) + sha(device.storage.subarray(KEYS_AT, KEYS_END)).slice(0, 8);
}

/* A partition table like a flashed panel's: no "settings", "data" straight after the logo. */
const INSTALLER_ENTRIES = [
  { name: 'bootloader', offset: 0, size: 128 * 512 }, { name: 'reserved', offset: TABLE_AT, size: 256 * 512 },
  { name: 'env', offset: 432 * 512, size: 256 * 512 }, { name: 'data', offset: 1024 * 512, size: Math.pow(2, 44) }];
function installerTable() {
  return fake.partitionTable(INSTALLER_ENTRIES);
}

/* The original layout's own table, as entries. */
function stockEntries() {
  return fake.SMALL_PARTS.map((part) => ({ name: part.part, offset: part.offset * 512, size: part.sectors * 512 }))
    .concat([{ name: 'reserved', offset: TABLE_AT, size: 256 * 512 }]);
}

/* A fresh pretend world for each test. */
function world(options) {
  options = options || {};
  const bus = new fake.FakeBus();
  const hub = new fake.FakeHub(BASE);
  Object.defineProperty(globalThis, 'navigator', { value: { usb: bus }, configurable: true, writable: true });
  globalThis.isSecureContext = true;
  globalThis.showDirectoryPicker = function () {};
  globalThis.fetch = hub.fetch;
  inner.forgetBackups();
  // What a page keeps between loads: fresh for each test, like a new browser.
  const kept = new Map();
  globalThis.localStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } };
  inner.forgetFlash();
  inner.layout(fake.SMALL_LAYOUT);
  Object.assign(inner.times, SLOW, {
    afterCommandMs: 0, bl2SettleMs: 0, burnSettleMs: 0, readyPauseMs: 1, reappearMs: 150, reappearPollMs: 5,
    retryPauseMs: 1, fetchPauseMs: 1, progressMs: 0, drainMs: 15, fetchMs: 300,
    controlMs: 300, commandMs: 120, writeMs: 300, uploadMs: 120, sendMs: 300, amlcMs: 300, readyMs: 60, closeMs: 100,
    stageBytes: 32768, diskBytes: 50000, hashBytes: 70000, fetchBytes: 100000, rawChunkBytes: 100 * 512,
    crossCheckBytes: 40000,   // as on a real one: the small partitions are checked both ways, the big ones are not
    chunkPauseMs: 0, resetMs: 200, checkpointBytes: 2 * 100 * 512, checkpoints: 1000, rawReadMs: 300
  }, options.times || {});

  const bl2 = fake.noise(65536, 11);
  const bootloader = fake.noise(200001, 12);
  inner.bootSums({ bl2: sha(bl2), bootloader: sha(bootloader) });
  hub.put('boot/superbird.bl2.encrypted.bin', bl2).put('boot/superbird.bootloader.img', bootloader);
  const device = new fake.FakeCarThing(Object.assign({ stage: 'burn', bl2, bootloader }, options.device || {}));
  bus.plug(device);
  bus.pick = device;
  return { bus, hub, device, folder: new fake.FakeFolder() };
}

/* Unplugged and plugged in again: the same Car Thing as a new USB device. */
function replug(w, options) {
  const again = new fake.FakeCarThing(Object.assign({ stage: 'burn', shared: {
    layout: w.device.layout, storage: w.device.storage, env: w.device.env, reserved: w.device.reserved, keys: w.device.keys
  } }, options || {}));
  w.bus.unplug(w.device);
  w.bus.plug(again);
  w.bus.pick = again;
  w.device = again;
  return again;
}

/* A different Car Thing, plugged in instead. */
function otherUnit(w, unit, options) {
  const other = new fake.FakeCarThing(Object.assign({ stage: 'burn', unit }, options || {}));
  w.bus.unplug(w.device);
  w.bus.plug(other);
  w.bus.pick = other;
  w.device = other;
  return other;
}

async function fails(promise, code) {
  let error = null;
  try { await promise; } catch (e) { error = e; }
  assert.ok(error, 'expected a failure with code ' + code);
  assert.equal(error.name, 'FlasherError', String(error && error.stack));
  assert.equal(error.code, code, error.message);
  assert.ok(error.message.length > 10);
  return error;
}

/* A small installer of the same shape scripts/build-firmware.sh produces:
 * one image over the start of storage, one after it that runs on over the
 * partition a unit is known by, as the real one does. */
function installer(hub, options) {
  options = options || {};
  const bootfs = fake.noise(100000, 21);     // not a whole number of sectors, on purpose
  bootfs.set(installerTable(), TABLE_AT);    // like the real one, it brings its own partition table
  const rootfs = fake.noise(600000, 22);
  const env = 'bootcmd=run homie_boot\nhomie_boot=fatload mmc 1:1 0x1080000 Image\nfirstboot=1\n';
  const meta = {
    metadataVersion: 1,
    name: 'Test',
    version: 'v0',
    description: 'pretend',
    steps: options.steps || [
      { type: 'bulkcmd', value: 'amlmmc key' },
      { type: 'writeLargeMemory', value: { address: 0, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } },
      { type: 'writeLargeMemory', value: { address: ROOT_AT, data: { filePath: 'rootfs.img' }, blockLength: 4096 } },
      { type: 'writeEnv', value: { filePath: 'env.txt' } },
      { type: 'bulkcmd', value: 'saveenv' }
    ]
  };
  hub.put('meta.json', JSON.stringify(meta)).put('bootfs.bin', bootfs).put('rootfs.img', rootfs).put('env.txt', env);
  return { bootfs, rootfs, env };
}

function flashed(w, files) {
  assert.equal(sha(w.device.storage.subarray(0, files.bootfs.length)), sha(files.bootfs));
  assert.equal(sha(w.device.storage.subarray(ROOT_AT, ROOT_AT + files.rootfs.length)), sha(files.rootfs));
}

function everyFileMatches(w, device) {
  for (const entry of fake.SMALL_PARTS) {
    assert.equal(sha(w.folder.bytes(entry.file)), sha(device.partition(entry.part)), entry.file);
  }
  assert.equal(sha(w.folder.bytes(RAW)), sha(device.storage.subarray(0, RAW_BYTES)));
  const sums = w.folder.text('sha256sums.txt').trim().split('\n');
  assert.equal(sums.length, 18);
  for (const line of sums) {
    const [sum, name] = line.split('  ');
    assert.equal(sum, sha(w.folder.bytes(name)), name);
  }
  assert.equal(w.folder.files.has('homie-backup.incomplete'), false);
}

async function backedUp(w) {
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  return device;
}

/* What the browser's storage holds about unfinished flashes: one note for each unit begun on. */
function notesKept() { return JSON.parse(globalThis.localStorage.getItem('homie.flasher.flash') || '[]'); }
function noteKept() { return notesKept()[0]; }
function keepNote(note) { globalThis.localStorage.setItem('homie.flasher.flash', JSON.stringify([note])); }

/* The commands that do something, without the ones that only prove the
 * answers line up. */
function real(commands) { return commands.filter((c) => c !== 'true' && c !== 'false'); }

function replyBytes(word) {
  const reply = new Uint8Array(512);
  for (let i = 0; i < word.length; i++) reply[i] = word.charCodeAt(i);
  return reply;
}

/* ---- the sums ---------------------------------------------------------- */

test('SHA-256 and CRC-32 agree with Node, however the input is cut up', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 70001]) {
    const bytes = crypto.randomBytes(length);
    assert.equal(new inner.Sha256().update(new Uint8Array(bytes)).hex(), sha(bytes), 'length ' + length);
  }
  const big = crypto.randomBytes(500000);
  const sum = new inner.Sha256();
  for (let at = 0; at < big.length;) {
    const take = 1 + crypto.randomInt(9000);
    sum.update(new Uint8Array(big.subarray(at, at + take)));
    at += take;
  }
  assert.equal(sum.hex(), sha(big));
  assert.equal(inner.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  // A sum can be asked for part-way and still go on.
  const going = new inner.Sha256().update(new Uint8Array(big.subarray(0, 70001)));
  assert.equal(going.soFar(), sha(big.subarray(0, 70001)));
  assert.equal(going.update(new Uint8Array(big.subarray(70001))).hex(), sha(big));
});

/* ---- what the flasher shares with the scripts and the real files -------- */

test('a backup holds the files scripts/flash-panel.sh insists on, and the start of storage', () => {
  const script = fs.readFileSync(path.join(REPO, 'scripts', 'flash-panel.sh'), 'utf8');
  const expected = /EXPECTED=\(([^)]*)\)/.exec(script)[1].trim().split(/\s+/).sort();
  inner.layout(null);
  const ours = flasher.backupFiles();
  inner.layout(fake.SMALL_LAYOUT);
  assert.equal(ours[0], 'storage-start.bin');
  assert.deepEqual(ours.slice(1, 18).sort(), expected);
  assert.deepEqual(ours.slice(18), ['sha256sums.txt', 'homie-backup.json']);
});

test('partition offsets and sizes match superbird-tool, when it has been fetched', (t) => {
  const file = path.join(REPO, 'tools', 'superbird-tool', 'superbird_partitions.py');
  if (!fs.existsSync(file)) return t.skip('run scripts/setup-flash-tools.sh to compare');
  const source = fs.readFileSync(file, 'utf8');
  for (const entry of inner.stock.parts) {
    const block = new RegExp("'" + entry.part + "':\\s*\\{([^}]*)\\}").exec(source)[1];
    assert.equal(Number(/'offset':\s*(\d+)/.exec(block)[1]), entry.offset, entry.part + ' offset');
    assert.equal(Number(/'size':\s*(\d+)/.exec(block)[1]), entry.sectors, entry.part);
    const alt = /'size_alt':\s*(\d+)/.exec(block);
    assert.equal(alt ? Number(alt[1]) : undefined, entry.altSectors, entry.part + ' alt');
  }
  // The start of storage is everything before the first partition the tools read after it.
  const after = inner.stock.parts.filter((p) => p.offset >= inner.stock.rawSectors).map((p) => p.offset);
  assert.equal(Math.min.apply(null, after), inner.stock.rawSectors);
  const reserved = /'reserved':\s*\{([^}]*)\}/.exec(source)[1];
  assert.equal(Number(/'offset':\s*(\d+)/.exec(reserved)[1]) * 512, inner.stock.tableAt);
});

test('the built installer, when there is one, is something flash() will take and a backup covers', (t) => {
  const out = path.join(REPO, 'firmware', 'out');
  if (!fs.existsSync(path.join(out, 'meta.json'))) return t.skip('run scripts/build-firmware.sh to compare');
  const meta = JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8'));
  const known = ['bulkcmd', 'writeLargeMemory', 'writeUserArea', 'writeEnv', 'log', 'wait'];
  const writes = [];
  for (const step of meta.steps) {
    assert.ok(known.indexOf(step.type) >= 0, step.type);
    if (step.type !== 'writeLargeMemory') continue;
    assert.equal(step.value.address % 512, 0);
    const size = fs.statSync(path.join(out, step.value.data.filePath)).size;
    assert.ok(step.value.address + size <= inner.stock.storageSectors * 512, step.value.data.filePath + ' fits');
    writes.push({ at: step.value.address, end: step.value.address + size });
  }
  // What is written before the first later partition lies inside the start-of-storage file.
  const head = writes.filter((w) => w.at < inner.stock.rawSectors * 512);
  assert.ok(head.length > 0 && head.every((w) => w.end <= inner.stock.rawSectors * 512));
});

test('the partition table in the built boot image reads as one', (t) => {
  const image = path.join(REPO, 'firmware', 'out', 'bootfs.bin');
  if (!fs.existsSync(image)) return t.skip('run scripts/build-firmware.sh to compare');
  const handle = fs.openSync(image, 'r');
  const bytes = new Uint8Array(24 + 32 * 40);
  fs.readSync(handle, bytes, 0, bytes.length, inner.stock.tableAt);
  fs.closeSync(handle);
  const entries = inner.readTable(bytes);
  assert.ok(entries, 'a table with a good sum');
  const names = entries.map((e) => e.name);
  assert.ok(names.indexOf('bootloader') >= 0 && names.indexOf('reserved') >= 0 && names.indexOf('env') >= 0);
  assert.equal(entries.find((e) => e.name === 'reserved').offset, inner.stock.tableAt);
  // A flashed panel has no "settings": that is why a re-flash cannot be matched to its backup.
  assert.equal(names.indexOf('settings'), -1);
});

test('the bootloader files on disk, when there are any, are the ones the flasher is pinned to', (t) => {
  const folder = path.join(REPO, 'firmware', 'out', 'boot');
  if (!fs.existsSync(path.join(folder, 'superbird.bootloader.img'))) return t.skip('run scripts/build-firmware.sh to compare');
  const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'flasher.js'), 'utf8');
  assert.ok(source.indexOf(sha(fs.readFileSync(path.join(folder, 'superbird.bl2.encrypted.bin')))) > 0);
  assert.ok(source.indexOf(sha(fs.readFileSync(path.join(folder, 'superbird.bootloader.img')))) > 0);
});

test('the saved environment of a real-shaped dump reads, and its checksum covers 64 KiB', () => {
  world();
  const dump = new Uint8Array(256 * 512);            // a partition much larger than the environment
  dump.set(fake.envImage({ a: '1', bootcmd: 'run x; run y' }));
  dump.set(fake.noise(1000, 3), 70000);               // what lies past it is not the environment's business
  const env = inner.readEnv(dump);
  assert.equal(env.crcOk, true);
  assert.equal(env.text, 'a=1\nbootcmd=run x; run y\n');
  dump[100] ^= 1;
  assert.equal(inner.readEnv(dump).crcOk, false);
});

/* ---- supported() ------------------------------------------------------- */

test('supported() says why not', () => {
  world();
  assert.deepEqual(flasher.supported(), { ok: true, reason: null });
  globalThis.showDirectoryPicker = undefined;
  assert.deepEqual(flasher.supported(), { ok: false, reason: 'no-files' });
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  assert.deepEqual(flasher.supported(), { ok: false, reason: 'no-webusb' });
  globalThis.isSecureContext = false;
  assert.deepEqual(flasher.supported(), { ok: false, reason: 'insecure' });
});

test('connect() refuses politely where the browser cannot do it', async () => {
  world();
  globalThis.isSecureContext = false;
  const error = await fails(flasher.connect(), 'unsupported');
  assert.equal(error.reason, 'insecure');
});

/* ---- connect() --------------------------------------------------------- */

test('connect: the person closes the chooser', async () => {
  const w = world();
  w.bus.pick = null;
  await fails(flasher.connect(), 'cancelled');
});

test('connect: a Car Thing already in burn mode is proven to answer in step', async () => {
  const w = world();
  const heard = [];
  const device = await flasher.connect({ onStatus: (s) => heard.push(s) });
  assert.equal(device.mode, 'burn');
  assert.equal(device.name, 'Car Thing');
  assert.deepEqual(w.device.commands, ['false', 'true', 'true', 'amlmmc part 1']);
  assert.deepEqual(heard, ['opening', 'ready']);
  await flasher.disconnect(device);
  assert.equal(w.device.opened, false);
});

test('connect: an answer nobody collected, left by whoever used it last, is cleared first', async () => {
  const w = world();
  w.device.inbox.push(replyBytes('success'));
  const device = await flasher.connect();
  assert.equal(device.mode, 'burn');
  assert.equal(w.device.inbox.length, 0);
});

test('connect: one that started up normally is named as such and left alone', async () => {
  const w = world({ device: { stage: 'normal' } });
  const device = await flasher.connect();
  assert.equal(device.mode, 'normal');
  assert.equal(w.device.opened, false);
  await fails(flasher.backup(device, { folder: w.folder }), 'unsupported');
});

test('connect: one that does not answer is unknown, and is not called ready', async () => {
  const w = world({ device: { faults: { refuse: /amlmmc part/ } } });
  const heard = [];
  const device = await flasher.connect({ onStatus: (s) => heard.push(s) });
  assert.equal(device.mode, 'unknown');
  assert.equal(w.device.opened, false);
  assert.equal(heard.indexOf('ready'), -1);
});

test('connect: something else has it', async () => {
  world({ device: { faults: { claimed: true } } });
  await fails(flasher.connect(), 'busy');
  world({ device: { faults: { locked: true } } });
  await fails(flasher.connect(), 'busy');
});

test('connect: from the ROM, the bootloader is handed over and it comes back in burn mode', async () => {
  const w = world({ device: { stage: 'rom' } });
  w.bus.keepsPermission = true;   // what a browser would do if the device had a serial number
  const heard = [];
  const device = await flasher.connect({ onStatus: (s) => heard.push(s) });
  assert.equal(device.mode, 'burn');
  assert.deepEqual(heard, ['opening', 'starting', 'restarting', 'ready']);
  assert.equal(w.device.stage, 'bl2');
  assert.equal(w.device.amlc.index, 6, 'all six stretches were accepted with good sums');
  assert.equal(w.device.gone, true);
  assert.deepEqual(real(w.device.successor.commands), ['amlmmc part 1']);
  assert.equal(w.bus.choosers, 1);
});

test('connect: the browser forgets it across the restart, so a second click is asked for', async () => {
  const w = world({ device: { stage: 'rom' } });
  const error = await fails(flasher.connect(), 'reconnect');
  assert.match(error.message, /once more/);
  // The second click: the person picks the Car Thing that came back.
  w.bus.pick = w.device.successor;
  const device = await flasher.connect();
  assert.equal(device.mode, 'burn');
  assert.equal(w.bus.choosers, 2);
});

test('connect: another Car Thing that was already plugged in is not mistaken for the one that restarted', async () => {
  const w = world({ device: { stage: 'rom' } });
  const bystander = new fake.FakeCarThing({ stage: 'burn', unit: 9 });
  w.bus.plug(bystander, true);    // permitted earlier, sitting in burn mode
  await fails(flasher.connect(), 'reconnect');
  assert.deepEqual(bystander.commands, []);
  assert.equal(bystander.opened, false);
});

test('connect: without the bootloader files on the hub, a ROM-mode Car Thing is not touched', async () => {
  const w = world({ device: { stage: 'rom' } });
  w.hub.files.delete('boot/superbird.bootloader.img');
  await fails(flasher.connect(), 'installer');
  assert.equal(w.device.opened, false);
  assert.equal(w.device.memoryWrites, 0);
});

test('connect: a bootloader file that is not the known one is never sent', async () => {
  const w = world({ device: { stage: 'rom' } });
  w.hub.put('boot/superbird.bootloader.img', fake.noise(200001, 99));
  const error = await fails(flasher.connect(), 'installer');
  assert.match(error.message, /not the bootloader file/);
  assert.equal(w.device.opened, false);
  assert.equal(w.device.memoryWrites, 0);
});

/* ---- backup() ---------------------------------------------------------- */

test('backup: the start of storage and every partition, read twice, on disk whole, with sums', async () => {
  const w = world();
  const device = await flasher.connect();
  const seen = [];
  const result = await flasher.backup(device, { folder: w.folder, onProgress: (p) => seen.push(p) });

  assert.equal(result.parts, 18);
  assert.equal(result.resumed, 0);
  const expected = [RAW].concat(fake.SMALL_PARTS.map((p) => p.file), ['env.txt', 'homie-backup.json', 'sha256sums.txt']).sort();
  assert.deepEqual(w.folder.names(), expected);

  // The start of storage, sector for sector, with the reserved area and its keys inside it.
  assert.equal(w.folder.bytes(RAW).length, RAW_BYTES);
  assert.equal(sha(w.folder.bytes(RAW)), sha(w.device.storage.subarray(0, RAW_BYTES)));
  // Twice for every chunk of it, twice each for the three small reads a unit is recognised by,
  // and once for the look at its partition table before anything else.
  assert.equal(w.device.readings.mem, 2 * Math.ceil(fake.SMALL_LAYOUT.rawSectors / 100) + 2 * 3 + 1);

  let bytes = RAW_BYTES;
  for (const entry of fake.SMALL_PARTS) {
    const onDevice = w.device.partition(entry.part);
    assert.equal(w.folder.bytes(entry.file).length, entry.sectors * 512, entry.file);
    assert.equal(sha(w.folder.bytes(entry.file)), sha(onDevice), entry.file);
    assert.equal(w.device.readings[entry.part], 2, entry.part + ' was read twice');
    bytes += onDevice.length;
  }
  const envText = w.folder.text('env.txt');
  assert.equal(envText, 'baudrate=115200\nbootcmd=run check_temp; run storeboot;\nfirstboot=0\npanel_type=none\n');
  assert.equal(result.bytes, bytes + envText.length);

  // The sums file is what `shasum -a 256 -c` reads.
  const sums = w.folder.text('sha256sums.txt').trim().split('\n');
  assert.equal(sums.length, 18);
  for (const line of sums) {
    const [sum, name] = line.split('  ');
    assert.equal(sum, sha(w.folder.bytes(name)), name);
  }
  const manifest = JSON.parse(w.folder.text('homie-backup.json'));
  assert.equal(manifest.complete, true);
  assert.equal(manifest.format, 2);
  assert.equal(manifest.parts.length, 18);
  assert.equal(manifest.unit, unitOf(w.device));
  assert.equal(result.unit, manifest.unit);
  assert.ok(manifest.table.some((e) => e.name === 'reserved'), 'the device\'s own partition table was read');

  // Progress: never backwards, counts all eighteen, ends at the total.
  assert.ok(seen.length > 40);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].done >= seen[i - 1].done, 'progress went backwards');
    assert.ok(seen[i].part >= seen[i - 1].part);
  }
  const last = seen[seen.length - 1];
  assert.equal(last.parts, 18);
  assert.equal(last.done, last.total);
  assert.deepEqual(Array.from(new Set(seen.map((p) => p.phase))).sort(), ['check', 'read']);
  assert.equal(flasher.backupStatus(device).parts, 18);
  assert.equal(flasher.backupStatus(device).thisDevice, true);

  // Nothing was sent that changes what is stored.
  const sent = real(w.device.commands);
  assert.ok(sent.every((c) => /^(amlmmc part 1|amlmmc key|amlmmc read |upload store |upload mem )/.test(c)), sent.join(' | '));
  assert.equal(w.device.writes, 0);
  assert.equal(w.device.envSaved, 0);
});

test('backup: copes with reads that come back shorter than asked', async () => {
  const w = world({ device: { faults: { dribble: 3000 } } });
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  assert.equal(sha(w.folder.bytes('system_a.ext2')), sha(w.device.partition('system_a')));
});

test('backup: the smaller "data" partition is found and backed up at its own size', async () => {
  const w = world({ device: { dataAlt: true } });
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  assert.equal(w.folder.bytes('data.ext4').length, 390 * 512);
  assert.equal(sha(w.folder.bytes('data.ext4')), sha(w.device.partition('data')));
});

test('backup: the same, when the bootloader goes quiet instead of refusing the size', async () => {
  const w = world({ device: { dataAlt: true, faults: { quietProbe: true } } });
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  assert.equal(w.folder.bytes('data.ext4').length, 390 * 512);
});

test('backup: an answer that arrives after its asker gave up is not taken for the next one', async () => {
  // The answer to the size question ("failed") is held back and comes out
  // with the next command. Read one late, every later answer would be the
  // one before it: the sizes, and then the readings, would all be wrong.
  const w = world({ device: { dataAlt: true, faults: { late: /amlmmc read data/ } } });
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  assert.equal(w.folder.bytes('data.ext4').length, 390 * 512);
  assert.equal(sha(w.folder.bytes('data.ext4')), sha(w.device.partition('data')));
  assert.equal(w.device.inbox.length, 0);
});

test('backup: a start of storage that is not one is refused', async () => {
  // The same stale memory handed out whatever was asked for: two readings agree, and both are wrong.
  // The first look at where the table belongs already finds nothing there.
  const w = world({ device: { faults: { sameMemory: true } } });
  const stale = await fails(flasher.backup(await flasher.connect(), { folder: w.folder }), 'unsupported');
  assert.equal(stale.unplaced, true);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  assert.equal(flasher.backupStatus(), null);

  // A table that was there at that first look and is not in the file that was then read: the file is what counts.
  const w1 = world();
  let spoiled = false;
  const error = await fails(flasher.backup(await flasher.connect(), { folder: w1.folder, onProgress: (p) => {
    if (!spoiled && p.name === RAW && p.partDone > 0) { spoiled = true; w1.device.storage.fill(0xee, TABLE_AT, TABLE_AT + 64); }
  } }), 'verify');
  assert.equal(spoiled, true);
  assert.match(error.message, /partition table/);
  assert.equal(w1.folder.files.has('homie-backup.json'), false);

  // A device with nothing where the partition table belongs: said at once, before any long read.
  const w2 = world({ device: { noTable: true } });
  const none = await fails(flasher.backup(await flasher.connect(), { folder: w2.folder }), 'unsupported');
  assert.equal(none.unplaced, true);
  assert.equal(w2.device.readings.mem, 1, 'one look at where the table belongs, and no more');
  assert.equal(w2.folder.files.has('homie-backup.json'), false);
});

test('backup: the start of storage must agree with the partitions that lie inside it', async () => {
  // Raw reads that are right where the table is and wrong elsewhere would
  // pass every other check. The env partition, read the proven way, says otherwise.
  const w = world();
  const device = await flasher.connect();
  const obey = w.device.obey.bind(w.device);
  w.device.obey = function (line) {
    const ok = obey(line);
    // Sectors 400 to 499 come back from the raw read with one byte changed, every time.
    if (/^amlmmc read 1 0x13000000 0x190 /.test(line)) w.device.stageMemory[40 * 512] ^= 0x10;
    return ok;
  };
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.match(error.message, /storage-start\.bin and env\.dump/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
});

test('backup: a table that is not the original one, whole, stops it at once, and says which kind it is', async () => {
  // The table this hub's installer writes, as on a unit already flashed: the flag flash() uses.
  const w2 = world({ device: { tableEntries: INSTALLER_ENTRIES } });
  installer(w2.hub);
  const device2 = await flasher.connect();
  const error = await fails(flasher.backup(device2, { folder: w2.folder }), 'unsupported');
  assert.equal(error.unmatched, true);
  assert.match(error.message, /nothing of its original software left/);
  assert.equal(w2.device.readings.mem, 1);
  assert.equal(w2.folder.files.has('homie-backup.json'), false);

  // Any other table, or the same one with no hub to say it is the installer's: it cannot be placed.
  for (const make of [
    () => { const w = world({ device: { tableEntries: INSTALLER_ENTRIES.concat([{ name: 'extra', offset: 700 * 512, size: 512 }]) } }); installer(w.hub); return w; },
    () => world({ device: { tableEntries: INSTALLER_ENTRIES } }),
    // the original table with one partition gone from it
    () => { const w = world({ device: { tableEntries: stockEntries().filter((entry) => entry.name !== 'misc') } }); installer(w.hub); return w; }
  ]) {
    const w = make();
    const other = await fails(flasher.backup(await flasher.connect(), { folder: w.folder }), 'unsupported');
    assert.equal(other.unplaced, true);
    assert.ok(!other.unmatched);
    assert.equal(w.device.readings.mem, 1, 'one look, and no long read');
  }

  // The original table, every partition where it belongs, but one of a size this page does not read by:
  // found once the start of storage is in.
  const w3 = world({ device: { tableEntries: stockEntries().map((entry) => (entry.name === 'misc' ? Object.assign({}, entry, { size: 8 * 512 }) : entry)) } });
  const odd = await fails(flasher.backup(await flasher.connect(), { folder: w3.folder }), 'unsupported');
  assert.match(odd.message, /already have been flashed/);
  assert.match(odd.detail, /misc is/);
  assert.equal(w3.folder.files.has('homie-backup.json'), false);
});

test('backup: startup settings with a byte that is not plain text are kept as they are', async () => {
  const w = world();
  const at = w.device.layout.env.offset;
  const image = fake.envImage({ bootcmd: 'run storeboot', note: 'caf\u00e9' });
  w.device.storage.set(image, at);
  await flasher.backup(await flasher.connect(), { folder: w.folder });
  assert.deepEqual(Array.from(w.folder.bytes('env.txt').slice(-10)), [0x6e, 0x6f, 0x74, 0x65, 0x3d, 0x63, 0x61, 0x66, 0xe9, 0x0a]);
});

test('backup: unplugged part-way is a clean "lost", and leaves no backup behind', async () => {
  const w = world({ device: { faults: { unplugAtUploadByte: 150000 } } });
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.equal(error.replug, true);
  assert.match(error.message, /unplugged/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  assert.equal(w.folder.files.has('sha256sums.txt'), false);
  assert.equal(w.folder.files.has('homie-backup.incomplete'), true);
  assert.equal(flasher.backupStatus(), null);
  installer(w.hub);
  assert.equal((await fails(flasher.flash(device, { base: BASE }), 'lost')).wrote, false);
  await fails(flasher.checkBackup(w.folder), 'verify');
});

test('backup: a device that goes silent mid-piece is given up on, not waited for', async () => {
  const w = world({ device: { faults: { silentAtUploadByte: 300000, deaf: true, resetFails: true } } });
  const device = await flasher.connect();
  const started = Date.now();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.ok(Date.now() - started < 3000);
  assert.equal(error.timedOut, true);
  assert.equal(w.device.opened, false, 'the device was closed to abandon the read');
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  // What had arrived of the unfinished file is not left under its name.
  assert.ok(!w.folder.bytes(RAW) || w.folder.bytes(RAW).length === 0);
  // The session is finished: the next call does not hang either.
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
});

test('backup: a whole-partition read that stalls is carried on chunk by chunk without a replug, if the device can be roused', async () => {
  // Silent half-way through a piece, but still listening: the gentle way back is enough.
  const w = world({ device: { faults: { silentAtUploadByte: 300000 } } });
  const result = await flasher.backup(await flasher.connect(), { folder: w.folder });
  assert.equal(result.recovered, 1);
  assert.equal(result.chunked, true);
  assert.equal(w.device.gone, false);
  assert.equal(w.device.resets || 0, 0);
  everyFileMatches(w, w.device);

  // More than was asked for, the "overflow" a poor link gave the Python tool, in the middle of a big partition.
  const w2 = world({ device: { faults: { overflowAtUploadByte: 1900000 } } });
  const result2 = await flasher.backup(await flasher.connect(), { folder: w2.folder });
  assert.equal(result2.recovered, 1);
  everyFileMatches(w2, w2.device);
  assert.equal(w2.device.readings.settings, 2, 'what was already done whole was not done again');
});

test('backup: an announcement that makes no sense stops it', async () => {
  const w = world({ device: { faults: { badAnnouncementAt: 1 } } });
  const device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
});

test('backup: one flipped bit on the way is caught by the second reading', async () => {
  const w = world({ device: { faults: { flipOnce: { part: 'system_b', offset: 77777, reading: 1 } } } });
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.match(error.message, /system_b/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
});

test('backup: and one flipped on the second reading is caught too', async () => {
  const w = world({ device: { faults: { flipOnce: { part: 'boot_a', offset: 5, reading: 2 } } } });
  const device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'verify');
});

test('backup: startup settings whose own checksum is wrong fail the backup', async () => {
  // Both readings would agree, so only the content can give this away.
  const w = world();
  w.device.storage[w.device.layout.env.offset + 20] ^= 0x40;
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.match(error.message, /startup settings/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  assert.equal(flasher.backupStatus(), null);
});

test('backup: two readings that agree but are not what they should be are refused', async () => {
  // One blank copy of a pair is normal; both blank means the reading is wrong.
  const w = world({ device: { blank: ['system_b', 'boot_a'] } });
  await flasher.backup(await flasher.connect(), { folder: w.folder });

  const w2 = world({ device: { blank: ['system_a', 'system_b'] } });
  const error = await fails(flasher.backup(await flasher.connect(), { folder: w2.folder }), 'verify');
  assert.match(error.message, /system partition/);

  const w3 = world({ device: { blank: ['settings'] } });
  await fails(flasher.backup(await flasher.connect(), { folder: w3.folder }), 'verify');
});

test('backup: a full disk', async () => {
  const w = world();
  w.folder.fullAfter = 200000;
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'disk');
  assert.match(error.message, /full/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  // The device was in the middle of sending, so this connection is over too.
  assert.equal(error.replug, true);
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
});

test('backup: a file that reaches the disk short', async () => {
  const w = world();
  w.folder.loseTailOf = 'logo.dump';
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.match(error.message, /logo\.dump/);
});

test('backup: never over a finished backup', async () => {
  const w = world();
  const device = await backedUp(w);
  await fails(flasher.backup(device, { folder: w.folder }), 'exists');
  // Nor over a folder of the same files made by the script.
  const scripted = new fake.FakeFolder();
  scripted.files.set('boot_a.dump', new Uint8Array(10));
  await fails(flasher.backup(device, { folder: scripted }), 'exists');
});

/* ---- backup(): picking up after a dropped link, and chunk by chunk ------ */

const DATA_AT = 2184;   // the pretend "data" partition's first sector; chunks are 100 sectors

test('backup, chunk by chunk: the same eighteen files, every chunk read twice', async () => {
  const w = world();
  const device = await flasher.connect();
  const seen = [];
  const result = await flasher.backup(device, { folder: w.folder, chunked: true, onProgress: (p) => seen.push(p) });
  assert.equal(result.parts, 18);
  assert.equal(result.chunked, true);
  assert.equal(result.recovered, 0);
  everyFileMatches(w, w.device);
  assert.equal(result.unit, unitOf(w.device));

  // Each chunk of "data" was fetched from storage twice (its first also once more, to recognise the unit).
  assert.equal(w.device.sectorReads[DATA_AT + 100], 2);
  assert.equal(w.device.sectorReads[DATA_AT + 500], 2);
  // Small partitions were also read whole by name, once, as a second opinion; big ones were not.
  for (const part of ['bootloader', 'env', 'fip_a', 'fip_b', 'logo', 'dtbo_a', 'vbmeta_b', 'boot_a', 'misc']) {
    assert.equal(w.device.readings[part], 1, part);
  }
  for (const part of ['system_a', 'system_b', 'settings', 'data']) assert.equal(w.device.readings[part], undefined, part);

  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].done >= seen[i - 1].done, 'progress went backwards');
  assert.equal(seen[seen.length - 1].done, seen[seen.length - 1].total);
  const sent = real(w.device.commands);
  assert.ok(sent.every((c) => /^(amlmmc part 1|amlmmc key|amlmmc read |upload store |upload mem )/.test(c)), sent.join(' | '));
  assert.equal(w.device.writes, 0);
  assert.equal(flasher.backupStatus(device).thisDevice, true);
});

test('backup, chunk by chunk: a stall the device recovers from costs one chunk and no replug', async () => {
  const w = world({ device: { faults: { stallAtSector: DATA_AT + 200 } } });
  const device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder, chunked: true });
  assert.equal(result.recovered, 1);
  assert.equal(w.device.gone, false);
  everyFileMatches(w, w.device);
  // The chunk that stalled was asked for again; its neighbours were not.
  assert.equal(w.device.sectorReads[DATA_AT + 200], 3);
  assert.equal(w.device.sectorReads[DATA_AT + 300], 2);
});

test('backup, chunk by chunk: a device that only a USB reset rouses is reset, and no replug is needed', async () => {
  const w = world({ device: { faults: { stuckAtSector: DATA_AT + 200 } } });
  const device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder, chunked: true });
  assert.equal(result.recovered, 1);
  assert.equal(w.device.resets, 1);
  assert.equal(w.device.gone, false);
  everyFileMatches(w, w.device);
});

test('backup, chunk by chunk: when nothing rouses it, the failure says what was tried', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 200, resetFails: true } } });
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  assert.equal(error.replug, true);
  assert.match(error.stalledOn, /bulk in|control in/);
  assert.match(error.tried, /reopened; still silent; reset failed/);
  assert.match(error.detail, /stalled on a/);
});

test('backup, chunk by chunk: the pause between commands inside a chunk can be shortened on its own', async () => {
  const w = world({ times: { afterCommandMs: 40, chunkPauseMs: 0 } });
  const device = await flasher.connect();
  const started = Date.now();
  await flasher.backup(device, { folder: w.folder, chunked: true });
  // Over two hundred commands sit inside chunks; at 40 ms each they alone would take eight seconds.
  assert.ok(Date.now() - started < 6000, 'took ' + (Date.now() - started) + ' ms');
  everyFileMatches(w, w.device);
});

test('backup, chunk by chunk: a device that stops for good is picked up after a replug where it left off', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  assert.equal(error.replug, true);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  // It says what is safe: seventeen of the eighteen files, and three chunks of the last.
  assert.deepEqual(error.kept, { files: 17, of: 18, bytes: 3 * 100 * 512, file: 'data.ext4' });
  assert.deepEqual(await flasher.backupProgress(w.folder), error.kept);
  assert.equal(await flasher.backupProgress(new fake.FakeFolder()), null);

  const again = replug(w);
  device = await flasher.connect();
  const seen = [];
  const result = await flasher.backup(device, { folder: w.folder, onProgress: (p) => seen.push(p) });
  assert.equal(result.chunked, true, 'a try that follows a drop goes chunk by chunk without being told');
  assert.equal(result.resumed, 16, 'every finished file was kept');
  assert.equal(result.carried, 3 * 100 * 512, 'and three chunks of the file in flight');
  everyFileMatches(w, again);
  // Of "data", the chunks already on disk were each looked at once, to hold the file against the device
  // (the first twice more, to recognise the unit); only the chunks not yet written were read afresh.
  assert.equal(again.sectorReads[DATA_AT], 3);
  assert.equal(again.sectorReads[DATA_AT + 100], 1);
  assert.equal(again.sectorReads[DATA_AT + 200], 1);
  assert.equal(again.sectorReads[DATA_AT + 300], 2);
  assert.equal(again.sectorReads[DATA_AT + 500], 2);
  assert.deepEqual(Object.keys(again.readings), ['mem'], 'nothing was read whole by name the second time');
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].done >= seen[i - 1].done);
  assert.equal(flasher.backupStatus(device).thisDevice, true);
});

test('backup: a try that follows a dropped link keeps what was verified and goes on chunk by chunk', async () => {
  // Dropped in the middle of the system partitions, where a real unit's link gave out.
  const w = world({ device: { faults: { unplugAtUploadByte: 1900000 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  const done = Object.keys(w.device.readings).filter((p) => w.device.readings[p] === 2);
  assert.ok(done.indexOf('settings') >= 0 && done.length >= 4, 'some parts were finished: ' + done.join(' '));

  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.chunked, true);
  assert.ok(result.resumed >= 4, 'kept ' + result.resumed);
  assert.equal(again.readings.settings, undefined, 'kept, not read again');
  assert.equal(again.readings.bootloader, undefined);
  everyFileMatches(w, again);
});

test('backup: a different Car Thing plugged in for the second try is not given the first one\'s work, nor is that work thrown away unasked', async () => {
  for (const options of [
    { unit: 5 },                 // another unit altogether
    { unit: 0, keyUnit: 4 },     // the same settings and data, other keys
    { unit: 6, keyUnit: 0 }      // the same keys, other settings and data
  ]) {
    const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
    let device = await flasher.connect();
    await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
    const first = w.device;
    const before = sha(w.folder.bytes('system_a.ext2'));

    const other = otherUnit(w, options.unit, options);
    device = await flasher.connect();
    const error = await fails(flasher.backup(device, { folder: w.folder }), 'changed');
    assert.equal(error.startOver, true);
    assert.equal(sha(w.folder.bytes('system_a.ext2')), before, 'nothing in the folder was touched');
    assert.ok(JSON.parse(w.folder.text('homie-backup.incomplete')).records['system_a.ext2'], 'and the note of what was done is still there');

    // Said out loud, it starts again from the beginning with this one.
    const result = await flasher.backup(device, { folder: w.folder, startOver: true });
    assert.equal(result.resumed, 0, JSON.stringify(options));
    assert.equal(result.carried, 0, JSON.stringify(options));
    everyFileMatches(w, other);
    assert.equal(result.unit, unitOf(other));
    assert.equal(other.sectorReads[DATA_AT + 100], 2, 'read from the start');
    assert.notEqual(unitOf(other), unitOf(first));
  }
});

test('backup: the same Car Thing after a normal start in between is "changed" too, and the right one plugged back in carries on', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  const storage = w.device.storage.slice();

  // It started up normally: its settings filesystem was mounted, which rewrites the start of it.
  let again = replug(w);
  again.storage[again.layout.settings.offset + 1024 + 52] += 1;    // a mount count going up
  device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'changed');

  // Had it been the wrong unit on the cable, plugging the right one back carries straight on.
  w.device.storage.set(storage);
  again = replug(w);
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.resumed, 16);
  assert.equal(result.carried, 3 * 100 * 512);
  everyFileMatches(w, again);
});

test('backup: the page being closed mid-file costs only what was read since the last save', async () => {
  const w = world();
  let device = await flasher.connect();
  // The page dies some way into the last and largest file: from then on nothing is written or saved.
  const seen = [];
  const running = flasher.backup(device, { folder: w.folder, chunked: true, onProgress: (p) => {
    seen.push(p);
    if (p.name === 'data.ext4' && p.partDone > 0.9 * 5 * 100 * 512 / 2 && w.folder.killAfter === null) w.folder.killAfter = w.folder.written;
  } });
  await fails(running, 'disk');
  const note = JSON.parse(w.folder.text('homie-backup.incomplete'));
  assert.equal(note.flight.file, 'data.ext4');
  assert.equal(note.flight.written % (2 * 100 * 512), 0, 'saved on a boundary');
  assert.ok(note.flight.written >= 2 * 100 * 512);

  // A new page: nothing in memory, the same folder picked again.
  w.folder.killAfter = null;
  w.folder.killed = false;
  inner.forgetBackups();
  const again = replug(w);
  device = await flasher.connect();
  const statuses = [];
  const result = await flasher.backup(device, { folder: w.folder, onStatus: (status, more) => statuses.push([status, more]) });
  assert.equal(result.resumed, 16);
  assert.equal(result.carried, note.flight.written);
  assert.equal(again.sectorReads[DATA_AT + 100], 1, 'what was saved was looked at once, not read afresh');
  everyFileMatches(w, again);
  assert.deepEqual(statuses[0], ['kept', { files: 16, bytes: note.flight.written }]);
  assert.equal(statuses[1][0], 'chunked');
});

test('backup: a note in the folder is not believed over the files beside it', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  // The part of the file in flight that is on disk is not what the note says it is.
  w.folder.bytes('data.ext4')[5] ^= 1;
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.resumed, 16);
  assert.equal(again.sectorReads[DATA_AT + 100], 2, 'the file in flight was read again from its start');
  everyFileMatches(w, again);
});

test('while a job runs the browser is made to ask before the page is left, and the page hears of stalls', async () => {
  const listening = [];
  globalThis.addEventListener = (type, fn) => listening.push([type, fn]);
  globalThis.removeEventListener = (type, fn) => {
    const at = listening.findIndex((l) => l[0] === type && l[1] === fn);
    if (at >= 0) listening.splice(at, 1);
  };
  try {
    const w = world({ device: { faults: { stallAtSector: DATA_AT + 200 } } });
    const device = await flasher.connect();
    const statuses = [];
    let guarded = false;
    await flasher.backup(device, { folder: w.folder, chunked: true,
      onStatus: (status) => statuses.push(status),
      onProgress: () => { guarded = guarded || listening.some((l) => l[0] === 'beforeunload'); } });
    assert.equal(guarded, true);
    assert.equal(listening.length, 0, 'and stops asking once the job is over');
    assert.deepEqual(statuses, ['chunked', 'stalled', 'recovered']);
    const event = { preventDefault() { this.prevented = true; } };
  } finally {
    delete globalThis.addEventListener;
    delete globalThis.removeEventListener;
  }
});

test('backup: carried on, every file kept is held against the Car Thing itself, wherever it changed', async () => {
  // Places the quick look at the start of two partitions never reaches.
  const spots = {
    'the settings partition, past its first chunk': (d) => d.layout.settings.offset + 150 * 512 + 7,
    'a small partition': (d) => d.layout.misc.offset + 100,
    'a system partition': (d) => d.layout.system_a.offset + 150 * 512,
    'the start of storage, outside every partition': () => 300 * 512 + 5,
    'the part of the file in flight already on disk': () => (DATA_AT + 150) * 512
  };
  for (const name of Object.keys(spots)) {
    const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
    let device = await flasher.connect();
    await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
    const again = replug(w);
    again.storage[spots[name](again)] ^= 0x01;
    device = await flasher.connect();
    const error = await fails(flasher.backup(device, { folder: w.folder }), 'changed');
    assert.equal(error.startOver, true, name);
    assert.equal(w.folder.files.has('homie-backup.json'), false, name);
    // Nothing made is accepted, so nothing can be flashed on the strength of it.
    await fails(flasher.flash(device, { base: BASE }), 'no-backup');

    // Told to begin afresh, it keeps nothing and ends with what is on the device now.
    const result = await flasher.backup(device, { folder: w.folder, startOver: true });
    assert.equal(result.resumed, 0, name);
    assert.equal(result.carried, 0, name);
    everyFileMatches(w, again);
  }
});

test('backup: a kept file altered on disk, with the note altered to match, is still not taken for the device\'s', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  w.folder.bytes('misc.dump')[9] ^= 0xff;
  const note = JSON.parse(w.folder.text('homie-backup.incomplete'));
  note.records['misc.dump'].sha256 = sha(w.folder.bytes('misc.dump'));
  w.folder.files.set('homie-backup.incomplete', new TextEncoder().encode(JSON.stringify(note)));
  replug(w);
  device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'changed');
  assert.equal(w.folder.files.has('homie-backup.json'), false);
});

test('backup: the largest kept files are held against the device at their ends and at places between, not whole', async () => {
  // Smaller chunks, and every file treated as a large one, so that there is a middle to leave out.
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } },
    times: { rawChunkBytes: 20 * 512, recheckWholeBytes: 0, recheckSamples: 2 } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  const random = Math.random;
  try {
    Math.random = () => 0.5;
    const system = fake.SMALL_LAYOUT.parts.find((part) => part.part === 'system_a');   // 301 sectors: 16 chunks of 20

    let again = replug(w);
    again.storage[(system.offset + 285) * 512 + 3] ^= 0x01;       // in its last chunk but one
    device = await flasher.connect();
    await fails(flasher.backup(device, { folder: w.folder }), 'changed');
    again.storage[(system.offset + 285) * 512 + 3] ^= 0x01;

    again = replug(w);
    device = await flasher.connect();
    const result = await flasher.backup(device, { folder: w.folder });
    assert.equal(result.resumed, 16);
    assert.ok(again.sectorReads[system.offset] >= 1, 'its first chunk');
    assert.ok(again.sectorReads[system.offset + 300] >= 1, 'its last');
    assert.ok(again.sectorReads[system.offset + 160] >= 1, 'one picked between');
    assert.equal(again.sectorReads[system.offset + 60], undefined, 'and not the rest');
    everyFileMatches(w, again);
  } finally {
    Math.random = random;
  }
});

test('backup: a kept file that changed on disk in the meantime is made again', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  w.folder.bytes('boot_b.dump')[9] ^= 0xff;
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.resumed, 15);
  everyFileMatches(w, again);
});

test('backup, chunk by chunk: two readings of a chunk that differ are read again; ones that never agree stop it', async () => {
  const w = world({ device: { faults: { corruptSector: { sector: DATA_AT + 100, times: 1 } } } });
  await flasher.backup(await flasher.connect(), { folder: w.folder, chunked: true });
  everyFileMatches(w, w.device);
  assert.equal(w.device.sectorReads[DATA_AT + 100], 4);

  const w2 = world({ device: { faults: { corruptSector: { sector: DATA_AT + 100, times: 50 } } } });
  const error = await fails(flasher.backup(await flasher.connect(), { folder: w2.folder, chunked: true }), 'verify');
  assert.match(error.message, /keep coming out different/);
  assert.equal(w2.folder.files.has('homie-backup.json'), false);
});

test('backup, chunk by chunk: the two ways of reading must agree where both are used', async () => {
  // A partition inside the start of storage, read by name, differs from the raw file.
  const w = world({ device: { faults: { flipOnce: { part: 'fip_b', offset: 77, reading: 1 } } } });
  const error = await fails(flasher.backup(await flasher.connect(), { folder: w.folder, chunked: true }), 'verify');
  assert.match(error.message, /fip_b.*do not agree/);

  // A small partition outside it, built from chunks, differs from its reading by name.
  const w2 = world({ device: { faults: { flipOnce: { part: 'boot_b', offset: 300, reading: 1 } } } });
  const error2 = await fails(flasher.backup(await flasher.connect(), { folder: w2.folder, chunked: true }), 'verify');
  assert.match(error2.message, /boot_b.*do not agree/);
  assert.equal(w2.folder.files.has('homie-backup.json'), false);
});

test('backup, chunk by chunk: stopping between chunks leaves the connection usable, and it carries on', async () => {
  const w = world();
  const device = await flasher.connect();
  const stop = new AbortController();
  const running = flasher.backup(device, { folder: w.folder, chunked: true, signal: stop.signal,
    onProgress: (p) => { if (p.name === 'data.ext4' && p.phase === 'read' && p.partDone > 100000) stop.abort(); } });
  const error = await fails(running, 'cancelled');
  assert.ok(!error.replug);
  assert.equal(w.device.opened, true);
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.chunked, true);
  assert.ok(result.carried > 0);
  everyFileMatches(w, w.device);
});

test('backup: one job at a time', async () => {
  const w = world();
  const device = await flasher.connect();
  const first = flasher.backup(device, { folder: w.folder });
  await fails(flasher.backup(device, { folder: new fake.FakeFolder() }), 'busy');
  await first;
});

test('backup: stopping in the middle of a reading ends the session, since the device is still sending', async () => {
  const w = world();
  const device = await flasher.connect();
  const stop = new AbortController();
  const running = flasher.backup(device, { folder: w.folder, signal: stop.signal,
    onProgress: (p) => { if (p.name === 'system_a.ext2' && p.phase === 'read' && p.partDone > 70000) stop.abort(); } });
  const error = await fails(running, 'cancelled');
  assert.equal(error.replug, true);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  assert.equal(w.device.opened, false);
  const sent = w.device.commands.length;
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.equal(w.device.commands.length, sent, 'a device left mid-reading is not spoken to again');
});

/* ---- checkBackup() ----------------------------------------------------- */

test('checkBackup: a folder this page made is accepted, and a changed byte is not', async () => {
  const w = world();
  await backedUp(w);
  inner.forgetBackups();
  const result = await flasher.checkBackup(w.folder);
  assert.equal(result.parts, 18);
  assert.equal(result.checksums, true);
  assert.equal(result.unit, unitOf(w.device));
  assert.equal(flasher.backupStatus().thisDevice, false);

  inner.forgetBackups();
  w.folder.bytes('misc.dump')[100] ^= 0xff;
  const error = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.match(error.message, /misc\.dump/);
  assert.equal(flasher.backupStatus(), null);
});

test('checkBackup: a folder with no checksums does not unlock flashing', async () => {
  const w = world();
  installer(w.hub);
  await backedUp(w);
  const sums = w.folder.text('sha256sums.txt');
  w.folder.files.delete('sha256sums.txt');
  w.folder.files.delete('homie-backup.json');
  inner.forgetBackups();
  replug(w);
  const device = await flasher.connect();

  const error = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.equal(error.needsSums, true);
  assert.equal(flasher.backupStatus(), null);
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(w.device.writes, 0);

  // With the checksum file kept beside the folder it is accepted; with a wrong one it is not.
  await fails(flasher.checkBackup(w.folder, { sums: sums.replace(/^[0-9a-f]{4}/, 'ffff') }), 'verify');
  assert.equal((await flasher.checkBackup(w.folder, { sums })).checksums, true);
});

test('checkBackup: a folder without the start of storage is not a complete backup', async () => {
  // What the command-line script makes: seventeen files, none of them the region the installer overwrites.
  const w = world();
  await backedUp(w);
  const sums = w.folder.text('sha256sums.txt');
  w.folder.files.delete(RAW);
  inner.forgetBackups();
  const error = await fails(flasher.checkBackup(w.folder, { sums }), 'verify');
  assert.equal(error.incomplete, true);
  assert.match(error.message, /storage-start\.bin/);
  assert.equal(flasher.backupStatus(), null);
});

test('checkBackup: a start of storage that is empty, or disagrees with the files beside it, unlocks nothing', async () => {
  const sumsFor = (folder) => folder.names().filter((n) => !/^(sha256sums\.txt|homie-backup\.json)$/.test(n))
    .map((n) => sha(folder.bytes(n)) + '  ' + n + '\n').join('');
  const w = world();
  installer(w.hub);
  await backedUp(w);
  inner.forgetBackups();
  replug(w);
  const device = await flasher.connect();

  // All zeros, with checksums that say so.
  const good = w.folder.bytes(RAW);
  w.folder.files.set(RAW, new Uint8Array(RAW_BYTES));
  w.folder.files.delete('homie-backup.json');
  w.folder.files.set('sha256sums.txt', new TextEncoder().encode(sumsFor(w.folder)));
  const empty = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.match(empty.message, /partition table/);

  // A table in place, but the stretch that is also fip_a says something else.
  const wrong = good.slice();
  wrong[704 * 512 + 9] ^= 1;
  w.folder.files.set(RAW, wrong);
  w.folder.files.set('sha256sums.txt', new TextEncoder().encode(sumsFor(w.folder)));
  const differs = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.match(differs.message, /storage-start\.bin and fip_a\.dump/);

  assert.equal(flasher.backupStatus(), null);
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(w.device.writes, 0);

  // Put back as it was, it is accepted.
  w.folder.files.set(RAW, good);
  w.folder.files.set('sha256sums.txt', new TextEncoder().encode(sumsFor(w.folder)));
  assert.equal((await flasher.checkBackup(w.folder)).unit, unitOf(w.device));
});

test('checkBackup: missing, mis-sized and damaged files are named', async () => {
  const w = world();
  await backedUp(w);
  inner.forgetBackups();
  const keep = w.folder.bytes('fip_b.dump');
  w.folder.files.delete('fip_b.dump');
  assert.match((await fails(flasher.checkBackup(w.folder), 'verify')).message, /fip_b\.dump is missing/);
  w.folder.files.set('fip_b.dump', new Uint8Array(100));
  assert.match((await fails(flasher.checkBackup(w.folder), 'verify')).message, /fip_b\.dump is the wrong size/);
  w.folder.files.set('fip_b.dump', keep);
  w.folder.bytes('env.dump')[30] ^= 1;
  assert.match((await fails(flasher.checkBackup(w.folder), 'verify')).message, /env\.dump is damaged/);
});

/* ---- flash(): which Car Thing ------------------------------------------ */

test('flash: refuses without a backup, having only looked at what kind of unit it is', async () => {
  const w = world();
  installer(w.hub);
  const device = await flasher.connect();
  const before = w.device.commands.length;
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(error.otherUnit, true, 'its own software is still on it');
  assert.equal(error.wrote, false);
  assert.match(error.message, /Back this one up first/);
  // It was read, to say which of the three kinds it is, and sent nothing that changes anything.
  assert.ok(real(w.device.commands.slice(before)).every((c) => /^(amlmmc key|amlmmc part 1|amlmmc read 1 |upload mem |upload store settings )/.test(c)),
    real(w.device.commands.slice(before)).join(' | '));
  assert.equal(w.device.memoryWrites, 0);
  assert.equal(w.hub.requests ? w.hub.requests.length : 0, 0, 'and the hub was not asked for anything');
  assert.equal(w.device.writes, 0);
  assert.equal(w.device.memoryWrites, 0);
});

test('flash: a backup of one Car Thing does not unlock another', async () => {
  const w = world();
  installer(w.hub);
  await backedUp(w);                       // unit A, backed up on this page

  const other = otherUnit(w, 7);           // unit B, plugged in instead
  const device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(error.otherUnit, true);
  assert.match(error.message, /Back this one up first/);
  assert.equal(other.writes, 0);
  assert.equal(other.memoryWrites, 0);
  assert.ok(real(other.commands).every((c) => /^(amlmmc part 1|amlmmc key|amlmmc read 1 |upload mem |upload store settings )/.test(c)), real(other.commands).join(' | '));

  // Saying it is a re-flash does not help: its own software is plainly still there.
  await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(other.writes, 0);

  // Nor does pointing at unit A's folder again.
  await flasher.checkBackup(w.folder);
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(other.writes, 0);
});

test('flash: the same Car Thing, unplugged and plugged back in, is recognised by what is on it', async () => {
  const w = world();
  const files = installer(w.hub);
  await backedUp(w);
  const again = replug(w);
  const device = await flasher.connect();
  assert.equal(flasher.backupStatus(device).thisDevice, false);
  const seen = [];
  const result = await flasher.flash(device, { base: BASE, onProgress: (p) => seen.push(p) });
  assert.equal(result.matched, 'backup');
  assert.equal(again.readings.settings, 1);
  assert.ok(seen.some((p) => p.step === 0 && /Car Thing that was backed up/.test(p.label)));
  flashed(w, files);
});

test('flash: a backup the person pointed at unlocks the Car Thing it came from', async () => {
  const w = world();
  const files = installer(w.hub);
  await backedUp(w);
  inner.forgetBackups();                   // a new page load: nothing is remembered
  replug(w);
  const device = await flasher.connect();
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  await flasher.checkBackup(w.folder);
  const result = await flasher.flash(device, { base: BASE });
  assert.equal(result.matched, 'backup');
  flashed(w, files);
});

test('flash: a part-written Car Thing can only be flashed again by saying so', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });          // its settings partition is now part of the new system

  const again = replug(w);
  device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(error.unmatched, true);
  assert.match(error.message, /re-flash/);
  assert.equal(again.writes, 0);

  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(result.matched, 'reflash');
  flashed(w, files);
});

test('flash: a flashed panel that no longer has the partition at all is a re-flash too', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });
  const again = replug(w, { faults: { refuse: /upload store settings/ } });
  device = await flasher.connect();
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(again.writes, 0);
  assert.equal((await flasher.flash(device, { base: BASE, reflash: true })).matched, 'reflash');
  flashed(w, files);
});

test('flash: "re-flash" is not taken on the absence of evidence', async () => {
  // Units that still hold their own software, but on which the usual
  // comparison cannot be made. None of them carries the installer's
  // partition table, so none of them has been flashed, whatever is said.
  for (const make of [
    (w) => otherUnit(w, 3, { blank: ['settings'] }),                            // no filesystem where one is expected
    (w) => otherUnit(w, 3, { faults: { refuse: /upload store settings/ } }),    // will not hand the partition over
    (w) => replug(w, { faults: { refuse: /upload store settings/ } }),          // the backed-up unit itself, refusing
    (w) => otherUnit(w, 3, { noTable: true })                                   // nothing readable where the table belongs
  ]) {
    const w = world();
    installer(w.hub);
    await backedUp(w);
    const unit = make(w);
    const device = await flasher.connect();
    const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
    if (unit.options.noTable) {
      // That one cannot be placed at all, and is told where to turn.
      assert.equal(error.unplaced, true);
      assert.match(error.message, /flash-panel\.sh/);
    } else {
      assert.equal(error.otherUnit, true);
    }
    assert.equal(error.wrote, false);
    assert.equal(unit.writes, 0);
    assert.equal(unit.memoryWrites, 0);
  }
});

test('flash: a unit with the same settings partition but other keys is another unit', async () => {
  const w = world();
  installer(w.hub);
  await backedUp(w);
  const twin = otherUnit(w, 0, { keyUnit: 4 });
  assert.equal(sha(twin.partition('settings')), sha(new fake.FakeCarThing({ stage: 'burn' }).partition('settings')));
  const device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(error.otherUnit, true);
  await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(twin.writes, 0);
});

test('flash: a unit with the same keys but another settings partition is another unit', async () => {
  const w = world();
  installer(w.hub);
  await backedUp(w);
  const other = otherUnit(w, 6, { keyUnit: 0 });
  assert.equal(sha(other.storage.subarray(KEYS_AT, KEYS_END)), sha(new fake.FakeCarThing({ stage: 'burn' }).storage.subarray(KEYS_AT, KEYS_END)));
  const device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(error.otherUnit, true);
  assert.equal(other.readings.settings, 1, 'its keys matched, so its settings were read and found different');
  await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(other.writes, 0);
  assert.equal(other.memoryWrites, 0);
});

/* ---- flash(): the writing ---------------------------------------------- */

test('flash: follows meta.json, and what lands on storage is the installer', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  const mark = w.device.commands.length;
  const seen = [];
  const result = await flasher.flash(device, { base: BASE, onProgress: (p) => seen.push(p) });

  assert.deepEqual(result, { steps: 5, bytes: 700000, matched: 'session', resumedFrom: 0,
    readBack: { bytes: 700000, of: 700000, environment: true }, recovered: 0 });
  assert.equal(globalThis.localStorage.getItem('homie.flasher.flash'), null, 'nothing is left to carry on from');
  flashed(w, files);
  // The end of the last sector is zeros, not leftovers from the chunk before.
  assert.ok(w.device.storage.subarray(100000, 100352).every((b) => b === 0));
  assert.equal(w.device.env.bootcmd, 'run homie_boot');
  assert.equal(w.device.env.firstboot, '1');
  assert.equal(w.device.env.baudrate, '115200', 'what was there before is kept');
  assert.equal(w.device.envSaved, 1);

  const all = w.device.commands.slice(mark);
  const sent = real(all);
  assert.equal(sent[0], 'amlmmc key');
  assert.equal(sent[1], 'amlmmc part 1');
  assert.equal(sent[2], 'amlmmc write 1 0x13000000 0x0 0x40');
  // The last thing that changes anything is the saving of the settings; after it they are only read back.
  const saved = sent.lastIndexOf('saveenv');
  assert.ok(saved > 0);
  assert.ok(sent.slice(saved + 1).every((c) => /^(amlmmc key|amlmmc read 1 |upload mem )/.test(c)), sent.slice(saved + 1).join(' | '));
  assert.ok(sent.slice(saved + 1).length >= 2, 'and they were read back');
  assert.ok(sent.indexOf('env import -t 0x13000000 0x' + files.env.length.toString(16)) > 0);
  assert.equal(w.device.writes, Math.ceil(100000 / 32768) + Math.ceil(600000 / 32768));
  // The answers were proven to line up before the first write and after the last command.
  assert.deepEqual(all.slice(0, 3), ['false', 'true', 'true']);
  assert.deepEqual(all.slice(-3), ['false', 'true', 'true']);
  assert.ok(all.indexOf('false') < all.indexOf('amlmmc key'));

  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].done >= seen[i - 1].done);
    assert.ok(seen[i].step >= seen[i - 1].step);
  }
  const last = seen[seen.length - 1];
  assert.deepEqual([last.step, last.steps, last.done, last.total], [5, 5, 700000, 700000]);
  assert.ok(seen.some((p) => p.label === 'Writing rootfs.img'));
  // The hub was asked for stretches, never the whole of a big file.
  assert.ok(w.hub.requests.filter((r) => /rootfs/.test(r.url)).every((r) => r.range));
});

test('flash: an answer left in the pipe is noticed before the first write', async () => {
  // Without this, every write's "success" would be read one late, a failed
  // write would be blamed on the chunk after it, and the answer to the last
  // command would never be read at all.
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  const keys = real(w.device.commands).filter((c) => c === 'amlmmc key').length;
  w.device.inbox.push(replyBytes('success'));
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(error.outOfStep, true);
  assert.ok(!error.wrote);
  assert.equal(w.device.writes, 0);
  assert.equal(w.device.memoryWrites, 0);
  assert.equal(real(w.device.commands).filter((c) => c === 'amlmmc key').length, keys, 'the installer was never started');
});

test('flash: works against a hub that will not serve pieces', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  w.hub.ranges = false;
  await flasher.flash(device, { base: BASE });
  flashed(w, files);
});

test('flash: an installer it does not understand is refused before anything is written', async () => {
  for (const steps of [
    [{ type: 'bulkcmd', value: 'amlmmc key' }, { type: 'restorePartition', value: { name: 'boot_a', data: { filePath: 'bootfs.bin' } } }],
    [{ type: 'writeLargeMemory', value: { address: 100, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 0, data: [1, 2, 3], blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 0, data: { filePath: '../secrets' }, blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 2400 * 512, data: { filePath: 'rootfs.img' }, blockLength: 4096 } }],
    [{ type: 'wait', value: { type: 'userInput', message: 'press enter' } }]
  ]) {
    const w = world();
    installer(w.hub, { steps });
    const device = await backedUp(w);
    const before = w.device.commands.length;
    await fails(flasher.flash(device, { base: BASE }), 'unsupported');
    assert.deepEqual(real(w.device.commands.slice(before)), [], 'the device was asked nothing but whether its answers line up');
    assert.equal(w.device.writes, 0);
  }
});

test('flash: a file missing from the hub is found out before anything is written', async () => {
  const w = world();
  installer(w.hub);
  w.hub.files.delete('rootfs.img');
  const device = await backedUp(w);
  const before = w.device.commands.length;
  const error = await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.ok(!error.wrote);
  assert.deepEqual(real(w.device.commands.slice(before)), [], 'the device was asked nothing but whether its answers line up');

  const w2 = world();
  const device2 = await backedUp(w2);   // no installer at all
  await fails(flasher.flash(device2, { base: BASE }), 'installer');
  assert.equal(w2.device.writes, 0);
});

test('flash: a hub that stops answering is given up on', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  globalThis.fetch = function () { return new Promise(function () {}); };
  const started = Date.now();
  await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.ok(Date.now() - started < 3000);
  assert.equal(w.device.writes, 0);
});

test('flash: unplugged part-way says so, and says the Car Thing is part-written', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  w.device.faults.unplugAtMemoryWrite = w.device.memoryWrites + 30;
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(error.wrote, true);
  assert.equal(error.replug, true);
  assert.match(error.message, /part-written/);
  assert.ok(w.device.writes > 0);
});

test('flash: a refused chunk is sent again; one refused for good stops it', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  w.device.faults.refuseWrites = 2;
  await flasher.flash(device, { base: BASE });
  flashed(w, files);

  const w2 = world();
  installer(w2.hub);
  const device2 = await backedUp(w2);
  w2.device.faults.refuseWrites = 50;
  const error = await fails(flasher.flash(device2, { base: BASE }), 'lost');
  assert.equal(error.refused, true);
  assert.equal(error.wrote, true);
  assert.equal(w2.device.writes, 0);
});

test('flash: a command the device never answers is given up on', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  w.device.faults.mute = /amlmmc write/;
  const started = Date.now();
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(error.timedOut, true);
  assert.equal(error.wrote, true);
  assert.ok(Date.now() - started < 3000);
});

test('flash: a failure of the page itself after writing began is still reported as part-written', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  let calls = 0;
  const error = await fails(flasher.flash(device, { base: BASE, onProgress: () => {
    // Break the page's own environment half-way, as a bug would.
    if (++calls === 12) globalThis.fetch = function () { throw new RangeError('boom'); };
  } }), 'installer');
  assert.equal(error.wrote, true);
  assert.match(error.message, /part-written/);
});

test('flash: the hub hiccups and it carries on; the hub swaps the file and it stops', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  w.hub.breakNext = 2;
  await flasher.flash(device, { base: BASE });
  flashed(w, files);

  const w2 = world();
  installer(w2.hub);
  const device2 = await backedUp(w2);
  w2.hub.changeAfter = { path: 'rootfs.img', count: 2 };
  const error = await fails(flasher.flash(device2, { base: BASE }), 'installer');
  assert.match(error.message, /changed/);
  assert.equal(error.wrote, true);
});

/* ---- flash(): surviving a stalled link ---------------------------------- */

const CHUNK_SECTORS = 32768 / 512;                 // the tests write 32 KiB at a time
const BOOT_CHUNKS = Math.ceil(100000 / 32768);     // 4
const ROOT_CHUNKS = Math.ceil(600000 / 32768);     // 19

test('flash: a write that stalls is done again on the same connection and read back', async () => {
  for (const fault of ['lostWrite', 'quietWrite']) {      // never done; or done, and the answer never came
    const w = world();
    const files = installer(w.hub);
    const device = await backedUp(w);
    w.device.faults[fault] = 9;
    const statuses = [];
    const result = await flasher.flash(device, { base: BASE, onStatus: (status) => statuses.push(status) });
    assert.equal(result.recovered, 1, fault);
    assert.equal(w.device.gone, false);
    flashed(w, files);
    assert.deepEqual(statuses, ['stalled', 'recovered']);
    // The chunk was written again, and then fetched back from storage to be sure.
    const sector = (ROOT_AT / 512) + (9 - BOOT_CHUNKS - 1) * CHUNK_SECTORS;
    assert.equal(w.device.written.filter((s) => s === sector).length, fault === 'quietWrite' ? 2 : 1);
    assert.ok(w.device.sectorReads[sector] >= 1, 'read back');
    // The key guard was lifted again for a device that might have forgotten.
    assert.ok(real(w.device.commands).filter((c) => c === 'amlmmc key').length >= 3);
  }
});

test('flash: every chunk is read back; one stored wrongly is written again, and one that never holds stops it', async () => {
  // "success", and a wrong byte on storage: on a chunk of the first image, and on one of the second.
  for (const spoiled of [2, 9]) {
    const w = world();
    const files = installer(w.hub);
    w.hub.put('sha256sums.txt', sha(files.bootfs) + '  bootfs.bin\n' + sha(files.rootfs) + '  rootfs.img\n');
    const device = await backedUp(w);
    w.device.faults.spoilWrite = spoiled;
    const result = await flasher.flash(device, { base: BASE });
    assert.deepEqual(result.readBack, { bytes: 700000, of: 700000, environment: true });
    assert.equal(w.device.writes, BOOT_CHUNKS + ROOT_CHUNKS + 1, 'that chunk was written twice');
    flashed(w, files);
    // Every chunk written was fetched back from storage afterwards.
    for (let c = 0; c < BOOT_CHUNKS; c++) assert.ok(w.device.sectorReads[c * CHUNK_SECTORS] >= 1, 'boot chunk ' + c);
    for (let c = 0; c < ROOT_CHUNKS; c++) assert.ok(w.device.sectorReads[ROOT_AT / 512 + c * CHUNK_SECTORS] >= 1, 'root chunk ' + c);
  }

  // After a stall, too: the second go at it is the one that goes wrong.
  const w2 = world();
  const files2 = installer(w2.hub);
  const device2 = await backedUp(w2);
  w2.device.faults.lostWrite = 9;
  w2.device.faults.spoilWrite = 10;
  await flasher.flash(device2, { base: BASE });
  flashed(w2, files2);

  // Storage that will not hold what it is given.
  const w3 = world();
  installer(w3.hub);
  const device3 = await backedUp(w3);
  w3.device.faults.spoilFrom = 9;
  const error = await fails(flasher.flash(device3, { base: BASE }), 'verify');
  assert.match(error.message, /does not read back as written/);
  assert.equal(error.wrote, true);
  assert.equal(w3.device.writes, 8 + 3, 'three goes at it, and no further');
});

test('flash: carried on, a chunk stored wrongly in that run is caught like any other', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const again = replug(w, { faults: { spoilWrite: 3 } });
  device = await flasher.connect();
  await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 11 + 1);
  flashed(w, files);
});

test('flash: a device that stops for good is carried on after a replug from where it got to', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;       // eleven chunks acknowledged, the twelfth never answered
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(error.wrote, true);
  assert.match(error.message, /already in place is checked and not sent a second time/);

  const again = replug(w);
  device = await flasher.connect();
  // It has been written to, so it can no longer be matched to its backup: a re-flash, said out loud.
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  const statuses = [];
  const seen = [];
  const result = await flasher.flash(device, { base: BASE, reflash: true,
    onStatus: (status, more) => statuses.push([status, more]), onProgress: (p) => seen.push(p) });
  assert.equal(result.matched, 'reflash');
  assert.equal(result.resumedFrom, 100000 + (11 - BOOT_CHUNKS) * 32768);
  assert.deepEqual(statuses, [['checking', {}], ['kept', { bytes: 100000 + (11 - BOOT_CHUNKS) * 32768 }]]);
  flashed(w, files);
  // Only what was missing was written: the rest of the second image.
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 11);
  assert.equal(Math.min.apply(null, again.written), ROOT_AT / 512 + (11 - BOOT_CHUNKS) * CHUNK_SECTORS);
  assert.equal(again.envSaved, 1);
  assert.equal(again.env.bootcmd, 'run homie_boot');
  // The guard on the key area, lifted by the first step, was lifted again on the restarted device.
  assert.equal(real(again.commands).filter((c) => c === 'amlmmc key').length >= 1, true);
  // Nothing was left out on the earlier flash's word: every chunk that was not sent again was read back first.
  for (let c = 0; c < BOOT_CHUNKS; c++) assert.ok(again.sectorReads[c * CHUNK_SECTORS] >= 1, 'boot chunk ' + c + ' read back');
  for (let c = 0; c < 11 - BOOT_CHUNKS; c++) {
    assert.ok(again.sectorReads[ROOT_AT / 512 + c * CHUNK_SECTORS] >= 1, 'root chunk ' + c + ' read back');
  }
  assert.equal(seen[seen.length - 1].done, 700000);
  assert.equal(globalThis.localStorage.getItem('homie.flasher.flash'), null);
});

test('flash: it carries on after the page was reloaded too', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  inner.forgetFlash();                   // a new page: only the browser's storage remembers
  const sums = w.folder.text('sha256sums.txt');
  inner.forgetBackups();
  const again = replug(w);
  device = await flasher.connect();
  await flasher.checkBackup(w.folder, { sums });
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.ok(result.resumedFrom > 100000);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 11);
  flashed(w, files);
});

test('flash: a chunk an earlier flash claims, and the device does not hold, is written again with all that follows', async () => {
  // Any chunk of what was acknowledged: the last, one in the middle, the very first.
  const spots = [
    { at: ROOT_AT + (11 - BOOT_CHUNKS - 1) * 32768 + 5, kept: 100000 + (11 - BOOT_CHUNKS - 1) * 32768 },
    { at: ROOT_AT + 32768 + 77, kept: 100000 + 32768 },
    { at: 32768 + 9, kept: 32768 },
    { at: 3, kept: 0 }
  ];
  for (const spot of spots) {
    const w = world();
    const files = installer(w.hub);
    let device = await backedUp(w);
    w.device.faults.deadAtWrite = 12;
    await fails(flasher.flash(device, { base: BASE }), 'lost');
    const again = replug(w);
    again.storage[spot.at] ^= 0xff;
    device = await flasher.connect();
    const statuses = [];
    const result = await flasher.flash(device, { base: BASE, reflash: true, onStatus: (status) => statuses.push(status) });
    assert.equal(result.resumedFrom, spot.kept, 'kept up to the first chunk that was not in place');
    assert.deepEqual(statuses, ['checking', spot.kept ? 'kept' : 'restarting']);
    const keptChunks = Math.floor(spot.kept / 32768) + (spot.kept >= 100000 ? 1 : 0);
    assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - keptChunks, 'everything from there on was written');
    flashed(w, files);
  }
});

test('flash: a note of progress that claims more than was ever written costs nothing but the look', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  // The note is made to say the whole of both images went across.
  const note = noteKept();
  note.step = 3;
  note.offset = 0;
  keepNote(note);
  inner.forgetFlash();
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(result.resumedFrom, 100000 + (11 - BOOT_CHUNKS) * 32768, 'only what the device really held was kept');
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 11);
  flashed(w, files);
});

test('flash: a stall while looking at what is in place does not lose the note of how far it had got', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const before = noteKept();
  let again = replug(w, { faults: { deadAtSector: ROOT_AT / 512 + 2 * CHUNK_SECTORS } });
  device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'lost');
  assert.equal(error.wrote, true);
  assert.equal(again.writes, 0);
  const after = noteKept();
  assert.equal(after.step, before.step);
  assert.equal(after.offset, before.offset);
  again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(result.resumedFrom, 100000 + (11 - BOOT_CHUNKS) * 32768);
  flashed(w, files);
});

test('flash: another Car Thing does not inherit the first one\'s progress', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');

  // A second unit, with its own backup made on this page.
  const other = otherUnit(w, 8);
  const folder = new fake.FakeFolder();
  device = await flasher.connect();
  await flasher.backup(device, { folder });
  const result = await flasher.flash(device, { base: BASE });
  assert.equal(result.resumedFrom, 0);
  assert.equal(other.writes, BOOT_CHUNKS + ROOT_CHUNKS);
  assert.equal(sha(other.storage.subarray(ROOT_AT, ROOT_AT + 600000)), sha(fake.noise(600000, 22)));
});

test('flash: a different installer, or being told not to, starts from the first byte', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  let again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true, resume: false });
  assert.equal(result.resumedFrom, 0);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);

  const w2 = world();
  installer(w2.hub);
  device = await backedUp(w2);
  w2.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  w2.hub.version = 'v9';                 // the hub has a newer build now
  again = replug(w2);
  device = await flasher.connect();
  const result2 = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(result2.resumedFrom, 0);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);
});

test('flash: stopped before its own partition table was written, the unit is still matched to its backup and carried on', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 2;        // one chunk in: the installer's table (in the third chunk) is not there yet
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE });
  assert.equal(result.matched, 'backup');
  assert.equal(result.resumedFrom, 32768);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 1);
  flashed(w, files);
});

test('flash: carried on, every command runs again in its turn and what it undid is written again', async () => {
  // An installer that wipes a stretch before writing over it. Carried on,
  // the wipe runs again in its place, exactly as in a flash from the start,
  // and the chunks it emptied are found not to be in place and are sent again.
  const steps = [
    { type: 'bulkcmd', value: 'amlmmc key' },
    { type: 'writeLargeMemory', value: { address: 0, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } },
    { type: 'bulkcmd', value: 'amlmmc erase data' },
    { type: 'writeLargeMemory', value: { address: ROOT_AT, data: { filePath: 'rootfs.img' }, blockLength: 4096 } }
  ];
  const wiping = (device) => {
    const obey = device.obey.bind(device);
    device.erased = 0;
    device.obey = (line) => {
      if (line !== 'amlmmc erase data') return obey(line);
      device.erased += 1;
      device.storage.fill(0, ROOT_AT + 2 * 32768, ROOT_AT + 600000);
      return true;
    };
  };
  const w = world({ device: { faults: { deadAtWrite: 12 } } });
  const files = installer(w.hub, { steps });
  wiping(w.device);
  let device = await backedUp(w);
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(w.device.erased, 1);
  const again = replug(w);
  wiping(again);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(again.erased, 1, 'once in this run, in its place: what a flash from the start does');
  // The boot image and the two root chunks the wipe leaves alone were seen in place; the rest was sent again.
  assert.equal(result.resumedFrom, 100000 + 2 * 32768);
  assert.equal(again.writes, ROOT_CHUNKS - 2);
  assert.equal(sha(again.storage.subarray(0, 100000)), sha(files.bootfs));
  assert.equal(sha(again.storage.subarray(ROOT_AT, ROOT_AT + 600000)), sha(files.rootfs));
});

test('flash: when the hub publishes sums, a bad image is found before anything is written', async () => {
  const w = world();
  const files = installer(w.hub);
  w.hub.put('sha256sums.txt', sha(files.bootfs) + '  bootfs.bin\n' + sha(files.rootfs) + '  rootfs.img\n');
  const device = await backedUp(w);
  const seen = [];
  await flasher.flash(device, { base: BASE, onProgress: (p) => seen.push(p) });
  assert.ok(seen.some((p) => p.step === 0 && p.label === 'Checking the installer'));
  flashed(w, files);

  for (const ranges of [true, false]) {
    const w2 = world();
    const files2 = installer(w2.hub);
    w2.hub.ranges = ranges;
    w2.hub.put('sha256sums.txt', sha(files2.bootfs) + '  bootfs.bin\n' + sha(files2.bootfs) + '  rootfs.img\n');
    const device2 = await backedUp(w2);
    const before = w2.device.commands.length;
    const error = await fails(flasher.flash(device2, { base: BASE }), 'installer');
    assert.match(error.message, /rootfs\.img .* Nothing was written/);
    assert.ok(!error.wrote);
    assert.equal(w2.device.writes, 0);
    assert.deepEqual(real(w2.device.commands.slice(before)), []);
  }
});

test('flash: stopping is honoured before the first write', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  const stop = new AbortController();
  stop.abort();
  const error = await fails(flasher.flash(device, { base: BASE, signal: stop.signal }), 'cancelled');
  assert.ok(!error.wrote);
  assert.equal(w.device.writes, 0);
});

/* ---- what the reviews of the carried-on backup and flash found ------------ */

test('backup: a size check that goes unanswered is not taken for a no, and never ends in a short file', async () => {
  // Carried on, with the check of the larger "data" size unanswered once: asked again, it is answered.
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  let again = replug(w);
  let obey = again.obey.bind(again);
  let quiet = 0;
  again.obey = (line) => (/^amlmmc read data /.test(line) && !quiet++ ? null : obey(line));
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(quiet > 0, true);
  assert.equal(w.folder.bytes('data.ext4').length, 520 * 512);
  everyFileMatches(w, again);

  // Unanswered every time, the smaller size is tried, and the device's own table, kept from the
  // earlier try, says that is wrong: nothing is accepted.
  const w2 = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w2.folder, chunked: true }), 'lost');
  again = replug(w2, { faults: { mute: /^amlmmc read data 0x13000000 0x40e00 / } });
  device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w2.folder }), 'unsupported');
  assert.match(error.detail, /data is/);
  assert.equal(w2.folder.files.has('homie-backup.json'), false);
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
});

test('backup: of a note about a kept file only its sum is used, and that only once checked', async () => {
  const w = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder, chunked: true }), 'lost');
  const note = JSON.parse(w.folder.text('homie-backup.incomplete'));
  note.records['logo.dump'].file = 'settings.ext4';
  note.records['misc.dump'].partition = 'not-misc';
  note.records['misc.dump'].anything = 'copied into the manifest';
  note.records['boot_a.dump'].looksRight = false;
  w.folder.files.set('homie-backup.incomplete', new TextEncoder().encode(JSON.stringify(note)));
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.unit, unitOf(again));
  everyFileMatches(w, again);
  const manifest = JSON.parse(w.folder.text('homie-backup.json'));
  const misc = manifest.parts.find((part) => part.file === 'misc.dump');
  assert.equal(misc.partition, 'misc');
  assert.equal(misc.anything, undefined);
  assert.equal(manifest.parts.filter((part) => part.file === 'settings.ext4').length, 1);
  // A fresh look at the folder agrees with what was just called complete.
  const sums = w.folder.text('sha256sums.txt');
  inner.forgetBackups();
  assert.equal((await flasher.checkBackup(w.folder, { sums })).unit, unitOf(again));
});

test('backup: a file is noted as done only once it has passed every check, and starting over keeps nothing', async () => {
  const w = world({ device: { blank: ['settings'] } });
  const device = await flasher.connect();
  const first = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.equal(JSON.parse(w.folder.text('homie-backup.incomplete')).records['settings.ext4'], undefined);
  assert.equal(first.kept.files, 1, 'only the start of storage, which did pass');

  // The same unit, told to begin afresh: nothing of the earlier try is used.
  const w2 = world({ device: { faults: { deadAtSector: DATA_AT + 300 } } });
  let device2 = await flasher.connect();
  await fails(flasher.backup(device2, { folder: w2.folder, chunked: true }), 'lost');
  const again = replug(w2);
  device2 = await flasher.connect();
  const result = await flasher.backup(device2, { folder: w2.folder, startOver: true });
  assert.equal(result.resumed, 0);
  assert.equal(result.carried, 0);
  assert.equal(again.sectorReads[DATA_AT + 100], 2, 'read afresh');
  everyFileMatches(w2, again);
});

test('disconnect: a job in flight stops for good, whether it was reading or writing', async () => {
  // A chunked backup: the page lets go part-way through the largest file.
  const w = world();
  let device = await flasher.connect();
  let let1 = null, after = 0;
  const running = flasher.backup(device, { folder: w.folder, chunked: true, onProgress: (p) => {
    if (let1) after += 1;
    if (!let1 && p.name === 'data.ext4' && p.partDone > 0) let1 = flasher.disconnect(device);
  } });
  const error = await fails(running, 'lost');
  await let1;
  assert.match(error.message, /closed/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  assert.equal(w.device.opened, false, 'and nothing opened it again');
  assert.ok(after <= 2, 'progress stopped: ' + after);

  // A flash.
  const w2 = world();
  installer(w2.hub);
  device = await backedUp(w2);
  let let2 = null, writes = -1;
  const flashing = flasher.flash(device, { base: BASE, onProgress: (p) => {
    if (!let2 && p.step === 3 && p.stepDone > 0) { writes = w2.device.writes; let2 = flasher.disconnect(device); }
  } });
  const error2 = await fails(flashing, 'lost');
  await let2;
  assert.equal(error2.wrote, true);
  assert.ok(w2.device.writes <= writes + 1, 'no chunk after the one in hand');
  assert.equal(w2.device.opened, false);
});

test('connect: choosing a Car Thing that is in the middle of a job leaves the job alone', async () => {
  const w = world();
  const device = await flasher.connect();
  let second = null;
  const running = flasher.backup(device, { folder: w.folder, chunked: true, onProgress: (p) => {
    if (!second && p.name === 'data.ext4' && p.partDone > 0) second = fails(flasher.connect(), 'busy');
  } });
  const result = await running;
  assert.equal((await second).job, 'backup', 'and says which job, so a page need not read the words');
  assert.equal(result.recovered, 0, 'nothing got in its way');
  everyFileMatches(w, w.device);

  // Chosen again while idle, the new handle is the one that works.
  const newer = await flasher.connect();
  await fails(flasher.backup(device, { folder: new fake.FakeFolder() }), 'lost');
  assert.equal(newer.mode, 'burn');
  await flasher.backup(newer, { folder: new fake.FakeFolder() });
});

test('backup: a folder that goes away is the disk\'s trouble, not the Car Thing\'s', async () => {
  for (const chunked of [false, true]) {
    const w = world();
    const device = await flasher.connect();
    const honest = w.folder.getFileHandle.bind(w.folder);
    let gone = false;
    w.folder.getFileHandle = async (name, options) => {
      if (gone) throw Object.assign(new Error('A requested file or directory could not be found.'), { name: 'NotFoundError' });
      return honest(name, options);
    };
    const error = await fails(flasher.backup(device, { folder: w.folder, chunked, onProgress: (p) => {
      if (p.name === 'settings.ext4' && p.phase === 'check' && p.partDone > 0) gone = true;
    } }), 'disk');
    assert.ok(!error.replug, 'chunked ' + chunked);
    assert.equal(w.device.opened, true, 'the Car Thing is still connected');
  }
});

test('backup: a chunk the device refuses to fetch is a refusal, not a stall to recover from', async () => {
  const w = world();
  const device = await flasher.connect();
  const obey = w.device.obey.bind(w.device);
  w.device.obey = (line) => (new RegExp('^amlmmc read 1 \\S+ 0x' + (DATA_AT + 100).toString(16) + ' ').test(line) ? false : obey(line));
  const statuses = [];
  const error = await fails(flasher.backup(device, { folder: w.folder, chunked: true, onStatus: (status) => statuses.push(status) }), 'lost');
  assert.equal(error.refused, true);
  assert.deepEqual(statuses, ['chunked']);
});

test('backup and flash: how often the link was roused is counted per job', async () => {
  const w = world({ device: { faults: { stallAtSector: DATA_AT + 100 } } });
  installer(w.hub);
  const device = await flasher.connect();
  const backup = await flasher.backup(device, { folder: w.folder, chunked: true });
  assert.equal(backup.recovered, 1);
  const flash = await flasher.flash(device, { base: BASE });
  assert.equal(flash.recovered, 0);
});

test('flash: an image that did not go across as published is put right by the next flash', async () => {
  const w = world();
  const files = installer(w.hub);
  w.hub.put('sha256sums.txt', sha(files.bootfs) + '  bootfs.bin\n' + sha(files.rootfs) + '  rootfs.img\n');
  let device = await backedUp(w);
  // One stretch of the second image arrives with a wrong byte, once, on the pass that is written.
  const honest = globalThis.fetch;
  let stretches = 0;
  globalThis.fetch = async (url, options) => {
    const response = await honest(url, options);
    const range = options && options.headers && options.headers.Range;
    if (/rootfs/.test(url) && range && range !== 'bytes=0-0' && ++stretches === 9) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      bytes[50000] ^= 0x40;
      return new Response(bytes, { status: 206, headers: response.headers });
    }
    return response;
  };
  const error = await fails(flasher.flash(device, { base: BASE }), 'verify');
  assert.equal(error.wrote, true);
  globalThis.fetch = honest;
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.ok(again.writes >= 1, 'the chunk that went across wrong was sent again');
  assert.ok(result.resumedFrom > 100000);
  flashed(w, files);
});

test('flash: a command that may change storage counts as writing, and is not sent twice after a stall', async () => {
  const image = (file, address) => ({ type: 'writeLargeMemory', value: { address, data: { filePath: file }, blockLength: 4096 } });
  // It ran, and then the hub failed before the first chunk.
  const w = world();
  installer(w.hub, { steps: [{ type: 'bulkcmd', value: 'amlmmc key' }, { type: 'bulkcmd', value: 'amlmmc erase data' },
    image('bootfs.bin', 0), image('rootfs.img', ROOT_AT)] });
  const obey = w.device.obey.bind(w.device);
  let erased = 0;
  w.device.obey = (line) => (line === 'amlmmc erase data' ? (erased += 1, true) : obey(line));
  let device = await backedUp(w);
  const honest = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    const range = options && options.headers && options.headers.Range;
    if (/bootfs/.test(url) && range && range !== 'bytes=0-0' && erased) throw new TypeError('Failed to fetch');
    return honest(url, options);
  };
  const error = await fails(flasher.flash(device, { base: BASE }), 'installer');
  globalThis.fetch = honest;
  assert.equal(erased, 1);
  assert.equal(error.wrote, true);

  // Once such a command has run, stopping is no longer honoured.
  const w2 = world();
  const files = installer(w2.hub, { steps: [{ type: 'bulkcmd', value: 'amlmmc key' }, { type: 'bulkcmd', value: 'saveenv' }, image('bootfs.bin', 0)] });
  device = await backedUp(w2);
  const stop = new AbortController();
  await flasher.flash(device, { base: BASE, signal: stop.signal, onProgress: (p) => { if (p.step === 3) stop.abort(); } });
  assert.equal(w2.device.envSaved, 1);
  assert.equal(sha(w2.device.storage.subarray(0, 100000)), sha(files.bootfs));

  // Asked to stop just before that command, it stops, and the command is never sent.
  const w4 = world();
  installer(w4.hub, { steps: [{ type: 'bulkcmd', value: 'amlmmc key' }, { type: 'bulkcmd', value: 'saveenv' }, image('bootfs.bin', 0)] });
  device = await backedUp(w4);
  const sooner = new AbortController();
  const stopped = await fails(flasher.flash(device, { base: BASE, signal: sooner.signal,
    onProgress: (p) => { if (p.step === 2) sooner.abort(); } }), 'cancelled');
  assert.ok(!stopped.wrote);
  assert.equal(w4.device.envSaved, 0);

  // Sent, and never answered: it is not sent again on the same connection.
  const w3 = world({ device: { faults: { mute: /amlmmc erase data/ } } });
  installer(w3.hub, { steps: [{ type: 'bulkcmd', value: 'amlmmc key' }, image('bootfs.bin', 0),
    { type: 'bulkcmd', value: 'amlmmc erase data' }, image('rootfs.img', ROOT_AT)] });
  device = await backedUp(w3);
  const stalled = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(stalled.wrote, true);
  assert.equal(w3.device.commands.filter((c) => c === 'amlmmc erase data').length, 1);
});

test('flash: a unit an earlier flash left a note about is reported as part-written even before this flash writes', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 2;        // one chunk in: still matched to its backup next time
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const again = replug(w, { faults: { deadAtSector: 0 } });    // the look at that first chunk never comes back
  device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(again.writes, 0);
  assert.equal(error.wrote, true);
});

test('flash: a note of progress that is not made of whole numbers is not used', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const note = noteKept();
  note.offset = String(note.offset);
  keepNote(note);
  const again = replug(w);
  device = await flasher.connect();
  const result = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(result.resumedFrom, 0);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);
  flashed(w, files);
});

test('flash: another tab finishing the flash is noticed, and nothing is skipped on a stale note', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  globalThis.localStorage.removeItem('homie.flasher.flash');     // done from another tab
  const again = replug(w);
  device = await flasher.connect();
  const statuses = [];
  const result = await flasher.flash(device, { base: BASE, reflash: true, onStatus: (status) => statuses.push(status) });
  assert.deepEqual(statuses, []);
  assert.equal(result.resumedFrom, 0);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);
  flashed(w, files);
});

test('flash: a read-back that fetched nothing cannot pass for the chunk just staged', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  w.device.faults.lostWrite = 9;       // the ninth write is never done and never answered
  w.device.faults.spoilWrite = 10;     // the second go says "success" and leaves a wrong byte
  const obey = w.device.obey.bind(w.device);
  let armed = false;
  w.device.obey = (line) => {
    if (/^amlmmc write/.test(line) && w.device.writeCommands >= 9) armed = true;
    if (armed && /^amlmmc read 1 /.test(line)) return true;   // "success", memory untouched
    return obey(line);
  };
  const error = await fails(flasher.flash(device, { base: BASE }), 'verify');
  assert.match(error.message, /does not read back as written/);
});

/* ---- what the second look at those fixes found --------------------------- */

test('flash: stopped before anything was changed, it leaves no note, and can be stopped again', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  for (let go = 0; go < 2; go++) {
    const stop = new AbortController();
    const error = await fails(flasher.flash(device, { base: BASE, signal: stop.signal,
      onProgress: (p) => { if (p.step === 1) stop.abort(); } }), 'cancelled');
    assert.ok(!error.wrote, 'go ' + go);
    assert.equal(w.device.writes, 0);
    assert.equal(globalThis.localStorage.getItem('homie.flasher.flash'), null);
  }
});

test('flash: a note that says nothing was changed does not make a Car Thing count as part-written', async () => {
  // Such a note as an older version of this page could leave: one safe command done, no byte sent.
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const note = noteKept();

  const w2 = world();
  installer(w2.hub);
  keepNote({ key: note.key, step: 1, offset: 0 });
  inner.forgetFlash();
  device = await backedUp(w2);
  const stop = new AbortController();
  const error = await fails(flasher.flash(device, { base: BASE, signal: stop.signal,
    onProgress: (p) => { if (p.step === 1) stop.abort(); } }), 'cancelled');
  assert.ok(!error.wrote);
  assert.equal(w2.device.writes, 0);
});

test('flash: one Car Thing\'s unfinished flash does not make another count as part-written', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  const unit = unitOf(w.device);
  w.device.faults.deadAtWrite = 2;         // one chunk in: it can still be told apart, and its note names it
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(noteKept().unit, unit);

  const other = otherUnit(w, 8);
  device = await flasher.connect();
  await flasher.backup(device, { folder: new fake.FakeFolder() });
  const stop = new AbortController();
  const error = await fails(flasher.flash(device, { base: BASE, signal: stop.signal,
    onProgress: (p) => { if (p.step === 1) stop.abort(); } }), 'cancelled');
  assert.ok(!error.wrote);
  assert.equal(other.writes, 0);
});

test('flash: a part-written unit that drops before it can be recognised is still reported as part-written', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const again = replug(w);
  device = await flasher.connect();
  again.faults.mute = /^false$/;      // from here on, the proof that answers line up never comes
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'lost');
  assert.equal(error.wrote, true);
  assert.match(error.message, /part-written/);
  assert.equal(again.writes, 0);
});

test('flash: a browser that will not store the note is carried on from what the page remembers', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  const store = globalThis.localStorage;
  const setItem = store.setItem;
  store.setItem = () => { throw Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' }); };
  try {
    w.device.faults.deadAtWrite = 12;
    await fails(flasher.flash(device, { base: BASE }), 'lost');
    assert.equal(store.getItem('homie.flasher.flash'), null, 'nothing reached the browser\'s storage');
    const again = replug(w);
    device = await flasher.connect();
    const result = await flasher.flash(device, { base: BASE, reflash: true });
    assert.equal(result.resumedFrom, 100000 + (11 - BOOT_CHUNKS) * 32768);
    assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 11);
    flashed(w, files);
  } finally {
    store.setItem = setItem;
  }
});

test('connect: a Car Thing chosen again while its restart is being waited for has one owner, not two', async () => {
  const w = world({ device: { stage: 'rom' }, times: { burnSettleMs: 400 } });
  w.bus.keepsPermission = true;
  const first = flasher.connect();
  first.catch(() => {});
  // The restarted device is there before the first connect() has finished waiting for it to settle.
  while (!w.device.successor || w.bus.devices.indexOf(w.device.successor) < 0) await new Promise((r) => setTimeout(r, 5));
  const burn = w.device.successor;
  w.bus.pick = burn;
  // Chosen by hand meanwhile: whether it is still connecting or already at work when the first
  // connect() comes for it, the first is turned away and the second is left alone.
  // Chosen by hand meanwhile, and put to work: a backup that is held up at the folder until the
  // first connect() has come for the device.
  const second = await flasher.connect();
  const folder = new fake.FakeFolder();
  const honest = folder.getFileHandle.bind(folder);
  let release;
  const held = new Promise((r) => { release = r; });
  folder.getFileHandle = async (name, options) => { await held; return honest(name, options); };
  const running = flasher.backup(second, { folder, chunked: true });
  const error = await fails(first, 'busy');
  assert.equal(error.job, 'backup');
  release();
  const result = await running;
  assert.equal(result.recovered, 0, 'and the job was left alone');

  // The other way round: the first connect() already has it, and a second is refused.
  const w2 = world({ device: { stage: 'rom' }, times: { burnSettleMs: 0, readyPauseMs: 60 } });
  w2.bus.keepsPermission = true;
  const one = flasher.connect();
  while (!w2.device.successor || w2.bus.devices.indexOf(w2.device.successor) < 0) await new Promise((r) => setTimeout(r, 2));
  await new Promise((r) => setTimeout(r, 10));
  w2.bus.pick = w2.device.successor;
  const two = await flasher.connect().then((d) => d, (e) => e);
  const handle = await one;
  assert.equal(handle.mode, 'burn');
  if (two instanceof Error) assert.equal(two.job, 'connection');
  else await fails(flasher.backup(handle, { folder: new fake.FakeFolder() }), 'lost');   // taken over once idle: one owner either way
});

test('disconnect: letting go of a handle that was taken over does not close the device under its new owner', async () => {
  const w = world();
  const older = await flasher.connect();
  const newer = await flasher.connect();
  let let1 = null;
  const result = await flasher.backup(newer, { folder: w.folder, chunked: true, onProgress: (p) => {
    if (!let1 && p.name === 'data.ext4' && p.partDone > 0) let1 = flasher.disconnect(older);
  } });
  await let1;
  assert.equal(result.recovered, 0);
  assert.equal(w.device.opened, true);
  everyFileMatches(w, w.device);
});

test('backup: a device that forgot the guard on its key area was lifted has it lifted again after a stall', async () => {
  const w = world({ device: { faults: { stallAtSector: 100, forgetsKeys: true } } });   // the chunk that holds the keys
  const result = await flasher.backup(await flasher.connect(), { folder: w.folder, chunked: true });
  assert.equal(result.recovered, 1);
  everyFileMatches(w, w.device);
});

/* ---- and a third look ------------------------------------------------------ */

test('backup: two backups are not made into one folder at once', async () => {
  const w = world();
  const first = await flasher.connect();
  const unitA = w.device;
  const other = new fake.FakeCarThing({ stage: 'burn', unit: 8 });
  w.bus.plug(other);
  w.bus.pick = other;
  const second = await flasher.connect();
  const running = flasher.backup(first, { folder: w.folder });
  const error = await fails(flasher.backup(second, { folder: w.folder, startOver: true }), 'busy');
  assert.equal(error.folder, true);
  await running;
  everyFileMatches(w, unitA);
  assert.equal(other.readings.settings, undefined, 'the second unit was not read at all');
  // Afterwards the folder is free again, and refused only for what it now holds.
  await fails(flasher.backup(second, { folder: w.folder }), 'exists');
});

test('flash: stopping is honoured until the moment the first chunk is sent', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  const stop = new AbortController();
  // Asked as the first image begins, while its first chunk is still being fetched from the hub.
  const error = await fails(flasher.flash(device, { base: BASE, signal: stop.signal,
    onProgress: (p) => { if (p.step === 2) stop.abort(); } }), 'cancelled');
  assert.ok(!error.wrote);
  assert.equal(w.device.writes, 0);
  assert.equal(globalThis.localStorage.getItem('homie.flasher.flash'), null);
});

test('disconnect and connect at once: the device is not opened until it has been closed, and has one owner after', async () => {
  const w = world();
  const first = await flasher.connect();
  const letting = flasher.disconnect(first);
  const error = await fails(flasher.connect(), 'busy');      // chosen again before the close has landed
  assert.equal(error.job, 'disconnection');
  await letting;
  const second = await flasher.connect();
  const folder = new fake.FakeFolder();
  const honest = folder.getFileHandle.bind(folder);
  let release;
  const held = new Promise((r) => { release = r; });
  folder.getFileHandle = async (name, options) => { await held; return honest(name, options); };
  const running = flasher.backup(second, { folder, chunked: true });
  assert.equal((await fails(flasher.connect(), 'busy')).job, 'backup');
  release();
  assert.equal((await running).recovered, 0);
});

test('flash: a failure before the unit is recognised says so when a flash from this page was left part-way', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 12;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  replug(w);
  device = await flasher.connect();
  w.hub.put('meta.json', 'not what it should be');
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'installer');
  assert.equal(error.wrote, true);
  assert.ok(!error.replug, 'the Car Thing itself is fine where it is');

  // With no such flash on record, the same failure says nothing of the kind.
  const w2 = world();
  installer(w2.hub);
  device = await backedUp(w2);
  w2.hub.put('meta.json', 'not what it should be');
  const plain = await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.ok(!plain.wrote);
});

test('flash: that a unit was begun on is on record before the first change, and outlasts a change of installer', async () => {
  // The very first chunk is sent and never acknowledged.
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  w.device.faults.deadAtWrite = 1;
  const first = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(first.wrote, true);
  const note = noteKept();
  assert.equal(note.began, true);
  assert.equal(note.offset, 0);
  // Tried again on the same handle, which is beyond use: still part-written.
  const same = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(same.wrote, true);
  // And after a replug, with the hub's files broken.
  replug(w);
  device = await flasher.connect();
  w.hub.put('meta.json', 'not what it should be');
  assert.equal((await fails(flasher.flash(device, { base: BASE }), 'installer')).wrote, true);

  // One chunk in, and then the hub has a newer build: nothing can be carried on, but the unit is
  // still one that was begun on, so being asked to stop is no longer honoured.
  const w2 = world();
  const files = installer(w2.hub);
  device = await backedUp(w2);
  w2.device.faults.deadAtWrite = 2;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  const again = replug(w2);
  device = await flasher.connect();
  w2.hub.version = 'v9';
  const stop = new AbortController();
  const result = await flasher.flash(device, { base: BASE, signal: stop.signal, onProgress: (p) => { if (p.step === 1) stop.abort(); } });
  assert.equal(result.resumedFrom, 0);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);
  flashed(w2, files);
});

/* ---- what a walk over three pretend units found ---------------------------- */

test('flash: a re-flash that was cut off leaves a note for a unit that could not be told apart, and no other unit inherits it', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });                 // unit A, flashed
  const again = replug(w, { faults: { deadAtWrite: 7 } });
  device = await flasher.connect();
  await fails(flasher.flash(device, { base: BASE, reflash: true }), 'lost');   // and its re-flash cut off
  assert.equal(noteKept().unit, null);
  assert.equal(again.writes, 6);

  // A stock unit B, with its own backup: nothing of that is about it.
  const other = otherUnit(w, 8);
  device = await flasher.connect();
  await flasher.backup(device, { folder: new fake.FakeFolder() });
  const stop = new AbortController();
  const stopped = await fails(flasher.flash(device, { base: BASE, signal: stop.signal,
    onProgress: (p) => { if (p.step === 1) stop.abort(); } }), 'cancelled');
  assert.equal(stopped.wrote, false);
  assert.equal(other.writes, 0);
  w.hub.put('meta.json', 'not what it should be');
  const hub = await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.equal(hub.wrote, false);
  assert.equal(other.writes, 0);
});

test('flash: every failure says whether the Car Thing was changed, and says no when it knows it was not', async () => {
  // Nothing on the page to flash on the strength of.
  const w = world();
  installer(w.hub);
  let device = await flasher.connect();
  assert.equal((await fails(flasher.flash(device, { base: BASE }), 'no-backup')).wrote, false);
  // Unplugged before the flash began.
  device = await backedUp(w);
  w.bus.unplug(w.device);
  const gone = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(gone.wrote, false);
  // No installer on the hub.
  const w2 = world();
  device = await backedUp(w2);
  const none = await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.equal(none.wrote, false);
  assert.equal(w2.device.writes, 0);
  // In the middle of something else.
  const w3 = world();
  installer(w3.hub);
  device = await flasher.connect();
  const running = flasher.backup(device, { folder: w3.folder });
  assert.equal((await fails(flasher.flash(device, { base: BASE, reflash: true }), 'busy')).wrote, false);
  await running;
});

test('backup: a unit this browser began to flash is not backed up as though it were untouched', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  const sums = w.folder.text('sha256sums.txt');
  w.device.faults.deadAtWrite = 2;        // one chunk in: its own partition table is still there
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  inner.forgetBackups();                   // a new page
  inner.forgetFlash();
  const again = replug(w);
  device = await flasher.connect();
  const folder = new fake.FakeFolder();
  const error = await fails(flasher.backup(device, { folder }), 'unsupported');
  assert.equal(error.begun, true);
  assert.equal(folder.files.has('homie-backup.json'), false);
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');

  // Its real backup, pointed at again, is still its backup, and the install carries on.
  await flasher.checkBackup(w.folder, { sums });
  const result = await flasher.flash(device, { base: BASE });
  assert.equal(result.matched, 'backup');
  assert.equal(result.resumedFrom, 32768);
  flashed(w, files);
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS - 1);
});

test('flash: a note never opens the way to a write', async () => {
  // Begun, stopped before the installer's table went across, and then a new page with no backup on it.
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  const sums = w.folder.text('sha256sums.txt');
  w.device.faults.deadAtWrite = 2;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  inner.forgetBackups();
  inner.forgetFlash();
  let again = replug(w);
  device = await flasher.connect();
  for (const reflash of [false, true]) {
    const refused = await fails(flasher.flash(device, { base: BASE, reflash }), 'no-backup');
    assert.equal(refused.begun, true, 'the note makes the refusal say what it is');
    assert.ok(!refused.unmatched && !refused.otherUnit && !refused.unplaced);
    assert.equal(refused.wrote, true);
    assert.match(refused.message, /flash-panel\.sh/);
    assert.equal(again.writes, 0);
    assert.equal(again.memoryWrites, 0);
  }
  // Its own backup, shown again and matched in the ordinary way, is the way on.
  await flasher.checkBackup(w.folder, { sums });
  assert.equal((await flasher.flash(device, { base: BASE })).matched, 'backup');
  flashed(w, files);

  // The first change sent and never carried out: storage is still all original, and stays so.
  const w2 = world();
  installer(w2.hub);
  device = await backedUp(w2);
  const original = sha(w2.device.storage);
  w2.device.faults.deadAtWrite = 1;
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(sha(w2.device.storage), original);
  assert.equal(noteKept().began, true, 'on record as begun on all the same');
  inner.forgetBackups();
  inner.forgetFlash();
  again = replug(w2);
  device = await flasher.connect();
  assert.equal((await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup')).begun, true);
  assert.equal(sha(again.storage), original);

  // A note written by hand for a unit that was never touched: the same.
  const w3 = world();
  installer(w3.hub);
  device = await flasher.connect();
  keepNote({ key: 'anything', step: 0, offset: 1, unit: unitOf(w3.device) });
  inner.forgetFlash();
  assert.equal((await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup')).begun, true);
  assert.equal(w3.device.writes, 0);
  // And one that says nothing was changed says nothing about the unit at all.
  keepNote({ key: 'anything', step: 1, offset: 0, unit: unitOf(w3.device) });
  inner.forgetFlash();
  const plain = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(plain.otherUnit, true);
  assert.equal(plain.wrote, false);
  await flasher.backup(device, { folder: w3.folder });       // nor does it stop a backup
});

test('flash: with no backup on the page, only a unit holding this hub\'s installer\'s table, byte for byte, is written to', async () => {
  // Flashed whole, then a new page: a re-flash needs no backup record, only to be asked for.
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });
  inner.forgetBackups();
  let again = replug(w);
  device = await flasher.connect();
  const asked = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.equal(asked.unmatched, true);
  assert.equal(again.memoryWrites, 0, 'nothing was sent to its memory just to say what it is');
  const second = await flasher.flash(device, { base: BASE, reflash: true });
  assert.equal(second.matched, 'reflash');
  assert.equal(again.writes, BOOT_CHUNKS + ROOT_CHUNKS);

  // The same table but for one size in it; the same with an entry more; another firmware's; this hub's
  // installer's with nothing after its first entry; its names garbled: none of them.
  const altered = (change) => (unit) => { change(unit.storage); };
  const table = (entries) => altered((storage) => storage.set(fake.partitionTable(entries), TABLE_AT));
  const cases = {
    'one size different': table(INSTALLER_ENTRIES.map((e) => (e.name === 'env' ? Object.assign({}, e, { size: 128 * 512 }) : e))),
    'an entry more': table(INSTALLER_ENTRIES.concat([{ name: 'extra', offset: 700 * 512, size: 512 }])),
    'another firmware': table([{ name: 'bootloader', offset: 0, size: 64 * 512 }, { name: 'rootfs', offset: 1024 * 512, size: 4096 * 512 }]),
    'only its first entry left': altered((storage) => storage.fill(0, TABLE_AT + 24 + 40, TABLE_AT + 24 + 4 * 40)),
    'names garbled': altered((storage) => { for (let i = 1; i < 4; i++) storage[TABLE_AT + 24 + i * 40] ^= 0x80; })
  };
  for (const name of Object.keys(cases)) {
    again = replug(w);
    cases[name](again);
    device = await flasher.connect();
    for (const reflash of [false, true]) {
      const error = await fails(flasher.flash(device, { base: BASE, reflash }), 'no-backup');
      assert.equal(error.unplaced, true, name);
      assert.match(error.message, /flash-panel\.sh/);
    }
    assert.equal(again.writes, 0, name);
    await fails(flasher.backup(device, { folder: new fake.FakeFolder() }), 'unsupported');
  }
});

test('a partition table is only one if every entry in it is well formed', () => {
  const sized = (table) => { const out = new Uint8Array(3 * 512); out.set(table); return out; };
  const good = fake.partitionTable(INSTALLER_ENTRIES);
  assert.equal(inner.readTable(sized(good)).length, 4);
  // Its sum covers the first entry alone, so the rest are looked at one by one.
  const emptied = good.slice();
  emptied.fill(0, 24 + 40, 24 + 4 * 40);
  assert.equal(inner.readTable(sized(emptied)), null, 'entries with no name');
  const garbled = good.slice();
  garbled[24 + 2 * 40] ^= 0x80;
  assert.equal(inner.readTable(sized(garbled)), null, 'a name that is not one');
  const trailing = good.slice();
  trailing[24 + 40 + 15] = 0x41;
  assert.equal(inner.readTable(sized(trailing)), null, 'something after a name\'s end');
  assert.equal(inner.readTable(sized(fake.partitionTable(INSTALLER_ENTRIES.concat([INSTALLER_ENTRIES[2]])))), null, 'a name used twice');
});

test('flash: a unit with no partition table is refused without the hub being asked for anything', async () => {
  const w = world({ device: { noTable: true } });      // and no installer on the hub at all
  const device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(error.unplaced, true);
  assert.match(error.message, /does not hold a partition table/);
  assert.equal(w.hub.requests.length, 0);
  assert.equal(w.device.memoryWrites, 0);
});

test('flash: a stock table damaged past its first entry does not pass for anything else', async () => {
  // All its original software there, nothing begun, no backup on the page. Its table's sum only covers the first entry.
  const damage = {
    'everything after the first entry zeroed': (storage) => storage.fill(0, TABLE_AT + 24 + 40, TABLE_AT + 24 + 17 * 40),
    'the names of the original software garbled': (storage) => {
      stockEntries().forEach((entry, index) => { if (index > 0 && index < 8) storage[TABLE_AT + 24 + index * 40] ^= 0x80; });
    },
    'those names changed to other good ones': (storage) => {
      stockEntries().forEach((entry, index) => { if (index > 0) storage[TABLE_AT + 24 + index * 40] = 0x7a; });   // "z..."
    }
  };
  for (const name of Object.keys(damage)) {
    const w = world();
    installer(w.hub);
    damage[name](w.device.storage);
    const before = sha(w.device.storage);
    const device = await flasher.connect();
    for (const reflash of [false, true]) {
      const error = await fails(flasher.flash(device, { base: BASE, reflash }), 'no-backup');
      assert.equal(error.unplaced, true, name);
      assert.equal(error.wrote, false);
    }
    assert.equal(w.device.writes, 0, name);
    assert.equal(sha(w.device.storage), before);
    // And backup() does not call it a unit with nothing original left.
    const refused = await fails(flasher.backup(device, { folder: w.folder }), 'unsupported');
    assert.equal(refused.unplaced, true, name);
    assert.ok(!refused.unmatched);
  }
});

test('flash: the table that lets a re-flash through is read again with care, and an installer that carries a stock table lets nothing through', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });
  inner.forgetBackups();
  // On the careful reading the device's fetch does nothing, whatever it answers.
  const again = replug(w);
  const obey = again.obey.bind(again);
  let looks = 0;
  again.obey = (line) => (new RegExp('^amlmmc read 1 \\S+ 0x' + (TABLE_AT / 512).toString(16) + ' ').test(line) && ++looks > 1 ? true : obey(line));
  device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'verify');
  assert.match(error.message, /nothing is written/);
  assert.equal(error.wrote, false);
  assert.ok(looks >= 2);
  assert.equal(again.writes, 0);

  // A hub whose installer carries the original table: a unit holding that table is a stock unit, and needs its backup.
  const w2 = world();
  const bootfs = fake.noise(100000, 21);
  bootfs.set(fake.partitionTable(stockEntries()), TABLE_AT);
  installer(w2.hub);
  w2.hub.put('bootfs.bin', bootfs);
  device = await flasher.connect();
  const stock = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'no-backup');
  assert.equal(stock.otherUnit, true);
  assert.equal(w2.device.writes, 0);
});

test('flash: the startup settings are read back after they are saved', async () => {
  // A byte wrong on its way to storage, or a setting saved wrong with a good sum: given again and saved again.
  for (const fault of ['spoilEnv', 'wrongEnv']) {
    const w = world();
    const files = installer(w.hub);
    const device = await backedUp(w);
    w.device.faults[fault] = 1;
    const result = await flasher.flash(device, { base: BASE });
    assert.equal(result.readBack.environment, true, fault);
    assert.equal(w.device.envSaved, 2, fault);
    assert.equal(w.device.env.bootcmd, 'run homie_boot');
    flashed(w, files);
  }
  // Wrong every time: the flash does not end well.
  const w2 = world();
  installer(w2.hub);
  const device2 = await backedUp(w2);
  w2.device.faults.spoilEnv = 9;
  const error = await fails(flasher.flash(device2, { base: BASE }), 'verify');
  assert.match(error.message, /startup settings .* do not read back/);
  assert.equal(error.wrote, true);
  assert.equal(w2.device.envSaved, 3);
  // An installer that saves none says so in what it counted.
  const w3 = world();
  installer(w3.hub, { steps: [
    { type: 'bulkcmd', value: 'amlmmc key' },
    { type: 'writeLargeMemory', value: { address: 0, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } }] });
  const bare = await flasher.flash(await backedUp(w3), { base: BASE });
  assert.deepEqual(bare.readBack, { bytes: 100000, of: 100000, environment: null });
});

test('flash: one unit\'s flash never loses another\'s note', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  const unitA = unitOf(w.device);
  w.device.faults.deadAtWrite = 2;         // unit A: begun, still to be told apart
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(noteKept().unit, unitA);

  // A panel flashed long ago is flashed again, whole: it has no fingerprint, and does not take A's note for its own.
  const panel = otherUnit(w, 6);
  panel.storage.set(installerTable(), TABLE_AT);
  device = await flasher.connect();
  await flasher.flash(device, { base: BASE, reflash: true });
  assert.deepEqual(notesKept().map((note) => note.unit), [unitA]);
  // Nor when its own re-flash is cut off.
  const cut = otherUnit(w, 7, { faults: { deadAtWrite: 6 } });
  cut.storage.set(installerTable(), TABLE_AT);
  device = await flasher.connect();
  await fails(flasher.flash(device, { base: BASE, reflash: true }), 'lost');
  assert.deepEqual(notesKept().map((note) => note.unit).sort(), [null, unitA].sort());

  // However many units are on record, none is dropped to make room.
  const many = notesKept();
  for (let i = 0; i < 20; i++) many.push({ id: 'u' + i, key: 'k', step: 1, offset: 512, unit: 'unit-' + i, began: true, at: i });
  globalThis.localStorage.setItem('homie.flasher.flash', JSON.stringify(many));
  inner.forgetFlash();
  const fresh = otherUnit(w, 9);
  device = await flasher.connect();
  await flasher.backup(device, { folder: new fake.FakeFolder() });
  // While it is being flashed another tab leaves a note, and removes one.
  const honest = globalThis.fetch;
  let meddled = false;
  globalThis.fetch = (url, options) => {
    if (!meddled && /rootfs/.test(url) && options && options.headers && options.headers.Range && fresh.writes > 2) {
      meddled = true;
      const now = notesKept().filter((note) => note.unit !== 'unit-3');
      now.push({ id: 'tab2', key: 'k', step: 2, offset: 1024, unit: 'from-the-other-tab', began: true, at: 99 });
      globalThis.localStorage.setItem('homie.flasher.flash', JSON.stringify(now));
    }
    return honest(url, options);
  };
  await flasher.flash(device, { base: BASE });
  globalThis.fetch = honest;
  assert.equal(meddled, true);
  const left = notesKept().map((note) => note.unit);
  assert.equal(left.length, 2 + 20 - 1 + 1, 'all of them, less the one the other tab removed, plus the one it left');
  assert.ok(left.includes('from-the-other-tab'));
  assert.ok(!left.includes('unit-3'), 'what the other tab removed is not brought back');
  assert.ok(left.includes(unitA));
});

test('flash: once the installer\'s table has gone across, a unit\'s note stops naming it', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  const unit = unitOf(w.device);
  w.device.faults.deadAtWrite = 3;         // two chunks acknowledged: the third, which holds the table, was in hand
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(noteKept().unit, unit, 'not yet: it may still be told apart');
  const w2 = world();
  installer(w2.hub);
  device = await backedUp(w2);
  w2.device.faults.deadAtWrite = 4;        // the chunk with the table acknowledged
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(noteKept().unit, null);
});

test('flash: each Car Thing begun on keeps its own note', async () => {
  const w = world();
  installer(w.hub);
  let device = await backedUp(w);
  const first = w.device;
  w.device.faults.deadAtWrite = 2;         // unit A: begun, and left
  await fails(flasher.flash(device, { base: BASE }), 'lost');

  const other = otherUnit(w, 8);           // unit B: backed up and flashed whole
  device = await flasher.connect();
  await flasher.backup(device, { folder: new fake.FakeFolder() });
  await flasher.flash(device, { base: BASE });
  assert.equal(notesKept().length, 1, 'B\'s is gone, A\'s is still there');

  const third = otherUnit(w, 9, { faults: { deadAtWrite: 5 } });   // unit C: begun, and left too
  device = await flasher.connect();
  await flasher.backup(device, { folder: new fake.FakeFolder() });
  await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(notesKept().length, 2, 'one for A and one for C');
  assert.notEqual(notesKept()[0].unit, notesKept()[1].unit);

  // A again: it is still on record as begun on.
  w.bus.unplug(third);
  const again = new fake.FakeCarThing({ stage: 'burn', shared: {
    layout: first.layout, storage: first.storage, env: first.env, reserved: first.reserved, keys: first.keys } });
  w.bus.plug(again);
  w.bus.pick = again;
  w.device = again;
  device = await flasher.connect();
  w.hub.put('meta.json', 'not what it should be');
  const error = await fails(flasher.flash(device, { base: BASE }), 'installer');
  assert.equal(error.wrote, true);
});

test('backup: a folder that holds both a finished backup and a note of an unfinished one is left alone', async () => {
  const w = world();
  const device = await backedUp(w);
  const before = sha(w.folder.bytes('data.ext4'));
  w.folder.files.set('homie-backup.incomplete', new TextEncoder().encode(JSON.stringify({
    kind: 'homie-carthing-backup-progress', format: 1, anchor: null, records: {}, flight: null })));
  await fails(flasher.backup(device, { folder: w.folder, startOver: true }), 'exists');
  assert.equal(sha(w.folder.bytes('data.ext4')), before);
  assert.equal(w.folder.files.has('homie-backup.json'), true);
});

test('flash: a panel that is whole and only being flashed again can still be left as it is', async () => {
  const w = world();
  const files = installer(w.hub);
  let device = await backedUp(w);
  await flasher.flash(device, { base: BASE });
  const again = replug(w);
  device = await flasher.connect();
  // Stopped before the first chunk: nothing sent, nothing said about a part-written unit, no note left.
  const stop = new AbortController();
  const stopped = await fails(flasher.flash(device, { base: BASE, reflash: true, signal: stop.signal,
    onProgress: (p) => { if (p.step === 1) stop.abort(); } }), 'cancelled');
  assert.equal(stopped.wrote, false);
  assert.equal(again.writes, 0);
  assert.equal(notesKept().length, 0);
  // The hub failing before the first chunk: the same.
  w.hub.files.delete('rootfs.img');
  const hub = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'installer');
  assert.equal(hub.wrote, false);
  flashed(w, files);
});

test('flash: answers that fell out of step while the hub was being asked are found before the first write', async () => {
  const w = world();
  installer(w.hub);
  const device = await backedUp(w);
  // While the hub is consulted, a stray answer turns up in the device's queue.
  const honest = globalThis.fetch;
  let strayed = false;
  globalThis.fetch = (url, options) => {
    if (!strayed && /rootfs/.test(url)) { strayed = true; w.device.push(fake.FakeCarThing.reply(true)); }
    return honest(url, options);
  };
  const error = await fails(flasher.flash(device, { base: BASE }), 'lost');
  assert.equal(strayed, true);
  assert.equal(error.outOfStep, true);
  assert.equal(error.wrote, false);
  assert.equal(w.device.writes, 0);
  assert.equal(w.device.memoryWrites, 0);
});

test('flash: a Car Thing that started up normally is told so, not flashed', async () => {
  const w = world({ device: { stage: 'normal' } });
  installer(w.hub);
  const device = await flasher.connect();
  const error = await fails(flasher.flash(device, { base: BASE, reflash: true }), 'unsupported');
  assert.match(error.message, /started up normally/);
  assert.equal(error.wrote, false);
});

/*
 * What these tests do and do not show.
 *
 * They show that the flasher sends the sequence of requests the Python
 * tools send (the pretend device rejects anything else, and checks the
 * bootloader hand-over byte for byte), that data read through it arrives
 * intact and is verified, that data written through it lands where
 * meta.json says, that a backup only ever unlocks the Car Thing it came
 * from, and that every failure listed above ends in a rejection with the
 * right code instead of a hang, a wrong unit flashed, or a half-finished
 * backup that looks whole.
 *
 * They do not show that a real Car Thing behaves like the pretend one. The
 * pretend one was written from the vendor bootloader's source and from
 * logs of the Python tools, and corrected where two real backups showed it
 * wrong (the environment's checksum covers 64 KiB of an 8 MiB partition),
 * but nothing here has been near hardware. In particular unproven: reading
 * raw sectors with "amlmmc read 1" and "upload mem" (taken from the source
 * and from another project's dumper script, not from a run of ours); that
 * "false" answers "failed"; how Chrome's WebUSB differs from libusb in
 * timing; the speed. The first real run is described in the hand-over note.
 */
