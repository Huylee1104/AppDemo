/**
 * camera-bridge.js
 * 
 * Kết nối tới CameraBridge.exe qua:
 *   HTTP  https://localhost:2346  (liệt kê camera)
 *   WSS   wss://localhost:2345    (stream JPEG frames)
 * 
 * Trang host phải expose window._cameraTestState (hoặc tương đương)
 * với các trường sau:
 *   - streams (get/set)
 *   - videoElement
 *   - videoContainer
 *   - cameraSelect
 *   - onBridgeStatus(available)
 *   - onStreamStart()
 *   - onStreamStop()
 *   - showToast(msg, type)
 */

const BRIDGE_HTTP = 'https://localhost:2346';
const BRIDGE_WS = 'wss://localhost:2345';

const Bridge = {
    available: false,
    ws: null,
    currentDevice: null,
    canvas: null,
    ctx: null,
    isStreaming: false,
    fakeStream: { _isBridgeStream: true, getTracks: () => [] },
};

// ── Helpers để lấy host state ──
function getState() { return window._cameraTestState || {}; }
function getStreams() { return getState().streams; }
function setStreams(v) { const s = getState(); if (s) s.streams = v; }
function getVideo() { return getState().videoElement || document.getElementById('video'); }
function getContainer() { return getState().videoContainer || document.getElementById('videoContainer'); }
function getCameraSelect() { return getState().cameraSelect || document.getElementById('cameras'); }
function toast(msg, type) { const s = getState(); s.showToast ? s.showToast(msg, type) : alert(msg); }

// =============================================
// INIT
// =============================================

async function initCameraSystem() {
    // Lấy hoặc tạo bridgeCanvas
    Bridge.canvas = document.getElementById('bridgeCanvas');
    if (!Bridge.canvas) {
        Bridge.canvas = document.createElement('canvas');
        Bridge.canvas.id = 'bridgeCanvas';
        Bridge.canvas.style.display = 'none';
        document.body.appendChild(Bridge.canvas);
    }
    Bridge.ctx = Bridge.canvas.getContext('2d');

    // Kiểm tra Bridge EXE
    Bridge.available = await checkBridgeAvailable();
    const s = getState();
    if (s.onBridgeStatus) s.onBridgeStatus(Bridge.available);

    // Load cameras
    if (Bridge.available) await loadBridgeCameras();
    await loadWebRTCCameras();

    // Setup chọn camera
    setupCameraSelect();
}

// =============================================
// PING
// =============================================

async function checkBridgeAvailable() {
    try {
        const res = await fetchWithTimeout(`${BRIDGE_HTTP}/ping`, { timeout: 1500 });
        const data = await res.json();
        return data.status === 'ok';
    } catch {
        return false;
    }
}

// =============================================
// LOAD CAMERAS
// =============================================

async function loadBridgeCameras() {
    try {
        const res = await fetchWithTimeout(`${BRIDGE_HTTP}/cameras`, { timeout: 2000 });
        const cameras = await res.json();
        if (!Array.isArray(cameras) || cameras.length === 0) return;

        const sel = getCameraSelect();
        const group = document.createElement('optgroup');
        group.label = '📷 Camera qua Bridge (DirectShow)';

        cameras.forEach(cam => {
            const opt = document.createElement('option');
            opt.value = 'bridge::' + cam.id;
            opt.text = cam.name + ' [Bridge]';
            group.appendChild(opt);
        });

        sel.appendChild(group);
    } catch (e) {
        console.warn('[Bridge] Lỗi load camera:', e);
    }
}

async function loadWebRTCCameras() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach(t => t.stop());

        const devices = await navigator.mediaDevices.enumerateDevices();
        const cameras = devices.filter(d => d.kind === 'videoinput');
        if (cameras.length === 0) return;

        const sel = getCameraSelect();
        const group = document.createElement('optgroup');
        group.label = '🎥 Camera thường (WebRTC)';

        cameras.forEach(cam => {
            const opt = document.createElement('option');
            opt.value = cam.deviceId;
            opt.text = cam.label || `Camera ${cam.deviceId.substring(0, 8)}`;
            group.appendChild(opt);
        });

        sel.appendChild(group);
    } catch (e) {
        console.log('[WebRTC] Không lấy được camera:', e.message);
    }
}

// =============================================
// CHỌN CAMERA
// =============================================

function setupCameraSelect() {
    getCameraSelect().addEventListener('change', async function () {
        const deviceId = this.value;
        stopCurrentStream();

        if (!deviceId) return;

        if (deviceId.startsWith('bridge::')) {
            await startBridgeStream(deviceId.substring(8));
        } else {
            await startWebRTCStream(deviceId);
        }
    });
}

// =============================================
// BRIDGE STREAM
// =============================================

async function startBridgeStream(deviceId) {
    try {
        await fetchWithTimeout(`${BRIDGE_HTTP}/cameras/start`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceId }),
            timeout: 2000,
        });
    } catch (e) {
        toast('Không thể báo Bridge bắt đầu capture: ' + e.message, 'error');
        return;
    }

    Bridge.ws = new WebSocket(BRIDGE_WS);
    Bridge.ws.binaryType = 'arraybuffer';

    Bridge.ws.onopen = () => {
        Bridge.ws.send('START:' + deviceId);
        Bridge.currentDevice = deviceId;
        Bridge.isStreaming = true;
        setStreams(Bridge.fakeStream);
        showBridgeCanvas();
        const s = getState();
        if (s.onStreamStart) s.onStreamStart();
    };

    Bridge.ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
            renderFrame(event.data);
        } else {
            try {
                const msg = JSON.parse(event.data);
                if (msg.error) toast('Lỗi Bridge: ' + msg.error, 'error');
            } catch { }
        }
    };

    Bridge.ws.onclose = () => {
        if (Bridge.isStreaming) {
            Bridge.isStreaming = false;
            toast('Kết nối Bridge bị đóng', 'warn');
        }
    };

    Bridge.ws.onerror = () => {
        toast('Lỗi kết nối WebSocket Bridge', 'error');
    };
}

let _imgPool = [];
function renderFrame(buffer) {
    const blob = new Blob([buffer], { type: 'image/jpeg' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
        if (Bridge.canvas.width !== img.naturalWidth)
            Bridge.canvas.width = img.naturalWidth;
        if (Bridge.canvas.height !== img.naturalHeight)
            Bridge.canvas.height = img.naturalHeight;
        Bridge.ctx.drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
    };
    img.src = url;
}

function showBridgeCanvas() {
    getVideo().style.display = 'none';
    const bc = Bridge.canvas;
    bc.style.cssText = 'display:block;max-width:100%;max-height:100%;object-fit:contain;';
    const container = getContainer();
    if (!container.contains(bc)) container.appendChild(bc);
}

function hideBridgeCanvas() {
    Bridge.canvas.style.display = 'none';
    getVideo().style.display = 'block';
}

// =============================================
// WEBRTC STREAM
// =============================================

async function startWebRTCStream(deviceId) {
    try {
        hideBridgeCanvas();
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { deviceId: { exact: deviceId } }
        });
        const video = getVideo();
        video.srcObject = stream;
        video.play();
        setStreams(stream);

        const s = getState();
        if (s.onStreamStart) s.onStreamStart();
    } catch (err) {
        toast('Lỗi khi lấy stream camera: ' + err.message, 'error');
    }
}

// =============================================
// DỪNG STREAM
// =============================================

function stopCurrentStream() {
    const s = getState();

    if (Bridge.isStreaming) {
        Bridge.isStreaming = false;
        if (Bridge.ws) {
            try { Bridge.ws.send('STOP'); } catch { }
            Bridge.ws.close();
            Bridge.ws = null;
        }
        Bridge.currentDevice = null;
        hideBridgeCanvas();
    }

    const cur = getStreams();
    if (cur && !cur._isBridgeStream) {
        cur.getTracks().forEach(t => t.stop());
        const video = getVideo();
        video.pause();
        video.srcObject = null;
    }

    setStreams(null);
    if (s.onStreamStop) s.onStreamStop();
}

// =============================================
// HELPER
// =============================================

function fetchWithTimeout(url, options = {}) {
    const { timeout = 3000, ...rest } = options;
    return Promise.race([
        fetch(url, rest),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout')), timeout)),
    ]);
}

// =============================================
// KHỞI CHẠY (sau khi DOM ready)
// =============================================

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCameraSystem);
} else {
    initCameraSystem();
}