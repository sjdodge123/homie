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

/* The flasher is a browser script: give it a window and load it as one. */
globalThis.window = globalThis;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'flasher.js'), 'utf8'), { filename: 'flasher.js' });
const flasher = globalThis.Homie.flasher;
const inner = flasher._forTests;

const SLOW = Object.assign({}, inner.times);

function sha(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }

/* A fresh pretend world for each test. */
function world(options) {
  options = options || {};
  const bus = new fake.FakeBus();
  const hub = new fake.FakeHub(BASE);
  Object.defineProperty(globalThis, 'navigator', { value: { usb: bus }, configurable: true, writable: true });
  globalThis.isSecureContext = true;
  globalThis.showDirectoryPicker = function () {};
  globalThis.fetch = hub.fetch;
  inner.forgetBackup();
  inner.layout(fake.SMALL_PARTS, fake.SMALL_STORAGE_SECTORS);
  Object.assign(inner.times, SLOW, {
    afterCommandMs: 0, bl2SettleMs: 0, burnSettleMs: 0, readyPauseMs: 1, reappearMs: 150, reappearPollMs: 5,
    retryPauseMs: 1, fetchPauseMs: 1, progressMs: 0,
    controlMs: 300, commandMs: 300, writeMs: 300, uploadMs: 120, sendMs: 300, amlcMs: 300, readyMs: 60, closeMs: 100,
    stageBytes: 32768, diskBytes: 50000, hashBytes: 70000, fetchBytes: 100000
  }, options.times || {});

  const bl2 = fake.noise(65536, 11);
  const bootloader = fake.noise(200001, 12);
  hub.put('boot/superbird.bl2.encrypted.bin', bl2).put('boot/superbird.bootloader.img', bootloader);
  const device = new fake.FakeCarThing(Object.assign({ stage: 'burn', bl2, bootloader }, options.device || {}));
  bus.plug(device);
  bus.pick = device;
  return { bus, hub, device, folder: new fake.FakeFolder() };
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

/* A small installer of the same shape scripts/build-firmware.sh produces. */
function installer(hub, options) {
  options = options || {};
  const bootfs = fake.noise(100000, 21);     // not a whole number of sectors, on purpose
  const rootfs = fake.noise(300000, 22);
  const env = 'bootcmd=run homie_boot\nhomie_boot=fatload mmc 1:1 0x1080000 Image\nfirstboot=1\n';
  const meta = {
    metadataVersion: 1,
    name: 'Test',
    version: 'v0',
    description: 'pretend',
    steps: options.steps || [
      { type: 'bulkcmd', value: 'amlmmc key' },
      { type: 'writeLargeMemory', value: { address: 0, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } },
      { type: 'writeLargeMemory', value: { address: 131072, data: { filePath: 'rootfs.img' }, blockLength: 4096 } },
      { type: 'writeEnv', value: { filePath: 'env.txt' } },
      { type: 'bulkcmd', value: 'saveenv' }
    ]
  };
  hub.put('meta.json', JSON.stringify(meta)).put('bootfs.bin', bootfs).put('rootfs.img', rootfs).put('env.txt', env);
  return { bootfs, rootfs, env };
}

/* The first image as it sits on storage, leaving out the stretch the saved
 * startup settings then land on (they share that space on a real one too). */
function bootArea(w) {
  const area = w.device.storage.slice(0, 100000);
  const env = w.device.layout.env;
  area.set(fake.noise(100000, 21).subarray(env.offset, env.offset + env.size), env.offset);
  return area;
}

async function backedUp(w) {
  const device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  return device;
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
});

/* ---- the lists the flasher shares with the scripts --------------------- */

test('a backup holds the files scripts/flash-panel.sh insists on', () => {
  const script = fs.readFileSync(path.join(REPO, 'scripts', 'flash-panel.sh'), 'utf8');
  const expected = /EXPECTED=\(([^)]*)\)/.exec(script)[1].trim().split(/\s+/).sort();
  inner.layout(null);
  const ours = flasher.backupFiles().filter((n) => n !== 'sha256sums.txt' && n !== 'homie-backup.json').sort();
  assert.deepEqual(ours, expected);
  assert.equal(ours.length, 17);
});

test('partition sizes match superbird-tool, when it has been fetched', (t) => {
  const file = path.join(REPO, 'tools', 'superbird-tool', 'superbird_partitions.py');
  if (!fs.existsSync(file)) return t.skip('run scripts/setup-flash-tools.sh to compare');
  const source = fs.readFileSync(file, 'utf8');
  for (const entry of inner.stockParts) {
    const block = new RegExp("'" + entry.part + "':\\s*\\{([^}]*)\\}").exec(source)[1];
    assert.equal(Number(/'size':\s*(\d+)/.exec(block)[1]), entry.sectors, entry.part);
    const alt = /'size_alt':\s*(\d+)/.exec(block);
    assert.equal(alt ? Number(alt[1]) : undefined, entry.altSectors, entry.part + ' alt');
  }
});

test('the built installer, when there is one, is something flash() will take', (t) => {
  const out = path.join(REPO, 'firmware', 'out');
  if (!fs.existsSync(path.join(out, 'meta.json'))) return t.skip('run scripts/build-firmware.sh to compare');
  const meta = JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8'));
  const known = ['bulkcmd', 'writeLargeMemory', 'writeUserArea', 'writeEnv', 'log', 'wait'];
  for (const step of meta.steps) {
    assert.ok(known.indexOf(step.type) >= 0, step.type);
    if (step.type !== 'writeLargeMemory') continue;
    assert.equal(step.value.address % 512, 0);
    const size = fs.statSync(path.join(out, step.value.data.filePath)).size;
    assert.ok(step.value.address + size <= (3256496 + 4378448) * 512, step.value.data.filePath + ' fits');
  }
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

test('connect: a Car Thing already in burn mode', async () => {
  const w = world();
  const device = await flasher.connect();
  assert.equal(device.mode, 'burn');
  assert.equal(device.name, 'Car Thing');
  assert.deepEqual(w.device.commands, ['amlmmc part 1']);
  await flasher.disconnect(device);
  assert.equal(w.device.opened, false);
});

test('connect: one that started up normally is named as such and left alone', async () => {
  const w = world({ device: { stage: 'normal' } });
  const device = await flasher.connect();
  assert.equal(device.mode, 'normal');
  assert.equal(w.device.opened, false);
  await fails(flasher.backup(device, { folder: w.folder }), 'unsupported');
});

test('connect: one that does not answer is unknown', async () => {
  const w = world({ device: { faults: { refuse: /amlmmc part/ } } });
  const device = await flasher.connect();
  assert.equal(device.mode, 'unknown');
  assert.equal(w.device.opened, false);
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
  assert.deepEqual(w.device.successor.commands, ['amlmmc part 1']);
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

test('connect: without the bootloader files on the hub, a ROM-mode Car Thing is not touched', async () => {
  const w = world({ device: { stage: 'rom' } });
  w.hub.files.delete('boot/superbird.bootloader.img');
  await fails(flasher.connect(), 'installer');
  assert.equal(w.device.opened, false);
  assert.equal(w.device.memoryWrites, 0);
});

test('connect: a wrong bootloader file is caught by the device, cleanly', async () => {
  const w = world({ device: { stage: 'rom' } });
  w.hub.put('boot/superbird.bootloader.img', fake.noise(200001, 99));
  const error = await fails(flasher.connect(), 'lost');
  assert.equal(error.replug, true);
});

/* ---- backup() ---------------------------------------------------------- */

test('backup: every partition, read twice, on disk whole, with sums', async () => {
  const w = world();
  const device = await flasher.connect();
  const seen = [];
  const result = await flasher.backup(device, { folder: w.folder, onProgress: (p) => seen.push(p) });

  assert.equal(result.parts, 17);
  const expected = fake.SMALL_PARTS.map((p) => p.file).concat(['env.txt', 'homie-backup.json', 'sha256sums.txt']).sort();
  assert.deepEqual(w.folder.names(), expected);

  let bytes = 0;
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
  assert.equal(sums.length, 17);
  for (const line of sums) {
    const [sum, name] = line.split('  ');
    assert.equal(sum, sha(w.folder.bytes(name)), name);
  }
  const manifest = JSON.parse(w.folder.text('homie-backup.json'));
  assert.equal(manifest.complete, true);
  assert.equal(manifest.parts.length, 17);

  // Progress: never backwards, counts all seventeen, ends at the total.
  assert.ok(seen.length > 40);
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].done >= seen[i - 1].done, 'progress went backwards');
    assert.ok(seen[i].part >= seen[i - 1].part);
  }
  const last = seen[seen.length - 1];
  assert.equal(last.parts, 17);
  assert.equal(last.done, last.total);
  assert.deepEqual(Array.from(new Set(seen.map((p) => p.phase))).sort(), ['check', 'read']);
  assert.deepEqual(flasher.backupStatus().parts, 17);

  // Only reading commands were sent.
  assert.ok(w.device.commands.every((c) => /^(amlmmc part 1|amlmmc read |upload store )/.test(c)), w.device.commands.join(' | '));
  assert.equal(w.device.writes, 0);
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
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  await fails(flasher.checkBackup(w.folder), 'verify');
});

test('backup: a device that goes silent mid-piece is given up on, not waited for', async () => {
  const w = world({ device: { faults: { silentAtUploadByte: 40000 } } });
  const device = await flasher.connect();
  const started = Date.now();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.ok(Date.now() - started < 3000);
  assert.equal(error.timedOut, true);
  assert.equal(w.device.opened, false, 'the device was closed to abandon the read');
  assert.equal(w.folder.files.has('homie-backup.json'), false);
  // What had arrived of the unfinished file is not left under its name.
  assert.ok(!w.folder.bytes('env.dump') || w.folder.bytes('env.dump').length === 0);
  // The session is finished: the next call does not hang either.
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
});

test('backup: a device that sends more than asked ends the session; a fresh start in the same folder works', async () => {
  // What a poor cable did to the Python tool: an overflow, then a retry on
  // the same connection that read partition data as a command's answer.
  const w = world({ device: { faults: { overflowAtUploadByte: 120000 } } });
  let device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.equal(error.replug, true);
  assert.equal(w.device.opened, false);
  const sent = w.device.commands.length;
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');
  assert.equal(w.device.commands.length, sent, 'nothing more is said to a device that is out of step');

  // Unplugged and plugged back in: it is a new USB device, and the same folder is taken.
  w.bus.unplug(w.device);
  const again = new fake.FakeCarThing({ stage: 'burn' });
  w.bus.plug(again);
  w.bus.pick = again;
  device = await flasher.connect();
  const result = await flasher.backup(device, { folder: w.folder });
  assert.equal(result.parts, 17);
  assert.equal(sha(w.folder.bytes('data.ext4')), sha(again.partition('data')));
  assert.equal(w.folder.files.has('homie-backup.incomplete'), false);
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

test('backup: a full disk', async () => {
  const w = world();
  w.folder.fullAfter = 200000;
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'disk');
  assert.match(error.message, /full/);
  assert.equal(w.folder.files.has('homie-backup.json'), false);
});

test('backup: a file that reaches the disk short', async () => {
  const w = world();
  w.folder.loseTailOf = 'logo.dump';
  const device = await flasher.connect();
  const error = await fails(flasher.backup(device, { folder: w.folder }), 'verify');
  assert.match(error.message, /logo\.dump/);
});

test('backup: never over a finished backup, but again over a failed attempt', async () => {
  const w = world({ device: { faults: { unplugAtUploadByte: 90000 } } });
  let device = await flasher.connect();
  await fails(flasher.backup(device, { folder: w.folder }), 'lost');

  // Plugged back in: the same folder is fine, because the first try never finished.
  const again = new fake.FakeCarThing({ stage: 'burn' });
  w.bus.plug(again);
  w.bus.pick = again;
  device = await flasher.connect();
  await flasher.backup(device, { folder: w.folder });
  assert.equal(w.folder.files.has('homie-backup.incomplete'), false);

  // And now it is a backup, it is not written over.
  await fails(flasher.backup(device, { folder: w.folder }), 'exists');
  // Nor is a folder of the same files made by the script.
  const scripted = new fake.FakeFolder();
  scripted.files.set('boot_a.dump', new Uint8Array(10));
  await fails(flasher.backup(device, { folder: scripted }), 'exists');
});

test('backup: one job at a time, and it can be stopped', async () => {
  const w = world();
  const device = await flasher.connect();
  const first = flasher.backup(device, { folder: w.folder });
  await fails(flasher.backup(device, { folder: new fake.FakeFolder() }), 'busy');
  await first;

  const w2 = world();
  const device2 = await flasher.connect();
  const stop = new AbortController();
  const running = flasher.backup(device2, { folder: w2.folder, signal: stop.signal, onProgress: (p) => { if (p.part === 5) stop.abort(); } });
  await fails(running, 'cancelled');
  assert.equal(w2.folder.files.has('homie-backup.json'), false);
});

/* ---- checkBackup() ----------------------------------------------------- */

test('checkBackup: a folder this page made is accepted, and a changed byte is not', async () => {
  const w = world();
  await backedUp(w);
  inner.forgetBackup();
  const result = await flasher.checkBackup(w.folder);
  assert.deepEqual(result, { parts: 17, bytes: flasher.backupStatus().bytes, checksums: true });

  inner.forgetBackup();
  w.folder.bytes('misc.dump')[100] ^= 0xff;
  const error = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.match(error.message, /misc\.dump/);
  assert.equal(flasher.backupStatus(), null);
});

test('checkBackup: a folder made by the script has no sums inside it', async () => {
  const w = world();
  await backedUp(w);
  inner.forgetBackup();
  const sums = w.folder.text('sha256sums.txt');
  w.folder.files.delete('sha256sums.txt');
  w.folder.files.delete('homie-backup.json');

  // On its own: sizes and the startup settings are all that can be checked.
  assert.equal((await flasher.checkBackup(w.folder)).checksums, false);
  // With the checksum file the script leaves beside the folder.
  assert.equal((await flasher.checkBackup(w.folder, { sums })).checksums, true);
  await fails(flasher.checkBackup(w.folder, { sums: sums.replace(/^[0-9a-f]{4}/, 'ffff') }), 'verify');

  w.folder.files.delete('fip_b.dump');
  inner.forgetBackup();
  const missing = await fails(flasher.checkBackup(w.folder), 'verify');
  assert.match(missing.message, /fip_b\.dump/);

  w.folder.files.set('fip_b.dump', new Uint8Array(100));
  await fails(flasher.checkBackup(w.folder), 'verify');
});

/* ---- flash() ----------------------------------------------------------- */

test('flash: refuses without a backup, and sends the device nothing', async () => {
  const w = world();
  installer(w.hub);
  const device = await flasher.connect();
  const before = w.device.commands.length;
  const error = await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  assert.match(error.message, /backed up/);
  assert.equal(w.device.commands.length, before);
  assert.equal(w.device.writes, 0);
  assert.equal(w.device.memoryWrites, 0);
});

test('flash: follows meta.json, and what lands on storage is the installer', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  const mark = w.device.commands.length;
  const seen = [];
  const result = await flasher.flash(device, { base: BASE, onProgress: (p) => seen.push(p) });

  assert.deepEqual(result, { steps: 5, bytes: 400000 });
  const disk = w.device.storage;
  assert.equal(sha(bootArea(w)), sha(files.bootfs));
  // The end of the last sector is zeros, not leftovers from the chunk before.
  assert.ok(disk.subarray(100000, 100352).every((b) => b === 0));
  assert.equal(sha(disk.subarray(131072, 431072)), sha(files.rootfs));
  assert.equal(w.device.env.bootcmd, 'run homie_boot');
  assert.equal(w.device.env.firstboot, '1');
  assert.equal(w.device.env.baudrate, '115200', 'what was there before is kept');
  assert.equal(w.device.envSaved, 1);

  const sent = w.device.commands.slice(mark);
  assert.equal(sent[0], 'amlmmc key');
  assert.equal(sent[1], 'amlmmc part 1');
  assert.equal(sent[2], 'amlmmc write 1 0x13000000 0x0 0x40');
  assert.equal(sent[sent.length - 1], 'saveenv');
  assert.ok(sent.indexOf('env import -t 0x13000000 0x' + files.env.length.toString(16)) > 0);
  assert.equal(w.device.writes, Math.ceil(100000 / 32768) + Math.ceil(300000 / 32768));

  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i].done >= seen[i - 1].done);
    assert.ok(seen[i].step >= seen[i - 1].step);
  }
  const last = seen[seen.length - 1];
  assert.deepEqual([last.step, last.steps, last.done, last.total], [5, 5, 400000, 400000]);
  assert.ok(seen.some((p) => p.label === 'Writing rootfs.img'));
  // The hub was asked for stretches, never the whole of a big file.
  assert.ok(w.hub.requests.filter((r) => /rootfs/.test(r.url)).every((r) => r.range));
});

test('flash: works against a hub that will not serve pieces', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  w.hub.ranges = false;
  await flasher.flash(device, { base: BASE });
  assert.equal(sha(w.device.storage.subarray(131072, 431072)), sha(files.rootfs));
});

test('flash: a backup the person pointed at is enough', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  inner.forgetBackup();
  await fails(flasher.flash(device, { base: BASE }), 'no-backup');
  await flasher.checkBackup(w.folder);
  await flasher.flash(device, { base: BASE });
  assert.equal(sha(bootArea(w)), sha(files.bootfs));
});

test('flash: an installer it does not understand is refused before anything is written', async () => {
  for (const steps of [
    [{ type: 'bulkcmd', value: 'amlmmc key' }, { type: 'restorePartition', value: { name: 'boot_a', data: { filePath: 'bootfs.bin' } } }],
    [{ type: 'writeLargeMemory', value: { address: 100, data: { filePath: 'bootfs.bin' }, blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 0, data: [1, 2, 3], blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 0, data: { filePath: '../secrets' }, blockLength: 4096 } }],
    [{ type: 'writeLargeMemory', value: { address: 1900000, data: { filePath: 'rootfs.img' }, blockLength: 4096 } }],
    [{ type: 'wait', value: { type: 'userInput', message: 'press enter' } }]
  ]) {
    const w = world();
    installer(w.hub, { steps });
    const device = await backedUp(w);
    const before = w.device.commands.length;
    await fails(flasher.flash(device, { base: BASE }), 'unsupported');
    assert.equal(w.device.commands.length, before);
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
  assert.equal(w.device.commands.length, before);

  const w2 = world();
  const device2 = await backedUp(w2);   // no installer at all
  await fails(flasher.flash(device2, { base: BASE }), 'installer');
  assert.equal(w2.device.writes, 0);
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
  assert.equal(sha(bootArea(w)), sha(files.bootfs));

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
  assert.ok(Date.now() - started < 3000);
});

test('flash: the hub hiccups and it carries on; the hub swaps the file and it stops', async () => {
  const w = world();
  const files = installer(w.hub);
  const device = await backedUp(w);
  w.hub.breakNext = 2;
  await flasher.flash(device, { base: BASE });
  assert.equal(sha(w.device.storage.subarray(131072, 431072)), sha(files.rootfs));

  const w2 = world();
  installer(w2.hub);
  const device2 = await backedUp(w2);
  w2.hub.changeAfter = { path: 'rootfs.img', count: 2 };
  const error = await fails(flasher.flash(device2, { base: BASE }), 'installer');
  assert.match(error.message, /changed/);
  assert.equal(error.wrote, true);
});

test('flash: sums from the hub are checked when it offers them', async () => {
  const w = world();
  const files = installer(w.hub);
  w.hub.put('sha256sums.txt', sha(files.bootfs) + '  bootfs.bin\n' + sha(files.rootfs) + '  rootfs.img\n');
  const device = await backedUp(w);
  await flasher.flash(device, { base: BASE });

  const w2 = world();
  const files2 = installer(w2.hub);
  w2.hub.put('sha256sums.txt', sha(files2.bootfs) + '  bootfs.bin\n' + sha(files2.bootfs) + '  rootfs.img\n');
  const device2 = await backedUp(w2);
  const error = await fails(flasher.flash(device2, { base: BASE }), 'verify');
  assert.equal(error.wrote, true);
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

/*
 * What these tests do and do not show.
 *
 * They show that the flasher sends the sequence of requests the Python
 * tools send (the pretend device rejects anything else, and checks the
 * bootloader hand-over byte for byte), that data read through it arrives
 * intact and is verified, that data written through it lands where
 * meta.json says, and that every failure listed above ends in a rejection
 * with the right code instead of a hang or a half-finished backup that
 * looks whole.
 *
 * They do not show that a real Car Thing behaves like the pretend one. In
 * particular nothing here proves: how Chrome's WebUSB differs from libusb
 * in timing; that the real bootloader answers a size probe it dislikes
 * with "failed" (the tests cover both that and silence); the speed; or
 * that two readings of a partition are quick enough to be bearable. The
 * first real run is described in the hand-over note.
 */
