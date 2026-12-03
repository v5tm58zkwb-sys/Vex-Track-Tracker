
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

/* ======================================
   FIREBASE
====================================== */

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

/* ======================================
   SETTINGS
====================================== */

const STOP_CODES = [
  "STOP1", "STOP2", "STOP3", "STOP4"
];

const STOP_POSITIONS = {
  STOP1: { x: 75, y: 55 },
  STOP2: { x: 75, y: 245 },
  STOP3: { x: 265, y: 245 },
  STOP4: { x: 265, y: 55 }
};

const SEGMENT_MS = 5000;

const CARGO_ROI = {
  x: 0.20,
  y: 0.38,
  width: 0.60,
  height: 0.55
};

const $ = id => document.getElementById(id);

function text(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

function delay(ms) {
  return new Promise(resolve =>
    setTimeout(resolve, ms)
  );
}

/* ======================================
   VERIFY HTML ELEMENTS
====================================== */

const qrVideo = $("qrVideo");
const cargoVideo = $("cargoVideo");

text(
  "buildVersion",
  "JavaScript V3.01 successfully loaded"
);

if (
  !(qrVideo instanceof HTMLVideoElement) ||
  !(cargoVideo instanceof HTMLVideoElement)
) {
  text(
    "cameraMessage",
    "HTML mismatch: qrVideo or cargoVideo is missing."
  );

  throw new Error(
    "Incorrect index.html. Install the V3 HTML file."
  );
}

/* ======================================
   VARIABLES
====================================== */

let roomId;
let roomData = {};
let isViewer = false;

let firebaseReady = false;
let databaseConnected = false;

let qrStream = null;
let cargoStream = null;

let running = false;
let starting = false;
let generation = 0;

let processingFrame = null;

let lastQrScan = 0;
let lastCargoScan = 0;
let lastDiagnostic = 0;

let lastQrSeen = 0;
let lastAcceptedQr = null;

let captureBusy = false;
let departureBusy = false;
let cargoBusy = false;
let calibrating = false;

let pendingCargo = null;
let pendingCargoCount = 0;

let calibration = loadCalibration();

let requestedMode = "stopped";
let dualWarning = "";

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

/* ======================================
   ROOM AND VIEWER
====================================== */

function roomPath(suffix = "") {
  return "rooms/" + roomId +
    (suffix ? "/" + suffix : "");
}

function connected() {
  return firebaseReady && databaseConnected;
}

function expectedStop() {
  return roomData.status?.nextExpected || "STOP1";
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

function prepareRoom() {

  const viewerRoom =
    new URLSearchParams(location.search).get("view");

  if (viewerRoom) {

    if (!/^[a-zA-Z0-9_-]+$/.test(viewerRoom)) {
      throw new Error("Invalid viewer room.");
    }

    isViewer = true;
    roomId = viewerRoom;

    $("ownerControls").classList.add("hidden");
    $("viewerMessage").classList.remove("hidden");

    text(
      "pageHeading",
      "VEX Tracker — Live Viewer"
    );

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

/* ======================================
   FIREBASE CONNECTION
====================================== */

async function connectFirebase() {

  text("connection", "Signing in...");

  await signInAnonymously(auth);

  text("connection", "Connecting to database...");

  const roomRef = ref(database, roomPath());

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
}

/* ======================================
   LIVE STATUS DISPLAY
====================================== */

function formatTime(timestamp) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString()
    : "Not recorded";
}

function renderRoom() {

  const status = roomData.status || {};

  const last = status.lastStop || "None";

  const completed = Math.max(
    0,
    STOP_CODES.indexOf(last) + 1
  );

  text("lapCount", String(status.lapCount || 0));

  text(
    "cargoStatus",
    status.cargoStatus || "UNKNOWN"
  );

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

/* ======================================
   TRACK ANIMATION
====================================== */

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

    description = "At " + last;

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

  text(
    "trackPosition",
    "Car position: " + description
  );

  requestAnimationFrame(animateTrack);
}

/* ======================================
   CHECKPOINT PHOTOS
====================================== */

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
      image.alt = "Checkpoint photo " + code;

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

/* ======================================
   CAMERA DIAGNOSTICS
====================================== */

function active(stream, video) {

  if (!stream || !video) return false;

  const track = stream.getVideoTracks()[0];

  return Boolean(
    track &&
    track.readyState === "live" &&
    !track.muted &&
    video.readyState >= 2 &&
    video.videoWidth > 0 &&
    !video.paused
  );
}

function describeCamera(stream, video) {

  if (!stream) return "No stream";

  const track = stream.getVideoTracks()[0];

  if (!track) return "No video track";

  const settings = track.getSettings();

  return [
    "Name: " + (track.label || "Unknown"),
    "Facing: " + (settings.facingMode || "Unknown"),
    "State: " + track.readyState,
    "Muted: " + track.muted,
    "Resolution: " +
      video.videoWidth + "x" + video.videoHeight,
    "Playing: " + !video.paused
  ].join("\n");
}

function updateDiagnostics() {

  const rearActive = active(qrStream, qrVideo);

  const frontActive = active(
    cargoStream,
    cargoVideo
  );

  text(
    "qrCameraState",
    rearActive ? "ACTIVE — QR scanning" : "INACTIVE"
  );

  text(
    "cargoCameraState",
    frontActive ? "ACTIVE — Cargo detection" : "INACTIVE"
  );

  const rearTrack = qrStream?.getVideoTracks()[0];

  const frontTrack =
    cargoStream?.getVideoTracks()[0];

  const rearId =
    rearTrack?.getSettings().deviceId;

  const frontId =
    frontTrack?.getSettings().deviceId;

  const sameDevice = Boolean(
    rearId && frontId && rearId === frontId
  );

  if (!starting && running) {

    if (rearActive && frontActive && !sameDevice) {

      text(
        "cameraState",
        "Both camera streams active"
      );

    } else if (requestedMode === "dual") {

      text(
        "cameraState",
        "Simultaneous camera capture not confirmed"
      );

    } else {

      text(
        "cameraState",
        rearActive
          ? "Back camera test active"
          : frontActive
            ? "Front camera test active"
            : "Camera inactive"
      );
    }
  }

  text(
    "diagnostics",
    "BUILD: V3.01\n" +
    "MODE: " + requestedMode + "\n\n" +

    "BACK CAMERA:\n" +
    describeCamera(qrStream, qrVideo) +

    "\n\nFRONT CAMERA:\n" +
    describeCamera(cargoStream, cargoVideo) +

    "\n\nSame camera device: " + sameDevice +

    (dualWarning
      ? "\n\nWARNING: " + dualWarning
      : "")
  );

  const canCalibrate =
    frontActive && !calibrating && !starting;

  $("calibrateLoadedButton").disabled =
    !canCalibrate;

  $("calibrateUnloadedButton").disabled =
    !canCalibrate;
}

/* ======================================
   CAMERA DEVICE LIST
====================================== */

async function refreshCameraList() {

  if (!navigator.mediaDevices?.enumerateDevices) {
    return;
  }

  const devices =
    await navigator.mediaDevices.enumerateDevices();

  const cameras = devices.filter(
    device => device.kind === "videoinput"
  );

  const selections = [
    {
      element: $("qrCameraSelect"),
      label: "Automatic — Back Camera"
    },
    {
      element: $("cargoCameraSelect"),
      label: "Automatic — Front Camera"
    }
  ];

  selections.forEach(item => {

    const previous = item.element.value;

    item.element.innerHTML = "";

    item.element.add(
      new Option(item.label, "")
    );

    cameras.forEach((camera, index) => {

      if (!camera.deviceId) return;

      item.element.add(
        new Option(
          camera.label || "Camera " + (index + 1),
          camera.deviceId
        )
      );
    });

    if (cameras.some(c => c.deviceId === previous)) {
      item.element.value = previous;
    }
  });
}

/* ======================================
   OPEN A CAMERA
====================================== */

async function openCamera(role, token) {

  const isQr = role === "qr";

  const video = isQr
    ? $("qrVideo")
    : $("cargoVideo");

  if (!(video instanceof HTMLVideoElement)) {
    throw new Error(
      "Missing video element for " + role
    );
  }

  const select = isQr
    ? $("qrCameraSelect")
    : $("cargoCameraSelect");

  const selectedId = select.value;

  const facing = isQr
    ? "environment"
    : "user";

  const constraints = {
    width: { ideal: 640 },
    height: { ideal: 480 },
    frameRate: { ideal: 15, max: 30 }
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

  try {

    if (token !== generation) {
      throw new Error("Camera request cancelled.");
    }

    const track = stream.getVideoTracks()[0];

    if (!track) {
      throw new Error("No video track returned.");
    }

    const settings = track.getSettings();

    if (
      !selectedId &&
      settings.facingMode &&
      settings.facingMode !== facing
    ) {
      throw new Error(
        "Incorrect camera direction. Select manually."
      );
    }

    video.muted = true;
    video.autoplay = true;
    video.playsInline = true;

    video.setAttribute("playsinline", "");

    video.srcObject = stream;

    await Promise.race([
      video.play(),

      delay(5000).then(() => {
        throw new Error(
          role + " camera playback timed out"
        );
      })
    ]);

    if (token !== generation) {
      throw new Error("Camera request cancelled.");
    }

    return stream;

  } catch (error) {

    stream.getTracks().forEach(
      track => track.stop()
    );

    if (video.srcObject === stream) {
      video.srcObject = null;
    }

    throw error;
  }
}

/* ======================================
   STOP CAMERAS
====================================== */

function stopCameras() {

  generation++;

  running = false;
  starting = false;

  requestedMode = "stopped";

  if (processingFrame !== null) {
    cancelAnimationFrame(processingFrame);
  }

  processingFrame = null;

  qrStream?.getTracks().forEach(
    track => track.stop()
  );

  cargoStream?.getTracks().forEach(
    track => track.stop()
  );

  qrStream = null;
  cargoStream = null;

  if (qrVideo) qrVideo.srcObject = null;

  if (cargoVideo) cargoVideo.srcObject = null;

  text("cameraState", "Cameras stopped.");

  updateDiagnostics();
}

/* ======================================
   START CAMERAS
====================================== */

async function startCameras(mode = "dual") {

  if (isViewer || starting || calibrating) return;

  if (!connected()) {
    text("cameraMessage", "Connect to Firebase first.");
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    text("cameraMessage", "Camera access unavailable.");
    return;
  }

  if (
    mode !== "front" &&
    typeof window.jsQR !== "function"
  ) {
    text("cameraMessage", "QR library failed to load.");
    return;
  }

  stopCameras();

  const token = generation;

  starting = true;
  requestedMode = mode;
  dualWarning = "";

  text("cameraState", "Starting cameras...");

  const errors = [];

  try {

    /* Back camera for QR codes */

    if (mode === "dual" || mode === "rear") {

      text(
        "cameraMessage",
        "Opening rear QR camera..."
      );

      try {

        qrStream = await openCamera("qr", token);

      } catch (error) {

        if (token !== generation) return;

        errors.push(
          "Back camera: " +
          error.name + " — " + error.message
        );
      }
    }

    if (token !== generation) return;

    await delay(500);

    if (token !== generation) return;

    /* Front camera for cargo */

    if (mode === "dual" || mode === "front") {

      text(
        "cameraMessage",
        "Opening front cargo camera..."
      );

      try {

        cargoStream = await openCamera(
          "cargo",
          token
        );

      } catch (error) {

        if (token !== generation) return;

        errors.push(
          "Front camera: " +
          error.name + " — " + error.message
        );
      }
    }

    if (token !== generation) return;

    await delay(1500);

    if (token !== generation) return;

    try {
      await refreshCameraList();
    } catch (error) {
      console.warn("Camera list:", error);
    }

    if (token !== generation) return;

    running = Boolean(qrStream || cargoStream);

    starting = false;

    const rearActive = active(qrStream, qrVideo);

    const frontActive = active(
      cargoStream,
      cargoVideo
    );

    if (mode === "dual") {

      const rearId =
        qrStream?.getVideoTracks()[0]
          ?.getSettings().deviceId;

      const frontId =
        cargoStream?.getVideoTracks()[0]
          ?.getSettings().deviceId;

      if (
        rearActive &&
        frontActive &&
        !(rearId && frontId && rearId === frontId)
      ) {

        text(
          "cameraMessage",
          "Both streams opened. Verify both live previews."
        );

      } else {

        dualWarning =
          "Safari did not keep two distinct camera " +
          "streams active. No automatic switching used.";

        text("cameraMessage", dualWarning);
      }

    } else {

      text(
        "cameraMessage",
        mode === "rear"
          ? "Testing rear QR camera."
          : "Testing front cargo camera."
      );
    }

    if (errors.length) {

      dualWarning += "\n" + errors.join("\n");

      text("cameraMessage", errors.join(" | "));
    }

    if (!running) {
      text("cameraState", "Camera startup failed");
    }

    updateDiagnostics();

    if (running) {
      processCameras();
    }

  } catch (error) {

    if (token !== generation) return;

    starting = false;

    dualWarning = error.name + ": " + error.message;

    text("cameraState", "Camera error");

    text("cameraMessage", dualWarning);

    updateDiagnostics();
  }
}

/* ======================================
   QR PHOTO CAPTURE
====================================== */

function capturePhoto() {

  if (!active(qrStream, qrVideo)) {
    throw new Error("Back camera is not active.");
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
    0, 0,
    canvas.width,
    canvas.height
  );

  return canvas.toDataURL("image/jpeg", 0.55);
}

/* ======================================
   SAVE CHECKPOINT
====================================== */

async function saveStop(code) {

  if (
    isViewer ||
    !connected() ||
    captureBusy ||
    departureBusy ||
    code !== expectedStop()
  ) return;

  captureBusy = true;

  try {

    const photo = capturePhoto();

    const timestamp = Date.now();

    const index = STOP_CODES.indexOf(code);

    const next =
      STOP_CODES[(index + 1) % 4];

    let laps = Number(
      roomData.status?.lapCount || 0
    );

    if (code === "STOP4") laps++;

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
    lastQrSeen = timestamp;

    await update(
      ref(database, roomPath()),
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

/* ======================================
   DEPARTURE DETECTION
====================================== */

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
      ref(database, roomPath("status")),
      {
        segmentStartedAt: Date.now(),
        updatedAt: Date.now()
      }
    );

    lastAcceptedQr = null;

  } catch (error) {

    console.error(error);

  } finally {

    departureBusy = false;
  }
}

/* ======================================
   QR SCANNING
====================================== */

function scanQr() {

  if (!active(qrStream, qrVideo)) return;

  const scale = Math.min(
    1,
    800 / qrVideo.videoWidth
  );

  qrCanvas.width = Math.round(
    qrVideo.videoWidth * scale
  );

  qrCanvas.height = Math.round(
    qrVideo.videoHeight * scale
  );

  qrContext.drawImage(
    qrVideo,
    0, 0,
    qrCanvas.width,
    qrCanvas.height
  );

  const pixels = qrContext.getImageData(
    0, 0,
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
      lastQrSeen = Date.now();

      if (
        code === expectedStop() &&
        code !== lastAcceptedQr
      ) {
        saveStop(code);
      }
    }
  }

  if (
    !validQr &&
    lastAcceptedQr &&
    !captureBusy &&
    Date.now() - lastQrSeen > 900
  ) {
    markDeparture();
  }
}

/* ======================================
   FRONT CAMERA CARGO MEASUREMENT
====================================== */

function measureCargo() {

  if (!active(cargoStream, cargoVideo)) {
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
    sx, sy, sw, sh,
    0, 0,
    cargoCanvas.width,
    cargoCanvas.height
  );

  const pixels = cargoContext.getImageData(
    0, 0,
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

    brightness += (r + g + b) / 3;

    if (
      r > 185 &&
      g > 185 &&
      b > 175 &&
      Math.max(r, g, b) -
      Math.min(r, g, b) < 55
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

/* ======================================
   CARGO CALIBRATION
====================================== */

function loadCalibration() {

  try {

    return JSON.parse(
      localStorage.getItem(
        "vexFrontCargoCalibration"
      ) || "{}"
    ) || {};

  } catch {

    return {};
  }
}

function updateCalibrationStatus() {

  text(
    "calibrationStatus",
    calibration.loaded && calibration.unloaded

      ? "Both references saved."

      : "LOADED: " +
        (calibration.loaded ? "Saved" : "Missing") +

        " | UNLOADED: " +
        (calibration.unloaded ? "Saved" : "Missing")
  );
}

async function calibrateCargo(kind) {

  if (
    calibrating ||
    !active(cargoStream, cargoVideo)
  ) {

    text(
      "calibrationStatus",
      "Start the front camera first."
    );

    return;
  }

  calibrating = true;

  const token = generation;

  updateDiagnostics();

  try {

    const samples = [];

    for (let i = 0; i < 5; i++) {

      if (token !== generation) {
        throw new Error("Calibration cancelled.");
      }

      const sample = measureCargo();

      if (sample) samples.push(sample);

      await delay(150);
    }

    if (!samples.length) {
      throw new Error("No front camera frames.");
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

    calibrating = false;

    updateDiagnostics();
  }
}

function distance(a, b) {

  return Math.abs(
    a.whiteRatio - b.whiteRatio
  ) * 2 +

  Math.abs(
    a.brightness - b.brightness
  ) * 0.35;
}

/* ======================================
   AUTOMATIC CARGO DETECTION
====================================== */

async function checkCargo() {

  if (
    !connected() ||
    cargoBusy ||
    calibrating ||
    !calibration.loaded ||
    !calibration.unloaded
  ) return;

  const feature = measureCargo();

  if (!feature) return;

  const loadedDistance =
    distance(feature, calibration.loaded);

  const unloadedDistance =
    distance(feature, calibration.unloaded);

  const guess =
    loadedDistance < unloadedDistance
      ? "LOADED"
      : "UNLOADED";

  if (guess === pendingCargo) {

    pendingCargoCount++;

  } else {

    pendingCargo = guess;
    pendingCargoCount = 1;
  }

  if (
    pendingCargoCount >= 3 &&
    roomData.status?.cargoStatus !== guess
  ) {

    cargoBusy = true;

    try {

      await update(
        ref(database, roomPath("status")),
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

      console.error(error);

    } finally {

      cargoBusy = false;
    }
  }
}

/* ======================================
   SIMULTANEOUS PROCESSING LOOP
====================================== */

function processCameras() {

  if (!running) return;

  const now = Date.now();

  /* Rear QR scanning */

  if (
    now - lastQrScan >= 100 &&
    active(qrStream, qrVideo)
  ) {

    lastQrScan = now;

    try {

      scanQr();

    } catch (error) {

      console.error("QR processing:", error);
    }
  }

  /* Front cargo scanning */

  if (
    now - lastCargoScan >= 350 &&
    active(cargoStream, cargoVideo)
  ) {

    lastCargoScan = now;

    checkCargo().catch(error => {
      console.error("Cargo processing:", error);
    });
  }

  /* Monitor both cameras independently */

  if (now - lastDiagnostic >= 1000) {

    lastDiagnostic = now;

    updateDiagnostics();
  }

  processingFrame =
    requestAnimationFrame(processCameras);
}

/* ======================================
   BUTTONS
====================================== */

$("startButton").addEventListener(
  "click",
  () => startCameras("dual")
);

$("rearOnlyButton").addEventListener(
  "click",
  () => startCameras("rear")
);

$("frontOnlyButton").addEventListener(
  "click",
  () => startCameras("front")
);

$("stopButton").addEventListener(
  "click",
  stopCameras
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
  () => {

    if (!active(qrStream, qrVideo)) {

      text(
        "cameraMessage",
        "Back camera must be active."
      );

      return;
    }

    saveStop(expectedStop());
  }
);

$("copyLinkButton").addEventListener(
  "click",
  async () => {

    const input = $("shareLink");

    try {

      await navigator.clipboard.writeText(
        input.value
      );

      text("copyStatus", "Viewer link copied.");

    } catch {

      input.select();

      const copied = document.execCommand("copy");

      text(
        "copyStatus",
        copied
          ? "Viewer link copied."
          : "Copy the selected link manually."
      );
    }
  }
);

/* ======================================
   RESET SESSION
====================================== */

$("resetButton").addEventListener(
  "click",
  async () => {

    if (
      isViewer ||
      !connected() ||
      captureBusy ||
      cargoBusy ||
      departureBusy ||
      calibrating
    ) return;

    if (!confirm(
      "Reset laps, checkpoints, photos and cargo status?"
    )) return;

    stopCameras();

    try {

      await set(
        ref(database, roomPath()),
        {
          status: defaultStatus()
        }
      );

      lastAcceptedQr = null;
      lastQrSeen = 0;

      pendingCargo = null;
      pendingCargoCount = 0;

      text(
        "cameraMessage",
        "Session reset. Ready for STOP 1."
      );

    } catch (error) {

      text("cameraMessage", error.message);
    }
  }
);

/* ======================================
   STARTUP
====================================== */

async function startApp() {

  try {

    prepareRoom();

    updateCalibrationStatus();

    renderRoom();

    animateTrack();

    await connectFirebase();

    if (!isViewer) {

      text(
        "cameraMessage",
        "V3 ready. Press Start Both Cameras."
      );

      try {
        await refreshCameraList();
      } catch (error) {
        console.warn(error);
      }
    }

  } catch (error) {

    text("connection", "Connection failed");

    text("status", error.code || error.message);

    text("cameraMessage", error.message);

    console.error(error);
  }
}

window.addEventListener(
  "pagehide",
  stopCameras
);

startApp();
