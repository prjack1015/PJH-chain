/* PJH chain의 글자 그림: 인사말 뒤의 파도와 라이브의 구체.
   디자인 시안(design/project/HomeE.dc.html)의 makeField와 makeOrb를 그대로 옮겼다. 시안을 고치면 여기도 다시 옮긴다.
   파도: 회색은 왼쪽에서 오른쪽으로(나), 주황은 오른쪽에서 왼쪽으로(PJH chain). gL과 gR은 두 쪽의 세기다.
   구체: 진한 주황, 옅은 주황, 회색 세 겹의 글자. gR이 크면 커지고 진해지고, gL이 크면 물결이 지나간다. */
(function () {
'use strict';

function makeField(cols, rows) {
  var cw = 4.8, chh = 9, W = cols * cw, H = rows * chh;
  var ramp = ' .:-=+xX';
  var n = cols * rows;
  var amp = new Float32Array(n), noise = new Float32Array(n);
  var layers = [
    { y: -108, a: 17, k: 0.0345, w: 1.25, p: 0.3, dir: 1, hot: 0 },
    { y: -62, a: 20, k: 0.0292, w: 1.05, p: 1.9, dir: -1, hot: 1 },
    { y: -14, a: 18, k: 0.0378, w: 1.4, p: 3.4, dir: 1, hot: 0 },
    { y: 34, a: 20, k: 0.0308, w: 1.0, p: 5, dir: -1, hot: 1 },
    { y: 82, a: 17, k: 0.0362, w: 1.32, p: 0.9, dir: 1, hot: 0 },
    { y: 126, a: 15, k: 0.0284, w: 1.1, p: 2.6, dir: -1, hot: 1 }
  ];
  function step(lo, hi, v) {
    var u = Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    return u * u * (3 - 2 * u);
  }
  var seed = 29;
  function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
  for (var r = 0; r < rows; r++) {
    for (var c = 0; c < cols; c++) {
      var x = (c + 0.5) * cw - W / 2, y = (r + 0.5) * chh - H / 2;
      var e = Math.sqrt((x / 205) * (x / 205) + (y / 38) * (y / 38));
      amp[r * cols + c] = step(1, 1.85, e) * (1 - step(0.62, 1, Math.abs(y) / (H / 2))) * (1 - step(0.8, 1, Math.abs(x) / (W / 2)));
      noise[r * cols + c] = rnd();
    }
  }
  var line = new Float32Array(cols * layers.length);
  return function (time, gL, gR) {
    var l, c, L, g;
    for (l = 0; l < layers.length; l++) {
      L = layers[l];
      g = L.hot ? gR : gL;
      for (c = 0; c < cols; c++) {
        var ph = L.k * ((c + 0.5) * cw - W / 2) - L.dir * L.w * time + L.p;
        var xw = (c + 0.5) * cw - W / 2;
        var group = 0.72 + 0.28 * Math.sin(0.0046 * xw - L.dir * 0.21 * time + L.p * 2.1);
        line[l * cols + c] = L.y - L.a * group * (0.3 + 0.7 * Math.min(1.7, g)) * (Math.cos(ph) + 0.3 * Math.cos(2 * ph) + 0.08 * Math.sin(3.7 * ph + 0.6));
      }
    }
    var cool = [], hot = [];
    for (var r = 0; r < rows; r++) {
      var y = (r + 0.5) * chh - H / 2, lc = '', lh = '';
      for (c = 0; c < cols; c++) {
        var i = r * cols + c, A = amp[i];
        if (A < 0.03) { lc += ' '; lh += ' '; continue; }
        var best = 0, bestHot = 0;
        for (l = 0; l < layers.length; l++) {
          var d = y - line[l * cols + c];
          if (d < -12 || d > 32) { continue; }
          g = layers[l].hot ? gR : gL;
          var v = Math.exp(-(d * d) / 42);
          if (d > 0) { v = Math.max(v, 0.58 * Math.exp(-d / 12)); }
          v *= 0.35 + 0.65 * Math.min(1.3, g);
          if (v > best) { best = v; bestHot = layers[l].hot; }
        }
        var val = best * A;
        if (val > 0.06) { val += (noise[i] - 0.5) * 0.15; }
        var ch = ramp.charAt(Math.max(0, Math.min(ramp.length - 1, Math.round(val * (ramp.length - 1)))));
        if (ch !== ' ' && bestHot) { lc += ' '; lh += ch; } else { lc += ch; lh += ' '; }
      }
      cool.push(lc);
      hot.push(lh);
    }
    return { cool: cool.join('\n'), hot: hot.join('\n') };
  };
}

function makeOrb(cols, rows) {
  var CW = 4.8, CH = 9, R = 104;
  var HOT = '=+xXX', SOFT = ':-=+x', RIM = '.:-=';
  var cx = cols * CW / 2, cy = rows * CH / 2;
  var Lx = -0.48, Ly = -0.56, Lz = 0.67;
  function hash(i, j, k) { var n = Math.sin(i * 127.1 + j * 311.7 + k * 74.7) * 43758.5453; return n - Math.floor(n); }
  function pick(ramp, v) { return ramp.charAt(Math.max(0, Math.min(ramp.length - 1, Math.floor(v * ramp.length)))); }
  var spin = 0, last = null;
  return function (t, gL, gR, phase, micOn) {
    var ai = Math.max(0, Math.min(1, (gR - 0.3) / 1.0));
    var me = micOn === false ? 0 : Math.max(0, Math.min(1, (gL - 0.45) / 1.0));
    var think = phase === 'think' ? 1 : 0;
    var dt = last === null ? 0 : Math.max(0, Math.min(0.2, t - last));
    if (last === null) { spin = t * 0.3; }
    last = t;
    spin += dt * (0.3 + 1.6 * think + 0.3 * ai);
    var grow = 1 + 0.018 * Math.sin(t * 1.6) + 0.05 * ai * (0.55 + 0.45 * Math.sin(t * 10.5)) + 0.02 * me;
    var Rk = R * grow, tick = Math.floor(t * 6);
    var hot = '', soft = '', rim = '';
    for (var j = 0; j < rows; j++) {
      var y = ((j + 0.5) * CH - cy) / Rk, h = '', s = '', m = '';
      for (var i = 0; i < cols; i++) {
        var x = ((i + 0.5) * CW - cx) / Rk, r2 = x * x + y * y, hc = ' ', sc = ' ', mc = ' ';
        if (r2 <= 1) {
          var z = Math.sqrt(1 - r2);
          var lon = Math.atan2(x, z) + spin, lat = Math.asin(y);
          /* 겉을 흐르는 띠. 서로를 휘게 해서 소용돌이처럼 보인다 */
          var w1 = Math.sin(lon * 1.6 + lat * 2.2 + t * 0.5);
          var w2 = Math.sin(lat * 4.2 - lon * 1.3 - t * 0.8 + w1 * 1.9);
          var w3 = Math.sin(lon * 3.1 + lat * 1.4 + t * 1.1 + w2 * 1.4);
          var wisp = 0.55 * w2 + 0.45 * w3;                       // -1..1
          var d = Math.max(0, x * Lx + y * Ly + z * Lz);          // 빛을 받는 정도
          var edge = Math.pow(1 - z, 2.4);
          var spec = Math.pow(d, 9);
          var rip = me > 0.02 ? Math.sin(x * 8 - t * 7) : 0;
          var jit = (hash(i, j, tick) - 0.5) * 0.09;
          var B = 0.13 + 0.5 * d + 0.25 * wisp * (0.45 + 0.55 * d) + 0.18 * spec + 0.13 * ai + 0.3 * edge * ai + 0.16 * rip * me + jit;
          if (B > 0.57) { hc = pick(HOT, (B - 0.57) / 0.36); }
          else if (B > 0.27) { sc = pick(SOFT, (B - 0.27) / 0.3); }
          else { mc = pick(RIM, (B + 0.06) / 0.33 + edge * 0.5); }
        } else {
          var rr = Math.sqrt(r2);
          if (rr < 1.34) {
            var p = (0.03 + 0.28 * ai + 0.1 * think) * (1.34 - rr) / 0.34, hs = hash(i, j, tick + 31);
            if (hs < p) { if (hs < p * 0.4) { hc = hs < p * 0.12 ? ':' : '.'; } else { sc = '.'; } }
          }
        }
        h += hc; s += sc; m += mc;
      }
      hot += h + '\n'; soft += s + '\n'; rim += m + '\n';
    }
    return { hot: hot, soft: soft, rim: rim, glow: 0.35 + 0.65 * ai };
  };
}

window.PJHArt = { makeField: makeField, makeOrb: makeOrb };
})();
