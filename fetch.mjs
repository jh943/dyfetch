#!/usr/bin/env node
// dyfetch —— 抖音链接 → 原视频 + 原始音轨 + 320k MP3，按规则归档
// 用法: node fetch.mjs <douyin-share-url> [--tag 自定义名]
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// ── 可移植配置：环境变量优先，其次常见安装路径，最后回退到 PATH ──
const firstExisting = (candidates, fallback) =>
  candidates.find((p) => p && fs.existsSync(p)) || fallback;

const CHROME = firstExisting([
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
], 'google-chrome');

const FFMPEG = firstExisting([
  process.env.FFMPEG,
  '/opt/homebrew/bin/ffmpeg',
  '/usr/local/bin/ffmpeg',
  '/usr/bin/ffmpeg',
], 'ffmpeg');

// 归档根目录，可用 DYFETCH_OUT 覆盖
const OUT_ROOT = process.env.DYFETCH_OUT || path.join(os.homedir(), 'Desktop', '音乐', '素材');

const url = process.argv[2];
if (!url || !/^https?:\/\//.test(url)) { console.error('用法: node fetch.mjs <抖音链接> [--tag 名字]'); process.exit(2); }
const ti = process.argv.indexOf('--tag');
const tagArg = ti > -1 ? process.argv[ti + 1] : null;

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  console.error('缺少依赖，先运行：npm i playwright-core');
  process.exit(2);
}

const ff = (...args) => { try { return execFileSync(FFMPEG, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return String(e.stderr || ''); } };
const probeDuration = (file) => {
  const out = ff('-hide_banner', '-i', file);
  const m = out.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
};
const hasAudio = (file) => /Stream .*Audio:/.test(ff('-hide_banner', '-i', file));
const safe = (s) => String(s || '').replace(/[\\/:*?"<>|\n\r]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60);

// 1) 抓媒体地址
const ctx = await chromium.launchPersistentContext('/tmp/dyprof-' + Date.now(), {
  executablePath: CHROME, headless: false, viewport: { width: 1180, height: 800 },
  args: ['--no-first-run', '--no-default-browser-check', '--mute-audio']
});
const page = ctx.pages()[0] || await ctx.newPage();
const media = new Set();
page.on('response', r => { const u = r.url(); if (/douyinvod|zjcdn/i.test(u) && /mime_type=video_mp4|\.mp4/i.test(u)) media.add(u); });

let title = '', finalUrl = '';
try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(4000);
  const info = await page.evaluate(async () => {
    const v = document.querySelector('video');
    if (v) { v.muted = false; v.play().catch(() => {}); }
    await new Promise(r => setTimeout(r, 3000));
    const og = document.querySelector('meta[property="og:title"]');
    return { title: (og && og.content) || document.title, href: location.href };
  });
  title = (info.title || '').split(' #')[0].replace(/\s*-\s*抖音$/, '');
  finalUrl = info.href || '';
  await page.waitForTimeout(10000);
} catch (e) { console.error('page:', e.message); }
await ctx.close();

const urls = [...media];
const audioUrl = urls.find(u => /media-audio/i.test(u));
const videoUrl = urls.find(u => /media-video/i.test(u)) || urls.find(u => u !== audioUrl);
if (!audioUrl && !videoUrl) { console.error('没抓到媒体地址（可能需要在窗口里手动点一下播放后重跑）'); process.exit(3); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dyfetch-'));
const dl = async (u, out) => {
  const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.douyin.com/' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
  return fs.statSync(out).size;
};

const files = [];
let videoFile = null;
if (videoUrl) { videoFile = path.join(tmp, 'video.mp4'); files.push({ kind: 'video', file: videoFile, size: await dl(videoUrl, videoFile) }); }
if (audioUrl) { const a = path.join(tmp, 'audio.m4a'); files.push({ kind: 'audio', file: a, size: await dl(audioUrl, a) }); }

// 2) 没有独立音轨 → 从视频抽
let audioFromVideo = false;
let audioFile = files.find(f => f.kind === 'audio')?.file;
if (!audioFile && videoFile && hasAudio(videoFile)) {
  const a = path.join(tmp, 'audio.m4a');
  ff('-hide_banner', '-loglevel', 'error', '-i', videoFile, '-vn', '-c:a', 'copy', '-y', a);
  if (fs.existsSync(a) && fs.statSync(a).size > 1024) { files.push({ kind: 'audio', file: a, size: fs.statSync(a).size }); audioFile = a; audioFromVideo = true; }
}

// 3) 真实时长
const duration = probeDuration(videoFile || audioFile || files[0]?.file || '');
const durStr = `${Math.floor(duration / 60)}m${String(Math.round(duration % 60)).padStart(2, '0')}s`;

// 4) mp3
if (audioFile) {
  const mp3 = path.join(tmp, 'audio.mp3');
  ff('-hide_banner', '-loglevel', 'error', '-i', audioFile, '-c:a', 'libmp3lame', '-b:a', '320k', '-ar', '48000', '-ac', '2', '-y', mp3);
  if (fs.existsSync(mp3)) files.push({ kind: 'mp3', file: mp3, size: fs.statSync(mp3).size });
}

// 5) 归档
const d = new Date();
const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dir = path.join(OUT_ROOT, `${dateStr}_${safe(tagArg || title || '抖音视频')}_${durStr}`);
fs.mkdirSync(dir, { recursive: true });
const nameOf = { audio: `01_原始音轨_${durStr}.m4a`, mp3: `02_音频_320k_${durStr}.mp3`, video: `03_原视频_${durStr}.mp4` };
const out = [];
for (const f of files) {
  const dest = path.join(dir, nameOf[f.kind]);
  fs.renameSync(f.file, dest);
  out.push({ file: dest, size: fs.statSync(dest).size });
}
fs.rmSync(tmp, { recursive: true, force: true });

// 6) 节拍分析（BPM + 鼓点表）
let beat = null;
const mp3Path = out.find(o => /02_音频_320k/.test(o.file))?.file;
if (mp3Path) {
  const beatJson = path.join(dir, `04_节拍_BPM_${durStr}.json`);
  const analyzer = process.env.ANALYZER || path.join(process.cwd(), 'analyze.py');
  try {
    const r = execFileSync('python3', [analyzer, mp3Path, beatJson], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    beat = JSON.parse(r.trim().split('\n').pop());
    out.push({ file: beatJson, size: fs.statSync(beatJson).size });
    // 卡点表 CSV（序号,秒,时间码）
    const data = JSON.parse(fs.readFileSync(beatJson, 'utf8'));
    const tc = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(3).padStart(6, '0')}`;
    const csv = ['序号,秒,时间码\n' + data.beats.map((t, i) => `${i + 1},${t},${tc(t)}`).join('\n')];
    const csvPath = path.join(dir, `05_卡点表_BPM${Math.round(data.bpm)}_${durStr}.csv`);
    fs.writeFileSync(csvPath, csv.join('\n'));
    out.push({ file: csvPath, size: fs.statSync(csvPath).size });
    beat.bpm_alt = data.bpm_double;
  } catch (e) { console.error('beat:', e.message); }
}

console.log(JSON.stringify({ url: finalUrl, title, duration: +duration.toFixed(2), audioFromVideo, beat, dir, files: out }, null, 1));
