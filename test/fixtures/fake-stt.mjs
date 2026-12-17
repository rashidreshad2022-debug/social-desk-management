// A stand-in for a speech-to-text program in tests: writes whisper.cpp-style JSON (-ojf) for the test video.
// Usage: node fake-stt.mjs <audio.wav> <out>  -> writes <out>.json
import { writeFileSync, existsSync } from 'node:fs';
const [, , wav, out] = process.argv;
if (!existsSync(wav)) process.exit(2);
const tok = (text, a, b) => ({ text, offsets: { from: a * 1000, to: b * 1000 } });
writeFileSync(`${out}.json`, JSON.stringify({
  result: { language: 'en' },
  transcription: [
    { offsets: { from: 0, to: 3000 }, text: ' Hello um hello friends', tokens: [tok('[_BEG_]', 0, 0), tok(' Hello', 0.1, 0.6), tok(' um', 0.8, 1.2), tok(' hello', 1.4, 1.9), tok(' friends', 2.0, 2.8)] },
    { offsets: { from: 5000, to: 9000 }, text: ' Today we talk about video', tokens: [tok(' Today', 5.1, 5.6), tok(' we', 5.7, 5.9), tok(' talk', 6.0, 6.5), tok(' about', 6.6, 7.1), tok(' video', 7.2, 8.0)] },
    { offsets: { from: 11000, to: 12000 }, text: ' Thanks', tokens: [tok(' Thanks', 11.1, 11.8)] },
  ],
}));
