# dyfetch

一条抖音分享链接，直接换成**能拿去剪的素材**。

输入 `https://v.douyin.com/xxxxx/`，得到：

| 产物 | 说明 |
|---|---|
| `01_原始音轨_<时长>.m4a` | 音轨原样抽出，**不做任何重编码** |
| `02_音频_320k_<时长>.mp3` | 48 kHz 立体声 320 kbps，剪映 / PR 直接拖进去 |
| `03_原视频_<时长>.mp4` | 原始分辨率与码率 |
| `04_节拍_BPM_<时长>.json` | 估算 BPM、全部 onset、吸附后的网格拍点 |
| `05_卡点表_BPM<n>_<时长>.csv` | `序号, 秒, 时间码`，卡点直接用 |

## 为什么要做这个

下载一个抖音视频很简单，难的是拿到**真能用来剪**的文件，卡在三个地方：

1. **页面上的时长是假的。** `video.duration` 经常只返回预载值（2~3 秒），不是真实长度。按这个数字命名，文件名就是错的，后面每一刀都错位。dyfetch 的做法是用 `ffmpeg` 从文件本身探测真实时长。
2. **音视频经常是合流的。** 播放器拿到的如果是一条 muxed 流，就没有独立音轨。dyfetch 会退回到 `-c:a copy` 抽取 —— 抽出来的仍然是位精确的 AAC，不是重新编码。
3. **节拍数据才是真正的瓶颈。** 剪短视频卡点，需要拍点网格。手工数拍子又慢又不能复用。dyfetch 在本地算 onset 和 BPM，直接输出卡点表。

## 实现

1. **抓媒体地址**：`playwright-core` 驱动真实的 Chrome（非 headless，抖音播放器必须真正开始播放），监听网络响应，收 `douyinvod` / `zjcdn` 的媒体请求。
2. **优先独立音轨**：存在 `media-audio` 流就直接用；否则从合流视频里抽音轨。
3. **先探测再转码**：真实时长来自 `ffmpeg -i`，同时产出一份 320 kbps MP3，原件不动。
4. **节拍分析**：[analyze.py](analyze.py) 解码成 22.05 kHz 单声道，算谱通量 onset 包络，用包络自相关估 BPM，峰检测取到拍点，再吸附到网格。只依赖 NumPy，不调模型、不发网络请求。
5. **归档**：落到 `<输出目录>/<YYYY-MM-DD>_<标签>_<时长>/`，文件名固定。

## 依赖

- Node.js 18+（用到 `fetch` 和 top-level await）
- `playwright-core` —— `npm i playwright-core`
- 本机装有 Chrome / Chromium / Edge 任意一个
- `ffmpeg` 在 `PATH` 里，或用 `FFMPEG=/path/to/ffmpeg` 指定
- Python 3 + `numpy`（只有节拍分析用）

## 用法

```bash
npm i playwright-core

node fetch.mjs "https://v.douyin.com/xxxxxxx/" --tag 我的曲子
```

可选环境变量：

| 变量 | 默认 | 含义 |
|---|---|---|
| `DYFETCH_OUT` | `~/Desktop/音乐/素材` | 归档根目录 |
| `FFMPEG` | 自动探测 | ffmpeg 路径 |
| `CHROME_PATH` | 自动探测 | 浏览器路径 |
| `ANALYZER` | `./analyze.py` | 节拍分析脚本 |

运行结束会打印一段 JSON：`url` / `title` / `duration` / `audioFromVideo` / `beat` / `dir` / `files[]`。

## 实际跑一次

一段真实的 60 秒素材，BPM 140：

```
$ node fetch.mjs "https://v.douyin.com/xxxxxxx/" --tag my-track

~/Desktop/音乐/素材/2026-11-22_my-track_1m00s/
├── 01_原始音轨_1m00s.m4a          359 KB
├── 02_音频_320k_1m00s.mp3        2.4 MB
├── 03_原视频_1m00s.mp4           1.5 MB
├── 04_节拍_BPM_1m00s.json       3.6 KB
└── 05_卡点表_BPM140_1m00s.csv   2.8 KB
```

节拍文件长这样：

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

之所以同时给 `bpm_double`，是因为单段音频判半拍/双拍本身就有歧义，最终取哪个由剪的人决定。

卡点表直接拖进时间轴就能用：

```csv
序号,秒,时间码
1,0.116,00:00.116
2,0.534,00:00.534
3,0.975,00:00.975
```

60.03 秒里 140 拍 → 2.33 拍/秒，和估出来的 139.7 对得上。

## 限制

- 抖音音轨普遍是 HE-AAC v2 50~64 kbps，320k MP3 只能防止二次损失，不能提升音质。
- 不带登录 cookie，私密或部分受限内容抓不到。
- 同一链接频繁抓取可能返回低清地址，隔几分钟重试。
- 默认路径是 macOS；其他平台用上面的环境变量覆盖即可。

## 许可

MIT
