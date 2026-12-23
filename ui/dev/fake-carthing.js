/*
 * A pretend Car Thing, a pretend backup folder and a pretend hub, for
 * testing js/flasher.js without hardware. Nothing here touches USB, the
 * disk or the network; it is all in memory.
 *
 *   const { FakeBus, FakeCarThing, FakeFolder, FakeHub } = require('./fake-carthing.js');
 *
 * FakeBus stands in for navigator.usb, FakeCarThing for a USBDevice,
 * FakeFolder for the FileSystemDirectoryHandle a person picks, and FakeHub
 * for fetch() against the hub's installer files. See flasher.test.js for
 * how they are put together.
 *
 * The pretend Car Thing speaks as much of the Amlogic USB protocol as the
 * flasher uses, as the real tools show it on the wire:
 *   - in its ROM's USB mode it takes the first-stage loader into memory,
 *     runs it, asks for the bootloader in the same six stretches a real one
 *     was seen to ask for, checks every sum, then drops off the bus and
 *     comes back as a new device in burn mode
 *   - in burn mode it takes text commands and answers "success" or
 *     "failed"; "upload store" hands a partition out in announced pieces;
 *     memory writes followed by "amlmmc write" land on its pretend storage
 *   - raw sectors can be read into memory ("amlmmc read 1") and memory read
 *     out ("upload mem"); the key area refuses both reading and writing
 *     until "amlmmc key"; "true" and "false" answer as their names say
 *   - what it has queued for the host survives the host closing and
 *     re-opening it, so an answer nobody read is still the next thing read
 * and it misbehaves on request (the faults option): unplugged part-way,
 * going silent mid-piece (for good, or only for that piece), sending more
 * than asked, a corrupted piece, a wrong announcement, refused or
 * unanswered commands, short reads.
 *
 * Its storage is a few megabytes, laid out like the real thing in
 * miniature, so a whole backup and flash run in well under a second.
 */
'use strict';

const SECTOR = 512;
const ADDR_BL2 = 0xfffa0000;
const ADDR_STAGE = 0x13000000;
const STAGE_BYTES = 4 * 1024 * 1024;

/* The layout the tests give the flasher: real names and order, small sizes,
 * offsets in sectors. Some sizes are deliberately not multiples of the piece
 * sizes the protocol uses. As on the real thing, everything before dtbo_a is
 * the "start of storage" (bootloader, the reserved area with the partition
 * table and keys, env, fip and logo), and the two sizes of "data" are two
 * sizes of storage. */
const SMALL_LAYOUT = {
  rawFile: 'storage-start.bin',
  rawSectors: 1024,
  tableAt: 144 * 512,
  keysAt: (144 + 16) * 512,
  keysBytes: 16 * 512,
  envBytes: 65536,
  storageSectors: 2184 + 390,
  parts: [
    { part: 'bootloader', file: 'bootloader.dump', offset: 0, sectors: 64, rawSkew: 1 },
    { part: 'env', file: 'env.dump', offset: 432, sectors: 256, text: 'env.txt' },
    { part: 'fip_a', file: 'fip_a.dump', offset: 704, sectors: 16 },
    { part: 'fip_b', file: 'fip_b.dump', offset: 736, sectors: 16 },
    { part: 'logo', file: 'logo.dump', offset: 768, sectors: 32 },
    { part: 'dtbo_a', file: 'dtbo_a.dump', offset: 1024, sectors: 16 },
    { part: 'dtbo_b', file: 'dtbo_b.dump', offset: 1056, sectors: 16 },
    { part: 'vbmeta_a', file: 'vbmeta_a.dump', offset: 1088, sectors: 8, magic: 'avb', group: 'vbmeta' },
    { part: 'vbmeta_b', file: 'vbmeta_b.dump', offset: 1104, sectors: 8, magic: 'avb', group: 'vbmeta' },
    { part: 'boot_a', file: 'boot_a.dump', offset: 1120, sectors: 64, magic: 'android', group: 'boot' },
    { part: 'boot_b', file: 'boot_b.dump', offset: 1200, sectors: 64, magic: 'android', group: 'boot' },
    { part: 'misc', file: 'misc.dump', offset: 1920, sectors: 32 },
    { part: 'system_a', file: 'system_a.ext2', offset: 1280, sectors: 301, magic: 'ext', group: 'system' },
    { part: 'system_b', file: 'system_b.ext2', offset: 1600, sectors: 301, magic: 'ext', group: 'system' },
    { part: 'data', file: 'data.ext4', offset: 2184, sectors: 520, altSectors: 390, anchor: true },
    { part: 'settings', file: 'settings.ext4', offset: 1968, sectors: 200, magic: 'ext', group: 'settings', identity: true }
  ]
};
const SMALL_PARTS = SMALL_LAYOUT.parts;
const SMALL_STORAGE_SECTORS = SMALL_LAYOUT.storageSectors;
/* Where the pretend reserved area and its keys sit (sectors). */
const RESERVED = { offset: 144, sectors: 256, keyOffset: 16, keySectors: 16 };

const MAGIC = {
  ext: { at: 0x438, bytes: [0x53, 0xef] },
  android: { at: 0, bytes: [0x41, 0x4e, 0x44, 0x52, 0x4f, 0x49, 0x44, 0x21] },
  avb: { at: 0, bytes: [0x41, 0x56, 0x42, 0x30] }
};

/* The stretches of the bootloader a real first-stage loader asked for, in
 * order (from a log of the Python tool), scaled to the pretend image. */
function stretchesFor(length) {
  const unit = Math.floor(length / 80 / 512) * 512;
  return [
    { length: unit, offset: 4 * unit },
    { length: 3 * unit, offset: 24 * unit },
    { length: unit, offset: 14 * unit },
    { length: 3 * unit, offset: 11 * unit },
    { length: unit, offset: 4 * unit },
    { length: length - 5 * unit - 512, offset: 5 * unit }
  ];
}

function domError(name, message) { return new DOMException(message, name); }

function ascii(bytes, from, to) {
  let s = '';
  for (let i = from || 0; i < (to === undefined ? bytes.length : to); i++) s += String.fromCharCode(bytes[i]);
  return s;
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function wordSum(data) {
  let sum = 0;
  for (let at = 0; at < data.length; at += 4) {
    let word = 0;
    for (let k = 0; k < 4 && at + k < data.length; k++) word += data[at + k] * Math.pow(2, 8 * k);
    sum = (sum + word) % 4294967296;
  }
  return sum;
}

/* Bytes that look like nothing in particular, the same every run. */
function noise(length, seed) {
  const out = new Uint8Array(length);
  let x = (seed * 2654435761) >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    out[i] = x & 0xff;
  }
  return out;
}

/* The saved environment as U-Boot keeps it: 64 KiB, of which the first four
 * bytes are a CRC-32 of the rest. The partition it sits in is far larger. */
function envImage(vars) {
  const image = new Uint8Array(65536);
  let at = 4;
  Object.keys(vars).forEach((key) => {
    const entry = key + '=' + vars[key];
    for (let i = 0; i < entry.length; i++) image[at++] = entry.charCodeAt(i);
    at++;
  });
  new DataView(image.buffer).setUint32(0, crc32(image.subarray(4)), true);
  return image;
}

/* The partition table as the bootloader keeps it at the start of the
 * reserved area: "MPT", a version, a count, a sum, then 40-byte entries of
 * name, size and offset in bytes. The sum is the old, odd one: the first
 * entry's ten words, added up once per entry. */
function partitionTable(entries) {
  const table = new Uint8Array(24 + 32 * 40);
  const view = new DataView(table.buffer);
  table.set([0x4d, 0x50, 0x54, 0]);
  '01.00.00'.split('').forEach((c, i) => { table[4 + i] = c.charCodeAt(0); });
  view.setUint32(16, entries.length, true);
  entries.forEach((entry, index) => {
    const at = 24 + index * 40;
    for (let i = 0; i < entry.name.length; i++) table[at + i] = entry.name.charCodeAt(i);
    view.setUint32(at + 16, entry.size % 4294967296, true);
    view.setUint32(at + 20, Math.floor(entry.size / 4294967296), true);
    view.setUint32(at + 24, entry.offset % 4294967296, true);
    view.setUint32(at + 28, Math.floor(entry.offset / 4294967296), true);
  });
  let first = 0;
  for (let i = 0; i < 10; i++) first = (first + view.getUint32(24 + i * 4, true)) >>> 0;
  view.setUint32(20, Math.imul(first, entries.length) >>> 0, true);
  return table;
}

/* ---- navigator.usb ----------------------------------------------------- */

class FakeBus {
  constructor() {
    this.devices = [];
    this.permitted = new Set();
    this.listeners = { connect: [], disconnect: [] };
    this.pick = null;              // what the person chooses; null closes the chooser
    this.keepsPermission = false;  // real browsers forget a device with no serial number
    this.choosers = 0;
  }

  async requestDevice(options) {
    this.choosers += 1;
    const device = typeof this.pick === 'function' ? this.pick() : this.pick;
    if (!device || this.devices.indexOf(device) < 0) throw domError('NotFoundError', 'No device selected.');
    const wanted = (options.filters || []).some((f) => f.vendorId === device.vendorId && f.productId === device.productId);
    if (!wanted) throw domError('NotFoundError', 'No device selected.');
    this.permitted.add(device);
    return device;
  }

  async getDevices() { return this.devices.filter((d) => this.permitted.has(d)); }

  addEventListener(type, fn) { this.listeners[type].push(fn); }

  removeEventListener(type, fn) { this.listeners[type] = this.listeners[type].filter((f) => f !== fn); }

  plug(device, permitted) {
    device.bus = this;
    this.devices.push(device);
    if (permitted) this.permitted.add(device);
    this.listeners.connect.slice().forEach((fn) => fn({ device }));
    return device;
  }

  unplug(device) {
    if (this.devices.indexOf(device) < 0) return;
    this.devices = this.devices.filter((d) => d !== device);
    this.permitted.delete(device);
    device.unplugged();
    this.listeners.disconnect.slice().forEach((fn) => fn({ device }));
  }
}

/* ---- a USBDevice ------------------------------------------------------- */

class FakeCarThing {
  /* options: stage ('rom', 'burn' or 'normal'), parts, storageSectors,
   * bl2 and bootloader (the bytes it insists on), faults, dataAlt (the
   * smaller "data"), unit (a number: which Car Thing this is; only its
   * "data", "settings" and keys differ, as on real ones; keyUnit gives it
   * another unit's keys alone), shared (storage carried over a restart). */
  constructor(options) {
    options = options || {};
    this.options = options;
    this.stage = options.stage || 'burn';
    this.vendorId = this.stage === 'normal' ? 0x18d1 : 0x1b8e;
    this.productId = this.stage === 'normal' ? 0x4e40 : 0xc003;
    this.productName = this.stage === 'rom' ? 'GX-CHIP' : this.stage === 'burn' ? (options.productName === undefined ? 'M8-CHIP' : options.productName) : 'Superbird';
    this.serialNumber = undefined;
    this.opened = false;
    this.claimed = false;
    this.gone = false;
    this.bus = null;
    this.faults = options.faults || {};
    this.configuration = {
      configurationValue: 1,
      interfaces: [{
        interfaceNumber: 0,
        alternates: [{ endpoints: [
          { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 512 },
          { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 512 }] }]
      }]
    };
    this.configuration.interfaces[0].alternate = this.configuration.interfaces[0].alternates[0];

    this.commands = [];          // every text command it was sent
    this.writes = 0;             // chunks copied to storage
    this.writeCommands = 0;      // times it was told to copy one
    this.written = [];           // the first sector of each chunk copied, in order
    this.memoryWrites = 0;       // blocks received into memory
    this.readings = {};          // how many times each partition was read
    this.inbox = [];             // bytes waiting to be read by the host
    this.waiter = null;          // a read the host is waiting on
    this.sink = null;            // a memory write in progress
    this.upload = null;          // a partition being handed out
    this.uploaded = 0;
    this.bl2Memory = new Uint8Array(65536);
    this.stageMemory = new Uint8Array(STAGE_BYTES);
    this.amlc = null;
    this.envSaved = 0;
    this.sectorReads = {};       // how often each raw read was asked for, by first sector
    this.dead = false;           // the deadAtSector fault: no more answers of any kind
    this.stallNext = false;      // the stallAtSector fault: the next memory read stops half-way
    this.keysOpen = false;       // "amlmmc key" lifts a guard on the key area
    this.held = null;            // an answer being held back (the late fault)

    if (options.shared) {
      this.layout = options.shared.layout;
      this.storage = options.shared.storage;
      this.env = options.shared.env;
      this.reserved = options.shared.reserved;
      this.keys = options.shared.keys;
    } else {
      this.makeStorage(options);
    }
  }

  makeStorage(options) {
    const list = options.parts || SMALL_PARTS;
    const unit = options.unit || 0;
    const entries = [];
    this.layout = {};
    let end = 0;
    list.forEach((entry) => {
      const count = entry.altSectors && options.dataAlt ? entry.altSectors : entry.sectors;
      // Read by name, the bootloader starts one sector in, as on the real thing.
      this.layout[entry.part] = { offset: (entry.offset + (entry.rawSkew || 0)) * SECTOR, size: count * SECTOR, listed: entry.offset * SECTOR };
      end = Math.max(end, entry.offset + (entry.rawSkew || 0) + count);
    });
    this.storage = noise(end * SECTOR, 7);
    list.forEach((entry, index) => {
      const where = this.layout[entry.part];
      const own = entry.part === 'data' || entry.part === 'settings';
      const bytes = noise(where.size, 100 + index + (own ? unit * 1000 : 0));
      const magic = MAGIC[entry.magic];
      if (magic && !(options.blank && options.blank.indexOf(entry.part) >= 0)) bytes.set(magic.bytes, magic.at);
      this.storage.set(bytes, where.offset);
      entries.push({ name: entry.part, offset: where.listed, size: where.size });
    });
    this.reserved = { offset: RESERVED.offset * SECTOR, size: RESERVED.sectors * SECTOR };
    this.keys = { offset: (RESERVED.offset + RESERVED.keyOffset) * SECTOR, size: RESERVED.keySectors * SECTOR };
    // Each Car Thing has keys of its own.
    this.storage.set(noise(this.keys.size, 5000 + (options.keyUnit === undefined ? unit : options.keyUnit)), this.keys.offset);
    entries.push({ name: 'reserved', offset: this.reserved.offset, size: this.reserved.size });
    entries.sort((a, b) => a.offset - b.offset);
    if (!options.noTable) this.storage.set(partitionTable(options.tableEntries || entries), this.reserved.offset);
    this.env = { baudrate: '115200', bootcmd: 'run check_temp; run storeboot;', firstboot: '0', panel_type: 'none' };
    if (this.layout.env) this.storage.set(envImage(this.env), this.layout.env.offset);
  }

  partition(name) {
    const where = this.layout[name];
    return where ? this.storage.slice(where.offset, where.offset + where.size) : null;
  }

  /* --- the USBDevice surface --- */

  async open() {
    if (this.gone) throw domError('NotFoundError', 'The device was disconnected.');
    if (this.faults.locked) throw domError('SecurityError', 'Access denied.');
    this.opened = true;
  }

  async close() {
    this.opened = false;
    this.claimed = false;
    // The forgetsKeys fault: closing the link makes it forget that the
    // guard on its key area was lifted.
    if (this.faults.forgetsKeys) this.keysOpen = false;
    this.dropWaiter(domError('AbortError', 'The transfer was cancelled.'));
    // What the device had queued or was in the middle of is still there for
    // whoever opens it next: closing is the host's business, not the device's.
  }

  async selectConfiguration() {}

  async claimInterface() {
    this.check();
    if (this.faults.claimed) throw domError('NetworkError', 'Unable to claim interface.');
    this.claimed = true;
  }

  async releaseInterface() { this.claimed = false; }

  async reset() {
    this.resets = (this.resets || 0) + 1;
    if (this.faults.resetFails) throw domError('NetworkError', 'Unable to reset the device.');
    // Its USB side starts afresh: nothing queued, nothing in flight.
    this.inbox = [];
    this.upload = null;
    this.sink = null;
    if (this.stuck) { this.stuck = false; this.dead = false; }
  }

  async clearHalt() {}

  check() {
    if (this.gone) throw domError('NotFoundError', 'The device was disconnected.');
    if (!this.opened) throw domError('InvalidStateError', 'The device must be opened first.');
  }

  unplugged() {
    this.gone = true;
    this.opened = false;
    this.dropWaiter(domError('NotFoundError', 'The device was disconnected.'));
  }

  dropWaiter(error) {
    if (!this.waiter) return;
    const waiter = this.waiter;
    this.waiter = null;
    waiter.reject(error);
  }

  push(bytes) {
    this.inbox.push(bytes);
    this.feed();
  }

  feed() {
    if (!this.waiter || !this.inbox.length) return;
    const waiter = this.waiter;
    this.waiter = null;
    waiter.resolve(this.take(waiter.length));
  }

  take(length) {
    const first = this.inbox[0];
    let most = Math.min(length, first.length);
    if (this.faults.dribble && this.upload) most = Math.min(most, this.faults.dribble);
    const out = first.slice(0, most);
    if (most === first.length) this.inbox.shift();
    else this.inbox[0] = first.subarray(most);
    return { status: 'ok', data: new DataView(out.buffer) };
  }

  async transferIn(endpoint, length) {
    this.check();
    if (endpoint !== 1) throw domError('NotFoundError', 'The specified endpoint is not part of a claimed interface.');
    if (this.faults.overflowAtUploadByte !== undefined && this.uploaded > this.faults.overflowAtUploadByte) {
      // It sent more than was asked for: what libusb calls an overflow.
      this.faults.overflowAtUploadByte = undefined;
      return { status: 'babble', data: new DataView(new ArrayBuffer(0)) };
    }
    if (this.inbox.length) return this.take(length);
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject, length }; });
  }

  async transferOut(endpoint, data) {
    this.check();
    if (endpoint !== 2) throw domError('NotFoundError', 'The specified endpoint is not part of a claimed interface.');
    const bytes = new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    if (this.sink) this.intoMemory(bytes);
    else if (this.amlc && this.amlc.expect === 'okay') this.amlcOkay(bytes);
    else if (this.amlc && this.amlc.expect === 'data') this.amlcData(bytes);
    else throw domError('NetworkError', 'A transfer error has occurred.');
    if (this.gone) throw domError('NetworkError', 'A transfer error has occurred.');
    return { status: 'ok', bytesWritten: bytes.length };
  }

  async controlTransferIn(setup, length) {
    this.check();
    if (this.dead) return new Promise(() => {});
    if (setup.request === 0x20) {
      const id = new Uint8Array(8);
      id[3] = this.stage === 'rom' ? 0 : 16;
      return { status: 'ok', data: new DataView(id.buffer, 0, Math.min(length, 8)) };
    }
    if (setup.request === 0x33 && this.stage === 'burn') return this.announce(setup, length);
    return { status: 'stall', data: new DataView(new ArrayBuffer(0)) };
  }

  async controlTransferOut(setup, data) {
    this.check();
    const bytes = data ? new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data) : new Uint8Array(0);
    const rom = this.stage === 'rom' || this.stage === 'bl2';
    if (setup.request === 0x11) return this.startMemoryWrite(setup, bytes);
    if (setup.request === 0x05 && rom) return this.runAt(setup, bytes);
    if (setup.request === 0x50 && this.stage === 'bl2') return this.amlcAsk(setup);
    if (setup.request === 0x60 && this.stage === 'bl2') return this.amlcReceive(setup);
    if (setup.request === 0x34 && this.stage === 'burn') return this.takeCommand(bytes);
    return { status: 'stall', bytesWritten: 0 };
  }

  /* --- memory --- */

  startMemoryWrite(setup, header) {
    const view = new DataView(header.buffer);
    const address = view.getUint32(0, true);
    const length = view.getUint32(4, true);
    if (header.length !== 16 || length !== setup.value * setup.index) return { status: 'stall', bytesWritten: 0 };
    this.sink = { address, left: length, block: setup.value };
    return { status: 'ok', bytesWritten: header.length };
  }

  intoMemory(bytes) {
    const sink = this.sink;
    if (bytes.length !== sink.block) throw domError('NetworkError', 'A transfer error has occurred.');
    this.memoryWrites += 1;
    if (this.faults.unplugAtMemoryWrite && this.memoryWrites >= this.faults.unplugAtMemoryWrite) {
      this.bus.unplug(this);
      return;
    }
    if (sink.address >= ADDR_STAGE && sink.address + bytes.length <= ADDR_STAGE + STAGE_BYTES) {
      this.stageMemory.set(bytes, sink.address - ADDR_STAGE);
    } else if (sink.address >= ADDR_BL2 && sink.address + bytes.length <= ADDR_BL2 + this.bl2Memory.length) {
      this.bl2Memory.set(bytes, sink.address - ADDR_BL2);
    } else {
      throw domError('NetworkError', 'A transfer error has occurred.');
    }
    sink.address += bytes.length;
    sink.left -= bytes.length;
    if (sink.left <= 0) this.sink = null;
  }

  /* --- the ROM and the first-stage loader --- */

  runAt(setup, where) {
    const address = ((setup.value << 16) | setup.index) >>> 0;
    const flagged = new DataView(where.buffer).getUint32(0, true);
    const bl2 = this.options.bl2;
    const loaded = bl2 && ascii(this.bl2Memory, 0, bl2.length) === ascii(bl2);
    if (address !== ADDR_BL2 || flagged !== ((ADDR_BL2 | 0x10) >>> 0) || !loaded) return { status: 'stall', bytesWritten: 0 };
    this.stage = 'bl2';
    this.amlc = { asks: stretchesFor(this.options.bootloader.length), index: 0, expect: null, seq: 0, got: null };
    return { status: 'ok', bytesWritten: 4 };
  }

  amlcAsk() {
    const amlc = this.amlc;
    const finished = amlc.index >= amlc.asks.length;
    const ask = finished ? amlc.asks[amlc.asks.length - 1] : amlc.asks[amlc.index];
    const block = new Uint8Array(512);
    block.set([0x41, 0x4d, 0x4c, 0x43]);   // "AMLC"
    const view = new DataView(block.buffer);
    view.setUint32(8, ask.length, true);
    view.setUint32(12, ask.offset, true);
    amlc.expect = 'okay';
    amlc.finished = finished;
    amlc.got = new Uint8Array(ask.length);
    amlc.current = ask;
    this.push(block);
    return { status: 'ok', bytesWritten: 0 };
  }

  amlcOkay(bytes) {
    if (bytes.length !== 16 || ascii(bytes, 0, 4) !== 'OKAY') throw domError('NetworkError', 'A transfer error has occurred.');
    this.amlc.expect = null;
    if (this.amlc.finished) this.restartIntoBurn();
  }

  amlcReceive(setup) {
    this.amlc.expect = 'data';
    this.amlc.incoming = { offset: setup.value * 512, left: setup.index + 1, bytes: [] };
    return { status: 'ok', bytesWritten: 0 };
  }

  amlcData(bytes) {
    const amlc = this.amlc;
    const incoming = amlc.incoming;
    if (bytes.length > 0x4000 || bytes.length > incoming.left) throw domError('NetworkError', 'A transfer error has occurred.');
    incoming.bytes.push(bytes);
    incoming.left -= bytes.length;
    if (incoming.left > 0) return;
    const whole = new Uint8Array(incoming.bytes.reduce((a, b) => a + b.length, 0));
    let at = 0;
    incoming.bytes.forEach((b) => { whole.set(b, at); at += b.length; });
    amlc.expect = null;
    let good = true;
    if (whole.length === 512 && ascii(whole, 0, 4) === 'AMLS') {
      // The closing block: the stretch must be the right bytes with the right sum.
      const ask = amlc.current;
      const want = this.options.bootloader.subarray(ask.offset, ask.offset + ask.length);
      const sum = new DataView(whole.buffer).getUint32(8, true);
      good = incoming.offset === ask.offset && whole[4] === amlc.seq && sum === wordSum(want) &&
        ascii(amlc.got) === ascii(want) && ascii(whole, 16) === ascii(want, 16, 512);
      amlc.seq += 1;
      amlc.index += 1;
    } else {
      amlc.got.set(whole, incoming.offset);
    }
    const reply = new Uint8Array(16);
    reply.set(good ? [0x4f, 0x4b, 0x41, 0x59] : [0x46, 0x41, 0x49, 0x4c]);   // "OKAY" or "FAIL"
    this.push(reply);
  }

  /* Drops off the bus and comes back as a different device, as the real one does. */
  restartIntoBurn() {
    const bus = this.bus;
    const next = new FakeCarThing(Object.assign({}, this.options, {
      stage: 'burn',
      shared: { layout: this.layout, storage: this.storage, env: this.env, reserved: this.reserved, keys: this.keys }
    }));
    this.successor = next;
    setTimeout(() => {
      bus.unplug(this);
      setTimeout(() => bus.plug(next, bus.keepsPermission), 5);
    }, 1);
  }

  /* --- burn mode --- */

  takeCommand(bytes) {
    let end = 0;
    while (end < bytes.length && bytes[end] !== 0) end++;
    const line = ascii(bytes, 0, end);
    this.commands.push(line);
    if (this.dead) return { status: 'ok', bytesWritten: bytes.length };   // it hears, and says nothing
    if (this.held) {
      // An answer that was held back comes out now, ahead of this command's own.
      const held = this.held;
      this.held = null;
      this.push(held);
    }
    if (this.faults.mute && this.faults.mute.test(line)) return { status: 'ok', bytesWritten: bytes.length };
    const ok = !(this.faults.refuse && this.faults.refuse.test(line)) && this.obey(line);
    if (ok === null) return { status: 'ok', bytesWritten: bytes.length };   // no answer at all
    const reply = FakeCarThing.reply(ok);
    if (this.faults.late && this.faults.late.test(line)) {
      // Answered, but too late for the host that asked: once only.
      this.faults.late = null;
      this.held = reply;
      return { status: 'ok', bytesWritten: bytes.length };
    }
    this.push(reply);
    return { status: 'ok', bytesWritten: bytes.length };
  }

  static reply(ok) {
    const reply = new Uint8Array(512);
    const word = ok ? 'success' : 'failed:';
    for (let i = 0; i < word.length; i++) reply[i] = word.charCodeAt(i);
    return reply;
  }

  touchesKeys(from, length) {
    return !this.keysOpen && from < this.keys.offset + this.keys.size && from + length > this.keys.offset;
  }

  obey(line) {
    const words = line.trim().split(/\s+/);
    if (line === 'true') return true;
    if (line === 'false') return false;
    if (line === 'amlmmc part 1' || line === 'amlmmc env') return true;
    if (line === 'amlmmc key') { this.keysOpen = true; return true; }   // a flag in memory, nothing stored
    if (words[0] === 'amlmmc' && words[1] === 'read' && words[2] === '1' && words.length === 6) {
      // Raw sectors into memory.
      const to = Number(words[3]) - ADDR_STAGE;
      const from = Number(words[4]) * SECTOR;
      const length = Number(words[5]) * SECTOR;
      if (to < 0 || to + length > STAGE_BYTES || from + length > this.storage.length) return false;
      if (this.touchesKeys(from, length)) return false;
      const sector = Number(words[4]);
      if (this.faults.deadAtSector === sector) { this.dead = true; return null; }   // stops answering for good
      if (this.faults.stuckAtSector === sector) {
        // Stops answering until its USB port is reset; then it is fine.
        this.faults.stuckAtSector = undefined;
        this.dead = true;
        this.stuck = true;
        return null;
      }
      this.stageMemory.set(this.storage.subarray(from, from + length), to);
      this.rawReads = (this.rawReads || 0) + 1;
      this.sectorReads[sector] = (this.sectorReads[sector] || 0) + 1;
      if (this.faults.stallAtSector === sector) {
        // The data for this one stops half-way; the device itself is fine.
        this.faults.stallAtSector = undefined;
        this.stallNext = true;
      }
      if (this.faults.corruptSector && this.faults.corruptSector.sector === sector && this.faults.corruptSector.times > 0) {
        // A different wrong byte each time it is read.
        this.faults.corruptSector.times -= 1;
        this.stageMemory[to + this.faults.corruptSector.times] ^= 0x04;
      }
      return true;
    }
    if (words[0] === 'amlmmc' && words[1] === 'read' && words.length === 6) {
      // By partition name. Like the real one, it does not care where the
      // partition ends: it only fails past the end of storage.
      const where = this.layout[words[2]];
      const inside = !!where && where.offset + Number(words[4]) + Number(words[5]) <= this.storage.length;
      if (!inside && this.faults.quietProbe) return null;
      return inside;
    }
    if (words[0] === 'amlmmc' && words[1] === 'write' && words[2] === '1' && words.length === 6) {
      if (this.faults.refuseWrites > 0) { this.faults.refuseWrites -= 1; return false; }
      this.writeCommands += 1;
      if (this.faults.deadAtWrite === this.writeCommands) { this.dead = true; return null; }   // stops for good, nothing written
      if (this.faults.lostWrite === this.writeCommands) return null;                           // nothing written, no answer, device fine
      const from = Number(words[3]) - ADDR_STAGE;
      const to = Number(words[4]) * SECTOR;
      const length = Number(words[5]) * SECTOR;
      if (from < 0 || from + length > STAGE_BYTES || to + length > this.storage.length) return false;
      if (this.touchesKeys(to, length)) return false;
      this.storage.set(this.stageMemory.subarray(from, from + length), to);
      this.writes += 1;
      this.written.push(Number(words[4]));
      if (this.faults.spoilWrite === this.writeCommands) this.storage[to + 7] ^= 0x20;   // "success", and a wrong byte on storage
      if (this.faults.spoilFrom && this.writeCommands >= this.faults.spoilFrom) this.storage[to + 7] ^= 0x20;   // the same, every time from then on
      if (this.faults.quietWrite === this.writeCommands) return null;                    // written, but the answer never comes
      return true;
    }
    if (words[0] === 'upload' && words[1] === 'store' && words[3] === 'normal' && words.length === 5) {
      const where = this.layout[words[2]];
      const size = Number(words[4]);
      if (!where || size > where.size) return false;
      this.readings[words[2]] = (this.readings[words[2]] || 0) + 1;
      this.upload = { part: words[2], from: this.storage, at: where.offset, left: size, start: where.offset, pieces: 0 };
      return true;
    }
    if (words[0] === 'upload' && words[1] === 'mem' && words[3] === 'normal' && words.length === 5) {
      const at = Number(words[2]) - ADDR_STAGE;
      const size = Number(words[4]);
      if (at < 0 || at + size > STAGE_BYTES) return false;
      this.readings.mem = (this.readings.mem || 0) + 1;
      // The sameMemory fault: whatever was asked for, the same stale memory comes out.
      const from = this.faults.sameMemory ? new Uint8Array(STAGE_BYTES) : this.stageMemory;
      this.upload = { part: 'mem', from, at, left: size, start: at, pieces: 0 };
      return true;
    }
    if (words[0] === 'env' && words[1] === 'import' && words[2] === '-t' && words.length === 5) {
      const from = Number(words[3]) - ADDR_STAGE;
      ascii(this.stageMemory, from, from + Number(words[4])).split('\n').forEach((entry) => {
        const eq = entry.indexOf('=');
        if (eq > 0) this.env[entry.slice(0, eq)] = entry.slice(eq + 1);
      });
      return true;
    }
    if (line === 'saveenv' || line === 'env save') {
      const image = envImage(this.env);
      // The wrongEnv fault: a setting comes out altered, sum and all. spoilEnv: a byte goes wrong on its way to storage.
      if (this.faults.wrongEnv > 0) {
        this.faults.wrongEnv -= 1;
        const altered = Object.assign({}, this.env);
        const name = Object.keys(altered).pop();
        altered[name] = altered[name] + '?';
        image.set(envImage(altered));
      }
      if (this.faults.spoilEnv > 0) { this.faults.spoilEnv -= 1; image[1] ^= 0x20; }   // in the sum itself: every setting still reads right
      this.storage.set(image, this.layout.env.offset);
      this.envSaved += 1;
      return true;
    }
    return false;
  }

  /* The host asks what comes next of the partition being read. */
  announce(setup, length) {
    const upload = this.upload;
    if (!upload || setup.value !== 0x1000 || setup.index !== 16 || length !== 16) {
      return { status: 'stall', data: new DataView(new ArrayBuffer(0)) };
    }
    const faults = this.faults;
    const piece = Math.min(65536, upload.left);
    const header = new Uint8Array(16);
    const view = new DataView(header.buffer);
    upload.pieces += 1;
    view.setUint32(0, faults.badAnnouncementAt === upload.pieces ? 0x1234 : 0xefe8, true);
    view.setUint32(4, piece, true);

    let bytes = upload.from.slice(upload.at, upload.at + piece);
    if (faults.flipOnce && faults.flipOnce.part === upload.part && this.readings[upload.part] === (faults.flipOnce.reading || 1)) {
      const spot = faults.flipOnce.offset - (upload.at - upload.start);
      if (spot >= 0 && spot < piece) bytes[spot] ^= 0x01;
    }
    upload.at += piece;
    upload.left -= piece;
    if (upload.left <= 0) this.upload = null;

    const before = this.uploaded;
    this.uploaded += piece;
    if (this.stallNext && upload.part === 'mem') {
      this.stallNext = false;
      this.upload = null;
      this.inbox.push(bytes.subarray(0, piece >> 1));
      return { status: 'ok', data: new DataView(header.buffer) };
    }
    if (faults.silentAtUploadByte !== undefined && before <= faults.silentAtUploadByte && faults.silentAtUploadByte < this.uploaded) {
      // Part of the piece arrives, then nothing more, ever.
      bytes = bytes.subarray(0, faults.silentAtUploadByte - before);
      if (bytes.length) this.inbox.push(bytes);
      // With "deaf" it also stops hearing commands: only a replug helps.
      if (faults.deaf) this.dead = true;
    } else if (faults.unplugAtUploadByte !== undefined && before <= faults.unplugAtUploadByte && faults.unplugAtUploadByte < this.uploaded) {
      const some = bytes.subarray(0, faults.unplugAtUploadByte - before);
      if (some.length) this.inbox.push(some);
      setTimeout(() => this.bus.unplug(this), 1);
    } else {
      this.inbox.push(bytes);
    }
    return { status: 'ok', data: new DataView(header.buffer) };
  }
}

/* ---- the folder a person picks ----------------------------------------- */

class FakeFolder {
  constructor() {
    this.files = new Map();   // name -> Uint8Array
    this.fullAfter = null;    // bytes it will take before the disk is "full"
    this.loseTailOf = null;   // a file that reaches the disk one byte short
    this.killAfter = null;    // bytes after which the page is "closed": nothing more is written or saved
    this.killed = false;
    this.written = 0;
  }

  async getFileHandle(name, options) {
    if (!this.files.has(name)) {
      if (!options || !options.create) throw domError('NotFoundError', 'A requested file or directory could not be found.');
      this.files.set(name, new Uint8Array(0));
    }
    const folder = this;
    return {
      kind: 'file',
      name,
      async getFile() {
        const bytes = folder.files.get(name);
        if (!bytes) throw domError('NotFoundError', 'A requested file or directory could not be found.');
        const blob = new Blob([bytes]);
        Object.defineProperty(blob, 'name', { value: name });
        return blob;
      },
      async createWritable(options) {
        // Like the browser: nothing appears under the name until close().
        // With keepExistingData the writer starts from what is there.
        let buffer = options && options.keepExistingData ? folder.files.get(name).slice() : new Uint8Array(0);
        let cursor = 0;
        const gone = () => domError('InvalidStateError', 'The page that held this file has gone.');
        return {
          async write(data) {
            if (folder.killed) throw gone();
            let position = cursor;
            if (data && data.type === 'write') { position = data.position; data = data.data; }
            const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            folder.written += bytes.length;
            if (folder.fullAfter !== null && folder.written > folder.fullAfter) throw domError('QuotaExceededError', 'The quota has been exceeded.');
            if (folder.killAfter !== null && folder.written > folder.killAfter) { folder.killed = true; throw gone(); }
            if (position + bytes.length > buffer.length) {
              const larger = new Uint8Array(position + bytes.length);
              larger.set(buffer);
              buffer = larger;
            }
            buffer.set(bytes, position);
            cursor = position + bytes.length;
          },
          async close() {
            if (folder.killed) throw gone();
            folder.files.set(name, folder.loseTailOf === name ? buffer.subarray(0, buffer.length - 1) : buffer);
          },
          async abort() { buffer = new Uint8Array(0); }
        };
      }
    };
  }

  async isSameEntry(other) { return other === this; }

  async removeEntry(name) {
    if (!this.files.delete(name)) throw domError('NotFoundError', 'A requested file or directory could not be found.');
  }

  names() { return Array.from(this.files.keys()).sort(); }

  bytes(name) { return this.files.get(name); }

  text(name) { return new TextDecoder().decode(this.files.get(name)); }
}

/* ---- the hub's installer files ----------------------------------------- */

class FakeHub {
  constructor(base) {
    this.base = base || '/homie/firmware/installer/';
    this.files = new Map();   // path under base -> Uint8Array
    this.ranges = true;       // whether it serves a file in pieces
    this.version = 'v1';
    this.requests = [];
    this.changeAfter = null;  // requests of one file before its version changes
    this.breakNext = 0;       // requests that fail outright
    this.fetch = this.fetch.bind(this);
  }

  put(path, bytes) {
    this.files.set(path, typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);
    return this;
  }

  async fetch(url, options) {
    const headers = (options && options.headers) || {};
    this.requests.push({ url, range: headers.Range || null });
    const path = url.indexOf(this.base) === 0 ? url.slice(this.base.length) : null;
    const bytes = path === null ? undefined : this.files.get(path);
    if (!bytes) return new Response('Not found', { status: 404 });
    if (this.breakNext > 0 && headers.Range && headers.Range !== 'bytes=0-0') {
      this.breakNext -= 1;
      throw new TypeError('Failed to fetch');
    }
    let version = this.version;
    if (this.changeAfter && this.changeAfter.path === path) {
      this.changeAfter.count -= 1;
      if (this.changeAfter.count < 0) version = 'v2';
    }
    const found = this.ranges && /^bytes=(\d+)-(\d+)$/.exec(headers.Range || '');
    if (found) {
      const first = Number(found[1]);
      const last = Math.min(Number(found[2]), bytes.length - 1);
      return new Response(bytes.slice(first, last + 1), {
        status: 206,
        headers: { 'Content-Range': 'bytes ' + first + '-' + last + '/' + bytes.length, ETag: version }
      });
    }
    return new Response(bytes.slice(), { status: 200, headers: { 'Content-Length': String(bytes.length), ETag: version } });
  }
}

module.exports = {
  FakeBus, FakeCarThing, FakeFolder, FakeHub,
  SMALL_LAYOUT, SMALL_PARTS, SMALL_STORAGE_SECTORS, MAGIC, noise, envImage, partitionTable, crc32
};
