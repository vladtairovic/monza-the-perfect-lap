"""Music structure analysis for the presentation soundtrack.

Usage: python -I tools/audio/analyze_music.py assets/originals/audio/lose_my_mind_instrumental.mp3

Steps (numpy only):
 1. decode to mono 22 050 Hz with ffmpeg;
 2. onset strength = half-wave-rectified spectral flux (log-magnitude STFT);
 3. tempo = autocorrelation peak of the onset envelope in 70–180 BPM (with octave check);
 4. beat phase = comb filter maximising onset energy on the beat grid;
 5. bar features (4 beats): RMS, low/mid/high band energies, spectral centroid, onset density;
 6. section boundaries = peaks of a checkerboard-kernel novelty curve on the bar self-similarity
    matrix, snapped to 4-bar phrases; sections are labelled by energy.
Prints a table and writes tools/audio/out/music-analysis.json.
"""
import json
import os
import subprocess
import sys

import numpy as np

SR = 22050
HOP = 512
NFFT = 2048


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def stft_mag(x):
    win = np.hanning(NFFT).astype(np.float32)
    n = 1 + (len(x) - NFFT) // HOP
    frames = np.lib.stride_tricks.as_strided(x, shape=(n, NFFT), strides=(x.strides[0] * HOP, x.strides[0]))
    return np.abs(np.fft.rfft(frames * win, axis=1)).astype(np.float32)


def main(path):
    x = decode(path)
    dur = len(x) / SR
    S = stft_mag(x)
    logS = np.log1p(100 * S)
    flux = np.maximum(0, np.diff(logS, axis=0)).sum(axis=1)
    flux = np.concatenate([[0], flux])
    flux = (flux - flux.mean()) / (flux.std() + 1e-9)
    fps = SR / HOP

    ac = np.correlate(flux, flux, mode='full')[len(flux) - 1:]
    lo, hi = int(60 * fps / 180), int(60 * fps / 70)
    cand = lo + np.argmax(ac[lo:hi])
    a, b, c = ac[cand - 1], ac[cand], ac[cand + 1]
    lag = cand + 0.5 * (a - c) / (a - 2 * b + c)
    bpm = 60 * fps / lag
    bpm = next((v for v in (bpm, bpm * 2, bpm / 2) if 80 <= v <= 165), bpm)

    best = (-1, bpm, 0.0)
    for tb in np.arange(bpm - 1.5, bpm + 1.5, 0.01):
        period = 60 * fps / tb
        for ph in np.linspace(0, period, 48, endpoint=False):
            idx = np.arange(ph, len(flux) - 1, period).astype(int)
            score = flux[idx].mean()
            if score > best[0]:
                best = (score, tb, ph)
    _, bpm, phase = best
    period = 60 * fps / bpm
    beat_t = (np.arange(phase, len(flux), period)) / fps

    freqs = np.fft.rfftfreq(NFFT, 1 / SR)
    low = np.maximum(0, np.diff(logS[:, freqs < 150], axis=0)).sum(axis=1)
    low = np.concatenate([[0], low])
    bi = np.minimum((beat_t * fps).astype(int), len(low) - 1)
    off = int(np.argmax([low[bi[k::4]].mean() for k in range(4)]))
    bars_t = beat_t[off::4]

    def band(lo_f, hi_f):
        m = (freqs >= lo_f) & (freqs < hi_f)
        return (S[:, m] ** 2).sum(axis=1)
    e_low, e_mid, e_high = band(20, 150), band(150, 2000), band(2000, 11000)
    rms = np.sqrt((S ** 2).mean(axis=1))
    cent = (S * freqs).sum(axis=1) / (S.sum(axis=1) + 1e-9)
    feats = []
    for k in range(len(bars_t) - 1):
        f0, f1 = int(bars_t[k] * fps), int(bars_t[k + 1] * fps)
        sl = slice(f0, max(f0 + 1, f1))
        feats.append([np.log1p(rms[sl].mean()), np.log1p(e_low[sl].mean()), np.log1p(e_mid[sl].mean()), np.log1p(e_high[sl].mean()), cent[sl].mean() / 1000, flux[sl].clip(0).mean()])
    F = np.array(feats)
    Fz = (F - F.mean(0)) / (F.std(0) + 1e-9)
    nb = len(Fz)
    D = np.sqrt(((Fz[:, None, :] - Fz[None, :, :]) ** 2).sum(-1))
    Ssm = np.exp(-D / D.mean())
    K = 8
    g = np.outer(np.r_[-np.ones(K), np.ones(K)], np.r_[-np.ones(K), np.ones(K)])
    nov = np.zeros(nb)
    for i in range(K, nb - K):
        nov[i] = -(Ssm[i - K:i + K, i - K:i + K] * g).sum()
    nov = (nov - nov.min()) / (np.ptp(nov) + 1e-9)
    peaks = [i for i in range(2, nb - 2) if nov[i] >= nov[i - 1] and nov[i] >= nov[i + 1] and nov[i] > 0.3]
    snapped = []
    for p in sorted(peaks, key=lambda i: -nov[i]):
        q = int(round(p / 4) * 4)
        if all(abs(q - s) >= 8 for s in snapped) and 4 <= q <= nb - 4:
            snapped.append(q)
    bounds = [0] + sorted(snapped) + [nb]
    energy = F[:, 0]
    sections = []
    for i in range(len(bounds) - 1):
        a_, b_ = bounds[i], bounds[i + 1]
        sections.append({
            'index': i, 'barStart': a_, 'barEnd': b_, 'bars': b_ - a_,
            'tStart': round(float(bars_t[a_]), 3), 'tEnd': round(float(bars_t[b_]) if b_ < len(bars_t) else dur, 3),
            'energy': round(float(energy[a_:b_].mean()), 3), 'low': round(float(F[a_:b_, 1].mean()), 3), 'high': round(float(F[a_:b_, 3].mean()), 3),
        })
    emax, emin = max(s['energy'] for s in sections), min(s['energy'] for s in sections)
    for s in sections:
        s['energyNorm'] = round((s['energy'] - emin) / (emax - emin + 1e-9), 3)
    out = {
        'file': os.path.basename(path), 'duration': round(dur, 3), 'bpm': round(float(bpm), 2),
        'beatPeriod': round(60 / float(bpm), 5), 'firstBeat': round(float(beat_t[0]), 4), 'firstDownbeat': round(float(bars_t[0]), 4),
        'barDuration': round(240 / float(bpm), 5), 'bars': nb, 'sections': sections,
        'barEnergy': [round(float(v), 3) for v in energy], 'barLow': [round(float(v), 3) for v in F[:, 1]], 'novelty': [round(float(v), 3) for v in nov],
    }
    os.makedirs('tools/audio/out', exist_ok=True)
    with open('tools/audio/out/music-analysis.json', 'w', encoding='utf-8') as f:
        json.dump(out, f, indent=1)
    print(f"duration {dur:.2f} s  bpm {bpm:.2f}  bar {240 / bpm:.3f} s  first downbeat {bars_t[0]:.3f} s  bars {nb}")
    for s in sections:
        bar = '#' * int(s['energyNorm'] * 30)
        print(f"  S{s['index']:<2} bars {s['barStart']:>3}-{s['barEnd']:<3} ({s['bars']:>2})  {s['tStart']:7.2f}-{s['tEnd']:7.2f}s  E={s['energyNorm']:.2f} low={s['low']:.2f} high={s['high']:.2f} {bar}")
    lowv = F[:, 1]
    strip = ''.join(' .:-=+*#%@'[min(9, int((energy[k] - energy.min()) / (np.ptp(energy) + 1e-9) * 9.99))] for k in range(nb))
    strip_low = ''.join(' .:-=+*#%@'[min(9, int((lowv[k] - lowv.min()) / (np.ptp(lowv) + 1e-9) * 9.99))] for k in range(nb))
    for k in range(0, nb, 32):
        print(f'bars {k:3}: E |{strip[k:k + 32]}|  low |{strip_low[k:k + 32]}|')


if __name__ == '__main__':
    main(sys.argv[1])
