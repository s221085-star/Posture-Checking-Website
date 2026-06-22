const videoElement = document.getElementById('webcam');
const canvasElement = document.getElementById('output-canvas');
const canvasCtx = canvasElement.getContext('2d');
const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const calibrateBtn = document.getElementById('calibrate-btn');
const placeholder = document.getElementById('camera-placeholder');
const statusBadge = document.getElementById('status-badge');
const dropValue = document.getElementById('drop-value');
const angleValue = document.getElementById('angle-value');
const shoulderValue = document.getElementById('shoulder-value');
const dropMetric = document.getElementById('drop-metric');
const angleMetric = document.getElementById('angle-metric');
const shoulderMetric = document.getElementById('shoulder-metric');

let pose = null;
let camera = null;
let isRunning = false;
let baselineDrop = null;
let baselineShoulderTilt = null;

// Diagnostic logging to identify camera startup failures
function logDiagnostics(label, data) {
    console.log(`[PostureCoach] ${label}:`, data);
}

logDiagnostics('Script loaded', {
    hasPose: typeof window.Pose === 'function',
    hasCamera: typeof window.Camera === 'function',
    hasGetUserMedia: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    secureContext: window.isSecureContext,
    userAgent: navigator.userAgent,
});

const DROP_THRESHOLD = 0.08;
const SHOULDER_TILT_THRESHOLD = 0.05;
const NECK_ANGLE_THRESHOLD = 75;

function resizeCanvas() {
    const rect = videoElement.getBoundingClientRect();
    canvasElement.width = rect.width;
    canvasElement.height = rect.height;
}

window.addEventListener('resize', resizeCanvas);

function updateStatus(status, message) {
    statusBadge.className = 'status-badge';
    if (status === 'warning') {
        statusBadge.classList.add('warning');
    } else if (status === 'success') {
        statusBadge.classList.add('success');
    }
    statusBadge.textContent = message;
}

function resetMetrics() {
    dropValue.textContent = '--';
    angleValue.textContent = '--';
    shoulderValue.textContent = '--';
    dropMetric.className = 'metric-card';
    angleMetric.className = 'metric-card';
    shoulderMetric.className = 'metric-card';
}

function drawPoint(x, y, color, radius = 6) {
    canvasCtx.beginPath();
    canvasCtx.arc(x, y, radius, 0, 2 * Math.PI);
    canvasCtx.fillStyle = color;
    canvasCtx.fill();
}

function drawLine(p1, p2, color, width = 3) {
    canvasCtx.beginPath();
    canvasCtx.moveTo(p1.x, p1.y);
    canvasCtx.lineTo(p2.x, p2.y);
    canvasCtx.strokeStyle = color;
    canvasCtx.lineWidth = width;
    canvasCtx.stroke();
}

function getLandmark(landmarks, index) {
    return landmarks[index];
}

function landmarkVisible(lm) {
    return lm && lm.visibility > 0.5;
}

function calculateMetrics(landmarks) {
    const nose = getLandmark(landmarks, 0);
    const leftShoulder = getLandmark(landmarks, 11);
    const rightShoulder = getLandmark(landmarks, 12);
    const leftEar = getLandmark(landmarks, 7);
    const rightEar = getLandmark(landmarks, 8);

    if (!landmarkVisible(nose) || !landmarkVisible(leftShoulder) || !landmarkVisible(rightShoulder)) {
        return null;
    }

    const shoulderMid = {
        x: (leftShoulder.x + rightShoulder.x) / 2,
        y: (leftShoulder.y + rightShoulder.y) / 2,
    };

    const shoulderWidth = Math.sqrt(
        Math.pow(leftShoulder.x - rightShoulder.x, 2) +
        Math.pow(leftShoulder.y - rightShoulder.y, 2)
    );

    const drop = Math.max(0, shoulderMid.y - nose.y);
    const normalizedDrop = shoulderWidth > 0 ? drop / shoulderWidth : 0;

    const shoulderTilt = Math.abs(leftShoulder.y - rightShoulder.y);
    const normalizedTilt = shoulderWidth > 0 ? shoulderTilt / shoulderWidth : 0;

    const earMid =
        landmarkVisible(leftEar) && landmarkVisible(rightEar)
            ? {
                  x: (leftEar.x + rightEar.x) / 2,
                  y: (leftEar.y + rightEar.y) / 2,
              }
            : { x: nose.x, y: nose.y - 0.05 };

    const dx = earMid.x - shoulderMid.x;
    const dy = earMid.y - shoulderMid.y;
    const neckAngle = Math.atan2(Math.abs(dx), -dy) * (180 / Math.PI);

    return {
        nose,
        shoulderMid,
        leftShoulder,
        rightShoulder,
        normalizedDrop,
        normalizedTilt,
        neckAngle,
    };
}

function drawPoseOverlay(metrics) {
    const { nose, shoulderMid, leftShoulder, rightShoulder } = metrics;
    const w = canvasElement.width;
    const h = canvasElement.height;

    drawPoint(nose.x * w, nose.y * h, '#00d2ff', 8);
    drawPoint(shoulderMid.x * w, shoulderMid.y * h, '#0072ff', 8);
    drawLine(
        { x: nose.x * w, y: nose.y * h },
        { x: shoulderMid.x * w, y: shoulderMid.y * h },
        'rgba(0, 210, 255, 0.4)'
    );
    drawLine(
        { x: leftShoulder.x * w, y: leftShoulder.y * h },
        { x: rightShoulder.x * w, y: rightShoulder.y * h },
        'rgba(0, 114, 255, 0.6)'
    );
}

function updateDashboard(metrics) {
    const { normalizedDrop, normalizedTilt, neckAngle } = metrics;

    dropValue.textContent = normalizedDrop.toFixed(2);
    shoulderValue.textContent = normalizedTilt.toFixed(2);
    angleValue.textContent = `${Math.round(neckAngle)}°`;

    dropMetric.className = 'metric-card';
    shoulderMetric.className = 'metric-card';
    angleMetric.className = 'metric-card';

    const dropBaseline = baselineDrop !== null ? baselineDrop : 0;
    const tiltBaseline = baselineShoulderTilt !== null ? baselineShoulderTilt : 0;

    let isBad = false;

    if (normalizedDrop > dropBaseline + DROP_THRESHOLD) {
        dropMetric.classList.add('alert');
        isBad = true;
    }

    if (normalizedTilt > tiltBaseline + SHOULDER_TILT_THRESHOLD) {
        shoulderMetric.classList.add('warning');
        isBad = true;
    }

    if (neckAngle < NECK_ANGLE_THRESHOLD) {
        angleMetric.classList.add('warning');
        isBad = true;
    }

    if (isBad) {
        updateStatus('warning', 'Head up — straighten your posture');
    } else {
        updateStatus('success', 'Good posture');
    }
}

function onResults(results) {
    resizeCanvas();
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);

    if (results.poseLandmarks) {
        const landmarks = results.poseLandmarks;

        window.drawConnectors(canvasCtx, landmarks, window.POSE_CONNECTIONS, {
            color: 'rgba(0, 114, 255, 0.5)',
            lineWidth: 2,
        });
        window.drawLandmarks(canvasCtx, landmarks, {
            color: 'rgba(0, 210, 255, 0.8)',
            lineWidth: 1,
            radius: 3,
        });

        const metrics = calculateMetrics(landmarks);
        if (metrics) {
            drawPoseOverlay(metrics);
            updateDashboard(metrics);
        } else {
            updateStatus('', 'Move back so shoulders and face are visible');
        }
    }

    canvasCtx.restore();
}

async function initPose() {
    pose = new window.Pose({
        locateFile: (file) => {
            return `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`;
        },
    });

    pose.setOptions({
        modelComplexity: 1,
        smoothLandmarks: true,
        enableSegmentation: false,
        smoothSegmentation: false,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5,
    });

    pose.onResults(onResults);
}

async function startCamera() {
    logDiagnostics('Start camera clicked', {
        poseReady: !!pose,
        hasCamera: typeof window.Camera === 'function',
        hasPose: typeof window.Pose === 'function',
    });

    if (!pose) {
        await initPose();
    }

    try {
        camera = new window.Camera(videoElement, {
            onFrame: async () => {
                await pose.send({ image: videoElement });
            },
            width: 640,
            height: 480,
        });

        logDiagnostics('Camera instance created', camera);
        await camera.start();
        logDiagnostics('Camera started successfully', null);
        isRunning = true;

        placeholder.classList.add('hidden');
        startBtn.disabled = true;
        stopBtn.disabled = false;
        calibrateBtn.disabled = false;
        updateStatus('', 'Analyzing posture…');
    } catch (error) {
        console.error('Camera error:', error);
        logDiagnostics('Camera start failed', {
            message: error.message,
            name: error.name,
            stack: error.stack,
        });
        updateStatus('warning', 'Camera access denied or unavailable');
    }
}

async function stopCamera() {
    if (camera) {
        await camera.stop();
        camera = null;
    }

    isRunning = false;
    placeholder.classList.remove('hidden');
    startBtn.disabled = false;
    stopBtn.disabled = true;
    calibrateBtn.disabled = true;
    resetMetrics();
    updateStatus('', 'Waiting for camera…');

    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
}

function calibrate() {
    if (!isRunning) return;

    const currentDrop = parseFloat(dropValue.textContent);
    const currentTilt = parseFloat(shoulderValue.textContent);

    if (!isNaN(currentDrop) && !isNaN(currentTilt)) {
        baselineDrop = currentDrop;
        baselineShoulderTilt = currentTilt;
        updateStatus('success', 'Good posture calibrated');

        const originalText = calibrateBtn.textContent;
        calibrateBtn.textContent = 'Calibrated ✓';
        setTimeout(() => {
            calibrateBtn.textContent = originalText;
        }, 1500);
    }
}

startBtn.addEventListener('click', () => {
    logDiagnostics('Start button click event fired', null);
    startCamera();
});
stopBtn.addEventListener('click', stopCamera);
calibrateBtn.addEventListener('click', calibrate);
logDiagnostics('Event listeners attached', null);

initPose().catch(console.error);

