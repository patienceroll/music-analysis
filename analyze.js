import fs from "fs";
import { execSync } from "child_process";
import wavDecoder from "wav-decoder";
import Meyda from "meyda";
import * as tonal from "tonal";

// 将 MP3 转成 WAV
async function convertToWav(inputPath, outputPath) {
  console.log("🎧 转换为 WAV 中...");
  execSync(`ffmpeg -y -i "${inputPath}" -ar 44100 -ac 1 "${outputPath}"`);
}

// 从音频提取和弦
async function analyzeChords(filePath) {
  const wavPath = "temp.wav";
  await convertToWav(filePath, wavPath);

  const buffer = fs.readFileSync(wavPath);
  const audioData = await wavDecoder.decode(buffer);
  const channelData = audioData.channelData[0];

  const hopSize = 2048;
  const chords = [];
  const noteNames = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];

  console.log("🔍 正在分析音频频谱...");
  for (let i = 0; i < channelData.length; i += hopSize * 20) {
    const frame = channelData.slice(i, i + hopSize);
    const features = Meyda.extract(["chroma"], frame);
    if (!features || !features.chroma) continue;

    const pitches = features.chroma
      .map((v, idx) => (v > 0.5 ? noteNames[idx] : null))
      .filter(Boolean);

    if (pitches.length > 1) {
      const detected = tonal.Chord.detect(pitches);
      if (detected.length > 0) chords.push(detected[0]);
    }
  }

  const progression = chords.filter((c, i, arr) => c !== arr[i - 1]);
  console.log("\n🎵 检测到的和弦走向：");
  console.log(progression.join(" - ") || "未检测到明显和弦变化");

  if (progression.length > 0) {
    const freq = {};
    progression.forEach(ch => (freq[ch] = (freq[ch] || 0) + 1));
    const sorted = Object.entries(freq).sort((a, b) => b[1] - a[1]);
    console.log("\n🧠 简单调性分析：");
    console.log(`最常出现的和弦：${sorted[0][0]}`);
  }
}

analyzeChords("./张震岳 - 无名的情歌.mp3").catch(console.error);
