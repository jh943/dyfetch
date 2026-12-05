# dyfetch

Turn a Douyin share link into **editing-ready media**, in one command.

Given `https://v.douyin.com/xxxxx/`, it produces:

| Output | What it is |
|---|---|
| `01_original_audio_<dur>.m4a` | The audio track **copied, never re-encoded** |
| `02_audio_320k_<dur>.mp3` | 48 kHz stereo, 320 kbps — drops straight into any NLE |
| `03_source_video_<dur>.mp4` | Video at original resolution and bitrate |
| `04_beats_BPM_<dur>.json` | Estimated BPM, onset times, snapped grid |
| `05_cue_sheet_BPM<n>_<dur>.csv` | `index, seconds, timecode` — for cutting on the beat |

## Why this exists

Downloading a Douyin video is easy. Getting media that is actually usable for editing is not, for three reasons:

1. **The page lies about duration.** `video.duration` frequently returns the preload value — 2 to 3 seconds — instead of the real length. A file named from that number is wrong, and every downstream cut is off. dyfetch probes the real duration with `ffmpeg` from the file itself.
2. **Audio and video are often muxed.** When the player gets a single muxed stream, there is no separate audio asset. dyfetch falls back to `-c:a copy` extraction, so the audio is still bit-exact AAC, not a re-encode.
3. **Beat data is the actual bottleneck.** If you cut a short video to music, you need the grid. Doing it by hand is slow and doesn't scale. dyfetch computes onsets and BPM locally, then writes a cue sheet.

## How it works

1. **Capture the media URL.** `playwright-core` drives a real Chrome profile (not headless — Douyin's player needs to actually start), and a network listener collects responses from `douyinvod` / `zjcdn`.
2. **Prefer the isolated track.** If a `media-audio` stream exists it is used directly; otherwise the audio is copied out of the muxed video.
3. **Probe, then transcode.** Real duration comes from `ffmpeg -i`. A 320 kbps MP3 is produced alongside the untouched original.
4. **Analyse the beat.** [analyze.py](analyze.py) decodes to 22.05 kHz mono, computes a spectral-flux onset envelope, estimates tempo by autocorrelation over the envelope, picks peaks, and snaps them to a beat grid. Only NumPy is required — no ML model, no network call.
5. **Archive.** Files land in `<out>/<YYYY-MM-DD>_<tag>_<dur>/` with fixed names.

## Requirements

- Node.js 18+ (`fetch`, top-level await)
- `playwright-core` — `npm i playwright-core`
- Google Chrome, Chromium, or Edge installed
- `ffmpeg` on `PATH`, or set `FFMPEG=/path/to/ffmpeg`
- Python 3 with `numpy` (beat analysis only)

## Usage

```bash
npm i playwright-core

node fetch.mjs "https://v.douyin.com/xxxxxxx/" --tag my-track
```

Optional environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `DYFETCH_OUT` | `~/Desktop/音乐/素材` | Archive root |
| `FFMPEG` | auto-detect | ffmpeg binary |
| `CHROME_PATH` | auto-detect | Browser binary |
| `ANALYZER` | `./analyze.py` | Beat analyser script |

The command prints a JSON summary:

```json
{
  "url": "https://www.douyin.com/video/...",
  "title": "...",
  "duration": 44.23,
  "audioFromVideo": true,
  "beat": { "bpm": 74, "beats": [0.81, 1.62] },
  "dir": "...",
  "files": [{ "file": "...", "size": 1234567 }]
}
```

## Example run

A real 60-second clip, 140 BPM:

```
$ node fetch.mjs "https://v.douyin.com/xxxxxxx/" --tag my-track

~/Desktop/音乐/素材/2026-11-22_my-track_1m00s/
├── 01_原始音轨_1m00s.m4a          359 KB
├── 02_音频_320k_1m00s.mp3        2.4 MB
├── 03_原视频_1m00s.mp4           1.5 MB
├── 04_节拍_BPM_1m00s.json       3.6 KB
└── 05_卡点表_BPM140_1m00s.csv   2.8 KB
```

The beat file:

```json
{
 "bpm": 139.7,
 "bpm_double": 279.3,
 "duration": 60.03,
 "beat_count": 140,
 "beats": [0.116, 0.534, 0.975, 1.405, 1.834, "..."],
 "downbeats": [0.116, 1.834, "..."]
}
```

`bpm_double` is reported because half-time and double-time are genuinely ambiguous for a single-bar analysis — an editor usually knows which one to take.

The cue sheet is what actually gets opened in the timeline:

```csv
序号,秒,时间码
1,0.116,00:00.116
2,0.534,00:00.534
3,0.975,00:00.975
```

140 beats over 60.03 seconds works out to 2.33 beats/second, consistent with the 139.7 estimate.

## Limitations

- Douyin audio is typically HE-AAC v2 at 50–64 kbps. The 320 kbps MP3 prevents *further* loss; it cannot add quality that was never there.
- No login cookies, so private or restricted posts are unreachable.
- Requesting the same link too often can return a lower-quality stream; retry after a few minutes.
- macOS paths are the default; other platforms work via the environment variables above.

## License

MIT
