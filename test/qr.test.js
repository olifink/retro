import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { encodeQR, renderQRSvg, gfMul, _internal } from '../src/qr.js';

const { VERSION_SPECS_M, ALIGNMENT_CENTERS, maskCondition } = _internal;

// Independent GF(256) power table for RS syndrome verification
const EXP = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
})();

// Independent ISO/IEC 18004 QR matrix verifier & decoder
function decodeAndVerifyMatrix(qr) {
  const { version, size, modules } = qr;
  assert.equal(size, 4 * version + 17);

  // 1. Verify dark module
  assert.equal(modules[4 * version + 9][8], 1, 'Dark module must be 1');

  // 2. Verify timing patterns
  for (let i = 8; i < size - 8; i++) {
    const expected = i % 2 === 0 ? 1 : 0;
    assert.equal(modules[6][i], expected, `Horizontal timing mismatch at (6, ${i})`);
    assert.equal(modules[i][6], expected, `Vertical timing mismatch at (${i}, 6)`);
  }

  // 3. Read both format info copies and verify they match & pass BCH(15, 5)
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let fmt1 = 0;
  for (let i = 0; i < 15; i++) {
    const [r, c] = tlCoords[i];
    fmt1 = (fmt1 << 1) | modules[r][c];
  }
  let fmt2 = 0;
  for (let i = 0; i < 7; i++) {
    fmt2 = (fmt2 << 1) | modules[size - 1 - i][8];
  }
  for (let i = 0; i < 8; i++) {
    fmt2 = (fmt2 << 1) | modules[8][size - 8 + i];
  }
  assert.equal(fmt1, fmt2, 'Format info copies must match');

  const unmaskedFmt = fmt1 ^ 0x5412;
  // Verify BCH remainder is 0 under generator 0x537
  let rem = unmaskedFmt;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  assert.equal(rem, 0, 'Format info BCH parity must be 0');

  const ecLevelBits = (unmaskedFmt >>> 13) & 0b11;
  const mask = (unmaskedFmt >>> 10) & 0b111;
  assert.equal(ecLevelBits, 0b00, 'EC Level must be M (0b00)');
  assert.equal(mask, qr.mask);

  // 4. Verify version info for V7+
  if (version >= 7) {
    let v1 = 0;
    let v2 = 0;
    for (let i = 17; i >= 0; i--) {
      const a = Math.floor(i / 3);
      const b = i % 3;
      v1 = (v1 << 1) | modules[size - 11 + b][a];
      v2 = (v2 << 1) | modules[a][size - 11 + b];
    }
    assert.equal(v1, v2, 'Version info copies must match');
    assert.equal(v1 >>> 12, version, 'Version info payload must match version');
    let vRem = v1;
    for (let i = 17; i >= 12; i--) {
      if ((vRem >>> i) & 1) vRem ^= 0x1f25 << (i - 12);
    }
    assert.equal(vRem, 0, 'Version info BCH parity must be 0');
  }

  // 5. Recompute function module mask independently
  const isFn = Array.from({ length: size }, () => new Uint8Array(size));
  const markRect = (r0, c0, r1, c1) => {
    for (let r = Math.max(0, r0); r <= Math.min(size - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(size - 1, c1); c++) {
        isFn[r][c] = 1;
      }
    }
  };
  // Finders + separators + format
  markRect(0, 0, 8, 8);
  markRect(0, size - 8, 8, size - 1);
  markRect(size - 8, 0, size - 1, 8);
  // Timing
  for (let i = 0; i < size; i++) {
    isFn[6][i] = 1;
    isFn[i][6] = 1;
  }
  // Alignments
  const centers = ALIGNMENT_CENTERS[version];
  for (const r of centers) {
    for (const c of centers) {
      if ((r === 6 && c === 6) || (r === 6 && c === centers.at(-1)) || (r === centers.at(-1) && c === 6)) {
        continue;
      }
      markRect(r - 2, c - 2, r + 2, c + 2);
    }
  }
  // Version info
  if (version >= 7) {
    markRect(0, size - 11, 5, size - 9);
    markRect(size - 11, 0, size - 9, 5);
  }

  // 6. Extract unmasked data bits in zigzag order
  const bits = [];
  let goingUp = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = goingUp ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (isFn[r][c]) continue;
        const bit = modules[r][c] ^ (maskCondition(mask, r, c) ? 1 : 0);
        bits.push(bit);
      }
    }
    goingUp = !goingUp;
  }

  const spec = VERSION_SPECS_M[version - 1];
  assert.equal(Math.floor(bits.length / 8), spec.totalCodewords, 'Available codeword count must match ISO Table 9');

  const codewords = new Uint8Array(spec.totalCodewords);
  for (let i = 0; i < spec.totalCodewords; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b];
    }
    codewords[i] = val;
  }

  // 7. De-interleave blocks & verify Reed-Solomon syndromes === 0 for every block
  const blocks = [];
  for (const [count, dc] of spec.groups) {
    for (let i = 0; i < count; i++) {
      blocks.push({ data: new Uint8Array(dc), ec: new Uint8Array(spec.ecPerBlock) });
    }
  }
  let pos = 0;
  const maxDc = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxDc; i++) {
    for (const blk of blocks) {
      if (i < blk.data.length) blk.data[i] = codewords[pos++];
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const blk of blocks) {
      blk.ec[i] = codewords[pos++];
    }
  }
  assert.equal(pos, spec.totalCodewords);

  for (const blk of blocks) {
    const full = new Uint8Array(blk.data.length + blk.ec.length);
    full.set(blk.data, 0);
    full.set(blk.ec, blk.data.length);
    // Evaluate polynomial at alpha^j for j = 0 .. ecPerBlock-1 using Horner's method
    for (let j = 0; j < spec.ecPerBlock; j++) {
      const root = EXP[j];
      let syndrome = 0;
      for (let k = 0; k < full.length; k++) {
        syndrome = gfMul(syndrome, root) ^ full[k];
      }
      assert.equal(syndrome, 0, `RS syndrome ${j} must be 0 (V${version})`);
    }
  }

  // 8. Reassemble data bitstream and decode Byte-mode UTF-8 payload
  const dataBits = [];
  for (const blk of blocks) {
    for (const byte of blk.data) {
      for (let b = 7; b >= 0; b--) dataBits.push((byte >>> b) & 1);
    }
  }
  const readBits = (offset, len) => {
    let val = 0;
    for (let i = 0; i < len; i++) val = (val << 1) | dataBits[offset + i];
    return val;
  };
  let cursor = 0;
  const mode = readBits(cursor, 4);
  cursor += 4;
  assert.equal(mode, 0b0100, 'Mode must be Byte (0100)');
  const countBits = version <= 9 ? 8 : 16;
  const byteLen = readBits(cursor, countBits);
  cursor += countBits;
  const outBytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    outBytes[i] = readBits(cursor, 8);
    cursor += 8;
  }
  return new TextDecoder().decode(outBytes);
}

describe('ISO/IEC 18004 QR Code encoder', () => {
  const testCases = [
    { label: 'Version 1 short URL', text: 'http://a.co/j', expectedVersion: 1 },
    { label: 'Version 2 local URL', text: 'http://localhost:3000/join', expectedVersion: 2 },
    { label: 'Version 3 LAN URL', text: 'http://192.168.1.42:3000/join?activity=esvp', expectedVersion: 4 },
    { label: 'Version 5 HTTPS URL', text: 'https://retro.engineering.example.com/join?team=platform&sprint=42', expectedVersion: 5 },
    { label: 'Version 7 (with version info)', text: 'https://retro.example.com/join?' + 'a'.repeat(85), expectedVersion: 7 },
    { label: 'Version 8 (mixed blocks)', text: 'https://retro.example.com/join?' + 'b'.repeat(110), expectedVersion: 8 },
    { label: 'Version 9 (mixed blocks)', text: 'https://retro.example.com/join?' + 'c'.repeat(140), expectedVersion: 9 },
    { label: 'Version 10 (16-bit length)', text: 'https://retro.example.com/join?' + 'd'.repeat(175), expectedVersion: 10 },
  ];

  for (const tc of testCases) {
    it(`round-trip encodes and mathematically verifies ${tc.label}`, () => {
      const qr = encodeQR(tc.text);
      assert.equal(qr.version, tc.expectedVersion);
      const decoded = decodeAndVerifyMatrix(qr);
      assert.equal(decoded, tc.text);
    });
  }

  it('renders a crisp SVG with 4-module quiet zone', () => {
    const svg = renderQRSvg('http://192.168.1.10:3000/join');
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.includes('viewBox="0 0 37 37"')); // V3 (29) + 2*4 quiet zone = 37
    assert.ok(svg.includes('<path d="M'));
    assert.ok(svg.endsWith('</svg>'));
  });
});
