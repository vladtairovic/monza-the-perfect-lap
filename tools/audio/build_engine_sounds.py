"""Builds the runtime engine sound set from the extracted FMOD samples.

Usage: python -I tools/audio/build_engine_sounds.py
Input : assets/originals/audio/rss_formula_hybrid_2024/*.wav (tools/audio/extract_fmod_bank.py)
Output: public/media/audio/engine/*.ogg + manifest.json

Loops get a 60 ms equal-power crossfade of their tail into their head (seamless loop) and are
RMS-normalised. refRpm values are calibration choices: they keep playbackRate within ~0.75–1.3 over
the visual rpm range (6 500–12 100 rpm) so the recordings are never pitched to artefacts.
"""
import json
import os
import subprocess
import wave

import numpy as np

SRC = 'assets/originals/audio/rss_formula_hybrid_2024'
OUT = 'public/media/audio/engine'
TARGET_RMS = 0.08

# name, role, view, refRpm, band [fadeInStart, fullFrom, fullTo, fadeOutEnd] (rpm)
LAYERS = [
    ('idle', 'idle', 'both', 4300, [0, 0, 4800, 5600]),
    ('onthr', 'on', 'ext', 7600, [4800, 5600, 8800, 9800]),
    ('acc', 'on', 'ext', 10800, [8800, 9800, 30000, 30000]),
    ('decellow', 'off', 'ext', 6400, [4800, 5600, 7800, 9000]),
    ('de', 'off', 'ext', 10000, [7800, 9000, 30000, 30000]),
    ('onfront', 'on', 'int', 7800, [4800, 5600, 8800, 9800]),
    ('accfront', 'on', 'int', 10800, [8800, 9800, 30000, 30000]),
    ('decelfrontlow', 'off', 'int', 6400, [4800, 5600, 7800, 9000]),
    ('frontde', 'off', 'int', 10000, [7800, 9000, 30000, 30000]),
]
LOOPS = {'turbo': 9500, 'tyre_rolling': 0, 'wind': 0}
ONESHOTS = ['gearupEXT', 'geardnEXT', '500_backfire3', '500_backfire4', '500_backfire5', 'Skid']


def load(name):
    w = wave.open(os.path.join(SRC, name + '.wav'))
    x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32).reshape(-1, w.getnchannels()) / 32768
    return x, w.getframerate()


def loopify(x, sr, ms=60):
    L = int(sr * ms / 1000)
    t = np.linspace(0, np.pi / 2, L)[:, None]
    head = x[:L] * np.sin(t) + x[-L:] * np.cos(t)
    return np.concatenate([head, x[L:-L]])


def write_ogg(x, sr, path):
    raw = (np.clip(x, -1, 1) * 32767).astype('<i2').tobytes()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 's16le', '-ar', str(sr), '-ac', str(x.shape[1]), '-i', '-', '-c:a', 'libvorbis', '-q:a', '5', path], input=raw, check=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    manifest = {'status': 'ready', 'source': 'RSS Formula Hybrid 2024 (FMOD bank fornecido pelo grupo) — amostras PCM extraídas', 'layers': [], 'loops': {}, 'oneshots': {}}
    for name, role, view, ref, band in LAYERS:
        x, sr = load(name)
        x = loopify(x, sr)
        g = TARGET_RMS / (np.sqrt((x ** 2).mean()) + 1e-9)
        write_ogg(x * min(g, 4), sr, os.path.join(OUT, name + '.ogg'))
        manifest['layers'].append({'file': name + '.ogg', 'role': role, 'view': view, 'refRpm': ref, 'band': band})
        print('layer', name, f'gain {g:.2f}')
    for name, ref in LOOPS.items():
        x, sr = load(name)
        x = loopify(x, sr)
        g = TARGET_RMS / (np.sqrt((x ** 2).mean()) + 1e-9)
        write_ogg(x * min(g, 4), sr, os.path.join(OUT, name + '.ogg'))
        manifest['loops'][name] = {'file': name + '.ogg', 'refRpm': ref}
    for name in ONESHOTS:
        x, sr = load(name)
        peak = np.abs(x).max() + 1e-9
        write_ogg(x * (0.8 / peak), sr, os.path.join(OUT, name + '.ogg'))
        manifest['oneshots'][name] = name + '.ogg'
    with open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=1)
    total = sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT))
    print('total', round(total / 1048576, 2), 'MB')


if __name__ == '__main__':
    main()
