<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#172554">
  <title>VEX Track Tracker</title>
  <link rel="manifest" href="./manifest.json">
  <style>
    * { box-sizing: border-box; }
    body { margin:0; padding:16px; background:#f1f5f9; color:#172033; font-family:Arial,sans-serif; }
    .container { max-width:900px; margin:auto; }
    .panel { background:white; padding:18px; margin:14px 0; border-radius:14px; box-shadow:0 2px 8px #00000012; }
    h1,h2 { text-align:center; }
    button { padding:12px 15px; margin:5px 3px; border:0; border-radius:8px; background:#2563eb; color:white; font-size:14px; cursor:pointer; }
    button.secondary { background:#475569; }
    button.danger { background:#dc2626; }
    button:disabled { opacity:.45; cursor:not-allowed; }
    video { width:100%; max-height:420px; background:#111; border-radius:10px; margin-top:12px; }
    .muted { color:#64748b; font-size:13px; }
    .statusBadge { display:inline-block; padding:6px 10px; border-radius:20px; background:#dbeafe; color:#1e40af; font-size:13px; }
    .progressBackground { height:16px; background:#e2e8f0; border-radius:20px; overflow:hidden; }
    #progressBar { height:100%; width:0%; background:#16a34a; transition:width .25s; }
    #track { display:block; width:100%; max-width:560px; margin:12px auto; }
    .stopMarker { fill:#cbd5e1; stroke:#334155; stroke-width:2; }
    .stopMarker.visited { fill:#22c55e; }
    #trackCar { transition:transform .25s linear; }
    .stats { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:9px; }
    .stat { background:#f1f5f9; border-radius:10px; padding:12px; text-align:center; }
    .stat strong { display:block; font-size:22px; margin-top:5px; }
    .cargo { font-size:24px; font-weight:800; }
    .cargo.loaded { color:#15803d; }
    .cargo.unloaded { color:#b91c1c; }
    .photoGrid { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:12px; }
    .photoCard { border:1px solid #e2e8f0; padding:10px; border-radius:10px; min-width:0; }
    .photoCard img { width:100%; border-radius:8px; }
    input { width:100%; padding:10px; border:1px solid #cbd5e1; border-radius:8px; }
    .hidden { display:none!important; }
    @media(max-width:560px) { .stats { grid-template-columns:1fr 1fr; } }
  </style>
</head>
<body>
<div class="container">
  <h1>VEX Track Tracker</h1>

  <div class="panel">
    <h2 id="pageHeading">VEX Tracker Control</h2>
    <p>Connection: <span id="connection" class="statusBadge">Connecting...</span></p>
    <p id="status">Connecting to Firebase...</p>

    <div id="ownerControls">
      <button id="startButton">Start Back Camera</button>
      <button id="stopButton" class="secondary">Stop Camera</button>
      <button id="manualButton" class="secondary">Manual Capture Next Stop</button>
      <button id="resetButton" class="danger">Reset Session</button>
      <video id="video" autoplay playsinline muted></video>
      <p id="cameraState">Camera is stopped.</p>
      <p id="cameraMessage">Press Start Back Camera to scan the QR codes and check the block.</p>

      <h3>Cargo detection calibration</h3>
      <p class="muted">With the camera mounted in its final position, show the block on the robot and tap “Save LOADED reference.” Remove the block and tap “Save UNLOADED reference.” Keep the phone mount and camera angle unchanged.</p>
      <button id="calibrateLoadedButton" class="secondary" disabled>Save LOADED reference</button>
      <button id="calibrateUnloadedButton" class="secondary" disabled>Save UNLOADED reference</button>
      <p id="calibrationStatus" class="muted">Cargo detection needs both reference samples.</p>

      <hr>
      <h3>Share with another phone</h3>
      <p class="muted">Copy this link and send it to the person monitoring the car.</p>
      <input id="shareLink" readonly>
      <button id="copyLinkButton">Copy Viewer Link</button>
      <p id="copyStatus" class="muted"></p>
    </div>

    <div id="viewerMessage" class="hidden">
      <h3>Live Viewer</h3>
      <p>Live position, lap count, and cargo status update automatically.</p>
    </div>
  </div>

  <div class="panel">
    <h2>Track Map — Counterclockwise</h2>
    <svg id="track" viewBox="0 0 340 310" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Counterclockwise VEX track with four labeled stops">
      <path d="M75 55 L75 245 L265 245 L265 55 L75 55" fill="none" stroke="#334155" stroke-width="26" stroke-linejoin="round"/>
      <path d="M75 55 L75 245 L265 245 L265 55 L75 55" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="8 7"/>
      <g fill="#f59e0b" font-size="18" font-weight="bold">
        <text x="48" y="155">↓</text>
        <text x="165" y="278">→</text>
        <text x="278" y="155">↑</text>
        <text x="165" y="40">←</text>
      </g>
      <circle id="marker-STOP1" class="stopMarker" cx="75" cy="55" r="15"/>
      <circle id="marker-STOP2" class="stopMarker" cx="75" cy="245" r="15"/>
      <circle id="marker-STOP3" class="stopMarker" cx="265" cy="245" r="15"/>
      <circle id="marker-STOP4" class="stopMarker" cx="265" cy="55" r="15"/>
      <g font-size="12" font-weight="bold" fill="#172033">
        <text x="24" y="27">STOP 1</text>
        <text x="24" y="278">STOP 2</text>
        <text x="270" y="278">STOP 3</text>
        <text x="270" y="27">STOP 4</text>
      </g>
      <g id="trackCar" transform="translate(75 55)">
        <rect x="-13" y="-8" width="26" height="16" rx="5" fill="#2563eb" stroke="white" stroke-width="2"/>
        <rect x="-8" y="-11" width="16" height="22" rx="4" fill="#60a5fa" opacity=".8"/>
        <circle cx="-8" cy="-10" r="3" fill="#172033"/>
        <circle cx="8" cy="-10" r="3" fill="#172033"/>
        <circle cx="-8" cy="10" r="3" fill="#172033"/>
        <circle cx="8" cy="10" r="3" fill="#172033"/>
      </g>
    </svg>
    <p id="trackPosition" style="text-align:center">Car position: Waiting for STOP 1</p>
  </div>

  <div class="panel">
    <h2>Live Status</h2>
    <div class="stats">
      <div class="stat"><span class="muted">COMPLETED LAPS</span><strong id="lapCount">0</strong></div>
      <div class="stat"><span class="muted">CARGO</span><strong id="cargoStatus" class="cargo">UNKNOWN</strong></div>
      <div class="stat"><span class="muted">NEXT STOP</span><strong id="nextStop">STOP 1</strong></div>
    </div>
    <h3>Stop Progress</h3>
    <p id="progressText">0 of 4 stops completed this lap</p>
    <div class="progressBackground"><div id="progressBar"></div></div>
    <p>Last detected stop: <strong id="lastStop">None</strong></p>
    <p class="muted" id="lastUpdated">No updates yet</p>
  </div>

  <div class="panel">
    <h2>Captured Photos</h2>
    <div id="gallery" class="photoGrid"></div>
  </div>
</div>

<script src="https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js"></script>
<script type="module" src="./app.js"></script>
</body>
</html>
