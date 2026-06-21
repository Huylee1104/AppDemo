/**
 * camera-test.js
 * Logic test cho trang test camera bridge.
 * Phụ thuộc vào camera-bridge.js đã load trước.
 */

// ── DOM refs ──
const videoEl = document.getElementById('video');
const videoContainer = document.getElementById('videoContainer');
const placeholder = document.getElementById('placeholder');
const camerasSel = document.getElementById('cameras');
const btnCapture = document.getElementById('btn-capture');
const btnRecord = document.getElementById('btn-record');
const recordTimer = document.getElementById('record-timer');
const photosGrid = document.getElementById('photosGrid');
const photosEmpty = document.getElementById('photosEmpty');
const bridgeStatus = document.getElementById('bridge-status');
const photoCountEl = document.getElementById('photo-count');

// ── State ──
let streams = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordInterval = null;
let recordSecs = 0;
let isRecording = false;
let photoCount = 0;

// ── Expose cho camera-bridge.js dùng ──
window._cameraTestState = {
    get streams() { return streams; },
    set streams(v) { streams = v; },
    videoElement: videoEl,
    videoContainer: videoContainer,
    cameraSelect: camerasSel,
    onBridgeStatus: (available) => {
        if (available) {
            bridgeStatus.textContent = '● Bridge đang chạy';
            bridgeStatus.className = 'badge badge-connected';
        } else {
            bridgeStatus.textContent = '○ Bridge không khả dụng (dùng WebRTC)';
            bridgeStatus.className = 'badge badge-offline';
        }
    },
    onStreamStart: () => {
        placeholder.classList.add('hidden');
        btnCapture.disabled = false;
        btnRecord.disabled = false;
    },
    onStreamStop: () => {
        placeholder.classList.remove('hidden');
        btnCapture.disabled = true;
        btnRecord.disabled = true;
        stopRecordingIfActive();
    },
    showToast: showToast,
};

// ── Chụp ảnh ──
btnCapture.addEventListener('click', () => {
    const canvas = document.getElementById('canvas');
    const ctx = canvas.getContext('2d');

    if (streams && streams._isBridgeStream) {
        // Bridge mode
        const bc = document.getElementById('bridgeCanvas');
        if (!bc || bc.width === 0) {
            showToast('Camera chưa có frame', 'warn');
            return;
        }
        canvas.width = bc.width;
        canvas.height = bc.height;
        ctx.drawImage(bc, 0, 0);
    } else if (streams) {
        // WebRTC mode
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
        ctx.drawImage(videoEl, 0, 0);
    } else {
        showToast('Chưa chọn camera', 'warn');
        return;
    }

    canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        addPhoto(url);
        showToast('Đã chụp ảnh', 'success');
    }, 'image/png');
});

function addPhoto(url) {
    photoCount++;

    // Xóa placeholder
    photosEmpty && photosEmpty.remove();

    const item = document.createElement('div');
    item.className = 'photo-item';
    item.title = 'Click để tải ảnh';
    item.innerHTML = `
        <img src="${url}" alt="Ảnh ${photoCount}" />
        <span class="photo-num">${photoCount}</span>
    `;

    // Click vào ảnh → tải về
    item.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = url;
        a.download = `anh_${photoCount}_${timestamp()}.png`;
        a.click();
    });

    photosGrid.prepend(item);
    photoCountEl.textContent = photoCount;
}

// ── Quay video ──
btnRecord.addEventListener('click', () => {
    if (isRecording) {
        stopRecording();
    } else {
        startRecording();
    }
});

function startRecording() {
    if (!streams) {
        showToast('Chưa chọn camera', 'warn');
        return;
    }

    let recordStream;
    if (streams._isBridgeStream) {
        const bc = document.getElementById('bridgeCanvas');
        if (!bc) { showToast('Chưa có stream Bridge', 'warn'); return; }
        recordStream = bc.captureStream(25);
    } else {
        recordStream = videoEl.srcObject;
    }

    try {
        // Thử codec tốt nhất có thể
        const mimeType = getSupportedMime();
        const options = mimeType ? { mimeType } : {};
        mediaRecorder = new MediaRecorder(recordStream, options);
    } catch (e) {
        mediaRecorder = new MediaRecorder(recordStream);
    }

    recordedChunks = [];
    mediaRecorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) recordedChunks.push(e.data);
    };
    mediaRecorder.onstop = onRecordStop;
    mediaRecorder.start(100); // collect mỗi 100ms

    isRecording = true;
    btnRecord.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <rect x="6" y="6" width="12" height="12" rx="2"/>
        </svg>
        Dừng
    `;
    btnRecord.classList.add('recording');

    // Timer
    recordSecs = 0;
    recordTimer.style.display = 'inline';
    recordTimer.textContent = '00:00';
    recordInterval = setInterval(() => {
        recordSecs++;
        const m = String(Math.floor(recordSecs / 60)).padStart(2, '0');
        const s = String(recordSecs % 60).padStart(2, '0');
        recordTimer.textContent = `${m}:${s}`;
    }, 1000);
}

function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== 'inactive') {
        mediaRecorder.stop();
    }
    clearInterval(recordInterval);
    recordInterval = null;

    isRecording = false;
    btnRecord.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
            <circle cx="12" cy="12" r="8"/>
        </svg>
        Quay video
    `;
    btnRecord.classList.remove('recording');
    recordTimer.style.display = 'none';
}

function stopRecordingIfActive() {
    if (isRecording) stopRecording();
}

function onRecordStop() {
    if (recordedChunks.length === 0) return;

    const mimeType = mediaRecorder.mimeType || 'video/webm';
    const blob = new Blob(recordedChunks, { type: mimeType });
    const url = URL.createObjectURL(blob);

    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = url;
    a.download = `video_${timestamp()}.${ext}`;
    a.click();

    setTimeout(() => URL.revokeObjectURL(url), 5000);
    showToast('Video đã tải về máy', 'success');
}

function getSupportedMime() {
    const types = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4',
    ];
    return types.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// ── Toast ──
let toastTimer = null;
function showToast(msg, type = '') {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast' + (type ? ' ' + type : '');
    el.style.display = 'block';

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.display = 'none'; }, 3000);
}

// ── Helpers ──
function timestamp() {
    const d = new Date();
    return [
        d.getFullYear(),
        String(d.getMonth() + 1).padStart(2, '0'),
        String(d.getDate()).padStart(2, '0'),
        '_',
        String(d.getHours()).padStart(2, '0'),
        String(d.getMinutes()).padStart(2, '0'),
        String(d.getSeconds()).padStart(2, '0'),
    ].join('');
}

// ── Override showToastWithBg dùng trong camera-bridge.js ──
function showToastWithBg(msg, duration, cls) {
    const type = cls && cls.includes('red') ? 'error'
        : cls && cls.includes('yellow') ? 'warn'
            : 'success';
    showToast(msg, type);
}