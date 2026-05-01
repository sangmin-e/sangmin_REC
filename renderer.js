const recBtn = document.getElementById('recBtn');
const recBtnLabel = document.getElementById('recBtnLabel');
const timerEl = document.getElementById('timer');
const statusText = document.getElementById('statusText');
const dot = document.getElementById('dot');
const saveInfo = document.getElementById('saveInfo');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');

let mediaRecorder = null;
let audioChunks = [];
let timerInterval = null;
let elapsedSeconds = 0;
let audioContext = null;
let analyser = null;
let animFrameId = null;
let stream = null;

window.addEventListener('error', (event) => {
  statusText.textContent = '렌더러 오류: ' + (event.message || '알 수 없는 오류');
  console.error('[SangminSound-REC] renderer error', event.error || event.message);
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason && event.reason.message ? event.reason.message : String(event.reason);
  statusText.textContent = '비동기 오류: ' + reason;
  console.error('[SangminSound-REC] renderer unhandled rejection', event.reason);
});

// --- 타이머 ---
function formatTime(s) {
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${sec}`;
}

function startTimer() {
  elapsedSeconds = 0;
  timerEl.textContent = '00:00:00';
  timerInterval = setInterval(() => {
    elapsedSeconds++;
    timerEl.textContent = formatTime(elapsedSeconds);
  }, 1000);
}

function stopTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
}

// --- 오디오 시각화 ---
function startVisualizer(audioStream) {
  audioContext = new AudioContext();
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 256;
  const source = audioContext.createMediaStreamSource(audioStream);
  source.connect(analyser);

  const bufferLength = analyser.frequencyBinCount;
  const dataArray = new Uint8Array(bufferLength);

  function draw() {
    animFrameId = requestAnimationFrame(draw);
    analyser.getByteFrequencyData(dataArray);

    ctx.fillStyle = '#1c1f26';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const barWidth = (canvas.width / bufferLength) * 2.2;
    let x = 0;

    for (let i = 0; i < bufferLength; i++) {
      const barHeight = (dataArray[i] / 255) * canvas.height;
      const r = 180 + Math.floor(barHeight / canvas.height * 75);
      const g = Math.floor(50 - barHeight / canvas.height * 30);
      ctx.fillStyle = `rgb(${r}, ${g}, 50)`;
      ctx.fillRect(x, canvas.height - barHeight, barWidth, barHeight);
      x += barWidth + 1;
    }
  }
  draw();
}

function stopVisualizer() {
  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (audioContext) {
    audioContext.close();
    audioContext = null;
    analyser = null;
  }
  // 캔버스 초기화
  ctx.fillStyle = '#1c1f26';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
}

// --- 녹음 시작 ---
async function startRecording() {
  try {
    saveInfo.textContent = '';
    audioChunks = [];

    // 데스크탑 캡처 (main process에서 화면/시스템오디오 자동 선택)
    stream = await navigator.mediaDevices.getDisplayMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 2,
        sampleRate: 48000,
        sampleSize: 16
      },
      video: true
    });

    // 일부 환경에서 비디오 트랙을 즉시 중지하면 오디오도 종료될 수 있어 유지한다.
    stream.getTracks().forEach((track) => {
      track.onended = () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          stopRecording();
        }
      };
    });

    const audioTracks = stream.getAudioTracks();
    if (!audioTracks || audioTracks.length === 0) {
      throw new Error('시스템 오디오 트랙을 가져오지 못했습니다.');
    }

    const audioStream = new MediaStream(audioTracks);
    startVisualizer(audioStream);

    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : 'audio/webm';

    mediaRecorder = new MediaRecorder(audioStream, {
      mimeType,
      audioBitsPerSecond: 320000
    });

    mediaRecorder.onerror = (e) => {
      statusText.textContent = '녹음 오류: ' + (e.error?.message || '알 수 없는 오류');
    };

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        audioChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = async () => {
      stopVisualizer();
      stopTimer();
      if (stream) {
        stream.getTracks().forEach(t => t.stop());
      }

      const blob = new Blob(audioChunks, { type: mimeType });
      const arrayBuffer = await blob.arrayBuffer();
      const decodeContext = new AudioContext({ sampleRate: 48000 });
      const decodedAudio = await decodeContext.decodeAudioData(arrayBuffer.slice(0));
      await decodeContext.close();

      const left = decodedAudio.getChannelData(0);
      const right = decodedAudio.numberOfChannels > 1 ? decodedAudio.getChannelData(1) : null;

      statusText.textContent = 'MP3 인코딩 중...';
      const mp3ArrayBuffer = await window.electronAPI.encodeMp3(left, right, decodedAudio.sampleRate, 320);

      // 저장 경로 선택
      const filePath = await window.electronAPI.showSaveDialog('mp3');
      if (filePath) {
        const result = await window.electronAPI.saveFile(filePath, mp3ArrayBuffer);
        if (result.success) {
          saveInfo.textContent = '저장됨: ' + filePath;
          statusText.textContent = 'MP3 저장 완료';
        } else {
          saveInfo.textContent = '저장 실패: ' + result.error;
          statusText.textContent = '저장 실패';
        }
      } else {
        statusText.textContent = '저장 취소됨';
      }

      recBtn.disabled = false;
      recBtnLabel.textContent = '● REC';
      recBtn.classList.remove('stopping');
      dot.classList.remove('recording');
    };

    mediaRecorder.start(1000); // 1초마다 청크 저장
    startTimer();

    dot.classList.add('recording');
    statusText.textContent = '녹음 중...';
    recBtnLabel.textContent = '■ STOP';
  } catch (err) {
    statusText.textContent = '시작 실패: ' + (err.message || err);
    dot.classList.remove('recording');
    recBtn.disabled = false;
    recBtn.classList.remove('stopping');
    recBtnLabel.textContent = '● REC';
    stopTimer();
    stopVisualizer();
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
  }
}

// --- 녹음 중지 ---
function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    recBtn.classList.add('stopping');
    recBtn.disabled = true;
    statusText.textContent = '처리 중...';
    dot.classList.remove('recording');
    mediaRecorder.stop();
  }
}

// --- 버튼 클릭 ---
recBtn.addEventListener('click', async () => {
  if (!mediaRecorder || mediaRecorder.state === 'inactive') {
    await startRecording();
  } else if (mediaRecorder.state === 'recording') {
    stopRecording();
  }
});

// 초기 캔버스 배경
ctx.fillStyle = '#1c1f26';
ctx.fillRect(0, 0, canvas.width, canvas.height);
