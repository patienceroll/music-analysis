import fs from "fs";
import { execSync } from "child_process";
import * as mm from "music-metadata";
import Meyda from "meyda";
import * as WavDecoder from "wav-decoder";
import { Chord } from "@tonaljs/tonal";

const INPUT_FILE = "./张震岳 - 无名的情歌.mp3";
const TEMP_WAV = "./temp.wav";

// === 转换 MP3 → WAV ===
function convertToWav() {
  console.log("🎧 转换为 WAV...");
  execSync(`ffmpeg -y -i "${INPUT_FILE}" -ar 44100 -ac 1 "${TEMP_WAV}"`);
}

async function readWavFile() {
  const buffer = fs.readFileSync(TEMP_WAV);
  const decoded = await WavDecoder.decode(buffer);
  return decoded.channelData[0];
}

// === 改进版节拍检测（自相关 + 倍速修正）===
function detectBPM(samples, sampleRate) {
  console.log("🔍 自相关节拍检测中...");
  const frameSize = 1024;
  const hopSize = 512;
  const energy = [];

  // 能量序列
  for (let i = 0; i < samples.length - frameSize; i += hopSize) {
    const frame = samples.slice(i, i + frameSize);
    const rms = Math.sqrt(frame.reduce((s, v) => s + v * v, 0) / frame.length);
    energy.push(rms);
  }

  // 去均值
  const mean = energy.reduce((a, b) => a + b, 0) / energy.length;
  const centered = energy.map((e) => e - mean);

  // 自相关
  const ac = new Array(centered.length).fill(0);
  for (let lag = 0; lag < centered.length; lag++) {
    for (let i = 0; i < centered.length - lag; i++) {
      ac[lag] += centered[i] * centered[i + lag];
    }
  }

  // 寻找主峰
  const minLag = Math.round((sampleRate / hopSize) * 60 / 240); // 240 BPM
  const maxLag = Math.round((sampleRate / hopSize) * 60 / 60);  // 60 BPM
  let bestLag = minLag;
  let bestValue = 0;
  for (let lag = minLag; lag < maxLag; lag++) {
    if (ac[lag] > bestValue) {
      bestValue = ac[lag];
      bestLag = lag;
    }
  }

  // 计算 BPM
  let bpm = Math.round((60 * sampleRate) / (bestLag * hopSize));

  // 倍速修正
  if (bpm < 130) bpm *= 2;
  if (bpm > 210) bpm = Math.round(bpm / 2);

  console.log(`🥁 检测到 BPM ≈ ${bpm}`);
  return bpm;
}

// === 计算平均 chroma（优化版，防止 stack overflow） ===
function averageChroma(segment, sampleRate) {
  const frameSize = 4096;
  const hopSize = 2048;
  const chromaSum = new Array(12).fill(0);
  let count = 0;

  for (let i = 0; i < segment.length - frameSize; i += hopSize) {
    const frame = segment.slice(i, i + frameSize);
    const chroma = Meyda.extract("chroma", frame, { sampleRate, bufferSize: frameSize });
    if (!chroma) continue;
    for (let j = 0; j < 12; j++) chromaSum[j] += chroma[j];
    count++;
  }

  return count > 0 ? chromaSum.map((v) => v / count) : null;
}

// === 每 8 小节检测一次和弦（而非每小节） ===
function detectChords(samples, sampleRate, bpm) {
  const secondsPerBeat = 60 / bpm;
  const barLength = secondsPerBeat * 4; // 4/4 拍
  const groupBars = 8; // 👉 每 8 小节分一组
  const groupLength = barLength * groupBars;
  const groups = Math.floor(samples.length / (groupLength * sampleRate));
  const results = [];

  for (let g = 0; g < groups; g++) {
    const start = Math.floor(g * groupLength * sampleRate);
    const end = Math.floor((g + 1) * groupLength * sampleRate);
    const segment = samples.slice(start, end);

    const chroma = averageChroma(segment, sampleRate);
    if (!chroma) continue;

    const topNotes = chroma
      .map((v, i) => ({
        note: ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][i],
        val: v,
      }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 4)
      .map((n) => n.note);

    const chord = Chord.detect(topNotes)[0] || "未知";
    const startTime = (start / sampleRate).toFixed(2);
    results.push({
      section: g + 1,
      chord,
      notes: topNotes,
      time: startTime,
    });
  }

  return results;
}

// === 主流程 ===
async function analyzeSong() {
  convertToWav();
  const { format } = await mm.parseFile(TEMP_WAV);
  const audio = await readWavFile();
  const sampleRate = format.sampleRate || 44100;

  console.log(`🎶 音频采样率: ${sampleRate}Hz`);
  const bpm = detectBPM(audio, sampleRate);

  console.log("🎹 开始和弦分析（每 8 小节）...");
  const chords = detectChords(audio, sampleRate, bpm);

  console.log("\n🎵 分段和弦走向：");
  chords.forEach((c) => {
    console.log(`第 ${c.section} 段 (≈${c.time}s): ${c.chord} [${c.notes.join(", ")}]`);
  });
}

analyzeSong().catch(console.error);


