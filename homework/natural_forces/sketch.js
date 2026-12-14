// Wind over Grass

let grass = [];
let seeds = [];
let clouds = [];

let baseWind;
let gustX = 0;
let gustY = 0;
let gustTime = 0;

let directionSlider, strengthSlider, gustinessSlider, stiffnessSlider;
let directionLabel, strengthLabel, gustinessLabel, stiffnessLabel;
let compassBox, fieldBox, forcesBox, trailsBox;


function sketchWidth() {
  return document.getElementById("sketch-holder").clientWidth;
}

function sketchHeight() {
  return round(min(sketchWidth() * 0.62, windowHeight * 0.6));
}

function setup() {
  let canvas = createCanvas(sketchWidth(), sketchHeight());
  canvas.parent("sketch-holder");
  baseWind = createVector(0, 0);
  makeUI();
  makeMeadow();
}


function draw() {
  updateWind();
  updateLabels();

  drawSky();
  drawClouds();

  if (fieldBox.checked()) {
    drawFlowField();
  }

  let stiffness = stiffnessSlider.value() * 0.004;
  for (let blade of grass) {
    blade.update(stiffness);
    blade.show();
  }

  for (let i = seeds.length - 1; i >= 0; i--) {
    seeds[i].update();
    seeds[i].show();
    if (seeds[i].isDead()) {
      seeds.splice(i, 1);
    }
  }

  if (forcesBox.checked()) {
    drawBladeForces();
  }

  if (compassBox.checked()) {
    drawCompass();
  }
}


// Wind

function updateWind() {
  let angle = radians(-directionSlider.value());
  baseWind = p5.Vector.fromAngle(angle);
  baseWind.mult(strengthSlider.value());

  gustX += baseWind.x * 0.003;
  gustY += baseWind.y * 0.003;
  gustTime += map(gustinessSlider.value(), 0, 1, 0.002, 0.02);
}

// wind = base wind + gust
function getWind(x, y) {
  let wind = baseWind.copy();
  let n = noise(x * 0.003 - gustX, y * 0.003 - gustY, gustTime);
  let gust = (n - 0.5) * 2 * gustinessSlider.value();
  let gustVector = baseWind.copy().mult(gust * 1.5);
  wind.add(gustVector);
  return wind;
}


// Grass

class Blade {
  constructor(x, y, len, thickness, bladeColor) {
    this.x = x;
    this.y = y;
    this.len = len;
    this.thickness = thickness;
    this.color = bladeColor;
    this.angle = 0;
    this.angleSpeed = 0;
    this.tipX = x;
    this.tipY = y - len;
    this.force = createVector(0, 0);
    this.showForce = false;
    this.isFlower = false;
  }

  update(stiffness) {
    this.force = getWind(this.tipX, this.tipY);

    // x pushes sideways, y presses down or lifts up
    let push = this.force.x * cos(this.angle) + this.force.y * sin(this.angle);
    this.angleSpeed += push * 0.005;
    this.angleSpeed -= this.angle * stiffness;
    this.angleSpeed *= 0.9;

    this.angle += this.angleSpeed;
    this.angle = constrain(this.angle, -1.3, 1.3);

    this.tipX = this.x + sin(this.angle) * this.len;
    this.tipY = this.y - cos(this.angle) * this.len;
  }

  show() {
    stroke(this.color);
    strokeWeight(this.thickness);
    noFill();
    bezier(this.x, this.y,
           this.x, this.y - this.len * 0.5,
           this.tipX, this.tipY,
           this.tipX, this.tipY);

    if (this.isFlower) {
      noStroke();
      fill(255, 255, 255, 150);
      circle(this.tipX, this.tipY, 28);
      fill(255);
      circle(this.tipX, this.tipY, 6);
    }
  }
}


// Seeds

class Seed {
  constructor(x, y) {
    this.pos = createVector(x, y);
    this.vel = p5.Vector.random2D();
    this.mass = random(0.7, 1.4);
    this.trail = [];
  }

  update() {
    let force = getWind(this.pos.x, this.pos.y);
    force.mult(0.04);

    let gravity = createVector(0, 0.012 * this.mass);
    force.add(gravity);

    // acceleration = force / mass
    let acc = force.div(this.mass);
    this.vel.add(acc);
    this.vel.mult(0.95);
    this.pos.add(this.vel);

    this.trail.push(this.pos.copy());
    if (this.trail.length > 25) {
      this.trail.shift();
    }
  }

  show() {
    if (trailsBox.checked()) {
      for (let i = 1; i < this.trail.length; i++) {
        let alpha = map(i, 0, this.trail.length, 0, 150);
        stroke(255, 245, 200, alpha);
        strokeWeight(1);
        line(this.trail[i - 1].x, this.trail[i - 1].y, this.trail[i].x, this.trail[i].y);
      }
    }

    stroke(255);
    strokeWeight(1);
    line(this.pos.x, this.pos.y, this.pos.x, this.pos.y + 5);
    noStroke();
    fill(255, 255, 255, 200);
    circle(this.pos.x, this.pos.y, 7);
  }

  isDead() {
    return this.pos.y > height || this.pos.y < -50 ||
           this.pos.x < -50 || this.pos.x > width + 50;
  }
}


// Meadow

function makeMeadow() {
  grass = [];
  seeds = [];

  makeGrassRow(height * 0.75, 30, 55, 2, color(120, 150, 115));
  makeGrassRow(height * 0.86, 55, 90, 3, color(95, 145, 85));

  for (let i = 0; i < 3; i++) {
    let x = width * (0.3 + i * 0.25);
    let flower = new Blade(x, height + 5, random(170, 210), 2, color(160, 180, 120));
    flower.isFlower = true;
    grass.push(flower);
  }

  makeGrassRow(height + 5, 100, 155, 5, color(75, 135, 65));

  let frontRowStart = grass.length - floor(width / 6);
  for (let i = frontRowStart; i < grass.length; i += 20) {
    grass[i].showForce = true;
  }

  clouds = [];
  for (let i = 0; i < 4; i++) {
    clouds.push({ x: random(width), y: random(40, height * 0.35) });
  }
}

function makeGrassRow(y, minLen, maxLen, thickness, baseColor) {
  for (let x = 0; x < width; x += 6) {
    let r = red(baseColor) + random(-15, 15);
    let g = green(baseColor) + random(-15, 15);
    let b = blue(baseColor) + random(-15, 15);

    let blade = new Blade(x + random(-3, 3), y + random(-4, 4),
                          random(minLen, maxLen), thickness, color(r, g, b));
    grass.push(blade);
  }
}

function releaseSeeds() {
  for (let blade of grass) {
    if (blade.isFlower) {
      for (let i = 0; i < 15; i++) {
        seeds.push(new Seed(blade.tipX + random(-10, 10), blade.tipY + random(-10, 10)));
      }
    }
  }
}


// Background

function drawSky() {
  let top = color(120, 160, 205);
  let bottom = color(250, 220, 180);
  noStroke();
  for (let y = 0; y < height; y += 4) {
    fill(lerpColor(top, bottom, y / (height * 0.75)));
    rect(0, y, width, 4);
  }

  fill(255, 240, 200, 80);
  circle(width * 0.7, height * 0.3, 160);
  fill(255, 245, 220);
  circle(width * 0.7, height * 0.3, 70);

  fill(150, 170, 165);
  ellipse(width * 0.25, height * 0.75, width * 1.0, height * 0.3);
  fill(130, 160, 130);
  ellipse(width * 0.8, height * 0.76, width * 0.9, height * 0.22);
  fill(115, 145, 105);
  rect(0, height * 0.74, width, height);
}

function drawClouds() {
  noStroke();
  fill(255, 255, 255, 160);
  for (let c of clouds) {
    c.x += baseWind.x * 0.1;
    if (c.x > width + 150) c.x = -150;
    if (c.x < -150) c.x = width + 150;

    ellipse(c.x, c.y, 160, 45);
    ellipse(c.x - 35, c.y - 12, 80, 50);
    ellipse(c.x + 25, c.y - 18, 90, 55);
  }
}


// Vectors

function drawArrow(x, y, vec, size, arrowColor, weight) {
  push();
  translate(x, y);
  rotate(vec.heading());
  let len = vec.mag() * size;

  stroke(arrowColor);
  strokeWeight(weight);
  line(0, 0, len, 0);

  noStroke();
  fill(arrowColor);
  triangle(len, 0, len - 7, -4, len - 7, 4);
  pop();
}

function drawCompass() {
  let x = width - 90;
  let y = 100;
  let r = 60;

  noStroke();
  fill(0, 0, 0, 80);
  circle(x, y, r * 2 + 20);
  stroke(255, 150);
  strokeWeight(1);
  noFill();
  circle(x, y, r * 2);

  let wind = getWind(width / 2, height * 0.6);
  drawArrow(x, y, wind, 4, color(255, 130, 60), 3);

  noStroke();
  fill(255);
  textAlign(CENTER);
  textSize(12);
  text("WIND", x, y - r - 14);
  text("strength " + nf(wind.mag(), 1, 1), x, y + r + 16);
}

function drawFlowField() {
  for (let y = 25; y < height * 0.8; y += 45) {
    for (let x = 25; x < width; x += 45) {
      let wind = getWind(x, y);
      drawArrow(x, y, wind, 2.5, color(255, 255, 255, 160), 1.5);
    }
  }
}

function drawBladeForces() {
  for (let blade of grass) {
    if (blade.showForce) {
      noStroke();
      fill(230, 60, 50);
      circle(blade.tipX, blade.tipY, 6);
      drawArrow(blade.tipX, blade.tipY, blade.force, 6, color(230, 60, 50), 2);
    }
  }
}


// UI

function makeUI() {
  let panel = createDiv();
  panel.id("panel");
  panel.parent("sketch-holder");

  createElement("h2", "Wind").parent(panel);
  directionLabel = createP("").parent(panel);
  directionSlider = createSlider(0, 360, 15, 1).parent(panel);
  strengthLabel = createP("").parent(panel);
  strengthSlider = createSlider(0, 10, 4, 0.1).parent(panel);
  gustinessLabel = createP("").parent(panel);
  gustinessSlider = createSlider(0, 1, 0.5, 0.01).parent(panel);

  createElement("h2", "Grass").parent(panel);
  stiffnessLabel = createP("").parent(panel);
  stiffnessSlider = createSlider(1, 10, 5, 0.1).parent(panel);

  createElement("h2", "Show").parent(panel);
  compassBox = createCheckbox(" Wind compass", true).parent(panel);
  fieldBox = createCheckbox(" Flow field", false).parent(panel);
  forcesBox = createCheckbox(" Blade forces", false).parent(panel);
  trailsBox = createCheckbox(" Seed trails", true).parent(panel);

  let seedButton = createButton("Release seeds").parent(panel);
  seedButton.mousePressed(releaseSeeds);

  let resetButton = createButton("Reset").parent(panel);
  resetButton.mousePressed(resetSketch);
}

function updateLabels() {
  directionLabel.html("Direction: " + directionSlider.value() + "°");
  strengthLabel.html("Strength: " + strengthSlider.value());
  gustinessLabel.html("Gustiness: " + gustinessSlider.value());
  stiffnessLabel.html("Stiffness: " + stiffnessSlider.value());
}

function resetSketch() {
  directionSlider.value(15);
  strengthSlider.value(4);
  gustinessSlider.value(0.5);
  stiffnessSlider.value(5);

  compassBox.checked(true);
  fieldBox.checked(false);
  forcesBox.checked(false);
  trailsBox.checked(true);

  makeMeadow();
}

function windowResized() {
  resizeCanvas(sketchWidth(), sketchHeight());
  makeMeadow();
}