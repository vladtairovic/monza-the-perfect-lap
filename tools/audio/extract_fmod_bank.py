"""Extract PCM samples from an FMOD Studio .bank (embedded FSB5, PCM16 mode).

Usage: python -I tools/audio/extract_fmod_bank.py <file.bank> <out_dir> [--list]

FSB5 layout (v1): 'FSB5', version, numSamples, sampleHeadersSize, nameTableSize, dataSize, mode,
8 reserved, 16 hash, 8 reserved (60 bytes) | packed sample headers (+ optional chunks) | name table |
sample data. Packed header (uint64): bit0 next-chunk, bits1-4 frequency index, bit5 stereo,
bits6-33 data offset (×16 bytes), bits34-63 sample count.
Only mode 2 (PCM16) is supported; nothing is guessed for other codecs.
"""
import os
import struct
import sys
import wave

FREQ = {1: 8000, 2: 11000, 3: 11025, 4: 16000, 5: 22050, 6: 24000, 7: 32000, 8: 44100, 9: 48000}


def main(bank, out_dir, list_only):
    b = open(bank, 'rb').read()
    base = b.find(b'FSB5')
    if base < 0:
        raise SystemExit('no FSB5 block')
    ver, ns, shs, nts, ds, mode = struct.unpack_from('<6I', b, base + 4)
    if mode != 2:
        raise SystemExit(f'unsupported codec mode {mode} (only PCM16 = 2)')
    hdr = 60 if ver == 1 else 64
    p = base + hdr
    samples = []
    for i in range(ns):
        raw, = struct.unpack_from('<Q', b, p); p += 8
        nxt = raw & 1
        freq = FREQ.get((raw >> 1) & 0xF, 44100)
        ch = ((raw >> 5) & 1) + 1
        off = ((raw >> 6) & 0x0FFFFFFF) * 16
        count = (raw >> 34) & 0x3FFFFFFF
        while nxt:
            c, = struct.unpack_from('<I', b, p); p += 4
            nxt = c & 1
            size = (c >> 1) & 0xFFFFFF
            ctype = (c >> 25) & 0x7F
            if ctype == 1:  # channel override
                ch = b[p]
            if ctype == 2:  # frequency override
                freq, = struct.unpack_from('<I', b, p)
            p += size
        samples.append({'freq': freq, 'ch': ch, 'off': off, 'count': count})
    name_base = base + hdr + shs
    names = []
    for i in range(ns):
        o, = struct.unpack_from('<I', b, name_base + 4 * i)
        s = name_base + o
        e = b.index(b'\0', s)
        names.append(b[s:e].decode('utf-8', 'replace'))
    data_base = name_base + nts
    os.makedirs(out_dir, exist_ok=True)
    for i, (smp, name) in enumerate(zip(samples, names)):
        nbytes = smp['count'] * smp['ch'] * 2
        secs = smp['count'] / smp['freq']
        print(f'{i:2} {name:40} {smp["freq"]} Hz ch{smp["ch"]} {secs:6.2f} s')
        if list_only:
            continue
        pcm = b[data_base + smp['off']: data_base + smp['off'] + nbytes]
        with wave.open(os.path.join(out_dir, f'{name}.wav'), 'wb') as w:
            w.setnchannels(smp['ch']); w.setsampwidth(2); w.setframerate(smp['freq']); w.writeframes(pcm)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2], '--list' in sys.argv)
