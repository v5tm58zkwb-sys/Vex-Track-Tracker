
import {
  initializeApp
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";

import {
  getAuth,
  signInAnonymously
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";

import {
  getDatabase,
  ref,
  get,
  set,
  update,
  onValue
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-database.js";

/* ========================================
   FIREBASE CONFIGURATION
======================================== */

const firebaseConfig = {
  apiKey: "AIzaSyAQi2T8OaCgMepHginL3QMfhBJaSQFf5lc",
  authDomain: "vex-tracker-cd912.firebaseapp.com",
  databaseURL: "https://vex-tracker-cd912-default-rtdb.firebaseio.com",
  projectId: "vex-tracker-cd912",
  storageBucket: "vex-tracker-cd912.firebasestorage.app",
  messagingSenderId: "630495882859",
  appId: "1:630495882859:web:4b289b20ef394877ea8b2e",
  measurementId: "G-CHDB89VHKK"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const database = getDatabase(app);

/* ========================================
   TRACK AND CAMERA SETTINGS
======================================== */

const STOP_CODES = [
  "STOP1",
  "STOP2",
  "STOP3",
  "STOP4"
];

const STOP_POSITIONS = {
  STOP1: { x: 75, y: 55 },
  STOP2: { x: 75, y: 245 },
  STOP3: { x: 265, y: 245 },
  STOP4: { x: 265, y: 55 }
};

const SEGMENT_MS = 5000;

/* Alternating camera timing */

const QR_ACTIVE_MS = 4500;
const CARGO_ACTIVE_MS = 1500;

/* Cargo detection settings */

const CARGO_CHECK_MS = 350;
const CARGO_STABLE_SAMPLES = 3;

const CARGO_ROI = {
  x: 0.20,
  y: 0.38,
  width: 0.60,
  height: 0.55
};

/* ========================================
   APPLICATION VARIABLES
======================================== */

const $ = id => document.getElementById(id);

const qrVideo = $("qrVideo");
const cargoVideo = $("cargoVideo");

let roomId = null;
let roomData = {};
let isViewer = false;

let firebaseReady = false;
let databaseConnected = false;

let qrStream = null;
let cargoStream = null;

let running = false;
let cameraMode = "stopped";

let cameraGeneration = 0;
let cameraBusy = false;
let switchTimer = null;

let scanFrame = null;
let lastScanTime = 0;
let lastCargoTime = 0;

let lastAcceptedQr = null;
let lastQrSeenAt = 0;
let captureBusy = false;
let departureBusy = false;
let cargoWriteBusy = false;

let pendingCargo = null;
let pendingCargoCount = 0;

let calibration = loadCalibration();

const qrCanvas = document.createElement("canvas");

const qrContext = qrCanvas.getContext("2d", {
  willReadFrequently: true
});

const cargoCanvas = document.createElement("canvas");

cargoCanvas.width = 100;
cargoCanvas.height = 80;

const cargoContext = cargoCanvas.getContext("2d", {
  willReadFrequently: true
});

/* ========================================
   HELPER FUNCTIONS
======================================== */

function text(id, value) {
  const element = $(id);

  if (element) {
    element.textContent = value;
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function path(suffix = "") {
  return "rooms/" + roomId +
    (suffix ? "/" + suffix : "");
}

function connected() {
  return firebaseReady && databaseConnected;
}

function expectedStop() {
  return roomData.status?.nextExpected || "STOP1";
}

function formatTime(timestamp) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString()
    : "Not recorded";
}

function defaultStatus() {
  return {
    lastStop: "None",
    nextExpected: "STOP1",
    lapCount: 0,
    cargoStatus: "UNKNOWN",
    updatedAt: Date.now(),
    segmentStartedAt: null
  };
}

/* ========================================
   VIEWER LINK
======================================== */

function prepareRoom() {

  const viewerRoom =
    new URLSearchParams(location.search).get("view");

  if (viewerRoom) {

    if (!/^[a-zA-Z0-9_-]+$/.test(viewerRoom)) {
      throw new Error("Invalid viewer link.");
    }

    isViewer = true;
    roomId = viewerRoom;

    $("ownerControls").classList.add("hidden");
    $("viewerMessage").classList.remove("hidden");

    text("pageHeading", "VEX Tracker — Live Viewer");

  } else {

    roomId = localStorage.getItem("vexTrackerRoom");

    if (!roomId) {

      roomId = crypto.randomUUID
        ? crypto.randomUUID().replaceAll("-", "")
        : Date.now().toString(36) +
          Math.random().toString(36).slice(2);

      localStorage.setItem("vexTrackerRoom", roomId);
    }

    const url = new URL(location.href);

    url.search = "";
    url.hash = "";

    url.searchParams.set("view", roomId);

    $("shareLink").value = url.toString();
  }
}

$("copyLinkButton").addEventListener("click", async () => {

  const link = $("shareLink");

  try {

    await navigator.clipboard.writeText(link.value);

    text("copyStatus", "Viewer link copied.");

  } catch {

    link.select();

    const copied = document.execCommand("copy");

    text(
      "copyStatus",
      copied
        ? "Viewer link copied."
        : "Copy the selected link manually."
    );
  }
});

/* ========================================
   FIREBASE CONNECTION
======================================== */

async function connectFirebase() {

  text("connection", "Signing in to Firebase...");

  try {

    await signInAnonymously(auth);

  } catch (error) {

    text("connection", "Authentication failed");
    text("cameraMessage", error.code || error.message);
    text("status", error.message);

    throw error;
  }

  text("connection", "Connecting to database...");

  const roomRef = ref(database, path());

  const snapshot = await get(roomRef);

  if (!snapshot.exists() && !isViewer) {

    await set(roomRef, {
      status: defaultStatus()
    });
  }

  roomData = (await get(roomRef)).val() || {};

  firebaseReady = true;

  onValue(
    roomRef,

    snapshot => {

      roomData = snapshot.val() || {};

      renderRoom();

    },

    error => {

      firebaseReady = false;

      text("connection", "Database error");
      text("status", error.message);
    }
  );

  onValue(
    ref(database, ".info/connected"),

    snapshot => {

      databaseConnected = snapshot.val() === true;

      text(
        "connection",
        databaseConnected
          ? "Connected to Firebase"
          : "Disconnected — reconnecting..."
      );
    }
  );

  renderRoom();

  text(
    "cameraMessage",
    isViewer
      ? "Live viewer connected."
      : "Firebase ready. Start both cameras."
  );
}

/* ========================================
   LIVE DISPLAY
======================================== */

function renderRoom() {

  const status = roomData.status || {};

  const last = status.lastStop || "None";

  const completed = Math.max(
    0,
    STOP_CODES.indexOf(last) + 1
  );

  text("lapCount", String(status.lapCount || 0));

  text("cargoStatus", status.cargoStatus || "UNKNOWN");

  $("cargoStatus").classList.toggle(
    "loaded",
    status.cargoStatus === "LOADED"
  );

  $("cargoStatus").classList.toggle(
    "unloaded",
    status.cargoStatus === "UNLOADED"
  );

  text("lastStop", last.replace("STOP", "STOP "));

  text(
    "nextStop",
    expectedStop().replace("STOP", "STOP ")
  );

  text(
    "progressText",
    `${completed} of 4 stops completed this lap`
  );

  $("progressBar").style.width =
    `${completed * 25}%`;

  text(
    "lastUpdated",
    "Last update: " + formatTime(status.updatedAt)
  );

  text(
    "status",

    !roomData.status
      ? "Waiting for driver"
      : last === "None"
        ? "Waiting for STOP 1"
        : last === "STOP4"
          ? "Lap completed"
          : "Tracking in progress"
  );

  STOP_CODES.forEach((code, index) => {

    $("marker-" + code)?.classList.toggle(
      "visited",
      index < completed
    );
  });

  renderGallery();
}

/* ========================================
   TRACK ANIMATION
======================================== */

function animateTrack() {

  const status = roomData.status || {};

  const last = status.lastStop || "None";

  const next = expectedStop();

  let x = STOP_POSITIONS.STOP1.x;
  let y = STOP_POSITIONS.STOP1.y;

  let description = "Waiting for STOP 1";

  if (STOP_POSITIONS[last]) {

    const from = STOP_POSITIONS[last];

    const to =
      STOP_POSITIONS[next] || STOP_POSITIONS.STOP1;

    x = from.x;
    y = from.y;

    description =
      "At " + last.replace("STOP", "STOP ");

    if (status.segmentStartedAt) {

      const elapsed = Math.max(
        0,
        Date.now() - status.segmentStartedAt
      );

      const fraction = Math.min(
        0.92,
        elapsed / SEGMENT_MS
      );

      x = from.x + (to.x - from.x) * fraction;

      y = from.y + (to.y - from.y) * fraction;

      description =
        `Estimated between ${last} and ${next}`;
    }
  }

  $("trackCar").setAttribute(
    "transform",
    `translate(${x} ${y})`
  );

  text("trackPosition", "Car position: " + description);

  requestAnimationFrame(animateTrack);
}

/* ========================================
   PHOTO GALLERY
======================================== */

function renderGallery() {

  const gallery = $("gallery");

  gallery.innerHTML = "";

  STOP_CODES.forEach(code => {

    const stop = roomData.stops?.[code];

    const card = document.createElement("div");

    card.className = "photoCard";

    const heading = document.createElement("h3");

    heading.textContent = code.replace("STOP", "STOP ");

    card.appendChild(heading);

    if (stop?.photo) {

      const image = document.createElement("img");

      image.src = stop.photo;
      image.alt = "Checkpoint photo at " + code;

      card.appendChild(image);

      const time = document.createElement("p");

      time.className = "muted";

      time.textContent =
        "Captured: " + formatTime(stop.timestamp);

      card.appendChild(time);

    } else {

      const message = document.createElement("p");

      message.className = "muted";

      message.textContent = "Waiting for QR code...";

      card.appendChild(message);
    }

    gallery.appendChild(card);
  });
}

/* ========================================
   CAMERA SELECTION
======================================== */

async function refreshCameraList() {

  const devices =
    await navigator.mediaDevices.enumerateDevices();

  const cameras = devices.filter(
    device => device.kind === "videoinput"
  );

  const qrSelect = $("qrCameraSelect");
  const cargoSelect = $("cargoCameraSelect");

  const oldQr = qrSelect.value;
  const oldCargo = cargoSelect.value;

  qrSelect.innerHTML = "";
  cargoSelect.innerHTML = "";

  qrSelect.add(
    new Option("Automatic — Back Camera", "")
  );

  cargoSelect.add(
    new Option("Automatic — Front Camera", "")
  );

  cameras.forEach((camera, index) => {

    const label =
      camera.label || `Camera ${index + 1}`;

    qrSelect.add(
      new Option(label, camera.deviceId)
    );

    cargoSelect.add(
      new Option(label, camera.deviceId)
    );
  });

  if (cameras.some(c => c.deviceId === oldQr)) {
    qrSelect.value = oldQr;
  }

  if (cameras.some(c => c.deviceId === oldCargo)) {
    cargoSelect.value = oldCargo;
  }
}

/* ========================================
   OPEN SPECIFIC CAMERA
======================================== */

async function openCamera(role, generation) {

  const isQr = role === "qr";

  const video = isQr ? qrVideo : cargoVideo;

  const selectedId = isQr
    ? $("qrCameraSelect").value
    : $("cargoCameraSelect").value;

  const facing = isQr
    ? "environment"
    : "user";

  const constraints = {
    width: { ideal: 1280 },
    height: { ideal: 720 }
  };

  if (selectedId) {

    constraints.deviceId = {
      exact: selectedId
    };

  } else {

    constraints.facingMode = {
      exact: facing
    };
  }

  const stream =
    await navigator.mediaDevices.getUserMedia({
      video: constraints,
      audio: false
    });

  if (generation !== cameraGeneration || !running) {

    stream.getTracks().forEach(track => track.stop());

    throw new Error("Camera request cancelled.");
  }

  try {

    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;

    await video.play();

    if (generation !== cameraGeneration || !running) {
      throw new Error("Camera request cancelled.");
    }

    const track = stream.getVideoTracks()[0];

    const settings = track.getSettings();

    if (
      !selectedId &&
      settings.facingMode &&
      settings.facingMode !== facing
    ) {

      throw new Error(
        "Wrong camera opened. Select a camera manually."
      );
    }

    text(
      isQr ? "qrCameraState" : "cargoCameraState",
      "Active: " + (track.label || facing)
    );

    return stream;

  } catch (error) {

    stream.getTracks().forEach(track => track.stop());

    if (video.srcObject === stream) {
      video.srcObject = null;
    }

    throw error;
  }
}

/* ========================================
   STOP CAMERA STREAMS
======================================== */

function closeQrCamera() {

  qrStream?.getTracks().forEach(
    track => track.stop()
  );

  qrStream = null;

  qrVideo.srcObject = null;

  text("qrCameraState", "Camera inactive");
}

function closeCargoCamera() {

  cargoStream?.getTracks().forEach(
    track => track.stop()
  );

  cargoStream = null;

  cargoVideo.srcObject = null;

  text("cargoCameraState", "Camera inactive");

  updateCalibrationButtons();
}

function stopCameras() {

  cameraGeneration++;

  running = false;

  cameraMode = "stopped";

  clearTimeout(switchTimer);

  switchTimer = null;

  if (scanFrame) {
    cancelAnimationFrame(scanFrame);
  }

  scanFrame = null;

  closeQrCamera();
  closeCargoCamera();

  text("cameraState", "Cameras stopped.");

  updateCalibrationButtons();
}

function streamActive(stream, video) {

  if (!stream || !video) return false;

  const track = stream.getVideoTracks()[0];

  return Boolean(
    track &&
    track.readyState === "live" &&
    !track.muted &&
    video.readyState >= 2 &&
    video.videoWidth > 0
  );
}

/* ========================================
   START BOTH CAMERAS
======================================== */

async function startBothCameras() {

  if (isViewer || cameraBusy) return;

  if (!connected()) {

    text(
      "cameraMessage",
      "Connect to Firebase first."
    );

    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {

    text(
      "cameraMessage",
      "Camera access requires HTTPS."
    );

    return;
  }

  if (typeof window.jsQR !== "function") {

    text(
      "cameraMessage",
      "QR scanner library did not load."
    );

    return;
  }

  stopCameras();

  running = true;

  cameraBusy = true;

  const generation = cameraGeneration;

  text("cameraState", "Starting both cameras...");

  try {

    /* Rear camera for QR codes */

    qrStream = await openCamera("qr", generation);

    await refreshCameraList();

    /* Front camera for cargo */

    cargoStream = await openCamera(
      "cargo",
      generation
    );

    await delay(1200);

    if (generation !== cameraGeneration) return;

    const qrTrack = qrStream.getVideoTracks()[0];

    const cargoTrack =
      cargoStream.getVideoTracks()[0];

    const qrId = qrTrack.getSettings().deviceId;

    const cargoId =
      cargoTrack.getSettings().deviceId;

    const sameCamera =
      qrId && cargoId && qrId === cargoId;

    if (
      sameCamera ||
      !streamActive(qrStream, qrVideo) ||
      !streamActive(cargoStream, cargoVideo)
    ) {

      throw new Error(
        "Simultaneous camera capture is unavailable."
      );
    }

    cameraMode = "dual";

    text(
      "cameraState",
      "Dual-camera mode active"
    );

    text(
      "cameraMessage",
      "Back camera: QR scanning. Front camera: cargo."
    );

    updateCalibrationButtons();

    startProcessingLoop();

  } catch (error) {

    if (generation !== cameraGeneration) return;

    console.warn("Dual-camera error:", error);

    cameraBusy = false;

    text(
      "cameraMessage",
      "Dual-camera mode unavailable. Trying alternating mode."
    );

    await startAlternatingMode();

  } finally {

    cameraBusy = false;
  }
}

/* ========================================
   ALTERNATING CAMERA MODE
======================================== */

async function startAlternatingMode() {

  if (isViewer || cameraBusy || !connected()) return;

  stopCameras();

  running = true;

  cameraMode = "alternating";

  const generation = cameraGeneration;

  text(
    "cameraState",
    "Alternating camera mode"
  );

  text(
    "cameraMessage",
    "QR scanning is prioritized. Cargo is checked periodically."
  );

  startProcessingLoop();

  await activateAlternatingCamera(
    "qr",
    generation
  );
}

async function activateAlternatingCamera(
  role,
  generation
) {

  if (
    !running ||
    generation !== cameraGeneration ||
    cameraMode !== "alternating"
  ) return;

  cameraBusy = true;

  clearTimeout(switchTimer);

  try {

    closeQrCamera();
    closeCargoCamera();

    await delay(250);

    if (generation !== cameraGeneration) return;

    if (role === "qr") {

      qrStream = await openCamera(
        "qr",
        generation
      );

      await refreshCameraList();

      /* Allow time to scan QR codes */

      switchTimer = setTimeout(() => {

        switchWhenSafe(generation);

      }, QR_ACTIVE_MS);

    } else {

      cargoStream = await openCamera(
        "cargo",
        generation
      );

      updateCalibrationButtons();

      switchTimer = setTimeout(() => {

        activateAlternatingCamera(
          "qr",
          generation
        );

      }, CARGO_ACTIVE_MS);
    }

  } catch (error) {

    if (generation !== cameraGeneration) return;

    stopCameras();

    text("cameraState", "Camera error");

    text(
      "cameraMessage",
      error.message +
      " — Try selecting cameras manually."
    );

  } finally {

    cameraBusy = false;
  }
}

function switchWhenSafe(generation) {

  if (
    generation !== cameraGeneration ||
    !running
  ) return;

  const qrRecentlySeen =
    Date.now() - lastQrSeenAt < 1000;

  if (captureBusy || qrRecentlySeen) {

    switchTimer = setTimeout(
      () => switchWhenSafe(generation),
      500
    );

    return;
  }

  activateAlternatingCamera(
    "cargo",
    generation
  );
}

/* ========================================
   QR PHOTO CAPTURE
======================================== */

function captureQrPhoto() {

  if (!streamActive(qrStream, qrVideo)) {

    throw new Error("QR camera is not active.");
  }

  const canvas = document.createElement("canvas");

  const scale = Math.min(
    1,
    800 / qrVideo.videoWidth
  );

  canvas.width = Math.round(
    qrVideo.videoWidth * scale
  );

  canvas.height = Math.round(
    qrVideo.videoHeight * scale
  );

  canvas.getContext("2d").drawImage(
    qrVideo,
    0,
    0,
    canvas.width,
    canvas.height
  );

  return canvas.toDataURL(
    "image/jpeg",
    0.55
  );
}

/* ========================================
   RECORD QR CHECKPOINT
======================================== */

async function saveStop(code) {

  if (
    isViewer ||
    !connected() ||
    captureBusy ||
    code !== expectedStop()
  ) return;

  captureBusy = true;

  try {

    const photo = captureQrPhoto();

    const timestamp = Date.now();

    const index = STOP_CODES.indexOf(code);

    const next =
      STOP_CODES[(index + 1) % STOP_CODES.length];

    let laps = Number(
      roomData.status?.lapCount || 0
    );

    if (code === "STOP4") {
      laps++;
    }

    const changes = {};

    changes["stops/" + code] = {
      code,
      photo,
      timestamp
    };

    changes["status/lastStop"] = code;

    changes["status/nextExpected"] = next;

    changes["status/lapCount"] = laps;

    changes["status/updatedAt"] = timestamp;

    changes["status/segmentStartedAt"] = null;

    lastAcceptedQr = code;

    lastQrSeenAt = timestamp;

    await update(
      ref(database, path()),
      changes
    );

    text(
      "cameraMessage",

      code === "STOP4"
        ? `Lap ${laps} completed!`
        : `${code} recorded. Next: ${next}`
    );

  } catch (error) {

    lastAcceptedQr = null;

    text(
      "cameraMessage",
      "Checkpoint error: " + error.message
    );

  } finally {

    captureBusy = false;
  }
}

/* ========================================
   DEPARTURE DETECTION
======================================== */

async function markDeparture() {

  if (
    !connected() ||
    departureBusy ||
    captureBusy
  ) return;

  const status = roomData.status || {};

  if (
    !status.lastStop ||
    status.lastStop === "None" ||
    status.segmentStartedAt
  ) return;

  departureBusy = true;

  try {

    await update(
      ref(database, path("status")),
      {
        segmentStartedAt: Date.now(),
        updatedAt: Date.now()
      }
    );

  } catch (error) {

    console.error("Departure error:", error);

  } finally {

    departureBusy = false;
  }
}

/* ========================================
   REAR CAMERA QR SCANNING
======================================== */

function scanQr() {

  if (!streamActive(qrStream, qrVideo)) return;

  const scale = Math.min(
    1,
    960 / qrVideo.videoWidth
  );

  qrCanvas.width = Math.round(
    qrVideo.videoWidth * scale
  );

  qrCanvas.height = Math.round(
    qrVideo.videoHeight * scale
  );

  qrContext.drawImage(
    qrVideo,
    0,
    0,
    qrCanvas.width,
    qrCanvas.height
  );

  const pixels = qrContext.getImageData(
    0,
    0,
    qrCanvas.width,
    qrCanvas.height
  );

  const result = window.jsQR(
    pixels.data,
    pixels.width,
    pixels.height,
    {
      inversionAttempts: "attemptBoth"
    }
  );

  let validQr = false;

  if (result?.data) {

    const code =
      result.data.trim().toUpperCase();

    if (STOP_CODES.includes(code)) {

      validQr = true;

      lastQrSeenAt = Date.now();

      if (
        code !== lastAcceptedQr &&
        code === expectedStop()
      ) {

        saveStop(code);
      }
    }
  }

  if (
    !validQr &&
    lastAcceptedQr &&
    !captureBusy &&
    Date.now() - lastQrSeenAt > 900
  ) {

    lastAcceptedQr = null;

    markDeparture();
  }
}

/* ========================================
   FRONT CAMERA CARGO DETECTION
======================================== */

function measureCargo() {

  if (!streamActive(cargoStream, cargoVideo)) {

    return null;
  }

  const sx = Math.floor(
    cargoVideo.videoWidth * CARGO_ROI.x
  );

  const sy = Math.floor(
    cargoVideo.videoHeight * CARGO_ROI.y
  );

  const sw = Math.max(
    1,
    Math.floor(
      cargoVideo.videoWidth * CARGO_ROI.width
    )
  );

  const sh = Math.max(
    1,
    Math.floor(
      cargoVideo.videoHeight * CARGO_ROI.height
    )
  );

  cargoContext.drawImage(
    cargoVideo,
    sx,
    sy,
    sw,
    sh,
    0,
    0,
    cargoCanvas.width,
    cargoCanvas.height
  );

  const pixels = cargoContext.getImageData(
    0,
    0,
    cargoCanvas.width,
    cargoCanvas.height
  ).data;

  let white = 0;
  let brightness = 0;
  let count = 0;

  for (let i = 0; i < pixels.length; i += 4) {

    const r = pixels[i];

    const g = pixels[i + 1];

    const b = pixels[i + 2];

    const max = Math.max(r, g, b);

    const min = Math.min(r, g, b);

    brightness += (r + g + b) / 3;

    if (
      r > 185 &&
      g > 185 &&
      b > 175 &&
      max - min < 55
    ) {

      white++;
    }

    count++;
  }

  return {
    whiteRatio: white / count,
    brightness: brightness / count / 255
  };
}

/* ========================================
   CARGO CALIBRATION
======================================== */

function loadCalibration() {

  try {

    return JSON.parse(
      localStorage.getItem(
        "vexFrontCargoCalibration"
      ) || "{}"
    );

  } catch {

    return {};
  }
}

function updateCalibrationStatus() {

  const loaded = Boolean(calibration.loaded);

  const unloaded = Boolean(calibration.unloaded);

  text(
    "calibrationStatus",

    loaded && unloaded

      ? "Both references saved. Cargo detection active."

      : `LOADED: ${loaded ? "Saved" : "Missing"} | UNLOADED: ${unloaded ? "Saved" : "Missing"}`
  );
}

function updateCalibrationButtons() {

  const enabled = running && !isViewer;

  $("calibrateLoadedButton").disabled = !enabled;

  $("calibrateUnloadedButton").disabled = !enabled;
}

async function calibrateCargo(kind) {

  if (!running || cameraBusy) {

    text(
      "calibrationStatus",
      "Wait for the camera to become ready."
    );

    return;
  }

  const generation = cameraGeneration;

  const alternating =
    cameraMode === "alternating";

  cameraBusy = true;

  clearTimeout(switchTimer);

  try {

    if (alternating && !streamActive(
      cargoStream,
      cargoVideo
    )) {

      closeQrCamera();
      closeCargoCamera();

      await delay(250);

      cargoStream = await openCamera(
        "cargo",
        generation
      );
    }

    await delay(500);

    if (generation !== cameraGeneration) return;

    const samples = [];

    for (let i = 0; i < 5; i++) {

      if (generation !== cameraGeneration) return;

      const feature = measureCargo();

      if (feature) {
        samples.push(feature);
      }

      await delay(120);
    }

    if (!samples.length) {

      throw new Error(
        "Front camera is not ready."
      );
    }

    calibration[kind] = {

      whiteRatio:
        samples.reduce(
          (sum, s) => sum + s.whiteRatio,
          0
        ) / samples.length,

      brightness:
        samples.reduce(
          (sum, s) => sum + s.brightness,
          0
        ) / samples.length
    };

    localStorage.setItem(
      "vexFrontCargoCalibration",
      JSON.stringify(calibration)
    );

    pendingCargo = null;

    pendingCargoCount = 0;

    updateCalibrationStatus();

    text(
      "cameraMessage",
      kind.toUpperCase() + " reference saved."
    );

  } catch (error) {

    text("calibrationStatus", error.message);

  } finally {

    cameraBusy = false;

    if (
      alternating &&
      running &&
      generation === cameraGeneration
    ) {

      activateAlternatingCamera(
        "qr",
        generation
      );
    }
  }
}

function featureDistance(a, b) {

  return Math.abs(
    a.whiteRatio - b.whiteRatio
  ) * 2.0 +

  Math.abs(
    a.brightness - b.brightness
  ) * 0.35;
}

/* ========================================
   DETERMINE LOADED OR UNLOADED
======================================== */

async function checkCargo() {

  if (
    !connected() ||
    cargoWriteBusy ||
    cameraBusy ||
    !calibration.loaded ||
    !calibration.unloaded
  ) return;

  const feature = measureCargo();

  if (!feature) return;

  const loadedDistance = featureDistance(
    feature,
    calibration.loaded
  );

  const unloadedDistance = featureDistance(
    feature,
    calibration.unloaded
  );

  const guess = loadedDistance < unloadedDistance

    ? "LOADED"

    : "UNLOADED";

  if (guess === pendingCargo) {

    pendingCargoCount++;

  } else {

    pendingCargo = guess;

    pendingCargoCount = 1;
  }

  if (
    pendingCargoCount >= CARGO_STABLE_SAMPLES &&
    roomData.status?.cargoStatus !== guess
  ) {

    cargoWriteBusy = true;

    try {

      await update(
        ref(database, path("status")),
        {
          cargoStatus: guess,
          cargoUpdatedAt: Date.now(),
          updatedAt: Date.now()
        }
      );

      text(
        "cameraMessage",
        "Cargo detected: " + guess
      );

    } catch (error) {

      console.error("Cargo update failed:", error);

    } finally {

      cargoWriteBusy = false;
    }
  }
}

/* ========================================
   CAMERA PROCESSING LOOP
======================================== */

let inactiveSince = 0;

function startProcessingLoop() {

  if (scanFrame) {
    cancelAnimationFrame(scanFrame);
  }

  inactiveSince = 0;

  processCameras();
}

function processCameras() {

  if (!running) return;

  const now = Date.now();

  /* Detect a browser disabling either camera */

  if (cameraMode === "dual" && !cameraBusy) {

    const bothActive =
      streamActive(qrStream, qrVideo) &&
      streamActive(cargoStream, cargoVideo);

    if (!bothActive) {

      if (!inactiveSince) {
        inactiveSince = now;
      }

      if (now - inactiveSince > 2500) {

        text(
          "cameraMessage",
          "One camera stopped. Switching to alternating mode."
        );

        startAlternatingMode();

        return;
      }

    } else {

      inactiveSince = 0;
    }
  }

  /* QR processing: approximately 12 scans per second */

  if (
    now - lastScanTime >= 80 &&
    streamActive(qrStream, qrVideo)
  ) {

    lastScanTime = now;

    try {

      scanQr();

    } catch (error) {

      console.error("QR scan error:", error);
    }
  }

  /* Cargo processing: front camera only */

  if (
    now - lastCargoTime >= CARGO_CHECK_MS &&
    streamActive(cargoStream, cargoVideo)
  ) {

    lastCargoTime = now;

    checkCargo();
  }

  scanFrame = requestAnimationFrame(
    processCameras
  );
}

/* ========================================
   BUTTON CONTROLS
======================================== */

$("startButton").addEventListener(
  "click",
  startBothCameras
);

$("stopButton").addEventListener(
  "click",
  stopCameras
);

$("switchModeButton").addEventListener(
  "click",
  startAlternatingMode
);

$("calibrateLoadedButton").addEventListener(
  "click",
  () => calibrateCargo("loaded")
);

$("calibrateUnloadedButton").addEventListener(
  "click",
  () => calibrateCargo("unloaded")
);

$("manualButton").addEventListener(
  "click",
  async () => {

    if (!streamActive(qrStream, qrVideo)) {

      text(
        "cameraMessage",
        "Wait for the back camera to become active."
      );

      return;
    }

    await saveStop(expectedStop());
  }
);

/* Restart cameras after manual selection */

$("qrCameraSelect").addEventListener(
  "change",
  () => {

    if (running && !cameraBusy) {

      cameraMode === "alternating"
        ? startAlternatingMode()
        : startBothCameras();
    }
  }
);

$("cargoCameraSelect").addEventListener(
  "change",
  () => {

    if (running && !cameraBusy) {

      cameraMode === "alternating"
        ? startAlternatingMode()
        : startBothCameras();
    }
  }
);

/* ========================================
   RESET SESSION
======================================== */

$("resetButton").addEventListener(
  "click",
  async () => {

    if (
      isViewer ||
      !connected() ||
      captureBusy ||
      cargoWriteBusy ||
      departureBusy
    ) return;

    if (!confirm(
      "Reset laps, checkpoints, photos and cargo status?"
    )) return;

    stopCameras();

    try {

      await set(
        ref(database, path()),
        {
          status: defaultStatus()
        }
      );

      lastAcceptedQr = null;

      lastQrSeenAt = 0;

      pendingCargo = null;

      pendingCargoCount = 0;

      text(
        "cameraMessage",
        "Session reset. Ready for STOP 1."
      );

    } catch (error) {

      text(
        "cameraMessage",
        "Reset failed: " + error.message
      );
    }
  }
);

/* ========================================
   APPLICATION STARTUP
======================================== */

async function startApp() {

  try {

    prepareRoom();

    updateCalibrationStatus();

    renderRoom();

    animateTrack();

    await connectFirebase();

    if (!isViewer && navigator.mediaDevices) {

      try {

        await refreshCameraList();

      } catch (error) {

        console.warn(
          "Camera list unavailable until permission is granted."
        );
      }
    }

  } catch (error) {

    console.error("Startup error:", error);

    text(
      "connection",
      "Firebase connection failed"
    );

    text(
      "status",
      error.code || error.message
    );

    text(
      "cameraMessage",
      error.message
    );
  }
}

window.addEventListener(
  "pagehide",
  stopCameras
);

startApp();
