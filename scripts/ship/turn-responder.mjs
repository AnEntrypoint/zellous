import dgram from 'node:dgram';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';

const MAGIC = 0x2112a442;
const attr = (type, value) => { const head = Buffer.alloc(4); head.writeUInt16BE(type, 0); head.writeUInt16BE(value.length, 2); return Buffer.concat([head, value, Buffer.alloc((4 - (value.length % 4)) % 4)]); };
const xorAddress = (address, port) => {
  const out = Buffer.alloc(8);
  out.writeUInt8(1, 1);
  out.writeUInt16BE(port ^ (MAGIC >>> 16), 2);
  out.writeUInt32BE((address.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0) ^ MAGIC) >>> 0, 4);
  return out;
};
const message = (type, transaction, attrs, key) => {
  const body = Buffer.concat(attrs);
  const head = Buffer.alloc(20);
  head.writeUInt16BE(type, 0); head.writeUInt16BE(body.length + (key ? 24 : 0), 2); head.writeUInt32BE(MAGIC, 4); transaction.copy(head, 8);
  const signed = Buffer.concat([head, body]);
  return key ? Buffer.concat([signed, attr(0x0008, createHmac('sha1', key).update(signed).digest())]) : signed;
};
const attributes = (buf) => {
  const found = new Map();
  for (let at = 20; at + 4 <= buf.length;) {
    const length = buf.readUInt16BE(at + 2);
    found.set(buf.readUInt16BE(at), { value: buf.subarray(at + 4, at + 4 + length), at });
    at += 4 + length + ((4 - (length % 4)) % 4);
  }
  return found;
};

export const hostAddress = () => Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address || '127.0.0.1';

// Answers STUN allocate requests with long-term credentials, enough for a browser to be granted a relay address. It relays nothing.
export const startTurnResponder = async ({ username, password, address = hostAddress() }) => {
  const socket = dgram.createSocket('udp4');
  const realm = 'witness';
  const nonce = randomBytes(8).toString('hex');
  const key = createHash('md5').update(username + ':' + realm + ':' + password).digest();
  const seen = { challenged: 0, granted: 0, refused: 0 };
  socket.on('message', (buf, from) => {
    if (buf.length < 20 || buf.readUInt32BE(4) !== MAGIC) return;
    const type = buf.readUInt16BE(0);
    const transaction = buf.subarray(8, 20);
    const say = (out) => socket.send(out, from.port, from.address);
    if (type === 0x0001) return say(message(0x0101, transaction, [attr(0x0020, xorAddress(from.address, from.port))]));
    if (type !== 0x0003 && type !== 0x0004) return;
    const found = attributes(buf);
    const integrity = found.get(0x0008);
    let good = false;
    if (integrity && String(found.get(0x0006)?.value) === username) {
      const signed = Buffer.from(buf.subarray(0, integrity.at));
      signed.writeUInt16BE(integrity.at - 20 + 24, 2);
      good = createHmac('sha1', key).update(signed).digest().equals(integrity.value);
    }
    const challenge = [attr(0x0014, Buffer.from(realm)), attr(0x0015, Buffer.from(nonce))];
    const error = Buffer.concat([Buffer.from([0, 0, 4, 1]), Buffer.from('Unauthorized')]);
    if (!good) { seen[integrity ? 'refused' : 'challenged'] += 1; return say(message(type | 0x0110, transaction, [attr(0x0009, error), ...challenge])); }
    const lifetime = Buffer.alloc(4); lifetime.writeUInt32BE(600, 0);
    if (type === 0x0003) { seen.granted += 1; return say(message(0x0103, transaction, [attr(0x0016, xorAddress(address, 49152)), attr(0x0020, xorAddress(from.address, from.port)), attr(0x000d, lifetime)], key)); }
    return say(message(0x0104, transaction, [attr(0x000d, lifetime)], key));
  });
  await new Promise((resolve) => socket.bind(0, '0.0.0.0', resolve));
  return { url: 'turn:' + address + ':' + socket.address().port, seen, close: () => socket.close() };
};
