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
const overallScore = document.getElementById('overall-score');
const overallVerdict = document.getElementById('overall-verdict');
const issuesList = document.getElementById('issues-list');
const cameraStatus = document.getElementById('camera-status');
const cameraIcon = document.getElementById('camera-icon');
const cameraText = document.getElementById('camera-text');
const checklistStatus = document.getElementById('checklist-status');
const checklistIcon = document.getElementById('checklist-icon');
const checklistText = document.getElementById('checklist-text');
const checklistInputs = document.querySelectorAll('#posture-checklist input[type="checkbox"]');

let pose = null;
let camera = null;
let isRunning = false;
let baselineDrop = null;
let baselineShoulderTilt = null;
let latestMetrics = null;

const CHECKLIST_LABELS = {
    feet: 'Feet flat on the floor',
    knees: 'Knees at or below hip level',
    back: 'Lower back supported by the chair',
    screen: 'Screen at eye level',
    legs: 'Legs not crossed',
    breaks: 'Take breaks every 20–30 minutes',
};

// Diagnostic logging to identify camera startup failures
function logDiagnostics(label, data) {
    console.log(`[PostureCoach] ${label}:`, data);
}

window.addEventListener('error', (event) => {
    console.error('[PostureCoach] Global error:', event.error);
    updateStatus('warning', `Error: ${event.message}`);
});

window.addEventListener('unhandledrejection', (event) => {
    console.error('[PostureCoach] Unhandled promise rejection:', event.reason);
    updateStatus('warning', `Error: ${event.reason}`);
});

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
    overallScore.classList.add('hidden');
    overallVerdict.className = 'overall-verdict';
    overallVerdict.textContent = '—';
    issuesList.innerHTML = '';
    cameraStatus.className = 'sub-status';
    cameraIcon.textContent = '📷';
    cameraText.textContent = 'Camera check waiting…';
    checklistStatus.className = 'sub-status';
    checklistIcon.textContent = '✅';
    checklistText.textContent = 'Checklist waiting…';
}

function getChecklistIssues() {
    const issues = [];
    checklistInputs.forEach((input) => {
        if (!input.checked) {
            issues.push(CHECKLIST_LABELS[input.dataset.key]);
        }
    });
    return issues;
}

function evaluateCameraPosture(metrics) {
    const issues = [];
    const dropBaseline = baselineDrop !== null ? baselineDrop : 0;
    const tiltBaseline = baselineShoulderTilt !== null ? baselineShoulderTilt : 0;

    if (metrics.normalizedDrop > dropBaseline + DROP_THRESHOLD) {
        issues.push('Head dropped forward');
    }
    if (metrics.normalizedTilt > tiltBaseline + SHOULDER_TILT_THRESHOLD) {
        issues.push('Shoulders not level');
    }
    if (metrics.neckAngle < NECK_ANGLE_THRESHOLD) {
        issues.push('Neck bent too far forward');
    }
    return issues;
}

function updateOverallScore(cameraIssues, checklistIssues) {
    overallScore.classList.remove('hidden');

    const cameraActive = isRunning && latestMetrics !== null;
    const cameraGood = cameraIssues.length === 0;
    const checklistGood = checklistIssues.length === 0;

    if (cameraActive) {
        cameraStatus.className = 'sub-status ' + (cameraGood ? 'good' : 'bad');
        cameraIcon.textContent = cameraGood ? '✅' : '⚠️';
        cameraText.textContent = cameraGood
            ? 'Camera check passed'
            : `Camera check: ${cameraIssues.length} issue${cameraIssues.length > 1 ? 's' : ''}`;
    } else {
        cameraStatus.className = 'sub-status';
        cameraIcon.textContent = '📷';
        cameraText.textContent = isRunning ? 'Waiting for pose…' : 'Camera not active';
    }

    checklistStatus.className = 'sub-status ' + (checklistGood ? 'good' : 'bad');
    checklistIcon.textContent = checklistGood ? '✅' : '⚠️';
    checklistText.textContent = checklistGood
        ? 'Checklist passed'
        : `Checklist: ${checklistIssues.length} issue${checklistIssues.length > 1 ? 's' : ''}`;

    const allIssues = [...cameraIssues, ...checklistIssues];
    const overallGood = (!cameraActive || cameraGood) && checklistGood;

    if (overallGood) {
        overallVerdict.textContent = 'Good Posture';
        overallVerdict.className = 'overall-verdict good';
        issuesList.innerHTML = '';
    } else {
        overallVerdict.textContent = 'Bad Posture';
        overallVerdict.className = 'overall-verdict bad';
        issuesList.innerHTML = allIssues.map((issue) => `<li>${issue}</li>`).join('');
    }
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

    logDiagnostics('Landmark visibility', {
        nose: nose ? nose.visibility : null,
        leftShoulder: leftShoulder ? leftShoulder.visibility : null,
        rightShoulder: rightShoulder ? rightShoulder.visibility : null,
    });

    if (!landmarkVisible(nose) || !landmarkVisible(leftShoulder) || !landmarkVisible(rightShoulder)) {
        logDiagnostics('Metrics skipped', { reason: 'required landmarks not visible' });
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

    if (normalizedDrop > dropBaseline + DROP_THRESHOLD) {
        dropMetric.classList.add('alert');
    }

    if (normalizedTilt > tiltBaseline + SHOULDER_TILT_THRESHOLD) {
        shoulderMetric.classList.add('warning');
    }

    if (neckAngle < NECK_ANGLE_THRESHOLD) {
        angleMetric.classList.add('warning');
    }

    const cameraIssues = evaluateCameraPosture(metrics);
    const checklistIssues = getChecklistIssues();
    updateOverallScore(cameraIssues, checklistIssues);

    if (cameraIssues.length === 0 && checklistIssues.length === 0) {
        updateStatus('success', 'Good posture');
    } else {
        updateStatus('warning', 'Head up — straighten your posture');
    }
}

function onResults(results) {
    resizeCanvas();
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);

    if (results.poseLandmarks && results.poseLandmarks.length > 0) {
        const landmarks = results.poseLandmarks;
        logDiagnostics('Pose landmarks received', { count: landmarks.length });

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
            latestMetrics = metrics;
            drawPoseOverlay(metrics);
            updateDashboard(metrics);
            if (statusBadge.textContent === 'Waiting for pose detection…') {
                updateStatus('', 'Analyzing posture…');
            }
        } else {
            latestMetrics = null;
            updateStatus('', 'Move back so shoulders and face are visible');
        }
    } else {
        logDiagnostics('No pose landmarks in results', results);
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
        updateStatus('', 'Waiting for pose detection…');

        setTimeout(() => {
            if (dropValue.textContent === '--') {
                updateStatus('warning', 'No pose detected. Check camera view and lighting.');
            }
        }, 5000);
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
    logDiagnostics('Calibrate clicked', {
        isRunning,
        disabled: calibrateBtn.disabled,
        dropText: dropValue.textContent,
        tiltText: shoulderValue.textContent,
    });

    if (!isRunning) {
        logDiagnostics('Calibration skipped', { reason: 'camera not running' });
        return;
    }

    if (calibrateBtn.disabled) {
        logDiagnostics('Calibration skipped', { reason: 'button disabled' });
        return;
    }

    const currentDrop = parseFloat(dropValue.textContent);
    const currentTilt = parseFloat(shoulderValue.textContent);

    if (!isNaN(currentDrop) && !isNaN(currentTilt)) {
        baselineDrop = currentDrop;
        baselineShoulderTilt = currentTilt;
        updateStatus('success', 'Good posture calibrated');
        logDiagnostics('Calibration succeeded', { baselineDrop, baselineShoulderTilt });

        const originalText = calibrateBtn.textContent;
        calibrateBtn.textContent = 'Calibrated ✓';
        setTimeout(() => {
            calibrateBtn.textContent = originalText;
        }, 1500);
    } else {
        logDiagnostics('Calibration failed', { currentDrop, currentTilt });
        updateStatus('warning', 'Wait for posture data before calibrating');
    }
}

startBtn.addEventListener('click', () => {
    logDiagnostics('Start button click event fired', null);
    startCamera();
});
stopBtn.addEventListener('click', stopCamera);
calibrateBtn.addEventListener('click', () => {
    calibrate();
    if (latestMetrics) {
        updateDashboard(latestMetrics);
    }
});

checklistInputs.forEach((input) => {
    input.addEventListener('change', () => {
        if (latestMetrics) {
            updateDashboard(latestMetrics);
        } else {
            const checklistIssues = getChecklistIssues();
            updateOverallScore([], checklistIssues);
            if (checklistIssues.length === 0) {
                updateStatus('success', 'Good posture');
            } else {
                updateStatus('warning', 'Head up — straighten your posture');
            }
        }
    });
});

logDiagnostics('Event listeners attached', null);

initPose().catch(console.error);

// Initial evaluation based on default checklist state (camera not active yet)
updateOverallScore([], getChecklistIssues());

