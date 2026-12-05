#!/usr/bin/env python3
"""analyze.py —— 从音频里估 BPM + 每个鼓点时间戳（无第三方模型，仅 numpy/scipy）

用法: analyze.py <audio> <out.json>
输出 JSON: {bpm, duration, beats:[秒], downbeats:[秒], grid:[秒]}
"""
import sys, json, subprocess, tempfile, os, wave
import numpy as np

def _find_ffmpeg():
    """环境变量优先，其次常见安装路径，最后回退到 PATH 里的 ffmpeg。"""
    candidates = [
        os.environ.get('FFMPEG'),
        '/opt/homebrew/bin/ffmpeg',
        '/usr/local/bin/ffmpeg',
        '/usr/bin/ffmpeg',
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    return 'ffmpeg'


FFMPEG = _find_ffmpeg()
SR = 22050
HOP = 512
WIN = 2048

def decode(path):
    tmp = tempfile.mktemp(suffix='.wav')
    subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-i', path,
                    '-ac', '1', '-ar', str(SR), '-f', 'wav', '-y', tmp], check=True)
    with wave.open(tmp, 'rb') as w:
        raw = w.readframes(w.getnframes())
    os.unlink(tmp)
    return np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0

def onset_env(x):
    n = 1 + (len(x) - WIN) // HOP
    if n < 4:
        return np.zeros(1), n
    idx = np.arange(WIN)[None, :] + HOP * np.arange(n)[:, None]
    frames = x[idx] * np.hanning(WIN)
    mag = np.abs(np.fft.rfft(frames, axis=1))
    # 对数压缩 + 谱通量（只取正向差分）
    logmag = np.log1p(mag * 10)
    flux = np.diff(logmag, axis=0)
    flux[flux < 0] = 0
    env = flux.sum(axis=1)
    env = env - env.mean()
    env = env / (np.abs(env).max() + 1e-9)
    return env, n

def estimate_bpm(env):
    fps = SR / HOP
    ac = np.correlate(env, env, mode='full')[len(env) - 1:]
    ac /= (ac[0] + 1e-9)
    lags = np.arange(len(ac)) / fps
    # 60–200 BPM
    mask = (lags >= 60 / 200) & (lags <= 60 / 60)
    if not mask.any():
        return 120.0, fps
    lag_peak = lags[mask][np.argmax(ac[mask])]
    bpm = 60.0 / lag_peak
    while bpm < 70: bpm *= 2
    while bpm > 180: bpm /= 2
    return bpm, fps

def pick_beats(env, fps, bpm):
    period = 60.0 / bpm
    thr = env.mean() + 1.0 * env.std()
    min_gap = max(1, int(period * fps * 0.45))
    peaks = []
    last = -min_gap
    for i, v in enumerate(env):
        if v < thr: continue
        if i - last < min_gap: 
            if peaks and v > env[peaks[-1]]: peaks[-1] = i; last = i
            continue
        peaks.append(i); last = i
    onsets = [round(i / fps, 3) for i in peaks]
    beats = list(onsets)
    # 对齐到网格：用第一个强拍推导相位
    if beats:
        phase = beats[0] % period
        grid, t = [], phase
        dur = len(env) / fps
        while t < dur:
            grid.append(round(t, 3)); t += period
        # 每个网格点吸附到最近的检测峰（±60ms）
        snapped = []
        for g in grid:
            near = [b for b in beats if abs(b - g) <= 0.06]
            snapped.append(near[0] if near else g)
        beats = sorted(set(snapped))
    return beats, onsets

def main():
    src, out = sys.argv[1], sys.argv[2]
    x = decode(src)
    env, n = onset_env(x)
    bpm, fps = estimate_bpm(env)
    beats, onsets = pick_beats(env, fps, bpm)
    downbeats = beats[::4]
    res = {
        'bpm': round(float(bpm), 1),
        'bpm_double': round(float(bpm) * 2, 1),
        'onsets': onsets,
        'duration': round(len(x) / SR, 2),
        'beat_count': len(beats),
        'beats': beats,
        'downbeats': downbeats,
    }
    with open(out, 'w') as f:
        json.dump(res, f, ensure_ascii=False, indent=1)
    print(json.dumps({k: res[k] for k in ('bpm', 'duration', 'beat_count')}, ensure_ascii=False))

if __name__ == '__main__':
    main()
