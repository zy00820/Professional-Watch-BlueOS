/**
 * 表上神偷 · BlueOS 版 v2
 * 六部位骨链：左臂 / 右臂 / 左大腿 / 右大腿 / 左小腿 / 右小腿
 * 控制方式：
 *   pose 状态 —— 底部 6 个部位按钮点选 → 表冠旋转调该部位角度（2.3° / 咔哒）
 *   arm   角度范围  ±162°（≈324°，近 360° 自由）
 *   thigh 相对身体 -90° ~ +30°（前+后共 120°，对齐原版腿摆动上限）
 *   shin  相对对应 thigh -63° ~ 0°（只向后折叠，保证腿总摆动 ≈ 120°）
 */

var W = 466
var H = 466
var FLOOR = 382
var LEVEL_W = 1150
var GRAV = 1750

var COL = {
  outline: '#241d1a',
  suit: '#464b55',
  suitDark: '#373c45',
  shirt: '#f4f1e8',
  tie: '#b23a2f',
  skin: '#e9b78f',
  skinDark: '#d9a077',
  hair: '#3a2a21',
  shoe: '#241f1c',
  wood: '#a9713f',
  woodDark: '#7d4c26',
  cream: '#ecdcc0',
  creamDark: '#d8c2a0',
  diamond: '#bfeaf7',
  diamondDeep: '#5aa9c9',
  laser: '#2fa9ff',
  laserCore: '#eafaff'
}

var PLATFORMS = [
  { x1: -220, x2: 300, y: FLOOR },
  { x1: 300, x2: 372, y: FLOOR - 30 },
  { x1: 372, x2: 444, y: FLOOR - 60 },
  { x1: 444, x2: 516, y: FLOOR - 90 },
  { x1: 516, x2: 588, y: FLOOR - 120 },
  { x1: 588, x2: LEVEL_W, y: FLOOR - 120 }
]
var CRATE = { x1: 680, x2: 746, y: FLOOR - 184 }
var LASER = { x1: 762, y1: FLOOR - 145, x2: 912, y2: FLOOR - 157 }
var DIAMOND = { x: 968, y: FLOOR - 210, r: 22, got: false }

// bone 长度
var ARM_LEN = 58         // 上臂 30 + 前臂 28
var THIGH_LEN = 36
var SHIN_LEN = 34
var BODY_H = 58

// bone 角度限制（相对于身体前向 +x 轴，char.tilt 之外的相对角）
var LIMB_LIMIT = {
  L_arm:   { min: -Math.PI * 0.9,  max: Math.PI * 0.9   },   // ±162°
  R_arm:   { min: -Math.PI * 0.9,  max: Math.PI * 0.9   },
  L_thigh: { min: -Math.PI / 2,    max: Math.PI / 6     },   // -90° ~ +30° 共 120°
  R_thigh: { min: -Math.PI / 2,    max: Math.PI / 6     },
  L_shin:  { min: -Math.PI * 0.35, max: 0              },   // 相对 thigh 向后折最多 63°
  R_shin:  { min: -Math.PI * 0.35, max: 0              }
}

// bone 默认 angle（身体站立正面朝下时）
var LIMB_DEFAULT = {
  L_arm:   -Math.PI * 0.78,     // 后下 -140° （画面里后手）
  R_arm:   -Math.PI * 0.28,     // 前下 -50°   （画面里前手）
  L_thigh: Math.PI * 0.48,      // 后腿下约 86°
  R_thigh: Math.PI * 0.48,      // 前腿下
  L_shin:  0,                   // 伸直
  R_shin:  0
}

var BONE_KEYS = ['L_arm', 'R_arm', 'L_thigh', 'R_thigh', 'L_shin', 'R_shin']

var BONE_LABEL = {
  L_arm: '左臂', R_arm: '右臂',
  L_thigh: '左大腿', R_thigh: '右大腿',
  L_shin: '左小腿', R_shin: '右小腿'
}

function clamp(v, a, b) { return v < a ? a : (v > b ? b : v) }
function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy) }
function segDist(px, py, x1, y1, x2, y2) {
  var vx = x2 - x1, vy = y2 - y1
  var t = ((px - x1) * vx + (py - y1) * vy) / (vx * vx + vy * vy)
  t = clamp(t, 0, 1)
  return dist(px, py, x1 + t * vx, y1 + t * vy)
}
function rotPoint(x, y, angle) {
  var c = Math.cos(angle), s = Math.sin(angle)
  return { x: x * c - y * s, y: x * s + y * c }
}

function supportAt(x) {
  var best = FLOOR + 400
  for (var i = 0; i < PLATFORMS.length; i++) {
    var p = PLATFORMS[i]
    if (x >= p.x1 && x <= p.x2 && p.y < best) best = p.y
  }
  if (x >= CRATE.x1 && x <= CRATE.x2 && CRATE.y < best) best = CRATE.y
  return best
}

function createGame(canvas, host) {
  host = host || {}
  var ctx = canvas.getContext('2d')
  var timer = null
  var running = false
  var lastTime = 0
  var acc = 0
  var cam = 0
  var state = 'title'
  var attempts = 0
  var settleTime = 0
  var flash = 0
  var hintTime = 0
  var collectAnim = 0
  var particles = []
  var selectedBone = 'R_arm'      // 默认前手臂，最常用
  var longPressTimer = null

  var char = {
    x: 100,
    y: FLOOR - BODY_H,
    vx: 0,
    vy: 0,
    onGround: true,
    tilt: 0,
    bones: null,   // 6 个 bone 的 angle 值
    joints: null   // 运行时缓存的 world-space 关节点
  }

  var btn = { x: 233, y: 356, r: 33 }
  var againBtn = { x: 233, y: 300, r: 42 }

  // 6 个部位按钮 —— 底部 2 行 3 列
  // 第一行: L_arm  R_arm  L_thigh
  // 第二行: R_thigh  L_shin  R_shin
  var PICKER = {
    rows: 2, cols: 3,
    x0: 20, y0: 394,
    cw: 138, ch: 30, gap: 4,
    map: [
      ['L_arm',   'R_arm',   'L_thigh'],
      ['R_thigh', 'L_shin',  'R_shin']
    ]
  }

  function vibrate(mode) {
    if (host.onVibrate) { try { host.onVibrate(mode) } catch (e) {} }
  }

  function resetLevel() {
    attempts = 0
    DIAMOND.got = false
    collectAnim = 0
    char.x = 100
    char.y = FLOOR - BODY_H
    char.vx = 0; char.vy = 0
    char.onGround = true
    char.tilt = 0
    setDefaultPose()
    cam = 0
    state = 'pose'
    settleTime = 0
    hintTime = 3.0
    particles = []
    selectedBone = 'R_arm'
  }

  function setDefaultPose() {
    char.bones = {}
    for (var i = 0; i < BONE_KEYS.length; i++) {
      char.bones[BONE_KEYS[i]] = LIMB_DEFAULT[BONE_KEYS[i]]
    }
  }

  // world-space 根点（随 tilt 旋转）
  function roots(px, py, tilt) {
    return {
      pelvis: { x: px, y: py },
      chest:  { x: px + rotPoint(0, -46, tilt).x, y: py + rotPoint(0, -46, tilt).y },
      head:   { x: px + rotPoint(2, -74, tilt).x, y: py + rotPoint(2, -74, tilt).y },
      // 前/后肩 —— 前肩 +x2, -44；后肩 -x2, -44
      shF:    { x: px + rotPoint(2, -44, tilt).x, y: py + rotPoint(2, -44, tilt).y },
      shB:    { x: px + rotPoint(-2, -44, tilt).x, y: py + rotPoint(-2, -44, tilt).y },
      hipF:   { x: px + rotPoint(1, -1, tilt).x,  y: py + rotPoint(1, -1, tilt).y },
      hipB:   { x: px + rotPoint(-3, -1, tilt).x, y: py + rotPoint(-3, -1, tilt).y }
    }
  }

  function boneRoot(key, r) {
    // L/R 只是侧视里「后/前」的镜像，L_arm 对应 shB，R_arm 对应 shF；
    // 腿同理 L_thigh→hipB, R_thigh→hipF。shin 跟对应的 thigh 同侧。
    if (key === 'L_arm')   return r.shB
    if (key === 'R_arm')   return r.shF
    if (key === 'L_thigh') return r.hipB
    if (key === 'R_thigh') return r.hipF
    if (key === 'L_shin')  return r.hipB
    if (key === 'R_shin')  return r.hipF
    return r.pelvis
  }

  function buildSkeleton() {
    var px = char.x, py = char.y, tilt = char.tilt
    var r = roots(px, py, tilt)
    var b = char.bones

    // L/R arm：从上肩/下肩出发，angle 直接用 b[key] + tilt（相对于世界 +x）
    var L_arm = boneRoot('L_arm', r)
    var R_arm = boneRoot('R_arm', r)
    var L_armEnd = { x: L_arm.x + Math.cos(b.L_arm + tilt) * ARM_LEN, y: L_arm.y + Math.sin(b.L_arm + tilt) * ARM_LEN }
    var R_armEnd = { x: R_arm.x + Math.cos(b.R_arm + tilt) * ARM_LEN, y: R_arm.y + Math.sin(b.R_arm + tilt) * ARM_LEN }

    // thigh 也是相对身体 +x 轴，直接加 tilt
    var L_thigh_root = boneRoot('L_thigh', r)
    var R_thigh_root = boneRoot('R_thigh', r)
    var L_knee = { x: L_thigh_root.x + Math.cos(b.L_thigh + tilt) * THIGH_LEN, y: L_thigh_root.y + Math.sin(b.L_thigh + tilt) * THIGH_LEN }
    var R_knee = { x: R_thigh_root.x + Math.cos(b.R_thigh + tilt) * THIGH_LEN, y: R_thigh_root.y + Math.sin(b.R_thigh + tilt) * THIGH_LEN }

    // shin 相对对应 thigh 的方向再旋转 b.shin（正值=向后折）
    // 注意 thigh 已经有 tilt，所以 shin 的世界 angle = (thigh_angle + tilt) + b.shin
    var L_shin_angle = b.L_thigh + tilt + b.L_shin
    var R_shin_angle = b.R_thigh + tilt + b.R_shin
    var L_foot = { x: L_knee.x + Math.cos(L_shin_angle) * SHIN_LEN, y: L_knee.y + Math.sin(L_shin_angle) * SHIN_LEN }
    var R_foot = { x: R_knee.x + Math.cos(R_shin_angle) * SHIN_LEN, y: R_knee.y + Math.sin(R_shin_angle) * SHIN_LEN }

    return {
      pelvis: r.pelvis, chest: r.chest, head: r.head,
      shF: r.shF, shB: r.shB,
      hipF: r.hipF, hipB: r.hipB,
      L_arm: L_arm, R_arm: R_arm,
      L_armEnd: L_armEnd, R_armEnd: R_armEnd,
      L_thigh_root: L_thigh_root, R_thigh_root: R_thigh_root,
      L_knee: L_knee, R_knee: R_knee,
      L_foot: L_foot, R_foot: R_foot
    }
  }

  function laserHit() {
    if (!char.joints) return false
    var j = char.joints
    var pts = [j.head, j.chest, j.pelvis, j.L_armEnd, j.R_armEnd,
      j.L_foot, j.R_foot, j.L_knee, j.R_knee]
    for (var i = 0; i < pts.length; i++) {
      if (segDist(pts[i].x, pts[i].y, LASER.x1, LASER.y1, LASER.x2, LASER.y2) < 7) return true
    }
    return false
  }

  function diamondHit() {
    if (!char.joints || DIAMOND.got) return false
    var j = char.joints
    var pts = [j.R_armEnd, j.L_armEnd, j.pelvis, j.chest]
    for (var i = 0; i < pts.length; i++) {
      if (dist(pts[i].x, pts[i].y, DIAMOND.x, DIAMOND.y) < 34) return true
    }
    return false
  }

  // 用前手（R_arm）末端 → chest 的方向作为发射瞄准向量
  function aimVector() {
    var j = char.joints || (char.joints = buildSkeleton())
    var dx = j.R_armEnd.x - j.chest.x
    var dy = j.R_armEnd.y - j.chest.y
    var len = Math.sqrt(dx * dx + dy * dy) || 1
    return { x: dx / len, y: dy / len }
  }

  function launch() {
    var dir = aimVector()
    var dx = dir.x
    var dy = dir.y
    if (dx < 0.12) dx = 0.12
    var tuck = clamp((BODY_H - ((char.joints.L_foot.y - char.pelvis.y) + (char.joints.R_foot.y - char.pelvis.y)) / 2) / 46, 0, 1)
    // 上面这行对 pose 也能工作但保险起见用 0 兜底
    if (isNaN(tuck)) tuck = 0

    char.vx = 250 + clamp(dx, 0, 1) * 300 + 70 * tuck
    char.vy = clamp(dy * 900, -660, -90)
    if (dy > -0.02) char.vy = -90
    char.vy -= 60 * tuck
    char.onGround = false
    char.tilt = 0
    state = 'fly'
    attempts++
    settleTime = 0
    hintTime = 0
    vibrate('short')
    spawnDust(char.x, char.y + BODY_H, 6)
  }

  function spawnDust(x, y, n) {
    for (var i = 0; i < n; i++) {
      particles.push({
        x: x, y: y,
        vx: (Math.random() - 0.5) * 120,
        vy: -Math.random() * 80,
        life: 0.5 + Math.random() * 0.3,
        max: 0.8,
        r: 2 + Math.random() * 3
      })
    }
  }

  function step(dt) {
    if (state === 'title' || state === 'win' || state === 'lose') {
      updateParticles(dt)
      if (flash > 0) flash -= dt
      if (state === 'win') collectAnim += dt
      return
    }
    var prevX = char.x
    var prevBottom = char.y + BODY_H

    if (state === 'fly') {
      char.vy += GRAV * dt
      char.x += char.vx * dt
      char.y += char.vy * dt
      char.x = clamp(char.x, 24, LEVEL_W - 24)

      var sup = supportAt(char.x)
      var bottom = char.y + BODY_H

      if (bottom >= sup && char.vy >= 0) {
        if (prevBottom <= sup + 34 || char.vy > 500 || sup >= char.y + BODY_H - 40) {
          char.y = sup - BODY_H
          char.vy = 0
          char.onGround = true
          char.vx *= Math.exp(-5.5 * dt)
        }
      }
      if (char.onGround) {
        var sup2 = supportAt(char.x)
        if (sup2 < char.y + BODY_H - 34) {
          char.x = prevX
          char.vx = -Math.abs(char.vx) * 0.32
        } else {
          char.y = sup2 - BODY_H
          char.vx *= Math.exp(-3.4 * dt)
        }
      }

      char.tilt = clamp(char.vx * 0.0011 - char.vy * 0.00035, -0.5, 0.55)
      char.joints = buildSkeleton()

      if (laserHit()) {
        state = 'lose'
        flash = 0.28
        vibrate('long')
        spawnDust(char.x, char.y, 14)
        return
      }
      if (diamondHit()) {
        DIAMOND.got = true
        state = 'win'
        flash = 0.2
        collectAnim = 0
        vibrate('long')
        return
      }

      if (char.onGround && Math.abs(char.vx) < 26) {
        settleTime += dt
        if (settleTime > 0.28) {
          char.vx = 0
          char.vy = 0
          char.tilt = 0
          char.y = supportAt(char.x) - BODY_H
          setDefaultPose()
          state = 'pose'
          char.joints = buildSkeleton()
        }
      } else {
        settleTime = 0
      }
    } else if (state === 'pose') {
      char.y = supportAt(char.x) - BODY_H
      char.tilt = 0
      char.joints = buildSkeleton()
      if (hintTime > 0) hintTime -= dt
    }

    var targetCam = clamp(char.x - 150, 0, LEVEL_W - W)
    cam += (targetCam - cam) * Math.min(1, dt * 6)
    updateParticles(dt)
    if (flash > 0) flash -= dt
    if (state === 'win') collectAnim += dt
  }

  function updateParticles(dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i]
      p.vy += 500 * dt
      p.x += p.vx * dt
      p.y += p.vy * dt
      p.life -= dt
      if (p.life <= 0) particles.splice(i, 1)
    }
  }

  // ---------------- 绘制 ----------------

  function line(x1, y1, x2, y2, w, color) {
    ctx.strokeStyle = color
    ctx.lineWidth = w
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2)
    ctx.stroke()
  }
  function capsule(x1, y1, x2, y2, w, fill, outlineW) {
    if (outlineW) line(x1, y1, x2, y2, w + outlineW * 2, COL.outline)
    line(x1, y1, x2, y2, w, fill)
  }
  function circle(x, y, r, fill, outlineW) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2, false)
    if (outlineW) { ctx.strokeStyle = COL.outline; ctx.lineWidth = outlineW; ctx.stroke() }
    ctx.fillStyle = fill
    ctx.fill()
  }
  function pill(x, y, w, h, color) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(x - w / 2 + h / 2, y, h / 2, Math.PI * 0.5, Math.PI * 1.5, false)
    ctx.arc(x + w / 2 - h / 2, y, h / 2, Math.PI * 1.5, Math.PI * 0.5, false)
    ctx.closePath()
    ctx.fill()
  }

  function drawBackground() {
    var g = ctx.createLinearGradient(0, 0, 0, H)
    g.addColorStop(0, 'rgba(22,13,9,0.55)')
    g.addColorStop(0.30, 'rgba(22,13,9,0.0)')
    g.addColorStop(0.78, 'rgba(22,13,9,0.0)')
    g.addColorStop(1, 'rgba(22,13,9,0.42)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, W, H)
  }

  function drawStairs() {
    for (var i = 1; i < PLATFORMS.length; i++) {
      var p = PLATFORMS[i]
      var x = p.x1 - cam
      var w = Math.min(p.x2, LEVEL_W) - p.x1
      var h = FLOOR - p.y
      if (x > W || x + w < 0) continue
      ctx.fillStyle = '#cfb28c'; ctx.fillRect(x, p.y, w, h)
      ctx.fillStyle = '#f2e6cd'; ctx.fillRect(x, p.y, w, 10)
      ctx.fillStyle = 'rgba(90,58,32,0.22)'; ctx.fillRect(x, p.y + 10, w, 5)
      ctx.fillStyle = '#b89a72'; ctx.fillRect(x, p.y + h - 9, w, 9)
      ctx.strokeStyle = COL.outline; ctx.lineWidth = 2
      ctx.strokeRect(x, p.y, w, h)
      ctx.fillStyle = 'rgba(255,255,255,0.42)'; ctx.fillRect(x + 3, p.y + 2, w - 6, 2)
      ctx.fillStyle = 'rgba(60,36,20,0.14)'; ctx.fillRect(x, p.y + 10, 3, h - 10)
    }
  }

  function drawCrate() {
    var x = CRATE.x1 - cam
    if (x > W || x + 66 < 0) return
    var y = CRATE.y
    var w = CRATE.x2 - CRATE.x1
    var h = FLOOR - 120 - CRATE.y
    ctx.fillStyle = COL.wood; ctx.fillRect(x, y, w, h)
    ctx.fillStyle = 'rgba(255,220,170,0.25)'; ctx.fillRect(x + 3, y + 3, w - 6, 6)
    ctx.strokeStyle = COL.outline; ctx.lineWidth = 3
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3)
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.moveTo(x + 5, y + 5); ctx.lineTo(x + w - 5, y + h - 5)
    ctx.moveTo(x + w - 5, y + 5); ctx.lineTo(x + 5, y + h - 5)
    ctx.stroke()
    ctx.fillStyle = COL.woodDark; ctx.fillRect(x, y + h * 0.5 - 3, w, 6)
    ctx.fillStyle = '#5a3418'
    var nails = [[8, 8], [w - 8, 8], [8, h - 8], [w - 8, h - 8]]
    for (var i = 0; i < nails.length; i++) {
      ctx.beginPath()
      ctx.arc(x + nails[i][0], y + nails[i][1], 2.4, 0, Math.PI * 2, false)
      ctx.fill()
    }
  }

  function drawLaser() {
    var ax = LASER.x1 - cam, bx = LASER.x2 - cam
    var ay = LASER.y1, by = LASER.y2
    var pulse = 0.75 + Math.sin(Date.now() / 140) * 0.25
    ctx.lineCap = 'round'
    ctx.strokeStyle = 'rgba(47,169,255,0.10)'; ctx.lineWidth = 26 * pulse
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
    ctx.strokeStyle = 'rgba(56,170,255,0.30)'; ctx.lineWidth = 14
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
    ctx.strokeStyle = 'rgba(70,190,255,0.85)'; ctx.lineWidth = 6
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
    ctx.strokeStyle = COL.laserCore; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke()
  }

  function drawDiamond() {
    if (DIAMOND.got && collectAnim > 0.45) return
    var x = DIAMOND.x - cam
    var y = DIAMOND.y + Math.sin(Date.now() / 480) * 3
    var r = DIAMOND.r
    var scale = DIAMOND.got ? Math.max(0, 1 - collectAnim * 2.4) : 1
    r *= scale
    if (r < 2) return

    ctx.beginPath()
    ctx.moveTo(x - r * 1.5, y - r * 0.15)
    ctx.lineTo(x - r * 0.62, y - r * 0.72)
    ctx.lineTo(x + r * 0.62, y - r * 0.72)
    ctx.lineTo(x + r * 1.5, y - r * 0.15)
    ctx.lineTo(x, y + r * 1.25)
    ctx.closePath()
    ctx.fillStyle = COL.diamond; ctx.fill()
    ctx.strokeStyle = '#1d4a63'; ctx.lineWidth = 2.4; ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x - r * 1.5, y - r * 0.15); ctx.lineTo(x + r * 1.5, y - r * 0.15)
    ctx.strokeStyle = '#1d4a63'; ctx.lineWidth = 1.6; ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x, y + r * 1.25); ctx.lineTo(x - r * 0.55, y - r * 0.15); ctx.lineTo(x, y - r * 0.72)
    ctx.closePath(); ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.fill()

    ctx.beginPath()
    ctx.moveTo(x, y + r * 1.25); ctx.lineTo(x + r * 0.55, y - r * 0.15); ctx.lineTo(x + r * 1.5, y - r * 0.15)
    ctx.closePath(); ctx.fillStyle = 'rgba(90,169,201,0.55)'; ctx.fill()
    ctx.strokeStyle = '#1d4a63'; ctx.lineWidth = 1.4; ctx.stroke()
  }

  function drawShadow() {
    var gy = supportAt(char.x) + 2
    var x = char.x - cam
    line(x - 22, gy, x + 22, gy, 9, 'rgba(46,24,12,0.26)')
    line(x - 14, gy, x + 14, gy, 5, 'rgba(46,24,12,0.3)')
  }

  function drawChar() {
    var j = char.joints
    if (!j) return
    var sx = function (p) { return p.x - cam }
    var sy = function (p) { return p.y }

    // 后肢（L_thigh / L_shin / L_arm）先画
    capsule(sx(j.L_thigh_root), sy(j.L_thigh_root), sx(j.L_knee), sy(j.L_knee), 12, COL.suitDark, 1.4)
    capsule(sx(j.L_knee), sy(j.L_knee), sx(j.L_foot), sy(j.L_foot), 10, COL.suitDark, 1.4)
    capsule(sx(j.L_foot) - 2, sy(j.L_foot) + 1, sx(j.L_foot) + 12, sy(j.L_foot) + 1, 8, '#1d1917', 1.2)
    capsule(sx(j.L_arm), sy(j.L_arm), sx(j.L_armEnd), sy(j.L_armEnd), 10, COL.suitDark, 1.4)
    circle(sx(j.L_armEnd), sy(j.L_armEnd), 5, COL.skinDark, 1.4)

    // 躯干
    capsule(sx(j.pelvis), sy(j.pelvis), sx(j.chest), sy(j.chest), 27, COL.suit, 1.8)
    var dx = sx(j.chest) - sx(j.pelvis), dy = sy(j.chest) - sy(j.pelvis)
    var mx = sx(j.pelvis) + dx * 0.78, my = sy(j.pelvis) + dy * 0.78
    circle(mx + 2, my, 6.5, COL.shirt, 0)
    ctx.strokeStyle = COL.tie; ctx.lineWidth = 4; ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(mx + 2, my - 3); ctx.lineTo(mx + 2, my + 12); ctx.stroke()

    // 头
    circle(sx(j.head), sy(j.head), 14, COL.skin, 1.8)
    ctx.beginPath()
    ctx.arc(sx(j.head), sy(j.head) - 2, 14, Math.PI * 1.08, Math.PI * 1.92, false)
    ctx.fillStyle = COL.hair; ctx.fill()
    ctx.beginPath()
    ctx.arc(sx(j.head) - 3, sy(j.head), 12.5, Math.PI * 1.3, Math.PI * 1.62, false)
    ctx.fillStyle = COL.hair; ctx.fill()
    ctx.beginPath()
    ctx.arc(sx(j.head) + 7, sy(j.head) + 2, 2.4, 0, Math.PI * 2, false)
    ctx.fillStyle = COL.outline; ctx.fill()
    ctx.beginPath()
    ctx.moveTo(sx(j.head) + 13, sy(j.head) + 1)
    ctx.lineTo(sx(j.head) + 17, sy(j.head) + 3)
    ctx.lineTo(sx(j.head) + 13, sy(j.head) + 5)
    ctx.closePath()
    ctx.fillStyle = COL.skinDark; ctx.fill()

    // 前肢
    capsule(sx(j.R_thigh_root), sy(j.R_thigh_root), sx(j.R_knee), sy(j.R_knee), 13, COL.suit, 1.4)
    capsule(sx(j.R_knee), sy(j.R_knee), sx(j.R_foot), sy(j.R_foot), 11, COL.suit, 1.4)
    capsule(sx(j.R_foot) - 2, sy(j.R_foot) + 1, sx(j.R_foot) + 13, sy(j.R_foot) + 1, 9, COL.shoe, 1.2)

    capsule(sx(j.R_arm), sy(j.R_arm), sx(j.R_armEnd), sy(j.R_armEnd), 11, COL.suit, 1.4)
    circle(sx(j.R_armEnd), sy(j.R_armEnd), 5.5, COL.skin, 1.4)

    // 选中部位：在对应 bone 中点画一个高亮虚线圆
    if (state === 'pose' && selectedBone) highlightBone(sx, sy, j)
  }

  function highlightBone(sx, sy, j) {
    var a, b
    if (selectedBone === 'L_arm')   { a = j.L_arm; b = j.L_armEnd }
    if (selectedBone === 'R_arm')   { a = j.R_arm; b = j.R_armEnd }
    if (selectedBone === 'L_thigh'){ a = j.L_thigh_root; b = j.L_knee }
    if (selectedBone === 'R_thigh'){ a = j.R_thigh_root; b = j.R_knee }
    if (selectedBone === 'L_shin') { a = j.L_knee; b = j.L_foot }
    if (selectedBone === 'R_shin') { a = j.R_knee; b = j.R_foot }
    if (!a) return
    var mx = (sx(a) + sx(b)) / 2
    var my = (sy(a) + sy(b)) / 2
    ctx.beginPath()
    ctx.arc(mx, my, 14, 0, Math.PI * 2, false)
    ctx.strokeStyle = 'rgba(255,238,206,0.85)'
    ctx.lineWidth = 2.4
    ctx.setLineDash([3, 3])
    ctx.stroke()
    ctx.setLineDash([])
  }

  function drawParticles() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i]
      var a = clamp(p.life / p.max, 0, 1)
      ctx.fillStyle = 'rgba(240,224,200,' + (a * 0.55).toFixed(2) + ')'
      ctx.beginPath()
      ctx.arc(p.x - cam, p.y, p.r * a + 0.5, 0, Math.PI * 2, false)
      ctx.fill()
    }
  }

  function pickerRect(row, col) {
    var x = PICKER.x0 + col * (PICKER.cw + PICKER.gap)
    var y = PICKER.y0 + row * (PICKER.ch + PICKER.gap)
    return { x: x, y: y, w: PICKER.cw, h: PICKER.ch }
  }

  function pickerHit(p) {
    for (var r = 0; r < PICKER.rows; r++) {
      for (var c = 0; c < PICKER.cols; c++) {
        var rc = pickerRect(r, c)
        if (p.x >= rc.x && p.x <= rc.x + rc.w && p.y >= rc.y && p.y <= rc.y + rc.h) {
          return PICKER.map[r][c]
        }
      }
    }
    return null
  }

  function drawPicker() {
    if (state !== 'pose') return
    // 先画一个半透明底板
    ctx.fillStyle = 'rgba(22,13,9,0.55)'
    ctx.fillRect(0, PICKER.y0 - 6, W, 2 * PICKER.ch + PICKER.gap + 12)

    for (var r = 0; r < PICKER.rows; r++) {
      for (var c = 0; c < PICKER.cols; c++) {
        var key = PICKER.map[r][c]
        var rc = pickerRect(r, c)
        var isSel = (selectedBone === key)

        // 按钮圆角（用 pill 近似）
        var cx = rc.x + rc.w / 2
        var cy = rc.y + rc.h / 2
        pill(cx, cy, rc.w - 4, rc.h - 6, isSel ? 'rgba(255,238,206,0.9)' : 'rgba(40,28,22,0.78)')

        ctx.fillStyle = isSel ? '#3a2a21' : '#f3e7cf'
        ctx.font = 'normal 15px'
        ctx.textAlign = 'center'
        ctx.fillText(BONE_LABEL[key], cx, cy + 5)
      }
    }

    // 当前选中部位的角度 / 限制 提示
    if (selectedBone) {
      var cur = char.bones[selectedBone]
      var lim = LIMB_LIMIT[selectedBone]
      var pct = (cur - lim.min) / (lim.max - lim.min)
      pill(233, 387, 200, 12, 'rgba(28,20,16,0.7)')
      pill(233 - 100 + pct * 200, 387, 6, 10, '#f3e7cf')
    }
  }

  function drawAimArrow() {
    var d = aimVector()
    var x0 = char.x - cam + d.x * 64
    var y0 = char.y - 46 + d.y * 64
    var x1 = x0 + d.x * 30
    var y1 = y0 + d.y * 30
    ctx.strokeStyle = 'rgba(255,238,206,0.5)'
    ctx.lineWidth = 3; ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke()
    var a = Math.atan2(d.y, d.x)
    ctx.beginPath()
    ctx.moveTo(x1 + Math.cos(a) * 4, y1 + Math.sin(a) * 4)
    ctx.lineTo(x1 - Math.cos(a - 0.55) * 10, y1 - Math.sin(a - 0.55) * 10)
    ctx.lineTo(x1 - Math.cos(a + 0.55) * 10, y1 - Math.sin(a + 0.55) * 10)
    ctx.closePath()
    ctx.fillStyle = 'rgba(255,238,206,0.5)'; ctx.fill()
  }

  function drawLaunchButton() {
    ctx.beginPath()
    ctx.arc(btn.x, btn.y, btn.r + 5, 0, Math.PI * 2, false)
    ctx.fillStyle = 'rgba(255,236,210,0.10)'; ctx.fill()
    ctx.beginPath()
    ctx.arc(btn.x, btn.y, btn.r, 0, Math.PI * 2, false)
    ctx.fillStyle = '#c0463a'; ctx.fill()
    ctx.strokeStyle = 'rgba(255,236,210,0.75)'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = '#fff4e4'; ctx.font = 'normal 21px'; ctx.textAlign = 'center'
    ctx.fillText('出发', btn.x, btn.y + 8)
  }

  function drawTitle() {
    ctx.fillStyle = 'rgba(18,12,9,0.72)'
    ctx.fillRect(0, 0, W, H)
    ctx.fillStyle = '#f4e6c9'; ctx.font = 'normal 40px'; ctx.textAlign = 'center'
    ctx.fillText('表上神偷', 233, 190)
    ctx.fillStyle = 'rgba(244,230,201,0.62)'; ctx.font = 'normal 20px'
    ctx.fillText('选部位 · 旋表冠 · 出手', 233, 232)
    ctx.fillStyle = 'rgba(244,230,201,0.5)'; ctx.font = 'normal 17px'
    ctx.fillText('摸到钻石即得手', 233, 286)
    var blink = 0.55 + Math.sin(Date.now() / 380) * 0.35
    ctx.fillStyle = 'rgba(244,230,201,' + blink.toFixed(2) + ')'
    ctx.font = 'normal 19px'
    ctx.fillText('轻点屏幕开始', 233, 330)
  }

  function drawOverlay() {
    ctx.fillStyle = 'rgba(18,12,9,0.68)'
    ctx.fillRect(0, 0, W, H)
    pill(233, 178, 294, 106, 'rgba(24,16,12,0.9)')
    ctx.fillStyle = '#f6e9cf'; ctx.textAlign = 'center'; ctx.font = 'normal 36px'
    ctx.fillText(state === 'win' ? '得手了' : '被抓了', 233, 169)
    ctx.font = 'normal 19px'; ctx.fillStyle = 'rgba(246,233,207,0.72)'
    ctx.fillText(state === 'win' ? ('用了 ' + attempts + ' 次出手') : '蓝色激光不能碰', 233, 205)

    ctx.beginPath()
    ctx.arc(againBtn.x, againBtn.y, againBtn.r, 0, Math.PI * 2, false)
    ctx.fillStyle = state === 'win' ? '#b23a2f' : '#3f5d78'; ctx.fill()
    ctx.strokeStyle = 'rgba(255,240,215,0.8)'; ctx.lineWidth = 2; ctx.stroke()
    ctx.fillStyle = '#fff4e4'; ctx.font = 'normal 21px'
    ctx.fillText(state === 'win' ? '再来' : '重试', againBtn.x, againBtn.y + 8)
  }

  function render() {
    ctx.clearRect(0, 0, W, H)
    if (state === 'title') {
      drawBackground()
      if (!char.bones) setDefaultPose()
      char.joints = buildSkeleton()
      drawChar()
      drawTitle()
      return
    }
    drawBackground()
    drawStairs(); drawCrate(); drawLaser(); drawDiamond()
    drawShadow(); drawChar(); drawParticles()
    // HUD 顶部尝试次数
    if (state === 'pose' || state === 'fly') {
      pill(233, 36, 128, 24, 'rgba(28,20,16,0.55)')
      ctx.fillStyle = '#f3e7cf'; ctx.font = 'normal 16px'; ctx.textAlign = 'center'
      ctx.fillText('尝试 ' + attempts + (state === 'pose' ? '  ·  当前部位 ' + BONE_LABEL[selectedBone] : ''), 233, 42)
    }
    if (state === 'pose') {
      if (hintTime > 0) {
        pill(233, 90, 260, 26, 'rgba(28,20,16,0.55)')
        ctx.fillStyle = 'rgba(250,240,220,0.92)'; ctx.font = 'normal 16px'
        ctx.fillText('选部位 → 旋表冠调角度 → 按出发', 233, 96)
      }
      drawAimArrow()
      drawLaunchButton()
      drawPicker()
    }
    if (state === 'win' || state === 'lose') drawOverlay()
    if (flash > 0) {
      ctx.fillStyle = 'rgba(255,90,70,' + (flash * 1.6).toFixed(2) + ')'
      ctx.fillRect(0, 0, W, H)
    }
    if (state === 'win') {
      var t = Math.min(collectAnim, 1)
      for (var i = 0; i < 8; i++) {
        var ang = i * Math.PI / 4 + 0.3
        var rr = 12 + t * 46
        var px = DIAMOND.x - cam + Math.cos(ang) * rr
        var py = DIAMOND.y + Math.sin(ang) * rr - t * 10
        ctx.fillStyle = 'rgba(190,240,255,' + (0.8 - t * 0.7).toFixed(2) + ')'
        ctx.beginPath()
        ctx.arc(px, py, 2.2 + (1 - t) * 2.6, 0, Math.PI * 2, false)
        ctx.fill()
      }
    }
  }

  function tick() {
    var now = Date.now()
    var dt = Math.min(0.05, (now - lastTime) / 1000 || 0.033)
    lastTime = now
    acc += dt
    while (acc >= 1 / 60) { step(1 / 60); acc -= 1 / 60 }
    render()
  }

  // ---------------- 交互 ----------------

  function localPoint(t) {
    if (!t) return null
    var x = (typeof t.clientX === 'number') ? t.clientX : t.offsetX
    var y = (typeof t.clientY === 'number') ? t.clientY : t.offsetY
    return { x: x, y: y }
  }

  function touchStart(t) {
    var p = localPoint(t)
    if (!p) return
    if (state === 'title') { resetLevel(); return }
    if (state === 'win' || state === 'lose') {
      if (dist(p.x, p.y, againBtn.x, againBtn.y) < againBtn.r + 14) resetLevel()
      return
    }
    if (state === 'pose') {
      if (dist(p.x, p.y, btn.x, btn.y) < btn.r + 12) { launch(); return }
      var pick = pickerHit(p)
      if (pick) { selectedBone = pick; vibrate('short'); return }
      startLongPress(); return
    }
    startLongPress()
  }

  function touchMove() {}
  function touchEnd() { clearLongPress() }

  function startLongPress() {
    clearLongPress()
    longPressTimer = setTimeout(function () {
      if (state === 'fly' || state === 'pose') resetLevel()
    }, 750)
  }
  function clearLongPress() {
    if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null }
  }

  // 表冠旋转：每次 ~2.3° (0.04rad)，直接加在选中部位的 angle 上
  // direction=true 逆时针（从侧面看）→ 我们把它作为 angle 增加
  var CROWN_STEP = 0.04   // ~2.3°
  function crownStep(direction) {
    if (state !== 'pose') return
    var delta = direction ? CROWN_STEP : -CROWN_STEP
    var key = selectedBone
    if (!key || !char.bones) return
    var newVal = char.bones[key] + delta
    var lim = LIMB_LIMIT[key]
    char.bones[key] = clamp(newVal, lim.min, lim.max)
    char.joints = buildSkeleton()
  }

  // 外部 API
  return {
    start: function () {
      if (running) return
      running = true
      lastTime = Date.now()
      if (!char.bones) setDefaultPose()
      char.joints = buildSkeleton()
      timer = setInterval(tick, 33)
      tick()
    },
    pause: function () {
      if (timer) { clearInterval(timer); timer = null }
      running = false
    },
    resume: function () {
      if (running) return
      running = true
      lastTime = Date.now()
      timer = setInterval(tick, 33)
    },
    stop: function () {
      this.pause()
      clearLongPress()
    },
    // 表冠旋转入口
    crownStep: crownStep,
    selectBone: function (key) {
      if (BONE_KEYS.indexOf(key) >= 0) selectedBone = key
    },
    touchStart: touchStart,
    touchMove: touchMove,
    touchEnd: touchEnd,
    state: function () { return state },
    debug: {
      char: char,
      launch: launch,
      reset: resetLevel,
      selectBone: function (k) { selectedBone = k },
      setBoneAngle: function (k, a) {
        char.bones[k] = clamp(a, LIMB_LIMIT[k].min, LIMB_LIMIT[k].max)
        char.joints = buildSkeleton()
      },
      places: { PLATFORMS: PLATFORMS, CRATE: CRATE, LASER: LASER, DIAMOND: DIAMOND, FLOOR: FLOOR },
      step: function (dt) { step(dt); render() },
      snapshot: function () {
        return {
          state: state, attempts: attempts, cam: cam, dia: DIAMOND.got,
          selectedBone: selectedBone,
          bones: JSON.parse(JSON.stringify(char.bones)),
          char: { x: char.x, y: char.y, vx: char.vx, vy: char.vy, onGround: char.onGround, tilt: char.tilt }
        }
      },
      restore: function (s) {
        state = s.state; attempts = s.attempts; cam = s.cam
        DIAMOND.got = s.dia; selectedBone = s.selectedBone
        char.x = s.char.x; char.y = s.char.y
        char.vx = s.char.vx; char.vy = s.char.vy
        char.onGround = s.char.onGround; char.tilt = s.char.tilt
        char.bones = JSON.parse(JSON.stringify(s.bones))
        char.joints = buildSkeleton()
        settleTime = 0
      }
    }
  }
}

export { createGame }
