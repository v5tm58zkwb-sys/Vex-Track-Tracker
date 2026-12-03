
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth, signInAnonymously } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getDatabase, ref, get, set, update, onValue } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-database.js";

/* FIREBASE CONFIGURATION */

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

/* TRACK CONFIGURATION */

const STOP_CODES = ["STOP1", "STOP2", "STOP3", "STOP4"];

const STOP_POSITIONS = {
  STOP1: { x: 75, y: 55 },
  STOP2: { x: 75, y: 245 },
  STOP3: { x: 265, y: 245 },
  STOP4: { x: 265, y: 55 }
};

const ESTIMATED_SECONDS_BETWEEN_STOPS = 5;
const SEGMENT_MS = ESTIMATED_SECONDS_BETWEEN_STOPS * 1000;

const CARGO_ROI = {
  x: 0.20,
  y: 0.38,
  width: 0.60,
  height: 0.55
};

const CARGO_CHECK_INTERVAL_MS = 500;
const CARGO_STABLE_SAMPLES = 4;

/* APPLICATION VARIABLES */

let currentRoomId = null;
let currentRoomData = {};
let isViewer = false;
let firebaseReady = false;
let databaseConnected = false;
let cameraStream = null;
let scanning = false;
let animationFrame = null;
let lastAcceptedQr = null;
let lastQrSeenAt = 0;
let captureInProgress = false;
let lastCargoCheck = 0;
let pendingCargo = null;
let pendingCargoCount = 0;
let cargoWriteInProgress = false;
let cargoCalibration = loadCargoCalibration();

const $ = id => document.getElementById(id);

const video = $("video");
const ownerControls = $("ownerControls");
const viewerMessage = $("viewerMessage");
const connectionElement = $("connection");
const statusElement = $("status");
const cameraState = $("cameraState");
const cameraMessage = $("cameraMessage");
const trackCar = $("trackCar");
const trackPosition = $("trackPosition");
const progressText = $("progressText");
const progressBar = $("progressBar");
const lapCountElement = $("lapCount");
const cargoStatusElement = $("cargoStatus");
const nextStopElement = $("nextStop");
const lastStopElement = $("lastStop");
const lastUpdatedElement = $("lastUpdated");
const gallery = $("gallery");
const shareLink = $("shareLink");
const copyStatus = $("copyStatus");
const calibrationStatus = $("calibrationStatus");

const roomParameter = new URLSearchParams(location.search).get("view");

const scanCanvas = document.createElement("canvas");
const scanContext = scanCanvas.getContext("2d", {
  willReadFrequently: true
});

const cargoCanvas = document.createElement("canvas");
cargoCanvas.width = 100;
cargoCanvas.height = 80;

const cargoContext = cargoCanvas.getContext("2d", {
  willReadFrequently: true
});

/* HELPER FUNCTIONS */

function setText(element, value) {
  if (element) element.textContent = value;
}

function roomPath(suffix = "") {
  return "rooms/" + currentRoomId +
    (suffix ? "/" + suffix : "");
}

function createRoomId() {
  return crypto.randomUUID
    ? crypto.randomUUID().replaceAll("-", "")
    : Date.now().toString(36) +
      Math.random().toString(36).slice(2);
}

function formatTime(timestamp) {
  return timestamp
    ? new Date(timestamp).toLocaleTimeString()
    : "Not recorded";
}

function getExpectedStop() {
  return currentRoomData.status?.nextExpected || "STOP1";
}

function getLastStop() {
  return currentRoomData.status?.lastStop || "None";
}

function getCompletedThisLap() {
  return Math.max(0, STOP_CODES.indexOf(getLastStop()) + 1);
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

/* CREATE VIEWER LINK BEFORE FIREBASE SIGN-IN */

function prepareRoom() {
  if (roomParameter) {
    if (!/^[a-zA-Z0-9_-]+$/.test(roomParameter)) {
      throw new Error("Invalid viewer room link.");
    }

    isViewer = true;
    currentRoomId = roomParameter;

    ownerControls?.classList.add("hidden");
    viewerMessage?.classList.remove("hidden");

    setText($("pageHeading"), "VEX Tracker — Live Viewer");

  } else {
    isViewer = false;

    currentRoomId = localStorage.getItem("vexTrackerRoom");

    if (!currentRoomId) {
      currentRoomId = createRoomId();
      localStorage.setItem("vexTrackerRoom", currentRoomId);
    }

    ownerControls?.classList.remove("hidden");
    viewerMessage?.classList.add("hidden");

    setText($("pageHeading"), "VEX Tracker Control");

    createShareLink();
  }
}

function createShareLink() {
  if (!shareLink) return;

  const url = new URL(location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("view", currentRoomId);

  shareLink.value = url.toString();
}

$("copyLinkButton")?.addEventListener("click", async () => {
  if (!shareLink?.value) return;

  try {
    await navigator.clipboard.writeText(shareLink.value);

    setText(
      copyStatus,
      "Viewer link copied. Send it to the other phone."
    );
  } catch {
    shareLink.select();

    const copied = document.execCommand("copy");

    setText(
      copyStatus,
      copied ? "Viewer link copied." : "Select and copy the link manually."
    );
  }
});

/* FIREBASE CONNECTION */

async function initializeRoom() {
  const roomRef = ref(database, roomPath());
  const snapshot = await get(roomRef);

  if (!snapshot.exists() && !isViewer) {
    await set(roomRef, {
      status: defaultStatus()
    });
  }

  currentRoomData = (await get(roomRef)).val() || {};

  firebaseReady = true;

  listenForRoomUpdates();

  onValue(ref(database, ".info/connected"), snapshot => {
    databaseConnected = snapshot.val() === true;

    setText(
      connectionElement,
      databaseConnected
        ? "Connected to Firebase"
        : "Firebase disconnected — reconnecting..."
    );
  });

  renderRoom();
}

function listenForRoomUpdates() {
  onValue(
    ref(database, roomPath()),
    snapshot => {
      currentRoomData = snapshot.val() || {};
      renderRoom();
    },
    error => {
      console.error("Database listener error:", error);
      firebaseReady = false;

      setText(connectionElement, "Database connection error");
      setText(cameraMessage, error.message);
    }
  );
}

/* UPDATE TRACKING DISPLAY */

function renderRoom() {
  const status = currentRoomData.status || {};
  const completed = getCompletedThisLap();
  const lapCount = Number(status.lapCount || 0);

  setText(lapCountElement, String(lapCount));
  setText(cargoStatusElement, status.cargoStatus || "UNKNOWN");

  cargoStatusElement?.classList.toggle(
    "loaded",
    status.cargoStatus === "LOADED"
  );

  cargoStatusElement?.classList.toggle(
    "unloaded",
    status.cargoStatus === "UNLOADED"
  );

  setText(
    progressText,
    `${completed} of 4 stops completed this lap`
  );

  if (progressBar) {
    progressBar.style.width = `${completed * 25}%`;
  }

  setText(lastStopElement, status.lastStop || "None");

  setText(
    nextStopElement,
    (status.nextExpected || "STOP1").replace("STOP", "STOP ")
  );

  setText(
    lastUpdatedElement,
    "Last update: " + formatTime(status.updatedAt)
  );

  setText(
    statusElement,
    !currentRoomData.status
      ? "Waiting for driver to connect"
      : status.lastStop === "STOP4"
        ? "Lap completed — continuing counterclockwise"
        : status.lastStop === "None"
          ? "Waiting for STOP 1"
          : "Tracking in progress"
  );

  STOP_CODES.forEach(code => {
    const marker = $("marker-" + code);

    marker?.classList.toggle(
      "visited",
      STOP_CODES.indexOf(code) < completed
    );
  });

  updateTrackPosition();
  updateGallery();
}

/* MOVING CAR ICON */

function updateTrackPosition() {
  const status = currentRoomData.status || {};
  const last = status.lastStop || "None";
  const expected = status.nextExpected || "STOP1";

  let x = STOP_POSITIONS.STOP1.x;
  let y = STOP_POSITIONS.STOP1.y;
  let description = "Waiting for STOP 1";

  if (last !== "None" && STOP_POSITIONS[last]) {
    const from = STOP_POSITIONS[last];
    const to = STOP_POSITIONS[expected] || STOP_POSITIONS.STOP1;

    if (!status.segmentStartedAt) {
      x = from.x;
      y = from.y;
      description = `At ${last.replace("STOP", "STOP ")}`;

    } else {
      const elapsed = Math.max(
        0,
        Date.now() - Number(status.segmentStartedAt)
      );

      const fraction = Math.min(0.92, elapsed / SEGMENT_MS);

      x = from.x + (to.x - from.x) * fraction;
      y = from.y + (to.y - from.y) * fraction;

      description = fraction >= 0.9
        ? `Estimated near ${expected.replace("STOP", "STOP ")} — waiting for QR confirmation`
        : `Estimated between ${last.replace("STOP", "STOP ")} and ${expected.replace("STOP", "STOP ")}`;
    }
  }

  trackCar?.setAttribute("transform", `translate(${x} ${y})`);

  setText(trackPosition, "Car position: " + description);
}

function animateTrack() {
  updateTrackPosition();
  requestAnimationFrame(animateTrack);
}

/* PHOTO GALLERY */

function updateGallery() {
  if (!gallery) return;

  gallery.innerHTML = "";

  STOP_CODES.forEach(code => {
    const stop = currentRoomData.stops?.[code];
    const card = document.createElement("div");

    card.className = "photoCard";

    const heading = document.createElement("h3");
    heading.textContent = code.replace("STOP", "STOP ");
    card.appendChild(heading);

    if (stop?.photo) {
      const image = document.createElement("img");
      image.src = stop.photo;
      image.alt = "Latest capture at " + code;
      card.appendChild(image);

      const time = document.createElement("p");
      time.className = "muted";
      time.textContent = "Captured: " + formatTime(stop.timestamp);
      card.appendChild(time);

    } else {
      const waiting = document.createElement("p");
      waiting.className = "muted";
      waiting.textContent = "Waiting for QR code...";
      card.appendChild(waiting);
    }

    gallery.appendChild(card);
  });
}

/* AUTOMATIC PHOTO CAPTURE */

function capturePhoto() {
  if (!video?.videoWidth || !video?.videoHeight) {
    throw new Error("Camera is not ready.");
  }

  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 800 / video.videoWidth);

  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);

  canvas.getContext("2d").drawImage(
    video,
    0,
    0,
    canvas.width,
    canvas.height
  );

  return canvas.toDataURL("image/jpeg", 0.55);
}

/* RECORD QR CHECKPOINT AND LAP COUNT */

async function saveStop(code) {
  if (
    isViewer ||
    !firebaseReady ||
    !databaseConnected ||
    captureInProgress ||
    code !== getExpectedStop()
  ) return;

  captureInProgress = true;

  const timestamp = Date.now();

  try {
    const photo = capturePhoto();
    const status = currentRoomData.status || {};

    let lapCount = Number(status.lapCount || 0);

    const nextIndex =
      (STOP_CODES.indexOf(code) + 1) % STOP_CODES.length;

    const nextExpected = STOP_CODES[nextIndex];

    if (code === "STOP4") {
      lapCount++;
    }

    const changes = {};

    changes["stops/" + code] = {
      code,
      photo,
      timestamp
    };

    changes["status/lastStop"] = code;
    changes["status/nextExpected"] = nextExpected;
    changes["status/lapCount"] = lapCount;
    changes["status/updatedAt"] = timestamp;
    changes["status/segmentStartedAt"] = null;

    lastAcceptedQr = code;
    lastQrSeenAt = timestamp;

    await update(ref(database, roomPath()), changes);

    setText(
      cameraMessage,
      code === "STOP4"
        ? `Lap ${lapCount} completed! Next: STOP1.`
        : `${code} recorded. Next: ${nextExpected}.`
    );

  } catch (error) {
    lastAcceptedQr = null;

    console.error("Could not save stop:", error);

    setText(
      cameraMessage,
      "Could not save " + code + ": " + error.message
    );

  } finally {
    captureInProgress = false;
  }
}

/* DETECT WHEN THE CAR LEAVES A STOP */

async function markDeparture() {
  if (!firebaseReady || !databaseConnected || isViewer) return;

  const status = currentRoomData.status || {};

  if (
    status.lastStop &&
    status.lastStop !== "None" &&
    !status.segmentStartedAt
  ) {
    try {
      await update(ref(database, roomPath("status")), {
        segmentStartedAt: Date.now(),
        updatedAt: Date.now()
      });
    } catch (error) {
      console.error("Departure update failed:", error);
    }
  }
}

/* QR CODE SCANNER */

function scanQrFrame() {
  if (!scanning) return;

  if (!video?.videoWidth) {
    animationFrame = requestAnimationFrame(scanQrFrame);
    return;
  }

  scanCanvas.width = video.videoWidth;
  scanCanvas.height = video.videoHeight;

  scanContext.drawImage(
    video,
    0,
    0,
    scanCanvas.width,
    scanCanvas.height
  );

  let validQrVisible = false;

  if (typeof window.jsQR === "function") {
    const imageData = scanContext.getImageData(
      0,
      0,
      scanCanvas.width,
      scanCanvas.height
    );

    const result = window.jsQR(
      imageData.data,
      imageData.width,
      imageData.height,
      { inversionAttempts: "attemptBoth" }
    );

    if (result?.data) {
      const code = result.data.trim().toUpperCase();

      if (STOP_CODES.includes(code)) {
        validQrVisible = true;
        lastQrSeenAt = Date.now();

        if (
          code !== lastAcceptedQr &&
          code === getExpectedStop()
        ) {
          saveStop(code);
        }
      }
    }
  }

  if (
    !validQrVisible &&
    lastAcceptedQr &&
    !captureInProgress &&
    Date.now() - lastQrSeenAt > 900
  ) {
    lastAcceptedQr = null;
    markDeparture();
  }

  if (Date.now() - lastCargoCheck >= CARGO_CHECK_INTERVAL_MS) {
    lastCargoCheck = Date.now();
    checkCargo();
  }

  animationFrame = requestAnimationFrame(scanQrFrame);
}

/* START BACK CAMERA */

async function startCamera() {
  if (isViewer) return;

  if (!firebaseReady || !databaseConnected) {
    setText(
      cameraMessage,
      "Connect to Firebase before starting the camera."
    );
    return;
  }

  try {
    stopCamera();

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Camera access requires HTTPS.");
    }

    if (typeof window.jsQR !== "function") {
      throw new Error("QR scanner library did not load. Refresh the app.");
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });

    video.srcObject = cameraStream;
    video.setAttribute("playsinline", "");
    video.muted = true;

    await video.play();

    scanning = true;

    if ($("calibrateLoadedButton")) {
      $("calibrateLoadedButton").disabled = false;
    }

    if ($("calibrateUnloadedButton")) {
      $("calibrateUnloadedButton").disabled = false;
    }

    setText(cameraState, "Back camera running");

    setText(
      cameraMessage,
      "Scanning QR codes and checking cargo."
    );

    scanQrFrame();

  } catch (error) {
    stopCamera();
    console.error(error);
    setText(cameraState, "Camera error");
    setText(cameraMessage, error.message);
  }
}

/* STOP CAMERA */

function stopCamera() {
  scanning = false;

  if (animationFrame) {
    cancelAnimationFrame(animationFrame);
  }

  animationFrame = null;

  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;

  if (video) video.srcObject = null;

  if ($("calibrateLoadedButton")) {
    $("calibrateLoadedButton").disabled = true;
  }

  if ($("calibrateUnloadedButton")) {
    $("calibrateUnloadedButton").disabled = true;
  }

  setText(cameraState, "Camera stopped");
}

/* CARGO DETECTION */

function measureCargoFeature() {
  if (!video?.videoWidth || !video?.videoHeight) {
    return null;
  }

  const sx = Math.floor(video.videoWidth * CARGO_ROI.x);
  const sy = Math.floor(video.videoHeight * CARGO_ROI.y);

  const sw = Math.max(
    1,
    Math.floor(video.videoWidth * CARGO_ROI.width)
  );

  const sh = Math.max(
    1,
    Math.floor(video.videoHeight * CARGO_ROI.height)
  );

  cargoContext.drawImage(
    video,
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

/* CARGO CALIBRATION */

function loadCargoCalibration() {
  try {
    return JSON.parse(
      localStorage.getItem("vexCargoCalibration") || "{}"
    );
  } catch {
    return {};
  }
}

function saveCargoCalibration() {
  localStorage.setItem(
    "vexCargoCalibration",
    JSON.stringify(cargoCalibration)
  );

  updateCalibrationStatus();
}

function updateCalibrationStatus() {
  const hasLoaded = !!cargoCalibration.loaded;
  const hasUnloaded = !!cargoCalibration.unloaded;

  setText(
    calibrationStatus,
    hasLoaded && hasUnloaded
      ? "Both references saved. Cargo detection is active."
      : `Calibration needed: ${hasLoaded ? "LOADED saved" : "LOADED missing"}; ${hasUnloaded ? "UNLOADED saved" : "UNLOADED missing"}.`
  );
}

function calibrateCargo(kind) {
  const feature = measureCargoFeature();

  if (!feature) {
    setText(
      calibrationStatus,
      "Start the camera before calibrating."
    );
    return;
  }

  cargoCalibration[kind] = feature;

  pendingCargo = null;
  pendingCargoCount = 0;

  saveCargoCalibration();

  setText(
    cameraMessage,
    `${kind.toUpperCase()} reference saved.`
  );
}

$("calibrateLoadedButton")?.addEventListener(
  "click",
  () => calibrateCargo("loaded")
);

$("calibrateUnloadedButton")?.addEventListener(
  "click",
  () => calibrateCargo("unloaded")
);

function featureDistance(a, b) {
  return Math.abs(a.whiteRatio - b.whiteRatio) * 2.0 +
    Math.abs(a.brightness - b.brightness) * 0.35;
}

/* AUTOMATIC LOADED / UNLOADED STATUS */

async function checkCargo() {
  if (
    isViewer ||
    !firebaseReady ||
    !databaseConnected ||
    !scanning ||
    cargoWriteInProgress ||
    !cargoCalibration.loaded ||
    !cargoCalibration.unloaded
  ) return;

  const current = measureCargoFeature();

  if (!current) return;

  const loadedDistance = featureDistance(
    current,
    cargoCalibration.loaded
  );

  const unloadedDistance = featureDistance(
    current,
    cargoCalibration.unloaded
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
    currentRoomData.status?.cargoStatus !== guess
  ) {
    cargoWriteInProgress = true;

    try {
      await update(ref(database, roomPath("status")), {
        cargoStatus: guess,
        cargoUpdatedAt: Date.now(),
        updatedAt: Date.now()
      });

      setText(cameraMessage, "Cargo detected: " + guess);

    } catch (error) {
      console.error("Cargo status update failed:", error);

    } finally {
      cargoWriteInProgress = false;
    }
  }
}

/* CAMERA BUTTONS */

$("startButton")?.addEventListener("click", startCamera);

$("stopButton")?.addEventListener("click", () => {
  stopCamera();
  setText(cameraMessage, "Camera stopped.");
});

/* MANUAL CHECKPOINT CAPTURE */

$("manualButton")?.addEventListener("click", async () => {
  if (!cameraStream) {
    setText(
      cameraMessage,
      "Start the camera before manual capture."
    );
    return;
  }

  await saveStop(getExpectedStop());
});

/* RESET SESSION */

$("resetButton")?.addEventListener("click", async () => {
  if (
    isViewer ||
    !firebaseReady ||
    !databaseConnected ||
    captureInProgress ||
    cargoWriteInProgress
  ) return;

  if (!confirm(
    "Reset lap count, stop progress, photos, and cargo status?"
  )) return;

  try {
    stopCamera();

    await set(ref(database, roomPath()), {
      status: defaultStatus()
    });

    lastAcceptedQr = null;
    pendingCargo = null;
    pendingCargoCount = 0;

    setText(
      cameraMessage,
      "Session reset. Ready for STOP 1."
    );

  } catch (error) {
    console.error(error);

    setText(
      cameraMessage,
      "Reset failed: " + error.message
    );
  }
});

/* START APPLICATION */

async function startApp() {
  try {
    prepareRoom();
    updateCalibrationStatus();
    animateTrack();

  } catch (error) {
    setText(connectionElement, "Application setup failed");
    setText(cameraMessage, error.message);
    return;
  }

  /* STEP 1: AUTHENTICATION */

  try {
    setText(connectionElement, "Signing in to Firebase...");
    setText(statusElement, "Authenticating...");

    await signInAnonymously(auth);

    console.log("Firebase authentication successful.");

  } catch (error) {
    console.error("Firebase authentication failed:", error);

    setText(connectionElement, "Firebase authentication failed");
    setText(statusElement, "Authentication error");

    setText(
      cameraMessage,
      "Authentication error: " + error.code + " — " + error.message
    );

    return;
  }

  /* STEP 2: REALTIME DATABASE */

  try {
    setText(connectionElement, "Connecting to database...");
    setText(statusElement, "Loading tracking room...");

    await initializeRoom();

    setText(
      cameraMessage,
      isViewer
        ? "Live viewer connected."
        : "Firebase ready. Start the back camera."
    );

    console.log("VEX Tracker ready.");

  } catch (error) {
    console.error("Firebase database failed:", error);

    setText(connectionElement, "Firebase database connection failed");
    setText(statusElement, "Database error");

    setText(
      cameraMessage,
      "Database error: " + error.message
    );
  }
}

startApp();
