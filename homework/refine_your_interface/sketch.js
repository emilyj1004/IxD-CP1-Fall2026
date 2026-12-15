// Car Steering Race Simulation
// Tools: p5.js + ml5.js (bodyPose + handPose)
// Steer: tilt hands
// Gas/Brake Control: lean in, lean back
// Shift up/down: pinch right hand,pinch left hand

const DEBUG = false;     

// steering
const MAX_STEER_DEG = 40;
const STEER_SMOOTH = 0.25;

// gas & brake (lean, measured from face size)
const CONF = 0.3;
const LEAN_SMOOTH = 0.2;
const LEAN_DEADZONE = 0.06;
const LEAN_FULL_GAS = 0.25;
const LEAN_FULL_BRAKE = 0.12;
const YAW_LIMIT = 0.35;
const CALIB_FRAMES = 45;

// pinch paddles
const HAND_CONF = 0.5;
const PINCH_ON = 0.2;
const PINCH_OFF = 0.32;
const PINCH_MIN_MS = 60;
const PINCH_TAP_MS = 800;
const SHIFT_COOLDOWN = 300;

// gears
const GEARS = ["N", "1", "2", "3", "4", "5"];
const GEAR_TOP_MPH = [0, 20, 40, 60, 80, 100];
const GEAR_ACCEL = [0, 14, 12, 10, 8.5, 7.5];
const ENGINE_BRAKE = 15;

// car
const MAX_SPEED = 50;
const BRAKE = 120;
const DRAG = 3;
const MPH_PER_UNIT = 2;

// road
const CAM_DEPTH = 5;
const SEG = 3;
const TREE_SPACING = 9;

// track: [length, curve]  (+ = right turn, - = left turn)
const TRACK = [
  [130, 0],
  [130, 0.9],
  [80, 0],
  [140, -2.6],
  [70, 0],
  [90, 1.3],
  [90, -1.3],
  [150, 0],
  [150, 0.8],
  [110, 0],
];
const TRACK_LEN = TRACK.reduce((sum, seg) => sum + seg[0], 0);
const CURVE_EASE = 30;
const CURVE_SCALE = 0.0012;
const LOOK_STEP = 3, LOOK_N = 120;
const COUNTDOWN_S = 3;
const RESTART_S = 7;

// states
let video, bodyPose, handPose;
let poses = [];
let handResults = [];
let mlReady = false;

let steer = 0;
let lean = 0;
let leanRaw = 0;
let handsOn = false;
let faceSeen = false;
let baseline = null;
let calib = null;
let face = { eye: null, ear: null, yaw: 0 };

let gear = 0;
let rpm = 0;
let lastShift = 0;
let shiftFlash = 0;
const pinch = { L: newPinch(), R: newPinch() };
let handL = null, handR = null;

let speed = 0, distance = 0, playerX = 0, roadCurve = 0;
let skyOffset = 0, shake = 0, offRoad = false;
let horizonY, skyG;
let clouds = [];

let raceState = "calibrate";
let stateT = 0, raceTime = 0, finishTime = 0, bestTime = null, newBest = false;
let offs = [], offSlope = 0;

const C = {};

function newPinch() {
  return { on: false, ratio: null, since: 0, consumed: false };
}

function preload() {
  if (!document.getElementById("inter-font")) {
    const link = document.createElement("link");
    link.id = "inter-font";
    link.rel = "stylesheet";
    link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap";
    document.head.appendChild(link);
  }
  if (typeof ml5 !== "undefined") {
    bodyPose = ml5.bodyPose("MoveNet", { flipped: true });
    handPose = ml5.handPose({ maxHands: 2, modelType: "lite", flipped: true });
  }
}

function setup() {
  const canvas = createCanvas(960, 540);
  if (document.getElementById("sketch")) canvas.parent("sketch");
  horizonY = height * 0.5;
  textFont("Inter");
  if (document.fonts) {
    document.fonts.load('400 16px "Inter"');
    document.fonts.load('700 16px "Inter"');
  }

  C.skyTop = color("#3f86d4");
  C.skyMid = color("#7db7ea");
  C.skyLow = color("#cfe5f5");
  C.fog = color("#d3e2ec");
  C.hillFar = color("#a7bfcf");
  C.hillNear = color("#7fa58a");
  C.grassA = color("#4f9a3f");
  C.grassB = color("#468d38");
  C.roadA = color("#4a4c52");
  C.roadB = color("#46484e");
  C.kerbA = color("#f2f2f2");
  C.kerbB = color("#d8262e");
  C.line = color("#f4f4f4");
  C.wallA = color("#f0f0f0");
  C.wallB = color("#1f56b8");
  C.trunk = color("#5a4632");
  C.leaf = color("#2f6e32");
  C.cabin = color("#07080d");
  C.accent = color("#ffd23f");
  C.ok = color("#7fe0c4");
  C.red = color("#ff6b5a");

  skyG = makeSky();
  randomSeed(3);
  for (let i = 0; i < 7; i++) {
    clouds.push({ x: random(width + 300), y: random(50, 190), s: random(60, 130) });
  }
  randomSeed();

  if (bodyPose && handPose) {
    video = createCapture(VIDEO, { flipped: true });
    video.size(640, 480);
    video.hide();
    bodyPose.detectStart(video, (results) => (poses = results));
    handPose.detectStart(video, (results) => (handResults = results));
    mlReady = true;
  }
}

function draw() {
  const dt = min(deltaTime / 1000, 0.05);
  background(0);

  readFace();
  readHands();
  updateCar(dt);
  updateRace(dt);
  computeOffsets();

  push();
  if (shake > 0) translate(random(-shake, shake), random(-shake, shake));
  image(skyG, 0, 0);
  drawSunAndClouds();
  drawHills();
  drawRoad();
  drawTrees();
  drawFinishGantry();
  pop();

  drawCockpit();
  drawHUD();
  drawShiftGauge(784, 428);
  drawRaceHUD();
  if (DEBUG) drawDebug();
  drawMessages();
}

//input: face (gas & brake)
function ok(k) { return k && k.confidence > CONF; }
function avg(a) { return a.reduce((x, y) => x + y, 0) / a.length; }

function readFace() {
  faceSeen = false;
  if (poses.length === 0) { lean = lerp(lean, 0, 0.1); return; }
  const p = poses[0];

  face.eye = ok(p.left_eye) && ok(p.right_eye)
    ? dist(p.left_eye.x, p.left_eye.y, p.right_eye.x, p.right_eye.y) : null;
  face.ear = ok(p.left_ear) && ok(p.right_ear)
    ? dist(p.left_ear.x, p.left_ear.y, p.right_ear.x, p.right_ear.y) : null;
  face.yaw = face.eye && ok(p.nose)
    ? (p.nose.x - (p.left_eye.x + p.right_eye.x) / 2) / face.eye : 0;
  faceSeen = face.eye !== null;
  if (!faceSeen) return;

  // calibrate
  if (baseline === null) {
    if (!calib) calib = { eye: [], ear: [] };
    if (abs(face.yaw) < YAW_LIMIT) {
      calib.eye.push(face.eye);
      if (face.ear) calib.ear.push(face.ear);
    }
    if (calib.eye.length >= CALIB_FRAMES) {
      baseline = { eye: avg(calib.eye), ear: calib.ear.length >= 15 ? avg(calib.ear) : null };
    }
    return;
  }

  // lean
  if (abs(face.yaw) > YAW_LIMIT) return;
  const changes = [(face.eye - baseline.eye) / baseline.eye];
  if (face.ear && baseline.ear) changes.push((face.ear - baseline.ear) / baseline.ear);
  leanRaw = avg(changes);
  lean = lerp(lean, leanRaw, LEAN_SMOOTH);
}

// input: hands (steering + pinch paddles)
function readHands() {
  handsOn = false;
  const now = millis();

  const seen = handResults.filter((h) => h.confidence > HAND_CONF);
  handL = null; handR = null;
  if (seen.length >= 2) {
    const s = seen.slice(0, 2).sort((a, b) => a.wrist.x - b.wrist.x);
    handL = s[0]; handR = s[1];
  } else if (seen.length === 1) {
    if (seen[0].wrist.x < 320) handL = seen[0]; else handR = seen[0];
  }

  // steer
  let L = handL && handL.wrist, R = handR && handR.wrist;
  if (!(L && R) && poses.length > 0) {
    const a = poses[0].left_wrist, b = poses[0].right_wrist;
    if (ok(a) && ok(b)) [L, R] = a.x < b.x ? [a, b] : [b, a];
  }
  if (L && R) {
    handsOn = true;
    const angle = degrees(atan2(R.y - L.y, R.x - L.x));
    const target = constrain(angle / MAX_STEER_DEG, -1, 1);
    steer = lerp(steer, abs(target) < 0.05 ? 0 : target, STEER_SMOOTH);
  } else {
    steer = lerp(steer, 0, 0.1);
  }

  // pinch
  const tapL = updatePinch(pinch.L, handL, now);
  const tapR = updatePinch(pinch.R, handR, now);

  if (pinch.L.on && pinch.R.on) pinch.L.consumed = pinch.R.consumed = true;

  if (baseline !== null && now - lastShift > SHIFT_COOLDOWN) {
    if (tapR) shift(+1);
    else if (tapL) shift(-1);
  }
}

function updatePinch(p, hand, now) {
  if (!hand) { p.on = false; p.ratio = null; return false; }
  const palm = max(dist(hand.wrist.x, hand.wrist.y, hand.middle_finger_mcp.x, hand.middle_finger_mcp.y), 1);
  p.ratio = dist(hand.thumb_tip.x, hand.thumb_tip.y, hand.index_finger_tip.x, hand.index_finger_tip.y) / palm;
  if (!p.on && p.ratio < PINCH_ON) {
    p.on = true; p.since = now; p.consumed = false;
  } else if (p.on && p.ratio > PINCH_OFF) {
    p.on = false;
    const held = now - p.since;
    return !p.consumed && held >= PINCH_MIN_MS && held <= PINCH_TAP_MS;
  }
  return false;
}

function shift(dir) {
  const next = constrain(gear + dir, 0, GEARS.length - 1);
  if (next === gear) return;
  gear = next;
  lastShift = millis();
  shiftFlash = millis();
}

// physics
function updateCar(dt) {
  let throttle = 0, brake = 0;
  if (lean > LEAN_DEADZONE)
    throttle = constrain(map(lean, LEAN_DEADZONE, LEAN_FULL_GAS, 0, 1), 0, 1);
  if (lean < -LEAN_DEADZONE)
    brake = constrain(map(lean, -LEAN_DEADZONE, -LEAN_FULL_BRAKE, 0, 1), 0, 1);
  if (baseline === null) { throttle = 0; brake = 0; }
  const pedal = throttle;
  if (!handsOn || raceState !== "race") throttle = 0;
  if (raceState === "finish") brake = max(brake, 0.2);

  const top = GEAR_TOP_MPH[gear] / MPH_PER_UNIT;
  let accel = 0;
  if (gear > 0 && speed < top) {
    const prevTop = GEAR_TOP_MPH[gear - 1] / MPH_PER_UNIT;
    const pull = gear > 1 ? constrain(map(speed, 0, prevTop, 0.6, 1), 0.6, 1) : 1;
    accel = throttle * GEAR_ACCEL[gear] * pull;
  }

  const drag = DRAG * min(1, speed / 5) + speed * 0.02;
  speed += (accel - brake * BRAKE - drag) * dt;
  if (gear > 0 && speed > top) speed = max(top, speed - ENGINE_BRAKE * dt);
  if (!handsOn) speed -= 12 * dt;

  offRoad = abs(playerX) > 1;
  if (offRoad) speed -= speed * 0.9 * dt;
  speed = constrain(speed, 0, MAX_SPEED);

  const revving = gear === 0 || (raceState === "countdown" && speed < 1);
  const rpmTarget = revving ? 0.12 + pedal * 0.8 : 0.15 + 0.85 * constrain(speed / top, 0, 1);
  rpm = lerp(rpm, rpmTarget, 0.12);

  distance += speed * dt;
  roadCurve = curveAt(distance);

  const s = speed / MAX_SPEED;
  playerX += steer * s * 1.8 * dt;
  playerX -= roadCurve * s * s * 1.1 * dt;
  playerX = constrain(playerX, -2.2, 2.2);

  skyOffset += roadCurve * s * 60 * dt;
  shake = offRoad && speed > 2 ? 1 + 3 * s : 0;
}

// race
function updateRace(dt) {
  if (baseline === null) return;
  stateT += dt;
  if (raceState === "calibrate") {
    setState("countdown");
  } else if (raceState === "countdown" && stateT >= COUNTDOWN_S) {
    setState("race");
    raceTime = 0;
  } else if (raceState === "race") {
    raceTime += dt;
    if (distance >= TRACK_LEN) {
      finishTime = raceTime;
      newBest = bestTime === null || finishTime < bestTime;
      if (newBest) bestTime = finishTime;
      setState("finish");
    }
  } else if (raceState === "finish" && stateT >= RESTART_S) {
    restartRace();
  }
}

function setState(s) { raceState = s; stateT = 0; }

function restartRace() {
  speed = 0; distance = 0; playerX = 0; roadCurve = 0;
  skyOffset = 0; shake = 0; offRoad = false;
  gear = 0; rpm = 0;
  setState("countdown");
}

function curveAt(d) {
  let start = 0;
  for (const [len, k] of TRACK) {
    if (d < start + len) {
      if (k === 0) return 0;
      const u = d - start;
      const e = constrain(min(u, len - u) / CURVE_EASE, 0, 1);
      return k * e * e * (3 - 2 * e);
    }
    start += len;
  }
  return 0;
}

function computeOffsets() {
  let x = 0, slope = 0;
  for (let i = 0; i < LOOK_N; i++) {
    offs[i] = x;
    slope += curveAt(distance + i * LOOK_STEP) * CURVE_SCALE * LOOK_STEP;
    x += slope * LOOK_STEP;
  }
  offSlope = slope;
}

function offsetAt(t) {
  if (t <= 0) return 0;
  const f = t / LOOK_STEP;
  if (f >= LOOK_N - 1) return offs[LOOK_N - 1] + offSlope * (t - (LOOK_N - 1) * LOOK_STEP);
  const i = floor(f);
  return lerp(offs[i], offs[i + 1], f - i);
}

// render world
function roadHalf(p) { return width * 0.45 * p + 1; }
function roadCenter(p) {
  return width / 2 + (offsetAt(CAM_DEPTH / p - CAM_DEPTH) - playerX) * roadHalf(p);
}

function makeSky() {
  const g = createGraphics(width, ceil(horizonY) + 2);
  g.noStroke();
  for (let y = 0; y < g.height; y++) {
    const t = y / g.height;
    const c = t < 0.6
      ? lerpColor(C.skyTop, C.skyMid, t / 0.6)
      : lerpColor(C.skyMid, C.skyLow, (t - 0.6) / 0.4);
    g.fill(c);
    g.rect(0, y, width, 1);
  }
  return g;
}

function drawSunAndClouds() {
  const sx = width * 0.72 + roadCurve * width * 0.05, sy = 110;
  noStroke();
  for (let r = 90; r > 0; r -= 10) {
    fill(255, 250, 220, map(r, 90, 0, 0, 30));
    circle(sx, sy, r * 2);
  }
  fill(255, 252, 235);
  circle(sx, sy, 40);
  const span = width + 300;
  for (const c of clouds) {
    const x = (((c.x - skyOffset * 0.25) % span) + span) % span - 150;
    fill(255, 235);
    ellipse(x, c.y, c.s * 1.6, c.s * 0.5);
    ellipse(x - c.s * 0.4, c.y + c.s * 0.06, c.s * 0.9, c.s * 0.42);
    ellipse(x + c.s * 0.35, c.y - c.s * 0.1, c.s * 0.8, c.s * 0.56);
  }
}

function drawHills() {
  noStroke();
  fill(C.hillFar);
  beginShape();
  vertex(0, horizonY);
  for (let x = 0; x <= width; x += 16) {
    vertex(x, horizonY - 8 - noise((x + skyOffset * 0.4) * 0.004, 10) * 40);
  }
  vertex(width, horizonY);
  endShape(CLOSE);

  fill(C.hillNear);
  beginShape();
  vertex(0, horizonY + 1);
  for (let x = 0; x <= width; x += 16) {
    vertex(x, horizonY - noise((x + skyOffset) * 0.006, 50) * 22);
  }
  vertex(width, horizonY + 1);
  endShape(CLOSE);
}

function drawRoad() {
  noStroke();
  const step = 2;
  let prev = null;
  for (let y = horizonY; y < height; y += step) {
    const p = (y - horizonY) / (height - horizonY);
    if (p < 0.004) continue;
    const z = CAM_DEPTH / p;
    const pos = distance + z - CAM_DEPTH;
    const band = floor((z + distance) / SEG) % 2 === 0;
    const fog = pow(1 - p, 6);
    const F = (c, a = 0.85) => lerpColor(c, C.fog, fog * a);
    const cx = roadCenter(p), hw = roadHalf(p), h = step + 1;

    fill(F(band ? C.grassA : C.grassB, 0.55));
    rect(-10, y, width + 20, h);

    if (abs(curveAt(pos)) > 0.2) {
      const kw = hw * 0.09;
      fill(F(band ? C.kerbA : C.kerbB));
      rect(cx - hw - kw, y, (hw + kw) * 2, h);
    }

    fill(F(band ? C.roadA : C.roadB, 0.7));
    rect(cx - hw, y, hw * 2, h);
    fill(F(C.line));
    rect(cx - hw * 0.97, y, hw * 0.025, h);
    rect(cx + hw * 0.945, y, hw * 0.025, h);

    if (pos >= TRACK_LEN && pos < TRACK_LEN + 4) {
      const row = floor((pos - TRACK_LEN) / 2) % 2, n = 10, sq = (hw * 2) / n;
      for (let i = 0; i < n; i++) {
        fill(F((i + row) % 2 ? color(240) : color(20)));
        rect(cx - hw + i * sq, y, sq + 1, h);
      }
    } else if (pos >= 0 && pos < 1.5) {
      fill(F(color(240)));
      rect(cx - hw, y, hw * 2, h);
    }

    const wx = hw * 2.4, wh = hw * 0.16;
    if (prev) {
      fill(F(band ? C.wallA : C.wallB));
      for (const sgn of [-1, 1]) {
        const x0 = prev.cx + sgn * prev.wx, x1 = cx + sgn * wx;
        quad(x0, prev.y - prev.wh, x1, y - wh, x1, y + 1, x0, prev.y + 1);
      }
    }
    prev = { cx, wx, wh, y };
  }
}

function drawFinishGantry() {
  const ahead = TRACK_LEN - distance;
  if (ahead <= 0.5 || ahead > 600) return;
  const p = CAM_DEPTH / (ahead + CAM_DEPTH);
  const y = horizonY + p * (height - horizonY);
  const cx = roadCenter(p), hw = roadHalf(p);
  const fog = pow(1 - p, 5);
  const postH = hw * 0.9, bannerH = hw * 0.22, left = cx - hw * 1.2, right = cx + hw * 1.2;
  noStroke();
  fill(lerpColor(color("#1a1d2b"), C.fog, fog * 0.8));
  rect(left - hw * 0.03, y - postH, hw * 0.06, postH);
  rect(right - hw * 0.03, y - postH, hw * 0.06, postH);
  const n = 16, sq = (right - left) / n;
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < n; i++) {
      fill(lerpColor((i + r) % 2 ? color(235) : color(15), C.fog, fog * 0.8));
      rect(left + i * sq, y - postH + r * bannerH / 2, sq + 0.5, bannerH / 2 + 0.5);
    }
  }
  fill(lerpColor(color(C.accent), C.fog, fog * 0.8));
  rect(left, y - postH - bannerH * 0.9, right - left, bannerH * 0.9);
  fill(lerpColor(color(10), C.fog, fog * 0.6));
  textAlign(CENTER, CENTER); textStyle(BOLD); textSize(max(bannerH * 0.6, 1));
  text("FINISH", cx, y - postH - bannerH * 0.45);
  textStyle(NORMAL);
}

function drawTrees() {
  const first = ceil(distance / TREE_SPACING);
  for (let k = 24; k >= 0; k--) {
    const idx = first + k;
    const rel = idx * TREE_SPACING - distance;
    if (rel < CAM_DEPTH * 0.95) continue;
    const p = CAM_DEPTH / rel;
    const y = horizonY + p * (height - horizonY);
    const side = idx % 2 === 0 ? -1 : 1;
    const x = roadCenter(p) + side * roadHalf(p) * (3.0 + (idx % 3) * 0.4);
    const s = p * 300;
    const fog = pow(1 - p, 5);
    noStroke();
    fill(lerpColor(C.trunk, C.fog, fog * 0.85));
    rect(x - s * 0.04, y - s * 0.45, s * 0.08, s * 0.45);
    fill(lerpColor(C.leaf, C.fog, fog * 0.85));
    ellipse(x, y - s * 0.6, s * 0.5, s * 0.45);
  }
  drawGrandstand(60, -1);
  drawGrandstand(TRACK_LEN - 50, -1);
  drawGrandstand(TRACK_LEN - 20, 1);
}

function drawGrandstand(pos, side) {
  const rel = pos - distance + CAM_DEPTH;
  if (rel < CAM_DEPTH * 1.1 || rel > 500) return;
  const p = CAM_DEPTH / rel;
  const y = horizonY + p * (height - horizonY);
  const hw = roadHalf(p), fog = pow(1 - p, 5);
  const w = hw * 2.2, h = hw * 0.9;
  const x = roadCenter(p) + side * hw * 2.6 + (side < 0 ? -w : 0);
  const F = (c) => lerpColor(c, C.fog, fog * 0.85);
  noStroke();
  fill(F(color("#9aa3ad"))); rect(x, y - h, w, h);
  const crowd = [color("#e8e8e8"), color("#d8262e"), color("#1f56b8"), color("#f2c230")];
  for (let r = 0; r < 4; r++) {
    for (let i = 0; i < 12; i++) {
      fill(F(crowd[(i * 3 + r * 5) % 4]));
      rect(x + w * 0.04 + i * w * 0.08, y - h * 0.9 + r * h * 0.2, w * 0.07, h * 0.12);
    }
  }
  fill(F(color("#3b4048"))); rect(x - w * 0.03, y - h * 1.12, w * 1.06, h * 0.14);
}

// render cockpit
const DASH_Y = 400;

function drawCockpit() {
  noStroke();
  fill(C.cabin);

  rect(0, 0, width, 24);
  quad(30, 0, 92, 0, 248, DASH_Y + 10, 196, DASH_Y + 10);
  quad(width - 30, 0, width - 92, 0, width - 248, DASH_Y + 10, width - 196, DASH_Y + 10);

  stroke(C.cabin); strokeWeight(6);
  line(width / 2, 20, width / 2, 34);
  noStroke();
  fill(20);
  rect(width / 2 - 125, 30, 250, 52, 26);
  drawingContext.save();
  drawingContext.beginPath();
  drawingContext.roundRect(width / 2 - 119, 35, 238, 42, 21);
  drawingContext.clip();
  fill(C.skyMid); rect(width / 2 - 119, 35, 238, 22);
  fill(C.skyLow); rect(width / 2 - 119, 52, 238, 5);
  fill(C.grassA); rect(width / 2 - 119, 57, 238, 20);
  fill(C.roadA);
  const mx = width / 2 + playerX * 30;
  quad(mx - 4, 57, mx + 4, 57, mx + 60, 77, mx - 60, 77);
  drawingContext.restore();

  fill(C.cabin);
  beginShape();
  vertex(0, height);
  vertex(0, DASH_Y + 20);
  bezierVertex(width * 0.25, DASH_Y - 12, width * 0.75, DASH_Y - 12, width, DASH_Y + 20);
  vertex(width, height);
  endShape(CLOSE);
  stroke(255, 210, 63, 60); strokeWeight(1.5); noFill();
  bezier(0, DASH_Y + 20, width * 0.25, DASH_Y - 12, width * 0.75, DASH_Y - 12, width, DASH_Y + 20);

  drawTach(width * 0.27, 470);
  drawConsole(width * 0.5 + 12, 404);
  drawWheel(width * 0.27, height + 60);
}

function drawTach(x, y) {
  const r = 62, a0 = PI * 0.8, span = PI * 1.4;
  noFill();
  stroke(60); strokeWeight(6);
  arc(x, y, r * 2, r * 2, a0, a0 + span);
  stroke(70, 30, 30); strokeWeight(6);
  arc(x, y, r * 2, r * 2, a0 + span * 0.85, a0 + span);
  stroke(rpm > 0.85 ? C.red : C.accent);
  arc(x, y, r * 2, r * 2, a0, a0 + span * constrain(rpm, 0.01, 1));
  stroke(90); strokeWeight(2);
  for (let i = 0; i <= 7; i++) {
    const a = a0 + (i / 7) * span;
    line(x + cos(a) * (r - 14), y + sin(a) * (r - 14), x + cos(a) * (r - 8), y + sin(a) * (r - 8));
  }
}

function drawConsole(x, y) {
  const w = 176, h = 132;
  fill(8); stroke(50); strokeWeight(1);
  rect(x, y, w, h, 10);
  noStroke();
  if (video && mlReady) {
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.roundRect(x + 3, y + 3, w - 6, h - 6, 8);
    drawingContext.clip();
    tint(255, 170);
    image(video, x + 3, y + 3, w - 6, h - 6);
    noTint();
    drawFacePoints(x + 3, y + 3, (w - 6) / 640, (h - 6) / 480, 1.3);
    drawHandPoints(x + 3, y + 3, (w - 6) / 640, (h - 6) / 480, 1.2);
    drawingContext.restore();

    fill(0, 170); rect(x + 3, y + h - 22, w - 6, 19, 0, 0, 8, 8);
    textSize(10); textStyle(BOLD); textAlign(CENTER, CENTER);
    if (baseline === null) { fill(200); text("FACE SIZE: CALIBRATING", x + w / 2, y + h - 12); }
    else {
      const pct = round(lean * 100);
      fill(lean > LEAN_DEADZONE ? C.ok : lean < -LEAN_DEADZONE ? C.red : color(230));
      text(`FACE SIZE ${pct >= 0 ? "+" : ""}${pct}%`, x + w / 2, y + h - 12);
    }
    textStyle(NORMAL);
  } else {
    fill(120); textAlign(CENTER, CENTER); textSize(11);
    text("NO CAMERA", x + w / 2, y + h / 2);
  }
  fill(0, 150); rect(x + 3, y + 3, 92, 15, 8, 0, 8, 0);
  fill(190); textSize(8); textAlign(LEFT, CENTER);
  text("DRIVER MONITOR", x + 9, y + 11);
}

function drawWheel(x, y) {
  push();
  translate(x, y);
  rotate(radians(steer * 90));
  const r = 200;
  noFill();
  stroke(22); strokeWeight(26);
  circle(0, 0, r * 2);
  stroke(55); strokeWeight(2);
  circle(0, 0, r * 2 - 22);
  stroke(C.accent); strokeWeight(26);
  arc(0, 0, r * 2, r * 2, -HALF_PI - 0.05, -HALF_PI + 0.05);
  strokeWeight(26);
  stroke(pinch.L.on ? C.accent : handsOn ? C.ok : color(70));
  arc(0, 0, r * 2, r * 2, radians(-150) - 0.12, radians(-150) + 0.12);
  stroke(pinch.R.on ? C.accent : handsOn ? C.ok : color(70));
  arc(0, 0, r * 2, r * 2, radians(-30) - 0.12, radians(-30) + 0.12);
  stroke(24); strokeWeight(20);
  line(-r + 10, 0, -40, 0);
  line(r - 10, 0, 40, 0);
  noStroke(); fill(26);
  circle(0, 0, 110);
  pop();
}

// render HUD & shift gauge
function drawHUD() {
  const x = 138, y = 86, w = 180;
  noStroke();
  fill(0, 175);
  rect(x, y, w, 60, 10);
  fill(245); textAlign(LEFT, TOP);
  textSize(26); textStyle(BOLD);
  const mph = String(round(speed * MPH_PER_UNIT));
  text(mph, x + 12, y + 6);
  const mw = textWidth(mph);
  textStyle(NORMAL); textSize(9); fill(170);
  text("MPH", x + 18 + mw, y + 20);
  fill(170); textSize(8);
  text("BRAKE", x + 12, y + 37);
  textAlign(RIGHT, TOP); text("GAS", x + w - 12, y + 37);
  const v = constrain(lean / LEAN_FULL_GAS, -1, 1), bx = x + 12, bw = w - 24, mid = bx + bw / 2;
  fill(255, 40);
  rect(bx, y + 49, bw, 4, 2);
  fill(v >= 0 ? C.ok : C.red);
  if (v >= 0) rect(mid, y + 49, (bw / 2) * v, 4, 2);
  else rect(mid + (bw / 2) * v, y + 49, (-bw / 2) * v, 4, 2);
}

function drawShiftGauge(x, y) {
  const w = 156, h = 100;
  fill(8); stroke(50); strokeWeight(1);
  rect(x, y, w, h, 10);
  noStroke();

  const flash = constrain(1 - (millis() - shiftFlash) / 400, 0, 1);
  fill(lerpColor(color(245), C.accent, flash));
  textAlign(LEFT, CENTER); textStyle(BOLD); textSize(34 + flash * 6);
  text(GEARS[gear], x + 14, y + 30);
  textStyle(NORMAL);

  fill(150); textSize(9); textAlign(RIGHT, TOP);
  text("GEAR", x + w - 12, y + 10);
  if (rpm > 0.85 && gear > 0 && gear < GEARS.length - 1) {
    fill(C.accent); textStyle(BOLD);
    text("SHIFT UP", x + w - 12, y + 24);
    textStyle(NORMAL);
  }

  const gx = x + 14, gw = (w - 28) / GEARS.length;
  textSize(11); textAlign(CENTER, CENTER);
  for (let i = 0; i < GEARS.length; i++) {
    const cx = gx + gw * i + gw / 2;
    if (i === gear) { fill(255, 30); rect(gx + gw * i + 2, y + 54, gw - 4, 18, 5); fill(255); }
    else fill(110);
    text(GEARS[i], cx, y + 63);
  }

  const bx = x + 14, by = y + 82, bw = w - 28;
  fill(255, 30); rect(bx, by, bw, 5, 3);
  fill(90, 35, 35); rect(bx + bw * 0.85, by, bw * 0.15, 5, 3);
  fill(rpm > 0.85 ? C.red : C.accent);
  rect(bx, by, bw * constrain(rpm, 0, 1), 5, 3);
  fill(110); textSize(8); textAlign(LEFT, TOP);
  text("RPM", bx, by + 8);
}

// render race HUD
function fmtTime(t) {
  const m = floor(t / 60), sec = t - m * 60;
  return m + ":" + (sec < 10 ? "0" : "") + sec.toFixed(1);
}

function drawRaceHUD() {
  if (baseline === null) return;
  noStroke();

  fill(0, 175); rect(138, 34, 180, 46, 10);
  fill(150); textSize(9); textAlign(LEFT, TOP);
  text("TIME", 150, 42);
  text("BEST " + (bestTime === null ? "-" : fmtTime(bestTime)), 230, 42);
  fill(245); textSize(20); textStyle(BOLD);
  const t = raceState === "finish" ? finishTime : raceState === "race" ? raceTime : 0;
  text(fmtTime(t), 150, 54);
  textStyle(NORMAL);

  const prog = constrain(distance / TRACK_LEN, 0, 1);
  fill(0, 175); rect(642, 34, 180, 46, 10);
  fill(150); textSize(9); textAlign(LEFT, TOP);
  text("TRACK", 654, 42);
  textAlign(RIGHT, TOP); text(round(prog * 100) + "%", 810, 42);
  fill(255, 40); rect(654, 62, 156, 6, 3);
  fill(C.ok); rect(654, 62, 156 * prog, 6, 3);
  for (let i = 0; i < 4; i++) {
    fill(i % 2 ? 230 : 30);
    rect(806, 58 + i * 3.5, 4, 3.5);
  }

  if (raceState === "race") {
    for (let a = 15; a <= 110; a += 5) {
      const k = curveAt(distance + a);
      if (abs(k) > 0.3) {
        const sharp = abs(trackK(distance + a)) >= 1.2 ? "SHARP " : "";
        const label = k > 0 ? sharp + "RIGHT CURVE  >>>" : "<<<  " + sharp + "LEFT CURVE";
        textSize(12); textStyle(BOLD);
        const w = textWidth(label) + 28;
        fill(0, 175); rect(166, 152, w, 26, 13);
        fill(C.accent); textAlign(LEFT, CENTER);
        text(label, 180, 165);
        textStyle(NORMAL);
        break;
      }
    }
  }

  if (raceState === "countdown" || (raceState === "race" && stateT < 1)) {
    const label = raceState === "race" ? "GO!" : String(COUNTDOWN_S - floor(stateT));
    const f = stateT % 1;
    textAlign(CENTER, CENTER); textStyle(BOLD); textSize(84 - f * 16);
    fill(0, 110 * (1 - f * 0.6));
    text(label, width / 2 + 3, 218);
    fill(raceState === "race" ? C.ok : color(255, 255 * (1 - f * 0.6)));
    text(label, width / 2, 215);
    textStyle(NORMAL);
  }

  if (raceState === "finish") {
    const x = width / 2, y = 150;
    fill(0, 190); rect(x - 170, y, 340, 140, 16);
    fill(C.accent); textAlign(CENTER, TOP); textStyle(BOLD); textSize(14);
    text("FINISH", x, y + 16);
    fill(255); textSize(42);
    text(fmtTime(finishTime), x, y + 38);
    textStyle(NORMAL); textSize(13);
    fill(newBest ? C.ok : color(180));
    text(newBest ? "New best time!" : "Best: " + fmtTime(bestTime), x, y + 90);
    fill(140); textSize(11);
    text("Next race in " + ceil(RESTART_S - stateT), x, y + 112);
  }
}

function trackK(d) {
  let start = 0;
  for (const [len, k] of TRACK) {
    if (d < start + len) return k;
    start += len;
  }
  return 0;
}

// render pop-up messages
function drawMessages() {
  let msg = null, col = color(255);
  if (!mlReady) {
    msg = "ml5 didn't load: check your internet connection";
  } else if (poses.length === 0 && handResults.length === 0) {
    msg = "Looking for you... sit in view with your hands up";
  } else if (baseline === null) {
    msg = "Sit back and relax, hands at 10 & 2";
    noStroke(); fill(255, 50);
    rect(width / 2 - 100, 150, 200, 4, 2);
    fill(C.ok);
    rect(width / 2 - 100, 150, 200 * (calib ? calib.eye.length : 0) / CALIB_FRAMES, 4, 2);
  } else if (raceState === "finish") {
    msg = null;
  } else if (raceState === "countdown") {
    msg = gear === 0 ? "Pinch your right hand to shift into 1st" : "Lean in at GO";
  } else if (!handsOn) {
    msg = "HANDS ON WHEEL";
    col = C.accent;
  } else if (gear === 0) {
    msg = "In neutral: pinch your right hand to shift up";
  }
  if (offRoad && speed > 2 && !msg) { msg = "Off road"; col = color(255, 200); }
  if (!msg) return;
  textAlign(CENTER, CENTER); textSize(16); textStyle(BOLD);
  noStroke(); fill(0, 120);
  rect(width / 2 - textWidth(msg) / 2 - 16, 106, textWidth(msg) + 32, 34, 17);
  fill(col);
  text(msg, width / 2, 123);
  textStyle(NORMAL);
}

// debug overlay
function drawFacePoints(ox, oy, sx, sy, sz) {
  if (poses.length === 0) return;
  const p = poses[0];
  const P = (k) => ({ x: ox + p[k].x * sx, y: oy + p[k].y * sy });
  strokeWeight(1.5 * sz);
  if (ok(p.left_ear) && ok(p.right_ear)) {
    const a = P("left_ear"), b = P("right_ear");
    stroke(C.accent); line(a.x, a.y, b.x, b.y);
    noStroke(); fill(C.accent); circle(a.x, a.y, 6 * sz); circle(b.x, b.y, 6 * sz);
  }
  if (ok(p.left_eye) && ok(p.right_eye)) {
    const a = P("left_eye"), b = P("right_eye");
    stroke(255); strokeWeight(1.5 * sz); line(a.x, a.y, b.x, b.y);
    noStroke(); fill(255); circle(a.x, a.y, 5 * sz); circle(b.x, b.y, 5 * sz);
  }
}

function drawHandPoints(ox, oy, sx, sy, sz) {
  for (const [hand, p] of [[handL, pinch.L], [handR, pinch.R]]) {
    if (!hand) continue;
    const P = (k) => ({ x: ox + hand[k].x * sx, y: oy + hand[k].y * sy });
    const w = P("wrist"), t = P("thumb_tip"), i = P("index_finger_tip");
    stroke(p.on ? C.accent : color(255, 180)); strokeWeight(2 * sz);
    line(t.x, t.y, i.x, i.y);
    noStroke();
    fill(C.ok); circle(w.x, w.y, 7 * sz);
    fill(p.on ? C.accent : color(255)); circle(t.x, t.y, 5 * sz); circle(i.x, i.y, 5 * sz);
  }
  if (handL && handR) {
    stroke(C.ok); strokeWeight(2 * sz);
    line(ox + handL.wrist.x * sx, oy + handL.wrist.y * sy, ox + handR.wrist.x * sx, oy + handR.wrist.y * sy);
  }
}

function fmt(v) { return v === null || v === undefined ? "-" : (v >= 0 ? "+" : "") + v.toFixed(2); }

function drawDebug() {
  const w = 480, h = 360, x = width / 2 - w / 2, y = 60;
  fill(0, 200); noStroke();
  rect(x - 10, y - 10, w + 20, h + 70, 12);
  if (video && mlReady) {
    image(video, x, y, w, h);
    drawFacePoints(x, y, w / 640, h / 480, 2);
    drawHandPoints(x, y, w / 640, h / 480, 2);
  }
  fill(255); textAlign(LEFT, TOP); textSize(12);
  text(
    `lean ${fmt(lean)}  eyes ${face.eye ? face.eye.toFixed(0) : "-"}px  ears ${face.ear ? face.ear.toFixed(0) : "-"}px  yaw ${fmt(face.yaw)}\n` +
    `pinch L ${fmt(pinch.L.ratio)}  R ${fmt(pinch.R.ratio)}  gear ${GEARS[gear]}  rpm ${rpm.toFixed(2)}  steer ${fmt(steer)}  fps ${round(frameRate())}`,
    x, y + h + 12
  );
}