import { brushes, project, teamColors, vendorColors } from './art.js'

const entrance = [421, 970]
const pad = (n) => String(n).padStart(2, '0')
function elapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
}

// Fill a zone in rows, scaling equally on both axes as occupancy grows.
function grid(i, n, cols, rows, x, y, w, h) {
  const factor = Math.max(1, Math.sqrt(n / (cols * rows)))
  const across = Math.ceil(cols * factor)
  const down = Math.max(rows, Math.ceil(n / across))
  return [
    x + (w * ((i % across) + 0.5)) / across,
    y + (h * (Math.floor(i / across) + 0.5)) / down,
    Math.min(cols / across, rows / down),
  ]
}

function layout(snapshot, art) {
  const { agents, teams } = snapshot
  const bays = teams.slice()
  const leads = agents.filter((a) => a.role === 'lead')
  const bayLeads = new Map()
  for (const lead of leads) {
    let index = teams.findIndex((t) => t.id === lead.teamId)
    if (index < 0 || bayLeads.has(index)) index = bays.push({ id: lead.teamId, leadKnown: true }) - 1
    bayLeads.set(index, lead)
  }
  const teamIndex = (a) => bays.findIndex((t) => t.id === a.teamId)
  const color = (a) => teamColors[teamIndex(a) % teamColors.length] || '#c1bbec'
  const seats = new Map()
  const teamSeats = bays.map((team, i) => {
    const pos = grid(i, bays.length, 2, 1, 42, 35, 455, 212)
    const lead = bayLeads.get(i)
    if (lead) seats.set(lead.id, pos)
    return pos
  })
  const staff = agents.filter((a) => a.role !== 'lead').sort((a, b) => teamIndex(b) - teamIndex(a))
  staff.forEach((a, i) => seats.set(a.id, grid(i, staff.length, 3, 3, 345, 340, 588, 565)))
  const zones = { idle: [], meeting: [], delivery: [] }
  const targets = new Map()
  for (const a of agents) {
    const seat = seats.get(a.id)
    const zone =
      a.state === 'idle'
        ? 'idle'
        : a.state === 'done'
          ? 'delivery'
          : a.tags.length && a.state === 'working'
            ? 'meeting'
            : null
    if (zone) zones[zone].push(a)
    else targets.set(a.id, seat)
  }
  zones.idle.forEach((a, i) => targets.set(a.id, grid(i, zones.idle.length, 1, 2, 65, 583, 100, 245)))
  zones.meeting.forEach((a, i) => targets.set(a.id, grid(i, zones.meeting.length, 3, 2, 583, 2, 345, 348)))
  zones.delivery.forEach((a, i) => {
    const [x, y, s] = teamSeats[teamIndex(a)] || seats.get(a.id)
    targets.set(a.id, [x + ((i % 3) - 1) * 70 * s, y + 127 * s + Math.floor(i / 3) * 18, s * 0.88])
  })
  function workstation(pos, tint, a) {
    const [x, y, s] = pos
    art.desk(x, y + 31 * s, s, tint, a?.state === 'working' && !a.tags.length)
  }
  for (let i = 0; i < Math.max(2, bays.length); i++) {
    const team = bays[i]
    const pos = teamSeats[i] || grid(i, 2, 2, 1, 42, 35, 455, 212)
    const tint = teamColors[i % teamColors.length]
    workstation(pos, tint, bayLeads.get(i))
    if (!team?.label) continue
    const [x, y] = project(...pos.slice(0, 2))
    const str = team.label + (team.leadKnown ? '' : '  ·  主管未知')
    const width = (team.leadKnown ? 96 : 190) * pos[2]
    art.rect(x - width / 2, y - 149 * pos[2], width, 31 * pos[2], 8, '#10192eea')
    art.label(x, y - 127 * pos[2], str, 18 * pos[2], tint)
  }
  for (let i = 0; i < Math.max(6, staff.length); i++) {
    const a = staff[i]
    workstation(grid(i, staff.length, 3, 3, 345, 340, 588, 565), a ? color(a) : '#97a7c3', a)
  }
  return { targets, color }
}

function drawAgent(c, art, p, time, hud) {
  const { a, x, y, s, tint, moving } = p
  const { oval, rect, label, glow } = art
  const color = vendorColors[a.vendor]
  const wave = Math.sin(time / 135 + p.phase)
  const typing = a.state === 'working' && !moving && !a.tags.length
  const waiting = a.state === 'waiting'
  const leaving = a.state === 'released'
  c.save()
  c.translate(...project(x, y))
  c.scale(s, s)
  oval(0, 9, 39, 13, '#0d172e66')
  if (typing) {
    rect(-28, -51, 56, 55, 14, '#273651')
    rect(-30, -12, 60, 15, 7, '#7086a4')
    rect(-4, 1, 8, 14, 3, '#202740')
    rect(-20, 12, 40, 5, 2, '#202740')
  }
  c.translate(0, moving ? Math.abs(wave) * -7 : typing ? -6 : 0)
  for (const k of [-1, 1]) rect(k * 13 - 9, -10 + (moving ? k * wave * 7 : 0), 18, typing ? 14 : 21, 8, '#19263e')
  rect(-23, -42, 46, 41, 14, '#18243b')
  rect(-20, -42, 40, 34, 12, color)
  rect(-8, -26, 16, 12, 4, '#26354b')
  rect(-5, -23, 10, 4, 2, tint)
  c.save()
  c.translate(0, Math.sin(time / 490 + p.phase) * 1.6)
  rect(-34, -91, 68, 58, 22, '#18243b')
  rect(-31, -88, 62, 51, 19, color)
  rect(-22, -80, 50, 35, 14, '#142339')
  for (const k of [-1, 1]) {
    oval(k * 32, -61, 6, 11, color)
    rect(1 + k * 10, -70, 6, Math.sin(time / 810 + p.phase) > 0.993 ? 2 : 14, 3, '#ddffff')
  }
  rect(-15, -85, 25, 3, 2, '#ffffff77')
  if (a.role === 'lead') {
    rect(-20, -99, 40, 13, 4, '#ffcb65')
    for (const k of [-1, 0, 1]) oval(k * 16, -100, 5, 6, '#ffe294')
  } else {
    rect(-3, -100, 5, 13, 2, '#344456')
    oval(0, -101, 6, 6, color)
  }
  c.restore()
  if (typing) {
    rect(-40, -20, 70, 14, 4, '#32405b')
    for (let k = 0; k < 8; k++) rect(-36 + 8 * k, -17, 6, 6, 1, '#9cb8cf')
  }
  for (const k of [-1, 1]) {
    const raised = waiting && k === 1
    const hand = raised ? -82 + wave * 5 : typing ? -24 + k * wave * 6 : -21 + (moving ? k * wave * 8 : 0)
    if (raised) rect(31, hand, 10, -hand - 26, 5, '#273851')
    oval(k * (raised ? 40 : 25), hand, 10, 12, '#24344e')
    oval(k * (raised ? 40 : 25), hand - 2, 8, 9, color)
  }
  if (a.state === 'done' || (a.tags.includes('review') && !leaving)) {
    c.save()
    c.translate(20, -26)
    c.rotate(0.18 + wave * 0.05)
    rect(-14, -20, 30, 39, 3, '#ecf5ff')
    for (let j = 0; j < 3; j++) rect(-9, -13 + j * 6, 19, 3, 1, '#92a8c7')
    rect(-9, 8, 11, 4, 1, '#36b694')
    c.restore()
  }
  if (leaving) {
    rect(11, -28, 17, 17, 4, '#27334b')
    rect(3, -22, 35, 26, 4, '#ce8656')
    rect(16, -22, 8, 26, 1, '#ffd19a')
  }
  if (waiting || a.state === 'failed') {
    const col = waiting ? '#ffce68' : '#ff8594'
    c.save()
    c.translate(waiting ? 80 : 0, waiting ? 14 : 0)
    const yy = -127 + wave * 3
    glow(0, yy, 41, col + '50')
    if (!waiting) for (const k of [-1, 1]) oval(k * 14, yy + 4, 12, 12, col)
    oval(0, yy, 18, 18, col)
    label(0, yy + 9, waiting ? '!' : '×', 27, '#472838')
    c.restore()
  }
  if (hud) {
    const text = a.id + '  ' + elapsed(Date.now() - a.stateSince)
    const w = 22 + text.length * 10.5
    rect(-w / 2, 24, w, 29, 9, '#10192eef')
    oval(-w / 2 + 10, 39, 4, 4, tint)
    label(5, 45, text, 17, '#e2edf9')
  }
  c.restore()
}

export function createScene(canvas, { hud = true } = {}) {
  const c = canvas.getContext('2d')
  const base = document.createElement('canvas')
  const b = base.getContext('2d')
  const art = brushes(c)
  const people = new Map()
  const departed = new Set()
  let snapshot = { agents: [], teams: [] }
  let dirty = true
  let frame,
    last = performance.now(),
    scale,
    dx,
    dy
  function paintRoom() {
    dirty = true
    b.setTransform(scale, 0, 0, scale, dx, dy)
    b.clearRect(-dx / scale, -dy / scale, base.width / scale, base.height / scale)
    const staticArt = brushes(b)
    staticArt.room()
    return layout(snapshot, staticArt)
  }
  function resize() {
    const ratio = Math.min(devicePixelRatio, 2, 2560 / canvas.clientWidth)
    canvas.width = base.width = Math.round(canvas.clientWidth * ratio)
    canvas.height = base.height = Math.round(canvas.clientHeight * ratio)
    scale = Math.min(canvas.width / 1920, canvas.height / 1080)
    dx = (canvas.width - scale * 1920) / 2
    dy = (canvas.height - scale * 1080) / 2
    if (scale) paintRoom()
  }
  function update(next) {
    snapshot = next
    const { targets, color } = paintRoom()
    const ids = new Set(next.agents.map((a) => a.id))
    for (const id of departed) if (!ids.has(id)) departed.delete(id)
    for (const [id, p] of people) if (!ids.has(id)) p.exit = true
    for (const a of next.agents) {
      if (a.state !== 'released') departed.delete(a.id)
      if (departed.has(a.id)) continue
      const goal = targets.get(a.id)
      const p = people.get(a.id) || { x: entrance[0], y: entrance[1], phase: people.size * 1.71, s: goal[2] }
      if (a.state === 'released' && p.a?.state !== 'released') p.packUntil = performance.now() + 850
      Object.assign(p, { a, goal, tint: color(a), exit: false })
      people.set(a.id, p)
    }
  }
  function tick(now) {
    frame = requestAnimationFrame(tick)
    if (document.hidden || now - last < 1000 / 45 || !scale || (!dirty && !people.size)) return
    dirty = false
    const dt = Math.min(100, now - last)
    last = now
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, canvas.width, canvas.height)
    c.drawImage(base, 0, 0)
    c.setTransform(scale, 0, 0, scale, dx, dy)
    for (const [id, p] of people) {
      const exit = p.exit || p.a.state === 'released'
      const [x, y, s] = exit ? entrance : p.goal
      const d = Math.hypot(x - p.x, y - p.y)
      const fraction = Math.min(1, (dt * 0.32) / (d || 1))
      p.moving = d > 1 && !(exit && now < p.packUntil)
      if (p.moving) {
        p.x += (x - p.x) * fraction
        p.y += (y - p.y) * fraction
      } else if (exit && !(now < p.packUntil)) {
        dirty = true
        people.delete(id)
        if (!p.exit) departed.add(id)
      }
      p.s += ((s ?? p.s) - p.s) * dt * 0.009
    }
    for (const p of [...people.values()].sort((a, b) => a.x + a.y - b.x - b.y)) drawAgent(c, art, p, now, hud)
  }
  resize()
  frame = requestAnimationFrame(tick)
  return {
    update,
    resize,
    destroy() {
      cancelAnimationFrame(frame)
      people.clear()
      base.width = 0
      c.clearRect(-dx / scale, -dy / scale, canvas.width / scale, canvas.height / scale)
    },
  }
}
