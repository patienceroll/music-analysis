import fs from "fs";
import { execSync } from "child_process";
import * as mm from "music-metadata";
import Meyda from "meyda";
import * as WavDecoder from "wav-decoder";
import { Chord, Note } from "@tonaljs/tonal";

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

// === 初始化Meyda ===
function initializeMeyda(sampleRate) {
  // 在Node.js环境中，我们需要创建一个虚拟的音频上下文
  const Meyda = require('meyda');
  return Meyda;
}

// === 频率转音符函数 ===
function frequencyToNote(frequency) {
  if (!frequency || frequency <= 0) return "无检测";
  
  const A4 = 440;
  const noteNames = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  
  const semitonesFromA4 = 12 * Math.log2(frequency / A4);
  const noteNumber = Math.round(semitonesFromA4) + 69;
  
  if (noteNumber < 0 || noteNumber > 127) return "超出范围";
  
  const octave = Math.floor(noteNumber / 12) - 1;
  const noteName = noteNames[noteNumber % 12];
  
  return `${noteName}${octave}`;
}

// === 基于FFT的频谱峰值检测 ===
function detectNotesFromSpectrum(samples, sampleRate) {
  const frameSize = 4096;
  const detectedNotes = new Set();
  
  // 简单的FFT实现（用于检测频谱峰值）
  const fft = (real) => {
    const n = real.length;
    const spectrum = new Array(n / 2);
    
    for (let k = 0; k < n / 2; k++) {
      let realSum = 0;
      let imagSum = 0;
      
      for (let t = 0; t < n; t++) {
        const angle = 2 * Math.PI * k * t / n;
        realSum += real[t] * Math.cos(angle);
        imagSum += real[t] * Math.sin(angle);
      }
      
      const magnitude = Math.sqrt(realSum * realSum + imagSum * imagSum) / n;
      spectrum[k] = magnitude;
    }
    
    return spectrum;
  };
  
  // 分析多个帧
  const numFrames = 4;
  const hopSize = Math.floor(samples.length / (numFrames + 1));
  
  for (let frame = 0; frame < numFrames; frame++) {
    const start = frame * hopSize;
    const end = Math.min(start + frameSize, samples.length);
    
    if (end - start < frameSize) continue;
    
    const frameSamples = samples.slice(start, end);
    
    // 应用汉宁窗
    const windowed = frameSamples.map((sample, i) => 
      sample * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / frameSize))
    );
    
    const spectrum = fft(windowed);
    
    // 检测频谱峰值
    const peaks = findSpectrumPeaks(spectrum, sampleRate, frameSize);
    
    peaks.forEach(peak => {
      if (peak.frequency > 80 && peak.frequency < 1000) {
        const note = frequencyToNote(peak.frequency);
        if (note && note !== "无检测" && note !== "超出范围") {
          detectedNotes.add(note);
        }
      }
    });
  }
  
  return Array.from(detectedNotes).sort();
}

// === 查找频谱峰值 ===
function findSpectrumPeaks(spectrum, sampleRate, frameSize) {
  const peaks = [];
  const minBinDistance = 5; // 最小峰间距离（避免检测谐波）
  
  for (let i = 2; i < spectrum.length - 2; i++) {
    // 检查是否是局部峰值
    if (spectrum[i] > spectrum[i-1] && 
        spectrum[i] > spectrum[i-2] &&
        spectrum[i] > spectrum[i+1] && 
        spectrum[i] > spectrum[i+2] &&
        spectrum[i] > 0.001) { // 幅度阈值
      
      // 检查与之前峰值的距离
      const isFarEnough = peaks.every(peak => 
        Math.abs(peak.bin - i) > minBinDistance
      );
      
      if (isFarEnough) {
        const frequency = i * sampleRate / frameSize;
        peaks.push({
          bin: i,
          frequency: frequency,
          magnitude: spectrum[i]
        });
      }
    }
  }
  
  // 按幅度排序并返回前几个最强的峰值
  return peaks
    .sort((a, b) => b.magnitude - a.magnitude)
    .slice(0, 6); // 返回最多6个最强的音符
}

// === 基于能量和过零率的简单音符检测 ===
function detectNotesSimple(samples, sampleRate) {
  const frameSize = 2048;
  const hopSize = 1024;
  const detectedNotes = new Set();
  const energyThreshold = 0.005;
  
  // 分析多个帧
  for (let i = 0; i < samples.length - frameSize; i += hopSize) {
    const frame = samples.slice(i, i + frameSize);
    
    // 计算帧能量
    const energy = calculateFrameEnergy(frame);
    if (energy < energyThreshold) continue;
    
    // 计算过零率（用于粗略估计音高）
    const zeroCrossingRate = calculateZeroCrossingRate(frame);
    
    // 通过过零率估算基频（简化方法）
    const estimatedFreq = (zeroCrossingRate * sampleRate) / (2 * frameSize);
    
    if (estimatedFreq > 80 && estimatedFreq < 1000) {
      const note = frequencyToNote(estimatedFreq);
      if (note && note !== "无检测") {
        detectedNotes.add(note);
      }
    }
  }
  
  return Array.from(detectedNotes).sort();
}

// === 计算帧能量 ===
function calculateFrameEnergy(frame) {
  const sumSquares = frame.reduce((sum, sample) => sum + sample * sample, 0);
  return Math.sqrt(sumSquares / frame.length);
}

// === 计算过零率 ===
function calculateZeroCrossingRate(frame) {
  let zeroCrossings = 0;
  for (let i = 1; i < frame.length; i++) {
    if ((frame[i-1] < 0 && frame[i] >= 0) || 
        (frame[i-1] > 0 && frame[i] <= 0)) {
      zeroCrossings++;
    }
  }
  return zeroCrossings;
}

// === 每秒音符检测函数 ===
function detectNotesPerSecond(samples, sampleRate) {
  console.log("🎵 开始每秒音符分析...");
  
  const samplesPerSecond = sampleRate;
  const results = [];
  const totalSeconds = Math.floor(samples.length / samplesPerSecond);
  
  for (let second = 0; second < totalSeconds; second++) {
    const startSample = second * samplesPerSecond;
    const endSample = startSample + samplesPerSecond;
    const secondSamples = samples.slice(startSample, endSample);
    
    // 使用频谱分析方法检测音符
    const notesInSecond = detectNotesFromSpectrum(secondSamples, sampleRate);
    
    // 如果频谱方法没检测到，尝试简单方法
    let finalNotes = notesInSecond;
    if (notesInSecond.length === 0) {
      finalNotes = detectNotesSimple(secondSamples, sampleRate);
    }
    
    results.push({
      time: second,
      notes: finalNotes,
      noteCount: finalNotes.length
    });

    // 进度显示
    if (second % 10 === 0) {
      console.log(`⏰ 已分析 ${second}/${totalSeconds} 秒...`);
    }
  }

  return results;
}

// === 改进版节拍检测 ===
function detectBPM(samples, sampleRate) {
  console.log("🔍 节拍检测中...");
  const frameSize = 1024;
  const hopSize = 512;
  const energy = [];

  for (let i = 0; i < samples.length - frameSize; i += hopSize) {
    const frame = samples.slice(i, i + frameSize);
    const rms = Math.sqrt(frame.reduce((s, v) => s + v * v, 0) / frame.length);
    energy.push(rms);
  }

  const mean = energy.reduce((a, b) => a + b, 0) / energy.length;
  const centered = energy.map((e) => e - mean);

  const ac = new Array(centered.length).fill(0);
  for (let lag = 0; lag < centered.length; lag++) {
    for (let i = 0; i < centered.length - lag; i++) {
      ac[lag] += centered[i] * centered[i + lag];
    }
  }

  const minLag = Math.round((sampleRate / hopSize) * 60 / 240);
  const maxLag = Math.round((sampleRate / hopSize) * 60 / 60);
  let bestLag = minLag;
  let bestValue = 0;
  for (let lag = minLag; lag < maxLag; lag++) {
    if (ac[lag] > bestValue) {
      bestValue = ac[lag];
      bestLag = lag;
    }
  }

  let bpm = Math.round((60 * sampleRate) / (bestLag * hopSize));
  if (bpm < 130) bpm *= 2;
  if (bpm > 210) bpm = Math.round(bpm / 2);

  console.log(`🥁 检测到 BPM ≈ ${bpm}`);
  return bpm;
}

// === 主流程 ===
async function analyzeSong() {
  // 转换和读取音频
  convertToWav();
  const { format } = await mm.parseFile(TEMP_WAV);
  const audio = await readWavFile();
  const sampleRate = format.sampleRate || 44100;

  console.log(`🎶 音频采样率: ${sampleRate}Hz`);
  console.log(`⏱️ 音频总时长: ${(audio.length / sampleRate).toFixed(2)} 秒`);

  // 检测BPM
  const bpm = detectBPM(audio, sampleRate);

  // 执行每秒音符分析
  const notesPerSecond = detectNotesPerSecond(audio, sampleRate);

  // 输出结果
  console.log("\n🎵 每秒音符分析结果：");
  console.log("=".repeat(50));
  
  notesPerSecond.forEach(result => {
    const timeStr = `[${result.time}s]`.padEnd(6);
    const notesStr = result.notes.length > 0 
      ? result.notes.join(", ") 
      : "无音符或静音";
    console.log(`${timeStr} ${notesStr}`);
  });

  // 统计信息
  const segmentsWithNotes = notesPerSecond.filter(sec => sec.noteCount > 0).length;
  console.log("\n📊 统计信息：");
  console.log(`总分析秒数: ${notesPerSecond.length}`);
  console.log(`有音符的秒数: ${segmentsWithNotes}`);
  console.log(`检测率: ${((segmentsWithNotes / notesPerSecond.length) * 100).toFixed(1)}%`);

  // 保存结果到文件
  saveResultsToFile(notesPerSecond);
}

// === 保存结果到文件 ===
function saveResultsToFile(notesPerSecond) {
  const output = notesPerSecond.map(sec => 
    `${sec.time}s: ${sec.notes.join(", ")}`
  ).join('\n');
  
  fs.writeFileSync('./notes_analysis.txt', output);
  console.log("💾 分析结果已保存到 notes_analysis.txt");
}

// 运行分析
analyzeSong().catch(console.error);