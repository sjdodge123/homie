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
 * and it misbehaves on request (the faults option): unplugged part-way,
 * going silent mid-piece, sending more than asked, a corrupted piece, a
 * wrong announcement, refused or unanswered commands, short reads.
 *
 * Its storage is a few megabytes, laid out like the real thing in
 * miniature, so a whole backup and flash run in well under a second.
 */
'use strict';

const SECTOR = 512;
const ADDR_BL2 = 0xfffa0000;
const ADDR_STAGE = 0x13000000;
const STAGE_BYTES = 4 * 1024 * 1024;

/* The layout the tests give the flasher: real names, small sizes. Some are
 * deliberately not multiples of the piece sizes the protocol uses. */
const SMALL_PARTS = [
  { part: 'bootloader', file: 'bootloader.dump', sectors: 64 },
  { part: 'env', file: 'env.dump', sectors: 128, text: 'env.txt' },
  { part: 'fip_a', file: 'fip_a.dump', sectors: 16 },
  { part: 'fip_b', file: 'fip_b.dump', sectors: 16 },
  { part: 'logo', file: 'logo.dump', sectors: 32 },
  { part: 'dtbo_a', file: 'dtbo_a.dump', sectors: 16 },
  { part: 'dtbo_b', file: 'dtbo_b.dump', sectors: 16 },
  { part: 'vbmeta_a', file: 'vbmeta_a.dump', sectors: 8 },
  { part: 'vbmeta_b', file: 'vbmeta_b.dump', sectors: 8 },
  { part: 'boot_a', file: 'boot_a.dump', sectors: 64 },
  { part: 'boot_b', file: 'boot_b.dump', sectors: 64 },
  { part: 'misc', file: 'misc.dump', sectors: 32 },
  { part: 'system_a', file: 'system_a.ext2', sectors: 301 },
  { part: 'system_b', file: 'system_b.ext2', sectors: 301 },
  { part: 'data', file: 'data.ext4', sectors: 520, altSectors: 390 },
  { part: 'settings', file: 'settings.ext4', sectors: 200 }
];
const SMALL_STORAGE_SECTORS = 4096;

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

function envImage(vars, size) {
  const image = new Uint8Array(size);
  let at = 4;
  Object.keys(vars).forEach((key) => {
    const entry = key + '=' + vars[key];
    for (let i = 0; i < entry.length; i++) image[at++] = entry.charCodeAt(i);
    at++;
  });
  new DataView(image.buffer).setUint32(0, crc32(image.subarray(4)), true);
  return image;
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
   * smaller "data"), shared (storage carried over a restart). */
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

    if (options.shared) {
      this.layout = options.shared.layout;
      this.storage = options.shared.storage;
      this.env = options.shared.env;
    } else {
      this.makeStorage(options);
    }
  }

  makeStorage(options) {
    const list = options.parts || SMALL_PARTS;
    const sectors = options.storageSectors || SMALL_STORAGE_SECTORS;
    this.storage = noise(sectors * SECTOR, 7);
    this.layout = {};
    let at = 0;
    list.forEach((entry, index) => {
      const count = entry.altSectors && options.dataAlt ? entry.altSectors : entry.sectors;
      this.layout[entry.part] = { offset: at, size: count * SECTOR };
      this.storage.set(noise(count * SECTOR, 100 + index), at);
      at += (entry.sectors + 8) * SECTOR;
    });
    if (at > this.storage.length) throw new Error('the pretend layout does not fit the pretend storage');
    this.env = { baudrate: '115200', bootcmd: 'run check_temp; run storeboot;', firstboot: '0', panel_type: 'none' };
    if (this.layout.env) this.storage.set(envImage(this.env, this.layout.env.size), this.layout.env.offset);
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
    this.dropWaiter(domError('AbortError', 'The transfer was cancelled.'));
    // What was in flight is forgotten, as a re-opened real device would.
    this.inbox = [];
    this.upload = null;
    this.sink = null;
  }

  async selectConfiguration() {}

  async claimInterface() {
    this.check();
    if (this.faults.claimed) throw domError('NetworkError', 'Unable to claim interface.');
    this.claimed = true;
  }

  async releaseInterface() { this.claimed = false; }

  async reset() {}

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
      shared: { layout: this.layout, storage: this.storage, env: this.env }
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
    if (this.faults.mute && this.faults.mute.test(line)) return { status: 'ok', bytesWritten: bytes.length };
    const ok = !(this.faults.refuse && this.faults.refuse.test(line)) && this.obey(line);
    if (ok === null) return { status: 'ok', bytesWritten: bytes.length };   // no answer at all
    const reply = new Uint8Array(512);
    const word = ok ? 'success' : 'failed:1';
    for (let i = 0; i < word.length; i++) reply[i] = word.charCodeAt(i);
    this.push(reply);
    return { status: 'ok', bytesWritten: bytes.length };
  }

  obey(line) {
    const words = line.trim().split(/\s+/);
    if (line === 'amlmmc part 1' || line === 'amlmmc key' || line === 'amlmmc env') return true;
    if (words[0] === 'amlmmc' && words[1] === 'read' && words.length === 6) {
      const where = this.layout[words[2]];
      const inside = !!where && Number(words[4]) + Number(words[5]) <= where.size;
      if (!inside && this.faults.quietProbe) return null;
      return inside;
    }
    if (words[0] === 'amlmmc' && words[1] === 'write' && words[2] === '1' && words.length === 6) {
      if (this.faults.refuseWrites > 0) { this.faults.refuseWrites -= 1; return false; }
      const from = Number(words[3]) - ADDR_STAGE;
      const to = Number(words[4]) * SECTOR;
      const length = Number(words[5]) * SECTOR;
      if (from < 0 || from + length > STAGE_BYTES || to + length > this.storage.length) return false;
      this.storage.set(this.stageMemory.subarray(from, from + length), to);
      this.writes += 1;
      return true;
    }
    if (words[0] === 'upload' && words[1] === 'store' && words[3] === 'normal' && words.length === 5) {
      const where = this.layout[words[2]];
      const size = Number(words[4]);
      if (!where || size > where.size) return false;
      this.readings[words[2]] = (this.readings[words[2]] || 0) + 1;
      this.upload = { part: words[2], at: where.offset, left: size, start: where.offset, pieces: 0 };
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
      this.storage.set(envImage(this.env, this.layout.env.size), this.layout.env.offset);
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

    let bytes = this.storage.slice(upload.at, upload.at + piece);
    if (faults.flipOnce && faults.flipOnce.part === upload.part && this.readings[upload.part] === (faults.flipOnce.reading || 1)) {
      const spot = faults.flipOnce.offset - (upload.at - upload.start);
      if (spot >= 0 && spot < piece) bytes[spot] ^= 0x01;
    }
    upload.at += piece;
    upload.left -= piece;
    if (upload.left <= 0) this.upload = null;

    const before = this.uploaded;
    this.uploaded += piece;
    if (faults.silentAtUploadByte !== undefined && before <= faults.silentAtUploadByte && faults.silentAtUploadByte < this.uploaded) {
      // Part of the piece arrives, then nothing more, ever.
      bytes = bytes.subarray(0, faults.silentAtUploadByte - before);
      if (bytes.length) this.inbox.push(bytes);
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
      async createWritable() {
        // Like the browser: nothing appears under the name until close().
        const pieces = [];
        return {
          async write(data) {
            const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
            folder.written += bytes.length;
            if (folder.fullAfter !== null && folder.written > folder.fullAfter) throw domError('QuotaExceededError', 'The quota has been exceeded.');
            pieces.push(bytes);
          },
          async close() {
            let whole = new Uint8Array(pieces.reduce((a, b) => a + b.length, 0));
            let at = 0;
            pieces.forEach((b) => { whole.set(b, at); at += b.length; });
            if (folder.loseTailOf === name) whole = whole.subarray(0, whole.length - 1);
            folder.files.set(name, whole);
          },
          async abort() { pieces.length = 0; }
        };
      }
    };
  }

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
  SMALL_PARTS, SMALL_STORAGE_SECTORS, noise, envImage, crc32
};
