const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const vm = require('vm');

let lameBundle = null;

function getLameBundle() {
  if (lameBundle) {
    return lameBundle;
  }

  const lameAllPath = require.resolve('lamejs/lame.all.js');
  const lameAllCode = fs.readFileSync(lameAllPath, 'utf8');
  vm.runInThisContext(lameAllCode, { filename: 'lame.all.js' });

  if (!globalThis.lamejs || !globalThis.lamejs.Mp3Encoder) {
    throw new Error('lamejs bundle load failed');
  }

  lameBundle = globalThis.lamejs;
  return lameBundle;
}

function floatTo16BitPCM(float32Array) {
  const out = new Int16Array(float32Array.length);
  for (let i = 0; i < float32Array.length; i++) {
    const s = Math.max(-1, Math.min(1, float32Array[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function mergeUint8Arrays(chunks) {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function encodeToMp3(leftFloat32, rightFloat32, sampleRate, kbps) {
  const lamejs = getLameBundle();
  const left = floatTo16BitPCM(new Float32Array(leftFloat32));
  const hasRight = Array.isArray(rightFloat32) || rightFloat32 instanceof Float32Array;
  const right = hasRight ? floatTo16BitPCM(new Float32Array(rightFloat32)) : null;
  const channels = right ? 2 : 1;

  const mp3encoder = new lamejs.Mp3Encoder(channels, sampleRate, kbps);
  const blockSize = 1152;
  const chunks = [];

  for (let i = 0; i < left.length; i += blockSize) {
    const leftChunk = left.subarray(i, i + blockSize);
    const mp3buf = right
      ? mp3encoder.encodeBuffer(leftChunk, right.subarray(i, i + blockSize))
      : mp3encoder.encodeBuffer(leftChunk);

    if (mp3buf.length > 0) {
      chunks.push(Uint8Array.from(mp3buf));
    }
  }

  const end = mp3encoder.flush();
  if (end.length > 0) {
    chunks.push(Uint8Array.from(end));
  }

  return mergeUint8Arrays(chunks).buffer;
}

contextBridge.exposeInMainWorld('electronAPI', {
  getSources: () => ipcRenderer.invoke('get-sources'),
  showSaveDialog: (format) => ipcRenderer.invoke('show-save-dialog', format),
  saveFile: (filePath, buffer) => ipcRenderer.invoke('save-file', filePath, buffer),
  encodeMp3: (leftFloat32, rightFloat32, sampleRate, kbps) =>
    encodeToMp3(leftFloat32, rightFloat32, sampleRate, kbps)
});
