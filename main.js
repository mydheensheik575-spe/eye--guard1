import { FilesetResolver, FaceLandmarker, DrawingUtils } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm';

// --- CONFIG ---
const SCENE_CONFIG = {
    color: 0x00f3ff,
    bg: 0x050505,
    cameraSpeed: 0.0005
};

// --- STATE ---
const state = {
    attention: 100, // EAR mapped to 0-100
    eyeOpenness: 100,
    yawnCount: 0,
    isDrowsy: false,
    drowsyStartTime: 0,
    lastYawnParams: 0, // timestamp
    alarmActive: false,
    tagMode: false,
    tagTemplate: null,
    isCvReady: false
};

// --- OPENCV SETUP ---
window.onOpenCvReady = function () {
    state.isCvReady = true;
    console.log("OpenCV.js is ready");
    const statusEl = document.getElementById('tracking-status');
    if (statusEl) statusEl.innerText = "System Ready. Upload Tag.";
};

if (typeof cv !== 'undefined' && cv.Mat) {
    window.onOpenCvReady();
}

// --- TAG TRACKING SETUP ---
const tagUpload = document.getElementById('tag-upload');
const tagPreview = document.getElementById('tag-preview');
const tagPreviewCont = document.getElementById('tag-preview-container');
const tagModeToggle = document.getElementById('tag-mode-toggle');
const trackingStatus = document.getElementById('tracking-status');

if (tagUpload) {
    tagUpload.addEventListener('change', (e) => {
        if (!state.isCvReady) {
            alert("OpenCV is not ready yet. Please wait.");
            return;
        }
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = (ev) => {
                tagPreview.src = ev.target.result;
                tagPreviewCont.style.display = 'block';
                tagPreview.onload = () => {
                    try {
                        let src = cv.imread(tagPreview);
                        let dst = new cv.Mat();
                        cv.cvtColor(src, dst, cv.COLOR_RGBA2GRAY, 0);
                        state.tagTemplate = dst;
                        src.delete();
                        trackingStatus.innerText = "Tag Loaded. Ready to Track.";
                        console.log("Tag template created");
                    } catch (err) {
                        console.error("Error creating template:", err);
                        trackingStatus.innerText = "Error loading tag.";
                    }
                };
            };
            reader.readAsDataURL(file);
        }
    });
}

if (tagModeToggle) {
    tagModeToggle.addEventListener('change', (e) => {
        state.tagMode = e.target.checked;
        if (state.tagMode && !state.tagTemplate) {
            alert("Please upload a tag image first!");
            e.target.checked = false;
            state.tagMode = false;
        } else {
            trackingStatus.innerText = state.tagMode ? "Searching for Tag..." : "Standard Tracking Active";
        }
    });
}

// --- AUDIO SETUP ---
let audioCtx;
let oscillator;
let gainNode;

function initAudio() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
}

// --- LOGGING ---
function saveLogToServer(message) {
    fetch('/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: message })
    }).catch(err => console.error("Logging failed:", err));
}

function startAlarm() {
    if (state.alarmActive) return;
    initAudio();

    // Log
    saveLogToServer("ALARM TRIGGERED: Drowsiness Detected");

    // Create oscillator
    oscillator = audioCtx.createOscillator();
    gainNode = audioCtx.createGain();

    oscillator.type = 'square';
    oscillator.frequency.setValueAtTime(800, audioCtx.currentTime);
    oscillator.frequency.exponentialRampToValueAtTime(400, audioCtx.currentTime + 0.5);

    oscillator.onended = () => {
        if (state.alarmActive) startAlarm();
    };

    gainNode.gain.setValueAtTime(0.1, audioCtx.currentTime);

    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);

    oscillator.start();

    // Pulse effect
    const pulse = setInterval(() => {
        if (!state.alarmActive) {
            clearInterval(pulse);
            return;
        }
        if (oscillator) {
            oscillator.frequency.setValueAtTime(800, audioCtx.currentTime);
            oscillator.frequency.exponentialRampToValueAtTime(400, audioCtx.currentTime + 0.5);
        }
    }, 500);

    state.alarmActive = true;
}

function stopAlarm() {
    if (!state.alarmActive) return;
    saveLogToServer("ALARM STOPPED: Safe");

    if (oscillator) {
        // Stop logic
        try { oscillator.stop(); } catch (e) { }
        oscillator.disconnect();
        oscillator = null;
    }
    state.alarmActive = false;
}

// --- CAMERA SELECTOR ---
const camSelect = document.createElement('select');
camSelect.style.cssText = "position: absolute; bottom: 10px; right: 10px; z-index: 1000; background: #000; color: #00f3ff; border: 1px solid #00f3ff; padding: 5px; font-family: sans-serif;";
document.body.appendChild(camSelect);

async function initCameraSelector() {
    try {
        // Request visual permission once to ensure labels are visible
        // (Usually handled by initVision -> startWebcam first call, but we do this to be safe for enumeration)
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoDevices = devices.filter(device => device.kind === 'videoinput');

        camSelect.innerHTML = '';
        if (videoDevices.length === 0) {
            const opt = document.createElement('option');
            opt.text = "No Cameras Found";
            camSelect.appendChild(opt);
            return;
        }

        videoDevices.forEach((device, index) => {
            const option = document.createElement('option');
            option.value = device.deviceId;
            option.text = device.label || `Camera ${index + 1}`;
            camSelect.appendChild(option);
        });

        camSelect.onchange = () => {
            // Stop existing tracks
            if (video.srcObject) {
                video.srcObject.getTracks().forEach(t => t.stop());
            }
            startWebcam(camSelect.value);
        };
    } catch (e) {
        console.warn("Camera enumeration failed", e);
    }
}


// --- DOM ELEMENTS ---
const video = document.getElementById('webcam');
const canvasElement = document.getElementById('output_canvas');
const canvasCtx = canvasElement.getContext('2d');
const camStatus = document.getElementById('cam-status');
const loader = document.getElementById('loader');

// --- THREE.JS SETUP ---
const THREE = window.THREE;
const container = document.getElementById('canvas-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(SCENE_CONFIG.bg);
scene.fog = new THREE.FogExp2(SCENE_CONFIG.bg, 0.02);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 0, 15);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(window.devicePixelRatio);
container.appendChild(renderer.domElement);

// Controls
let controls;
if (window.THREE.OrbitControls) {
    controls = new window.THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enableZoom = false;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.5;
}

// --- OBJECTS ---
const geometry = new THREE.IcosahedronGeometry(2, 2);
const material = new THREE.MeshBasicMaterial({ color: SCENE_CONFIG.color, wireframe: true, transparent: true, opacity: 0.3 });
const core = new THREE.Mesh(geometry, material);
scene.add(core);

const innerGeo = new THREE.IcosahedronGeometry(1, 0);
const innerMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.1 });
const innerCore = new THREE.Mesh(innerGeo, innerMat);
scene.add(innerCore);

const ringGeo = new THREE.TorusGeometry(5, 0.02, 16, 100);
const ringMat = new THREE.MeshBasicMaterial({ color: 0x00f3ff, transparent: true, opacity: 0.5 });
const ring1 = new THREE.Mesh(ringGeo, ringMat);
const ring2 = new THREE.Mesh(ringGeo, ringMat);
const ring3 = new THREE.Mesh(ringGeo, ringMat);
ring1.rotation.x = Math.PI / 2;
ring2.rotation.y = Math.PI / 2;
scene.add(ring1); scene.add(ring2); scene.add(ring3);

const particlesGeometry = new THREE.BufferGeometry();
const particlesCount = 2000;
const posArray = new Float32Array(particlesCount * 3);
for (let i = 0; i < particlesCount * 3; i++) posArray[i] = (Math.random() - 0.5) * 15;
particlesGeometry.setAttribute('position', new THREE.BufferAttribute(posArray, 3));
const particlesMaterial = new THREE.PointsMaterial({ size: 0.03, color: SCENE_CONFIG.color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending });
const particlesMesh = new THREE.Points(particlesGeometry, particlesMaterial);
scene.add(particlesMesh);

const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
scene.add(ambientLight);
const pointLight = new THREE.PointLight(SCENE_CONFIG.color, 2, 50);
pointLight.position.set(5, 5, 5);
scene.add(pointLight);


// --- MEDIAPIPE & WEBCAM ---
let faceLandmarker;
let lastVideoTime = -1;
let results = undefined;
const drawingUtils = new DrawingUtils(canvasCtx);

async function initVision() {
    try {
        const filesetResolver = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );

        try {
            faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
                baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task", delegate: "GPU" },
                outputFaceBlendshapes: true, runningMode: "VIDEO", numFaces: 5 // Track multiple to find the right one
            });
            console.log("FaceLandmarker initialized with GPU");
        } catch (gpuError) {
            console.warn("GPU init failed, falling back to CPU", gpuError);
            faceLandmarker = await FaceLandmarker.createFromOptions(filesetResolver, {
                baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task", delegate: "CPU" },
                outputFaceBlendshapes: true, runningMode: "VIDEO", numFaces: 5 // Track multiple to find the right one
            });
            console.log("FaceLandmarker initialized with CPU");
        }

        startWebcam(); // Start default
        // Then populate selector
        setTimeout(initCameraSelector, 2000);

    } catch (error) {
        console.error("AI Init Error:", error);
        document.getElementById('error-log').innerText = "Failed to load AI Model: " + error.message;
        camStatus.innerText = "AI ERROR";
        camStatus.style.background = "red";
    }
}

function startWebcam(deviceId = null) {
    const constraints = {
        video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
            facingMode: "user"
        }
    };
    if (deviceId) {
        constraints.video.deviceId = { exact: deviceId };
    }

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        navigator.mediaDevices.getUserMedia(constraints).then((stream) => {
            video.srcObject = stream;
            video.addEventListener("loadeddata", () => {
                video.play();
                predictWebcam();
            });
            camStatus.innerText = "ONLINE";
            camStatus.style.background = "#00f3ff";

            gsap.to(loader, { opacity: 0, duration: 1, onComplete: () => loader.remove() });
            gsap.from(camera.position, { z: 50, duration: 2, ease: "power2.out" });

        }).catch(err => {
            console.error(err);
            camStatus.innerText = "ERROR";
            camStatus.style.background = "red";
            alert("Camera Error: " + err.message);
        });
    }
}

// Landmarks
const LEFT_EYE = [33, 160, 158, 133, 153, 144];
const RIGHT_EYE = [362, 385, 387, 263, 373, 380];

function getDistance(p1, p2) {
    return Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2) + Math.pow(p1.z - p2.z, 2));
}

function calculateEAR(landmarks, indices) {
    const p1 = landmarks[indices[0]];
    const p2 = landmarks[indices[1]];
    const p3 = landmarks[indices[2]];
    const p4 = landmarks[indices[3]];
    const p5 = landmarks[indices[4]];
    const p6 = landmarks[indices[5]];
    const v1 = getDistance(p2, p6);
    const v2 = getDistance(p3, p5);
    const h = getDistance(p1, p4);
    return (v1 + v2) / (2.0 * h);
}

function calculateMAR(landmarks) {
    const upper = landmarks[13];
    const lower = landmarks[14];
    const left = landmarks[78];
    const right = landmarks[308];
    return getDistance(upper, lower) / getDistance(left, right);
}

async function predictWebcam() {
    canvasElement.width = video.videoWidth;
    canvasElement.height = video.videoHeight;
    let startTimeMs = performance.now();

    if (lastVideoTime !== video.currentTime) {
        lastVideoTime = video.currentTime;
        results = faceLandmarker.detectForVideo(video, startTimeMs);
    }

    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);

    if (results.faceLandmarks && results.faceLandmarks.length > 0) {
        let targetFaceIndex = 0;

        // --- TAG TRACKING LOGIC ---
        if (state.tagMode && state.tagTemplate && state.isCvReady) {
            try {
                // 1. Create Mat from Canvas (Current Frame)
                // Note: We use canvasElement because it has the drawn video frame? 
                // Wait, canvasElement is cleared at line 318. We should probably draw the video to it first if we want to read it, 
                // OR read from video element if possible (cv.imread(video) works in some versions, but canvas is safer).
                // Actually the canvas is cleared right before this block. 
                // We need to draw the video to it to read it.
                canvasCtx.drawImage(video, 0, 0, canvasElement.width, canvasElement.height);

                let src = cv.imread(canvasElement);
                let dst = new cv.Mat();
                cv.cvtColor(src, dst, cv.COLOR_RGBA2GRAY, 0);

                let result = new cv.Mat();
                let mask = new cv.Mat();

                // 2. Match Template
                cv.matchTemplate(dst, state.tagTemplate, result, cv.TM_CCOEFF_NORMED, mask);
                let minMax = cv.minMaxLoc(result);
                let maxPoint = minMax.maxLoc;

                // 3. Get Tag Center
                let tagCenterX = maxPoint.x + state.tagTemplate.cols / 2;
                let tagCenterY = maxPoint.y + state.tagTemplate.rows / 2;

                // Draw bounding box around tag for debug/feedback
                let color = new cv.Scalar(0, 243, 255, 255);
                let point1 = new cv.Point(maxPoint.x, maxPoint.y);
                let point2 = new cv.Point(maxPoint.x + state.tagTemplate.cols, maxPoint.y + state.tagTemplate.rows);

                // We want to draw this on the display canvas (canvasCtx). 
                // Since we are clearing canvas later (wait, we cleared it at line 318). 
                // We just drew the video on it at the start of this block. 
                // So we can draw the rect on top.
                canvasCtx.strokeStyle = "#00f3ff";
                canvasCtx.lineWidth = 2;
                canvasCtx.strokeRect(maxPoint.x, maxPoint.y, state.tagTemplate.cols, state.tagTemplate.rows);

                // 4. Find Closest Face
                let minDist = Infinity;
                let closestIndex = -1;

                results.faceLandmarks.forEach((landmarks, index) => {
                    // Nose tip is index 1
                    const nose = landmarks[1];
                    const noseX = nose.x * canvasElement.width;
                    const noseY = nose.y * canvasElement.height;

                    const dist = Math.sqrt(Math.pow(noseX - tagCenterX, 2) + Math.pow(noseY - tagCenterY, 2));
                    if (dist < minDist) {
                        minDist = dist;
                        closestIndex = index;
                    }
                });

                if (closestIndex !== -1) {
                    targetFaceIndex = closestIndex;
                    const statusEl = document.getElementById('tracking-status');
                    if (statusEl) statusEl.innerText = `Tracking Face #${targetFaceIndex + 1} (Dist: ${Math.round(minDist)})`;
                }

                // Cleanup
                src.delete(); dst.delete(); result.delete(); mask.delete();

                // Clear canvas again to draw only landmarks/results clean? 
                // If we want to show the video background, we should leave it. 
                // But the original code cleared it and relied on video element being behind it?
                // Original code:
                // video element has z-index? No, video is in container.
                // canvas is absolute top 0.
                // If we draw video to canvas, we are covering the potentially transparent canvas.
                // The original code has:
                // video (bg)
                // canvas (fg, transparent)
                // If I drawimage video to canvas, I duplicate the video.
                // So I should clear the canvas after finding the tag, BUT I want to keep the tag rectangle.
                // So: Clear canvas, Draw Rect.
                canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height); // Clear the video frame we drew for processing
                canvasCtx.strokeStyle = "#00f3ff";
                canvasCtx.lineWidth = 2;
                canvasCtx.strokeRect(maxPoint.x, maxPoint.y, state.tagTemplate.cols, state.tagTemplate.rows);

            } catch (err) {
                console.error("OpenCV Processing Error:", err);
            }
        }

        const landmarks = results.faceLandmarks[targetFaceIndex];

        // Draw
        drawingUtils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_TESSELATION, { color: "#C0C0C070", lineWidth: 1 });
        drawingUtils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, { color: "#00f3ff" });
        drawingUtils.drawConnectors(landmarks, FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, { color: "#00f3ff" });

        // Logic
        const leftEAR = calculateEAR(landmarks, LEFT_EYE);
        const rightEAR = calculateEAR(landmarks, RIGHT_EYE);
        const avgEAR = (leftEAR + rightEAR) / 2.0;
        const mar = calculateMAR(landmarks);

        // State update
        let openness = (avgEAR - 0.2) / (0.35 - 0.2) * 100;
        openness = Math.max(0, Math.min(100, openness));
        state.eyeOpenness += (openness - state.eyeOpenness) * 0.2;
        state.attention = state.eyeOpenness;

        if (mar > 0.5) {
            if (Date.now() - state.lastYawnParams > 3000) {
                state.yawnCount++;
                state.lastYawnParams = Date.now();
                const yawnEl = document.getElementById('yawn-val');
                if (yawnEl) yawnEl.innerText = state.yawnCount;
                logMessage("Yawn Detected!");
                saveLogToServer("Yawn Detected");
            }
        }
    } else {
        state.attention = 0;
        state.eyeOpenness = 0;
    }

    updateDashboard();

    if (!video.paused) window.requestAnimationFrame(predictWebcam);
}


// --- 3D ANIMATION LOOP ---
const clock = new THREE.Clock();

function animate() {
    requestAnimationFrame(animate);
    const elapsedTime = clock.getElapsedTime();

    core.rotation.y = elapsedTime * 0.1;
    core.rotation.z = elapsedTime * 0.05;
    innerCore.rotation.x = -elapsedTime * 0.2;
    const scale = 1 + Math.sin(elapsedTime * 2) * 0.05;
    core.scale.set(scale, scale, scale);

    ring1.rotation.z = elapsedTime * 0.2;
    ring2.rotation.y = elapsedTime * 0.1;
    ring3.rotation.x = elapsedTime * 0.15;

    // Visual Warnings
    if (state.attention < 30) {
        ringMat.color.setHex(0xff003c);
        particlesMaterial.color.setHex(0xff003c);
        ringMat.opacity = 0.5 + Math.sin(elapsedTime * 10) * 0.5;
    } else {
        ringMat.color.setHex(0x00f3ff);
        particlesMaterial.color.setHex(0x00f3ff);
        ringMat.opacity = 0.5;
    }

    particlesMesh.rotation.y = -elapsedTime * 0.05;
    if (controls) controls.update();
    renderer.render(scene, camera);
}


// --- DASHBOARD UI UPDATES ---
function updateDashboard() {
    const attEl = document.getElementById('attention-val');
    const eyeEl = document.getElementById('eye-val');
    const alertBox = document.getElementById('alert-box');

    if (attEl) attEl.innerText = Math.round(state.attention) + '%';
    if (document.getElementById('attention-bar')) document.getElementById('attention-bar').style.width = state.attention + '%';
    if (eyeEl) eyeEl.innerText = Math.round(state.eyeOpenness) + '%';
    if (document.getElementById('eye-bar')) document.getElementById('eye-bar').style.width = state.eyeOpenness + '%';

    // ALARM LOGIC (Delayed)
    const ALARM_DELAY = 3000;

    if (state.attention < 30) {
        state.isDrowsy = true;
        scene.fog.color.setHex(0x1a0000);
        if (alertBox) {
            alertBox.style.display = 'block';
            alertBox.innerText = "WARNING: DROWSINESS DETECTED";
        }

        if (!state.drowsyStartTime) {
            state.drowsyStartTime = Date.now();
        } else if (Date.now() - state.drowsyStartTime > ALARM_DELAY) {
            startAlarm();
        }

    } else {
        state.drowsyStartTime = 0;
        state.isDrowsy = false;
        if (alertBox) alertBox.style.display = 'none';
        scene.fog.color.setHex(SCENE_CONFIG.bg);
        stopAlarm();
    }
}

function logMessage(msg) {
    const list = document.getElementById('console-logs');
    if (!list) return;
    const li = document.createElement('li');
    const time = new Date().toLocaleTimeString();
    li.innerText = `[${time}] ${msg}`;
    list.prepend(li);
    if (list.children.length > 5) list.lastChild.remove();
}

// --- INIT ---
initVision();
animate();

window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});

document.querySelectorAll('.feature-item').forEach(item => {
    item.addEventListener('click', (e) => {
        document.querySelectorAll('.feature-item').forEach(i => i.classList.remove('active'));
        item.classList.add('active');
        const feature = item.dataset.feature;
        if (feature === 'cnn') {
            gsap.to(camera.position, { z: 8, duration: 1.5 });
        } else if (feature === 'edge') {
            gsap.to(camera.position, { z: 15, duration: 1.5 });
        } else if (feature === 'cloud') {
            gsap.to(camera.position, { z: 20, y: 5, duration: 1.5 });
        }
    });
});
