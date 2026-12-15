export const project = (x, y, z = 0) => [960 + 0.94 * (x - y), 205 + 0.42 * (x + y) - z]
export const vendorColors = { claude: '#ff9468', codex: '#51ddcd', gemini: '#b39bff', other: '#ffd073' }
export const teamColors = ['#73dffa', '#ffb683', '#bd9cff', '#9fe09a', '#ff92b6']

export function brushes(c) {
  function rect(x, y, w, h, r, color) {
    c.fillStyle = color
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    c.fill()
  }
  function oval(x, y, w, h, color, angle = 0) {
    c.fillStyle = color
    c.beginPath()
    c.ellipse(x, y, w, h, angle, 0, Math.PI * 2)
    c.fill()
  }
  function glow(x, y, r, color) {
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, color.slice(0, 7) + '00')
    oval(x, y, r, r, g)
  }
  function label(x, y, str, size, color) {
    c.fillStyle = color
    c.textAlign = 'center'
    c.font = '600 ' + size + 'px system-ui'
    c.fillText(str, x, y)
  }
  function poly(points, color) {
    c.beginPath()
    for (const p of points) c.lineTo(...project(...p))
    c.closePath()
    c.fillStyle = color
    c.fill()
  }
  function block(x, y, w, d, z, h, top, left = '#354666', right = '#26334e') {
    const a = x + w,
      b = y + d,
      t = z + h
    poly(
      [
        [x, b, z],
        [a, b, z],
        [a, b, t],
        [x, b, t],
      ],
      left,
    )
    poly(
      [
        [a, y, z],
        [a, b, z],
        [a, b, t],
        [a, y, t],
      ],
      right,
    )
    poly(
      [
        [x, y, t],
        [a, y, t],
        [a, b, t],
        [x, b, t],
      ],
      top,
    )
  }
  function plant(x, y, size = 1) {
    c.save()
    c.translate(...project(x, y))
    c.scale(size, size)
    oval(0, 0, 36, 12, '#10172e66')
    rect(-19, -32, 38, 33, 9, '#bd9c8a')
    rect(-22, -36, 44, 11, 5, '#ffdbb3')
    for (let i = -3; i <= 3; i++)
      oval(i * 8, -68 + Math.abs(i) * 8, 10, 29, ['#31887b', '#4ab196', '#7ad0a1'][(i + 3) % 3], i * 0.35)
    c.restore()
  }
  function windowWall(side) {
    c.save()
    c.transform(0.94 * side, 0.42, 0, 1, 960, 205)
    rect(0, -180, 960, 180, 0, side === 1 ? '#303e5b' : '#3d4e6f')
    rect(0, -179, 960, 6, 0, '#7287a4')
    rect(0, -10, 960, 10, 0, '#202d47')
    for (const start of [30, 540]) {
      c.save()
      c.translate(start, -156)
      rect(-7, -7, 396, 134, 3, '#1b2941')
      const sky = c.createLinearGradient(0, 0, 0, 120)
      sky.addColorStop(0, '#203462')
      sky.addColorStop(1, '#a97798')
      rect(0, 0, 382, 120, 0, sky)
      for (let i = 0; i < 34; i++) oval((i * 167) % 377, (i * i * 17) % 79, 1, 1, '#f5edff')
      if (side === 1 && start === 30) {
        glow(78, 36, 54, '#ffdf9655')
        oval(78, 36, 17, 17, '#ffe8bb')
      }
      for (let i = 0; i < 19; i++) {
        const h = 22 + ((i * i * 11 + start) % 53)
        rect(i * 20, 120 - h, 20, h, 0, i % 2 ? '#263559' : '#34416a')
        for (let j = 0; j < h - 12; j += 10)
          rect(i * 20 + 5, j + 126 - h, 5, 3, 0, (j + i) % 3 ? '#596b9a' : '#ffcd99')
      }
      for (let i = 1; i < 4; i++) rect(i * 95, 0, 7, 120, 0, '#182a45')
      rect(-10, 120, 402, 9, 1, '#8594b0')
      c.restore()
    }
    rect(442, -153, 66, 94, 4, '#1d2b45')
    rect(448, -147, 54, 82, 1, '#657396')
    oval(475, -115, 17, 17, side === 1 ? '#ffa580' : '#6fdecd')
    rect(455, -88, 40, 5, 2, '#ccd9ed')
    rect(950, -180, 10, 180, 0, '#7f90ab')
    c.restore()
  }
  function room() {
    block(0, 0, 960, 960, -42, 40, '#28354f', '#222f49', '#17253f')
    block(0, 0, 960, 960, -12, 5, '#495f80', '#6e88ae', '#50668d')
    for (let i = 0; i < 12; i++)
      for (let j = 0; j < 12; j++) block(i * 80, j * 80, 79, 79, -2, 2, (i + j) % 2 ? '#52617c' : '#4f5e78')
    windowWall(-1)
    windowWall(1)
    // Two executive bays, with glass dividers and brass handrails.
    block(32, 34, 477, 266, 0, 3, '#354562')
    block(33, 300, 128, 9, 0, 70, '#abd6e4', '#7eaac766')
    block(350, 300, 160, 9, 0, 70, '#abd6e4', '#7eaac766')
    block(505, 32, 9, 277, 0, 70, '#9bbdd9', '#537490', '#7eaac766')
    for (const x of [35, 155, 350, 502]) block(x, 300, 8, 10, 0, 73, '#f5cb93')
    // Coffee bar and a pool of light beside the shelves.
    block(87, 362, 130, 61, 0, 52, '#ffcc99', '#ae765b', '#835650')
    block(92, 365, 54, 45, 52, 52, '#879bb6', '#263750', '#415271')
    block(95, 406, 47, 5, 59, 8, '#8499ac')
    block(97, 406, 43, 4, 88, 9, '#c9d2dc', '#91b0bf')
    for (const x of [109, 164, 190])
      block(x, 399, 14, 14, x === 109 ? 67 : 52, 17, '#714e45', '#ffedd9', '#d3c3b6')
    for (const [x, y] of [
      [115, 470],
      [408, 42],
      [886, 56],
    ]) {
      block(x, y, 32, 32, 0, 7, '#d8ae79')
      block(x + 13, y + 13, 6, 6, 7, 120, '#edc788', '#cb9958')
      block(x - 6, y - 6, 44, 44, 119, 34, '#ffefb7', '#ffcf81', '#f8b561')
      glow(...project(x + 16, y + 16, 128), 93, '#ffbf5c55')
    }
    // Lounge and low bookcase.
    block(23, 341, 46, 200, 0, 86, '#e8b891', '#866561', '#25314a')
    for (let i = 0; i < 17; i++)
      block(
        69,
        345 + 11 * i,
        5,
        8,
        6,
        44 + (i % 4) * 7,
        '#e3ba8e',
        '#866561',
        ['#ef997f', '#6ab7bc', '#c9b4ed', '#d5b47c'][i % 4],
      )
    block(27, 567, 280, 310, 0, 3, '#a07c77')
    block(35, 575, 264, 294, 3, 1, '#745d68')
    block(46, 584, 92, 255, 4, 28, '#df9865', '#a56550', '#955449')
    block(40, 584, 26, 255, 30, 56, '#ffbe85', '#ce8058', '#d8895c')
    for (let i = 0; i < 3; i++) block(67, 594 + 78 * i, 72, 75, 30, 15, '#f5ab72', '#d07d54', '#bf704b')
    for (const y of [579, 822]) block(49, y, 99, 22, 23, 39, '#ffbc86', '#d5845a', '#bc6950')
    block(205, 643, 55, 105, 0, 36, '#dca880')
    block(197, 635, 71, 121, 36, 9, '#ffce9b', '#c58367', '#995e52')
    plant(228, 673, 0.42)
    // Conference table, stools, and shared presentation display.
    block(586, 43, 337, 265, 0, 3, '#36556a')
    for (const x of [640, 755, 870])
      for (const y of [90, 265]) block(x - 24, y - 24, 48, 48, 3, 31, '#59aea9', '#417785', '#305368')
    block(628, 140, 250, 78, 0, 47, '#344261')
    block(605, 120, 295, 119, 47, 13, '#b6cdcf', '#7493a5', '#59788f')
    block(730, 154, 42, 45, 60, 5, '#384961')
    block(738, 162, 26, 29, 65, 2, '#6ce2d7')
    for (const [x, y] of [
      [310, 335],
      [510, 335],
      [710, 335],
      [910, 335],
      [310, 535],
      [310, 735],
    ]) {
      block(x, y, 19, 19, 0, 1, '#92a8bf')
      block(x + 3, y + 3, 13, 13, 1, 1, '#455675')
    }
    // Illuminated entrance steps.
    for (let i = 0; i < 3; i++) block(350, 960 + i * 19, 142, 19, -42, 39 - i * 12, '#94abc1', '#546987')
    for (const x of [330, 492]) {
      block(x, 927, 21, 34, 0, 64, '#e6c29b')
      block(x, 927, 21, 34, 64, 8, '#fff8ce', '#ffd48e', '#f7b772')
      glow(...project(x + 10, 944, 69), 44, '#ffbb6644')
    }
    for (const xy of [
      [35, 42],
      [474, 55],
      [58, 900],
      [553, 49],
      [909, 325],
      [298, 905],
      [914, 912],
      [60, 552],
    ])
      plant(...xy)
  }
  function desk(x, y, s, tint, on) {
    c.save()
    c.translate(...project(x, y))
    c.scale(s, s)
    c.translate(-960, -205)
    block(-75, -45, 150, 117, 0, 2, tint + '45')
    for (const a of [-63, 52]) block(a, 6, 11, 53, 2, 43, '#38475b')
    block(-73, -4, 146, 71, 45, 10, '#dab18e', '#ac7b66', '#966553')
    block(-73, 66, 146, 2, 47, 5, tint, tint, tint)
    block(-39, 10, 61, 18, 55, 3, '#50617b')
    block(2, 33, 23, 19, 55, 21, '#2b3950')
    c.save()
    c.transform(0.94, -0.42, 0, 1, ...project(25, 49, 73))
    rect(-36, -43, 74, 49, 5, '#162239')
    rect(-31, -38, 64, 39, 2, on ? '#245872' : '#354159')
    if (on) {
      glow(0, -15, 61, '#61eaff44')
      for (let i = 0; i < 5; i++)
        rect(-24 + (i % 2) * 6, -32 + i * 6, 16 + i * 4, 3, 1, i % 2 ? '#72dbdb' : '#aecdfa')
    }
    c.restore()
    plant(-53, 41, 0.36)
    c.restore()
  }
  return { rect, oval, label, glow, room, desk }
}
