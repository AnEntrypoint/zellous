const TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
if (typeof globalThis.atob !== 'function') {
  globalThis.atob = (input) => {
    const s = String(input).replace(/[\s=]+/g, '');
    let out = ''; let bits = 0; let acc = 0;
    for (let i = 0; i < s.length; i++) {
      const v = TABLE.indexOf(s[i]);
      if (v < 0) throw new Error('atob: invalid character');
      acc = (acc << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out += String.fromCharCode((acc >> bits) & 0xff); }
    }
    return out;
  };
}
