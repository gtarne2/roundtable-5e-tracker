"use strict";

// Project a swimming fish in a shallow arc. The lateral wave travels aft,
// gaining amplitude from the shoulders to the forked tail.
function koi(ctx, x, y, size, turn, phase, light, direction) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * direction, size);
  ctx.rotate(turn);
  const beat = Math.sin(phase);
  const bend = Math.sin(phase - 1.3);
  const tail = Math.sin(phase - 2.4);
  const hip = 6 * bend;
  const tip = 15 * tail;
  ctx.globalAlpha = light * .4;
  ctx.fillStyle = "#062220";
  ctx.beginPath();
  ctx.ellipse(-3, 13, 55, 8, 0, 0, 2 * Math.PI);
  ctx.fill();
  ctx.translate(0, 1.6 * beat);
  ctx.fillStyle = "#ffe9c5";
  ctx.globalAlpha = light * .43;
  ctx.beginPath();
  ctx.moveTo(-33, hip - 2);
  ctx.quadraticCurveTo(-46, hip, -72, tip - 10);
  ctx.quadraticCurveTo(-69, tip - 4, -57, tip);
  ctx.quadraticCurveTo(-63, tip + 5, -70, tip + 8);
  ctx.quadraticCurveTo(-57, tip + 11, -33, hip + 2);
  ctx.fill();
  function fin(left, right, width, lift) {
    ctx.beginPath();
    ctx.moveTo(left, lift);
    ctx.quadraticCurveTo(left - width, lift * 3.15, left - width * 1.56, lift * 2.6);
    ctx.lineTo(left - width * 1.36, lift * 2.15);
    ctx.quadraticCurveTo(left - width, lift * 1.25, right, lift * .51);
    ctx.fill();
  }
  fin(21, 6, 12 - 1.5 * beat, -5);
  const fish = new Path2D();
  fish.moveTo(45, -1);
  fish.bezierCurveTo(37, -12, 13, -13, -4, -9);
  fish.bezierCurveTo(-21, -6, -28, hip - 3, -45, hip - 2);
  fish.lineTo(-45, hip + 2);
  fish.bezierCurveTo(-27, hip + 4, -7, 12, 13, 10);
  fish.quadraticCurveTo(40, 9, 45, 1);
  fish.closePath();
  ctx.globalAlpha = light;
  const scales = ctx.createLinearGradient(-40, -4, 44, 6);
  for (const [offset, tone] of [[0, "#b33d14"], [.07, "#f35c16"], [.21, "#efeedf"], [.39, "#dedfcf"],
    [.42, "#d93908"], [.56, "#fa4308"], [.59, "#e4e5d4"], [.72, "#f8e6bd"], [.74, "#f34605"], [1, "#f9560d"]]) {
    scales.addColorStop(offset, tone);
  }
  ctx.fillStyle = scales;
  ctx.fill(fish);
  ctx.save();
  ctx.clip(fish);
  ctx.fillStyle = "#ed3500";
  for (const [cx,cy,rx,ry] of [[34,-3,11,9],[22,-6,7,10],[7,1,8,13],[-4,-7,6,9],[-26,hip-1,9,5]]) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, .24, 0, Math.PI * 2);
    ctx.fill();
  }
  const shade = ctx.createLinearGradient(0, -11, 0, 10);
  shade.addColorStop(0, "#c4600c55");
  shade.addColorStop(.14, "#fff4caaa");
  shade.addColorStop(.33, "#ffb24900");
  shade.addColorStop(1, "#00352fe3");
  ctx.globalAlpha = .9;
  ctx.fillStyle = shade;
  ctx.fillRect(-45, -14, 95, 28);
  ctx.restore();
  ctx.globalAlpha = .82 * light;
  ctx.fillStyle = "#271d0c";
  ctx.beginPath();
  ctx.arc(36, 1.7, 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#fff4c8";
  ctx.beginPath();
  ctx.arc(36.5, 1.4, .59, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = light * .56;
  fin(20, 9, 12 + 2 * beat, 6.2);
  fin(-12, -19, 8, 4);
  ctx.beginPath();
  ctx.moveTo(7, -8);
  ctx.quadraticCurveTo(0, -14 - beat, -12, -14);
  ctx.quadraticCurveTo(-6, -12, -17, -5);
  ctx.fill();
  ctx.restore();
}

function shoal(ctx, tick, x, y, scale) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  for (const [offset, depth, size, direction, speed] of [
    [108, 703, .83, 1, 34], [142, 755, 1.25, 1, 39], [119, 835, 1.12, -1, 47],
  ]) {
    const phase = offset + tick * .47;
    const glide = (offset + tick * speed + 9 * Math.sin(phase) + 140) % 1960 - 140;
    const cx = direction > 0 ? glide : 1672 - glide;
    const cy = depth + 29 * Math.sin(.46 * phase) + 9 * Math.cos(phase);
    const turn = .19 * Math.cos(.46 * phase) - .1 * Math.sin(phase);
    const surface = .5 + .5 * Math.sin(phase * .51);
    koi(ctx, cx, cy, size, turn, phase * 9, .31 + surface * .52, direction);
  }
  ctx.restore();
}

// A few moths follow the glint on the collar when the guardian stirs.
function moths(ctx, state, tick, x, y, scale, speck) {
  if (!state || state.since > 5.1) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const {roll, ruff, bell} = state.pose;
  const bx = 1171 - roll * 4 - bell * 38;
  const by = 435 - ruff * 8 - roll * 9;
  const flare = Math.max(0, 1 - Math.abs(.43 - state.since) * 2.6);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = flare;
  ctx.drawImage(speck, bx - 55, by - 55, 110, 110);
  for (let i = 0; i < 4; i++) {
    const age = (state.since - .37 - .155 * i) / 4.2;
    if (age < 0 || age > 1) continue;
    const seed = tick + i * 2.39;
    const spread = 1 - Math.exp(-3 * age);
    const cx = bx + spread * ((i - 1.7) * 125 + 53 * Math.sin(4 * seed));
    const cy = by - 350 * age + spread * 26 * Math.cos(seed * 6) - 49 * spread;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalAlpha = Math.min(1, age * 12, 5 * (1 - age));
    ctx.drawImage(speck, -27, -27, 54, 54);
    ctx.rotate(.72 * Math.cos(seed * 4) + .29);
    ctx.fillStyle = "#fff6be";
    for (let sign of [-1, 1]) {
      ctx.save();
      const wingspan = .62 + .45 * Math.sin(28 * seed);
      ctx.scale(sign * wingspan, 1);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(5, -13, 16, -10, 6, -1);
      ctx.bezierCurveTo(14, 4, 5, 9, 0, 0);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  ctx.restore();
}
