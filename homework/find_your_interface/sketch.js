// Air Steering
// Keys: arrows = keyboard drive, D = debug view, C = recalibrate, R = reset
//use handpose, add gear shift, use eyes/ears for aceleration

// ---------- TUNING ----------
const CONF = 0.25;
const MAX_STEER_DEG = 40;
const STEER_SMOOTH = 0.25;
const GAS_SMOOTH = 0.15;
const BRAKE_SMOOTH = 0.5;
const HANDS_DEADZONE = 0.05;
const HANDS_FULL_GAS = 0.2;
const HANDS_FULL_BRAKE = 0.1;
const CALIB_FRAMES = 45;
const INTRO_MS = 4000;

const MAX_SPEED = 50;
const ACCEL = 22;
const BRAKE = 150;
const DRAG = 3;
const MPH_PER_UNIT = 2;

const CAM_DEPTH = 5;
const SEG = 3;
const TREE_SPACING = 9;

// ---------- STATE ----------
let video, bodyPose;
let poses = [];
let mlReady = false;

let steer = 0;
let gas = 0;
let handsOn = false;
let bodySeen = false;
let usingKeys = false;
let baseline = null;
let calib = null;
let introUntil = 0;
let debug = false;

let speed = 0, distance = 0, playerX = 0, curve = 0;
let skyOffset = 0, shake = 0, offRoad = false;
let horizonY, skyG;

const C = {};

function preload() {
  if (typeof ml5 !== "undefined") {
    bodyPose = ml5.bodyPose("MoveNet", { flipped: true });
  }
}

function setup() {
  createCanvas(960, 540);
  horizonY = height * 0.5;
  textFont("Inter");
  if (document.fonts) {
    document.fonts.load('400 16px "Inter"');
    document.fonts.load('700 16px "Inter"');
  }

  C.skyTop = color("#030716");
  C.skyMid = color("#0b1a45");
  C.skyLow = color("#1d3a78");
  C.pink = color("#b8608a");
  C.haze = color("#ef9359");
  C.fog = color("#162a5a");
  C.moon = color("#e6ebf7");
  C.hillFar = color("#12224a");
  C.hillNear = color("#0b1733");
  C.grassA = color("#0d1f2e");
  C.grassB = color("#0b1b29");
  C.roadA = color("#24273a");
  C.roadB = color("#212436");
  C.rumbleA = color("#c4cbdd");
  C.rumbleB = color("#7c3a58");
  C.lane = color("#dfe5f2");
  C.headlight = color("#5a6080");
  C.cabin = color("#07080d");
  C.accent = color("#ff9a4d");
  C.ok = color("#7fe0c4");

  skyG = makeSky();

  if (bodyPose) {
    video = createCapture(VIDEO, { flipped: true });
    video.size(640, 480);
    video.hide();
    bodyPose.detectStart(video, (results) => (poses = results));
    mlReady = true;
  }
}

function draw() {
  const dt = min(deltaTime / 1000, 0.05);

  readKeyboard();
  if (!usingKeys) readBody();

  updateCar(dt);

  push();
  if (shake > 0) translate(random(-shake, shake), random(-shake, shake));
  image(skyG, 0, 0);
  drawMoon();
  drawHills();
  drawRoad();
  drawTrees();
  pop();

  drawCockpit();
  drawHUD();
  if (debug) drawDebug();
  drawMessages();
  drawResetButton();
}

// ---------- 1. INPUT ----------
function readBody() {
  bodySeen = false;
  handsOn = false;
  if (poses.length === 0) {
    steer = lerp(steer, 0, 0.1);
    gas = lerp(gas, 0, 0.1);
    return;
  }
  const p = poses[0];

  // GAS: hand width vs. baseline
  readGas(p);

  // STEER: angle between wrists
  const a = p.left_wrist, b = p.right_wrist;
  if (a.confidence > CONF && b.confidence > CONF) {
    handsOn = true;
    const [L, R] = a.x < b.x ? [a, b] : [b, a];
    const angle = degrees(atan2(R.y - L.y, R.x - L.x));
    const target = constrain(angle / MAX_STEER_DEG, -1, 1);
    steer = lerp(steer, abs(target) < 0.05 ? 0 : target, STEER_SMOOTH);
  } else {
    steer = lerp(steer, 0, 0.1);
  }
}

function avg(a) { return a.reduce((x, y) => x + y, 0) / a.length; }

function readGas(p) {
  const a = p.left_wrist, b = p.right_wrist;
  bodySeen = a.confidence > CONF && b.confidence > CONF;
  if (!bodySeen) return;
  const hands = dist(a.x, a.y, b.x, b.y);

  if (baseline === null) {
    if (!calib) calib = [];
    calib.push(hands);
    if (calib.length >= CALIB_FRAMES) {
      baseline = avg(calib);
      introUntil = millis() + INTRO_MS;
    }
    return;
  }

  // wider than baseline = gas, narrower = brake (brake reacts faster)
  const target = (hands - baseline) / baseline;
  gas = lerp(gas, target, target < gas ? BRAKE_SMOOTH : GAS_SMOOTH);
}

function readKeyboard() {
  const l = keyIsDown(LEFT_ARROW), r = keyIsDown(RIGHT_ARROW);
  const u = keyIsDown(UP_ARROW), d = keyIsDown(DOWN_ARROW);
  const anyKey = l || r || u || d;
  usingKeys = anyKey || !mlReady;
  if (!usingKeys) return;
  handsOn = true;
  steer = lerp(steer, (r ? 1 : 0) - (l ? 1 : 0), 0.12);
  gas = lerp(gas, u ? 0.3 : d ? -0.3 : 0, 0.3);
}

function keyPressed() {
  if (key === "d" || key === "D") debug = !debug;
  if (key === "c" || key === "C") { baseline = null; calib = null; gas = 0; }
  if (key === "r" || key === "R") resetSim();
}

// ---------- RESET ----------
const resetBtn = { x: 820, y: 478, w: 112, h: 36 };

function overReset() {
  return mouseX > resetBtn.x && mouseX < resetBtn.x + resetBtn.w &&
         mouseY > resetBtn.y && mouseY < resetBtn.y + resetBtn.h;
}

function mousePressed() {
  if (overReset()) resetSim();
}

function resetSim() {
  speed = 0; distance = 0; playerX = 0; curve = 0;
  skyOffset = 0; shake = 0; offRoad = false;
  steer = 0; gas = 0;
  baseline = null; calib = null; introUntil = 0;
}

function drawResetButton() {
  const b = resetBtn, hover = overReset();
  cursor(hover ? HAND : ARROW);
  stroke(255, hover ? 120 : 60); strokeWeight(1);
  fill(255, hover ? 40 : 15);
  rect(b.x, b.y, b.w, b.h, b.h / 2);
  noStroke(); fill(hover ? 255 : 210);
  textAlign(CENTER, CENTER); textSize(12); textStyle(BOLD);
  text("RESET", b.x + b.w / 2 - 8, b.y + b.h / 2);
  textStyle(NORMAL); fill(140); textSize(10);
  text("R", b.x + b.w / 2 + 26, b.y + b.h / 2);
}

// ---------- 2. PHYSICS ----------
function updateCar(dt) {
  let throttle = 0, brake = 0;
  if (gas > HANDS_DEADZONE)
    throttle = constrain(map(gas, HANDS_DEADZONE, HANDS_FULL_GAS, 0, 1), 0, 1);
  if (gas < -HANDS_DEADZONE)
    brake = constrain(map(gas, -HANDS_DEADZONE, -HANDS_FULL_BRAKE, 0, 1), 0, 1);

  const calibrated = usingKeys || baseline !== null;
  if (!handsOn || !calibrated) throttle = 0;

  speed += (throttle * ACCEL - brake * BRAKE - DRAG - speed * 0.04) * dt;
  if (!handsOn) speed -= 12 * dt;

  offRoad = abs(playerX) > 1;
  if (offRoad) speed -= speed * 0.9 * dt;
  speed = constrain(speed, 0, MAX_SPEED);

  distance += speed * dt;

  curve = (noise(distance * 0.003) - 0.5) * 2.4;

  const s = speed / MAX_SPEED;
  playerX += steer * s * 1.8 * dt;
  playerX -= curve * s * s * 1.1 * dt;
  playerX = constrain(playerX, -2.2, 2.2);

  skyOffset += curve * s * 60 * dt;
  shake = offRoad && speed > 2 ? 1 + 3 * s : 0;
}

// ---------- 3. RENDER: WORLD ----------
function roadHalf(p) { return width * 0.45 * p + 1; }
function roadCenter(p) {
  const t = 1 - p;
  return width / 2 + curve * t * t * width * 0.32 - playerX * roadHalf(p);
}

function makeSky() {
  const g = createGraphics(width, ceil(horizonY) + 2);
  for (let y = 0; y < g.height; y++) {
    const t = y / g.height;
    let c;
    if (t < 0.5) c = lerpColor(C.skyTop, C.skyMid, t / 0.5);
    else if (t < 0.76) c = lerpColor(C.skyMid, C.skyLow, (t - 0.5) / 0.26);
    else if (t < 0.9) c = lerpColor(C.skyLow, C.pink, (t - 0.76) / 0.14);
    else c = lerpColor(C.pink, C.haze, (t - 0.9) / 0.1);
    g.stroke(c);
    g.line(0, y, width, y);
  }
  randomSeed(7);
  g.noStroke();
  for (let i = 0; i < 180; i++) {
    const y = random(g.height * 0.8);
    g.fill(255, random(80, 230) * (1 - y / (g.height * 0.8)));
    g.circle(random(width), y, random(0.8, 2.2));
  }
  randomSeed();
  return g;
}

function drawMoon() {
  const x = width * 0.68 + curve * width * 0.08, y = horizonY * 0.36;
  noStroke();
  for (let r = 70; r > 0; r -= 7) {
    fill(200, 215, 255, map(r, 70, 0, 0, 18));
    circle(x, y, r * 2);
  }
  fill(C.moon);
  circle(x, y, 34);
  fill(200, 208, 228);
  circle(x - 6, y - 4, 7);
  circle(x + 7, y + 5, 5);
}

function drawHills() {
  noStroke();
  fill(C.hillFar);
  beginShape();
  vertex(0, horizonY);
  for (let x = 0; x <= width; x += 16)
    vertex(x, horizonY - 10 - noise((x + skyOffset * 0.4) * 0.004, 10) * 50);
  vertex(width, horizonY);
  endShape(CLOSE);

  fill(C.hillNear);
  beginShape();
  vertex(0, horizonY + 1);
  for (let x = 0; x <= width; x += 16)
    vertex(x, horizonY - noise((x + skyOffset) * 0.006, 50) * 30);
  vertex(width, horizonY + 1);
  endShape(CLOSE);
}

function drawRoad() {
  noStroke();
  const step = 2;
  for (let y = horizonY; y < height; y += step) {
    const p = (y - horizonY) / (height - horizonY);
    if (p < 0.004) continue;
    const z = CAM_DEPTH / p;
    const band = floor((z + distance) / SEG) % 2 === 0;
    const fog = pow(1 - p, 6);

    const cx = roadCenter(p), hw = roadHalf(p), rw = hw * 0.07;

    const h = step + 1;
    const lit = pow(p, 2) * 0.35;
    fill(lerpColor(band ? C.grassA : C.grassB, C.fog, fog * 0.8));
    rect(-10, y, width + 20, h);
    fill(lerpColor(band ? C.rumbleA : C.rumbleB, C.fog, fog * 0.9));
    rect(cx - hw - rw, y, (hw + rw) * 2, h);
    fill(lerpColor(lerpColor(band ? C.roadA : C.roadB, C.headlight, lit), C.fog, fog * 0.7));
    rect(cx - hw, y, hw * 2, h);
    if (band) {
      fill(lerpColor(C.lane, C.fog, fog * 0.9));
      rect(cx - hw * 0.012, y, hw * 0.024, h);
    }
  }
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
    const x = roadCenter(p) + side * roadHalf(p) * (1.5 + (idx % 3) * 0.25);
    const s = p * 260;
    const fog = pow(1 - p, 5);
    noStroke();
    fill(lerpColor(color("#090e1e"), C.fog, fog * 0.85));
    rect(x - s * 0.04, y - s * 0.45, s * 0.08, s * 0.45);
    fill(lerpColor(color("#0c1a2a"), C.fog, fog * 0.85));
    ellipse(x, y - s * 0.6, s * 0.5, s * 0.45);
  }
}

// ---------- 3. RENDER: COCKPIT ----------
const DASH_Y = 400;

function drawCockpit() {
  noStroke();
  fill(C.cabin);

  // roof + A-pillars
  rect(0, 0, width, 24);
  quad(30, 0, 92, 0, 248, DASH_Y + 10, 196, DASH_Y + 10);
  quad(width - 30, 0, width - 92, 0, width - 248, DASH_Y + 10, width - 196, DASH_Y + 10);

  // rear-view mirror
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
  fill(C.pink); rect(width / 2 - 119, 52, 238, 3);
  fill(C.haze); rect(width / 2 - 119, 55, 238, 2);
  fill(C.grassA); rect(width / 2 - 119, 57, 238, 20);
  fill(C.roadA);
  const mx = width / 2 + playerX * 30;
  quad(mx - 4, 57, mx + 4, 57, mx + 60, 77, mx - 60, 77);
  drawingContext.restore();

  // dashboard
  fill(C.cabin);
  beginShape();
  vertex(0, height);
  vertex(0, DASH_Y + 20);
  bezierVertex(width * 0.25, DASH_Y - 12, width * 0.75, DASH_Y - 12, width, DASH_Y + 20);
  vertex(width, height);
  endShape(CLOSE);
  stroke(255, 160, 90, 60); strokeWeight(1.5); noFill();
  bezier(0, DASH_Y + 20, width * 0.25, DASH_Y - 12, width * 0.75, DASH_Y - 12, width, DASH_Y + 20);

  drawGauge(width * 0.27, 470);
  drawConsole(width * 0.5 + 40, 420);
  drawWheel(width * 0.27, height + 60);
}

function drawGauge(x, y) {
  const r = 62;
  noFill();
  stroke(60); strokeWeight(6);
  arc(x, y, r * 2, r * 2, PI * 0.8, PI * 2.2);
  stroke(C.accent);
  arc(x, y, r * 2, r * 2, PI * 0.8, PI * 0.8 + (speed / MAX_SPEED) * PI * 1.4);
  stroke(90); strokeWeight(2);
  for (let i = 0; i <= 7; i++) {
    const a = PI * 0.8 + (i / 7) * PI * 1.4;
    line(x + cos(a) * (r - 14), y + sin(a) * (r - 14), x + cos(a) * (r - 8), y + sin(a) * (r - 8));
  }
}

function drawConsole(x, y) {
  const w = 160, h = 120;
  fill(8); stroke(50); strokeWeight(1);
  rect(x, y, w, h, 10);
  noStroke();
  if (video && mlReady) {
    drawingContext.save();
    drawingContext.beginPath();
    drawingContext.roundRect(x + 4, y + 4, w - 8, h - 8, 7);
    drawingContext.clip();
    tint(255, 200);
    image(video, x + 4, y + 4, w - 8, h - 8);
    noTint();
    drawSkeleton(x + 4, y + 4, (w - 8) / 640, (h - 8) / 480, 1.5);
    drawingContext.restore();
  } else {
    fill(120); textAlign(CENTER, CENTER); textSize(11);
    text("NO CAMERA\nkeyboard mode", x + w / 2, y + h / 2);
  }
  fill(160); textSize(9); textAlign(LEFT, TOP);
  text("DRIVER MONITOR", x + 8, y + h + 4);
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
  stroke(handsOn ? C.ok : color(70)); strokeWeight(26);
  arc(0, 0, r * 2, r * 2, radians(-150) - 0.12, radians(-150) + 0.12);
  arc(0, 0, r * 2, r * 2, radians(-30) - 0.12, radians(-30) + 0.12);
  stroke(24); strokeWeight(20);
  line(-r + 10, 0, -40, 0);
  line(r - 10, 0, 40, 0);
  noStroke(); fill(26);
  circle(0, 0, 110);
  pop();
}

function drawHUD() {
  const x = width / 2, y = 340;
  noStroke();
  fill(0, 100);
  rect(x - 120, y - 34, 240, 66, 14);
  fill(245); textAlign(CENTER, CENTER);
  textSize(28); textStyle(BOLD);
  text(round(speed * MPH_PER_UNIT), x, y - 10);
  textStyle(NORMAL); textSize(9); fill(170);
  text("MPH", x, y + 9);
  text(usingKeys ? "KEYBOARD" : "BODY", x + 82, y - 20);
  const v = constrain(gas / 0.25, -1, 1);
  fill(255, 40);
  rect(x - 90, y + 20, 180, 4, 2);
  fill(v >= 0 ? C.ok : color("#ff6b5a"));
  if (v >= 0) rect(x, y + 20, 90 * v, 4, 2);
  else rect(x + 90 * v, y + 20, -90 * v, 4, 2);
  fill(200); textSize(9);
  textAlign(RIGHT, CENTER); text("BRAKE", x - 96, y + 22);
  textAlign(LEFT, CENTER); text("GAS", x + 96, y + 22);
}

function drawMessages() {
  let msg = null, col = color(255);
  if (mlReady && !usingKeys) {
    if (poses.length === 0) {
      msg = "Looking for you... hold your hands up at 10 & 2";
    } else if (baseline === null) {
      msg = "Sit back with hands at 10 & 2 to start";
      noStroke(); fill(255, 50);
      rect(width / 2 - 100, 150, 200, 4, 2);
      fill(C.ok);
      rect(width / 2 - 100, 150, 200 * (calib ? calib.length : 0) / CALIB_FRAMES, 4, 2);
    } else if (millis() < introUntil) {
      msg = "Sit forward to accelerate, hands at 10 & 2 to turn";
    } else if (!handsOn) {
      msg = "HANDS ON WHEEL";
      col = C.accent;
    }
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

// ---------- DEBUG (press D) ----------
function drawSkeleton(ox, oy, sx, sy, sz) {
  if (poses.length === 0) return;
  const p = poses[0];
  const pt = (k) => ({ x: ox + k.x * sx, y: oy + k.y * sy, ok: k.confidence > CONF });
  const parts = ["left_elbow", "right_elbow", "left_wrist", "right_wrist"];
  const P = {};
  parts.forEach((n) => (P[n] = pt(p[n])));
  stroke(255, 180); strokeWeight(2 * sz);
  [["left_elbow", "left_wrist"], ["right_elbow", "right_wrist"]].forEach(([a, b]) => {
    if (P[a].ok && P[b].ok) line(P[a].x, P[a].y, P[b].x, P[b].y);
  });
  if (P.left_wrist.ok && P.right_wrist.ok) {
    stroke(C.ok); strokeWeight(3 * sz);
    line(P.left_wrist.x, P.left_wrist.y, P.right_wrist.x, P.right_wrist.y);
  }
  noStroke();
  parts.forEach((n) => {
    if (!P[n].ok) return;
    fill(n.includes("wrist") ? C.ok : color(255));
    circle(P[n].x, P[n].y, (n.includes("wrist") ? 9 : 6) * sz);
  });
}

function fmt(v) { return v === null || v === undefined ? "-" : (v >= 0 ? "+" : "") + v.toFixed(3); }

function drawDebug() {
  const w = 480, h = 360, x = width / 2 - w / 2, y = 60;
  fill(0, 200); noStroke();
  rect(x - 10, y - 10, w + 20, h + 70, 12);
  if (video && mlReady) {
    image(video, x, y, w, h);
    drawSkeleton(x, y, w / 640, h / 480, 2);
  }
  fill(255); textAlign(LEFT, TOP); textSize(12);
  text(
    `steer ${steer.toFixed(2)}   gas ${fmt(gas)}   hand width ${baseline ? "baseline " + baseline.toFixed(0) + "px" : "-"}\n` +
    `speed ${speed.toFixed(1)}   playerX ${playerX.toFixed(2)}   curve ${curve.toFixed(2)}   fps ${round(frameRate())}`,
    x, y + h + 12
  );
}