import { GROUP, fitTextToWidth, isGuestPlayer, posYToScreenY } from './board.js'
import {
  OWN_GOAL_ID,
  activeGoalkeeperId,
  attendanceOrder,
  matchScore,
  playerTotals,
  quarterScore,
} from './record.js'

const TOKEN_COLORS = {
  [GROUP.ATTENDING]: ['#5b9bf8', '#1d4ed8', '#ffffff'],
  guest: ['#fcd34d', '#d97706', '#1f1300'],
  [GROUP.ABSENT]: ['#94a3b8', '#475569', '#f1f5f9'],
  // 골키퍼 자리(출전 0) 선수 — 화면과 같은 보라 계열(#38)
  gk: ['#c084fc', '#7e22ce', '#ffffff'],
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function fitCanvasText(ctx, text, maxWidth) {
  return fitTextToWidth(text, maxWidth, (t) => ctx.measureText(t).width)
}

// 교체 페어 말: 한 자리(원 하나) 안에 두 선수를 위/아래 반씩 나눠 그린다.
// (화면의 '반반 나뉜 말'과 같은 모양 — 결과 이미지에서도 한 자리로 보인다)
function drawPairDisc(ctx, cx, cy, r, baseName, subName, baseColors, subColors) {
  const [baseLight, baseDark] = baseColors
  const [subLight, subDark] = subColors
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()

  const baseGrad = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.55, r * 0.15, cx, cy, r)
  baseGrad.addColorStop(0, baseLight)
  baseGrad.addColorStop(1, baseDark)
  ctx.fillStyle = baseGrad
  ctx.fillRect(cx - r, cy - r, r * 2, r)

  const subGrad = ctx.createRadialGradient(cx - r * 0.35, cy + r * 0.55, r * 0.15, cx, cy, r)
  subGrad.addColorStop(0, subLight)
  subGrad.addColorStop(1, subDark)
  ctx.fillStyle = subGrad
  ctx.fillRect(cx - r, cy, r * 2, r)
  ctx.restore()

  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.strokeStyle = 'rgba(255,255,255,0.92)'
  ctx.lineWidth = Math.max(1.5, r * 0.11)
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(cx - r * 0.84, cy)
  ctx.lineTo(cx + r * 0.84, cy)
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = Math.max(1, r * 0.08)
  ctx.stroke()

  const fontSize = Math.max(8, Math.round(r * 0.42))
  ctx.font = `800 ${fontSize}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const width = r * 1.62
  ctx.fillStyle = '#ffffff'
  ctx.fillText(fitCanvasText(ctx, baseName, width), cx, cy - r * 0.44)
  ctx.fillStyle = '#03221e'
  ctx.fillText(fitCanvasText(ctx, subName, width), cx, cy + r * 0.46)
  ctx.textAlign = 'left'
}

function dateLabel() {
  const now = new Date()
  const week = ['일', '월', '화', '수', '목', '금', '토'][now.getDay()]
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}. ${pad(now.getMonth() + 1)}. ${pad(now.getDate())}. (${week}) ${pad(now.getHours())}:${pad(now.getMinutes())} 기준`
}

export function formatBoardDateLabel(matchDate, quarter = null) {
  if (typeof matchDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(matchDate)) {
    const [y, m, d] = matchDate.split('-').map(Number)
    const dt = new Date(y, m - 1, d)
    const week = ['일', '월', '화', '수', '목', '금', '토'][dt.getDay()]
    const pad = (n) => String(n).padStart(2, '0')
    const qPart = typeof quarter === 'number' && quarter >= 0 ? ` · ${quarter + 1}쿼터` : ''
    return `${y}. ${pad(m)}. ${pad(d)}. (${week})${qPart}`
  }
  return dateLabel()
}

function stamp(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`
}

// 저장 이미지 머리말에 쓰는 팀 로고 (한 번만 불러온다)
const LOGO_SRC = '/logo-tfc.png'
let logoPromise = null
function loadLogo() {
  if (!logoPromise) {
    logoPromise = new Promise((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = LOGO_SRC
    })
  }
  return logoPromise
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
}

// 공격/미드/수비 연한 표시 (감독 지시 시 자기 라인 인지용, 표시만)
export function drawZoneLabels(ctx, x, y, w, h) {
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([7, 7])
  for (const f of [1 / 3, 2 / 3]) {
    ctx.beginPath()
    ctx.moveTo(x + w * 0.0265, y + h * f)
    ctx.lineTo(x + w * 0.9735, y + h * f)
    ctx.stroke()
  }
  ctx.setLineDash([])
  ctx.fillStyle = 'rgba(255,255,255,0.45)'
  ctx.font = `700 ${Math.max(11, Math.round(w * 0.022))}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ;['공격', '미드', '수비'].forEach((label, i) => {
    ctx.fillText(label, x + w * 0.0265 + 8, y + h * (i / 3 + 1 / 6))
  })
  ctx.restore()
}

// 현재 작전판을 PNG blob으로 만든다.
export async function buildBoardImageBlob(pitchEl, players, gkId = null, options = {}) {
  if (!pitchEl) throw new Error('작전판을 찾을 수 없습니다')

  const rect = pitchEl.getBoundingClientRect()
  const W = Math.max(280, Math.round(rect.width))
  const H = Math.max(220, Math.round(rect.height))
  const headerH = Math.round(Math.min(74, Math.max(54, W * 0.085)))
  const scale = W < 500 ? 3 : 2

  const canvas = document.createElement('canvas')
  canvas.width = Math.round(W * scale)
  canvas.height = Math.round((H + headerH) * scale)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.scale(scale, scale)
  ctx.textBaseline = 'middle'

  // 배경 + 헤더
  ctx.fillStyle = '#101820'
  ctx.fillRect(0, 0, W, H + headerH)

  // 머리말 왼쪽에 팀 로고
  const logo = await loadLogo()
  const logoSize = Math.round(headerH * 0.64)
  let textX = 18
  if (logo) {
    const logoX = 16
    const logoY = Math.round((headerH - logoSize) / 2)
    ctx.save()
    ctx.beginPath()
    ctx.arc(logoX + logoSize / 2, logoY + logoSize / 2, logoSize / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(logo, logoX, logoY, logoSize, logoSize)
    ctx.restore()
    textX = logoX + logoSize + 10
  }

  const titleSize = Math.round(Math.min(26, Math.max(16, W * 0.024)))
  ctx.fillStyle = '#eef3f8'
  ctx.font = `800 ${titleSize}px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif`
  ctx.fillText('T축구 작전판', textX, headerH / 2 - titleSize * 0.55)

  ctx.fillStyle = '#8ea0b5'
  ctx.font = `500 ${Math.round(titleSize * 0.55)}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.fillText(formatBoardDateLabel(options?.matchDate, options?.quarter), textX, headerH / 2 + titleSize * 0.62)

  const onPitch = players.filter((p) => p.pos)
  // 필드 자리 수: 교체 페어 2명은 1자리 (화면 카운터와 같은 기준)
  const slots = onPitch.filter((p) => p.pairRole !== 'sub')
  ctx.textAlign = 'right'
  ctx.fillStyle = slots.length === 11 ? '#86efac' : slots.length > 11 ? '#fdba74' : '#cbd5e1'
  ctx.font = `800 ${Math.round(titleSize * 0.85)}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.fillText(`필드 ${slots.length}명`, W - 18, headerH / 2)
  ctx.textAlign = 'left'

  const top = headerH

  // 잔디
  ctx.save()
  roundRect(ctx, 0, top, W, H, Math.min(16, W * 0.03))
  ctx.clip()

  ctx.fillStyle = '#1f7a3f'
  ctx.fillRect(0, top, W, H)
  const bands = 9
  const bandW = W / bands
  for (let i = 0; i < bands; i += 1) {
    if (i % 2 === 1) {
      ctx.fillStyle = '#238446'
      ctx.fillRect(i * bandW, top, bandW + 0.5, H)
    }
  }

  drawZoneLabels(ctx, 0, top, W, H)

  // 라인(SVG) 그리기
  const svg = pitchEl.querySelector('svg.pitch-lines')
  if (svg) {
    const clone = svg.cloneNode(true)
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(W))
    clone.setAttribute('height', String(H))
    const svgText = new XMLSerializer().serializeToString(clone)
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`
    const img = new Image()
    img.src = url
    if (img.decode) {
      try {
        await img.decode()
      } catch {
        // 이미지 디코드 실패 시 라인 없이 진행
      }
    }
    try {
      ctx.drawImage(img, 0, top, W, H)
    } catch {
      // ignore
    }
  }

  // 선수 말
  const sample = pitchEl.querySelector('.token-on-pitch')
  const tokenSize = sample?.getBoundingClientRect().width || Math.max(30, W * 0.052)
  const radius = tokenSize / 2
  const fontSize = Math.max(9, Math.round(tokenSize * 0.27))

  for (const p of onPitch) {
    if (p.pairRole === 'sub') continue
    const cx = (p.pos.x / 100) * W
    const cy = top + (posYToScreenY(p.pos.y) / 100) * H

    // 교체 페어: 한 자리에 두 이름을 위/아래 반씩
    if (p.pairWith) {
      const partner = players.find((x) => x.id === p.pairWith)
      const baseColors = TOKEN_COLORS[isGuestPlayer(p) ? 'guest' : GROUP.ATTENDING]
      const subColors = ['#7fe6d3', '#0f766e', '#03221e']
      ctx.save()
      ctx.shadowColor = 'rgba(0,0,0,0.45)'
      ctx.shadowBlur = 8
      ctx.shadowOffsetY = 3
      drawPairDisc(ctx, cx, cy, radius, p.name, partner ? partner.name : '', baseColors, subColors)
      ctx.restore()
      continue
    }

    const [light, dark, textColor] =
      p.id === gkId
        ? TOKEN_COLORS.gk
        : TOKEN_COLORS[isGuestPlayer(p) && p.group !== GROUP.ABSENT ? 'guest' : p.group] ||
          TOKEN_COLORS[GROUP.ATTENDING]

    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.45)'
    ctx.shadowBlur = 8
    ctx.shadowOffsetY = 3

    const grad = ctx.createRadialGradient(
      cx - radius * 0.35,
      cy - radius * 0.35,
      radius * 0.15,
      cx,
      cy,
      radius,
    )
    grad.addColorStop(0, light)
    grad.addColorStop(1, dark)
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.restore()

    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.strokeStyle = p.group === GROUP.ABSENT ? 'rgba(255,255,255,0.45)' : 'rgba(255,255,255,0.9)'
    ctx.lineWidth = Math.max(1.5, tokenSize * 0.055)
    ctx.stroke()

    ctx.fillStyle = textColor
    ctx.font = `700 ${fontSize}px -apple-system, "Apple SD Gothic Neo", sans-serif`
    ctx.textAlign = 'center'
    ctx.fillText(p.name, cx, cy + 0.5)
  }

  ctx.textAlign = 'left'
  ctx.restore()

  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob failed'))), 'image/png')
  })
}

export async function saveBoardImage(pitchEl, players, gkId = null) {
  const blob = await buildBoardImageBlob(pitchEl, players, gkId)
  downloadBlob(blob, `T축구-작전판-${stamp()}.png`)
  return blob
}

// 미니 작전판 말 배치 계산 — 그림과 테스트가 같은 값을 쓰도록 순수 함수로 분리한다(#22).
// 말 반지름보다 두 말 사이 거리가 가까우면(특히 수비 라인·골키퍼) 서로 조금씩 밀어
// 최소 간격을 확보한다. 포메이션은 몇 px만 움직이고, 이름이 서로 가려지지 않는다.
export function layoutMiniPitchTokens(positions, entries, w, h, pairs = []) {
  const radius = Math.max(16, Math.min(28, w * 0.052))
  const minDist = radius * 2 + 2
  const pad = radius + 5
  const partnerOf = new Map()
  const baseOf = new Map()
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    if (!Array.isArray(pair) || pair.length !== 2) continue
    const [base, sub] = pair
    if (!base || !sub) continue
    partnerOf.set(base, sub)
    partnerOf.set(sub, base)
    baseOf.set(sub, base)
  }
  const items = []
  for (const [id, pos] of Object.entries(positions || {})) {
    if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) continue
    // 교체 페어는 한 자리 — 교체 선수(sub)는 따로 그리지 않고 기준선수 말 안에 넣는다
    if (baseOf.has(id)) continue
    const entry = entries.get(id)
    if (!entry) continue
    const partnerId = partnerOf.get(id)
    const partner = partnerId ? entries.get(partnerId) : null
    if (partnerId && !partner) continue
    items.push({
      id,
      name: entry.name,
      guest: Boolean(entry.guest),
      pairName: partner ? `${entry.name}/${partner.name}` : null,
      subName: partner ? partner.name : null,
      cx: (pos.x / 100) * w,
      cy: (posYToScreenY(pos.y) / 100) * h,
    })
  }
  for (let iter = 0; iter < 120; iter += 1) {
    let moved = false
    for (let i = 0; i < items.length; i += 1) {
      for (let j = i + 1; j < items.length; j += 1) {
        const a = items[i]
        const b = items[j]
        let dx = b.cx - a.cx
        let dy = b.cy - a.cy
        let dist = Math.hypot(dx, dy)
        if (dist >= minDist) continue
        if (dist < 0.001) {
          dx = 0
          dy = 1
          dist = 1
        }
        const push = (minDist - dist) / 2 + 0.5
        a.cx -= (dx / dist) * push
        a.cy -= (dy / dist) * push
        b.cx += (dx / dist) * push
        b.cy += (dy / dist) * push
        moved = true
      }
    }
    for (const t of items) {
      t.cx = Math.min(w - pad, Math.max(pad, t.cx))
      t.cy = Math.min(h - pad, Math.max(pad, t.cy))
    }
    if (!moved) break
  }
  return items.map((t) => ({
    ...t,
    r: radius,
    fontSize: Math.max(10, Math.round(radius * 0.5)),
    pairFontSize: Math.max(8, Math.round(radius * 0.42)),
    labelWidth: Math.round(radius * 1.72),
  }))
}

function drawMiniPitch(ctx, x, y, w, h, match, roster, quarter) {
  // 작전판과 같은 기준: 지금 참석인 선수만 그린다.
  // (참석→불참으로 옮긴 선수의 지난 쿼터 배치가 자료에 남아 있어도 그림에는 나오지 않게)
  const nameOf = new Map(roster.filter((r) => match.attendance[r.id] != null).map((r) => [r.id, r]))
  ctx.save()
  roundRect(ctx, x, y, w, h, 14)
  ctx.clip()
  ctx.fillStyle = '#1f7a3f'
  ctx.fillRect(x, y, w, h)
  const bands = 9
  for (let i = 0; i < bands; i += 1) {
    if (i % 2 === 1) {
      ctx.fillStyle = '#238446'
      ctx.fillRect(x + (w / bands) * i, y, w / bands + 1, h)
    }
  }
  drawZoneLabels(ctx, x, y, w, h)
  ctx.strokeStyle = 'rgba(255,255,255,0.8)'
  ctx.lineWidth = 2
  ctx.strokeRect(x + 8, y + 8, w - 16, h - 16)
  // 페널티 박스 (아래쪽 우리 골대)
  ctx.strokeRect(x + w * 0.22, y + h * 0.68, w * 0.56, h * 0.3)
  ctx.strokeRect(x + w * 0.37, y + h * 0.86, w * 0.26, h * 0.12)
  // 골 박스(골키퍼 자리) 표시 — 화면과 같은 은은한 보라 음영 + 작은 GK 라벨(#38)
  ctx.fillStyle = 'rgba(168, 85, 247, 0.24)'
  ctx.fillRect(x + w * 0.37, y + h * 0.86, w * 0.26, h * 0.12)
  ctx.fillStyle = 'rgba(240, 228, 255, 0.7)'
  ctx.font = `800 ${Math.max(9, Math.round(h * 0.034))}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('GK', x + w * 0.5, y + h * 0.921)
  const keeperId = activeGoalkeeperId(match, quarter)
  const pairs = match.quarters[quarter].pairs || []
  const tokens = layoutMiniPitchTokens(match.quarters[quarter].positions, nameOf, w, h, pairs)
  for (const token of tokens) {
    const { id, name, guest, cx: relX, cy: relY, r: radius, fontSize, labelWidth } = token
    const cx = x + relX
    const cy = y + relY

    // 교체 페어: 한 자리 안에 두 이름 (위/아래 반)
    if (token.pairName) {
      const baseColors = TOKEN_COLORS[guest ? 'guest' : GROUP.ATTENDING]
      drawPairDisc(ctx, cx, cy, radius, name, token.subName || '', baseColors, [
        '#7fe6d3',
        '#0f766e',
        '#03221e',
      ])
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'
      ctx.lineWidth = 2
      void id
      continue
    }

    const [light, dark, textColor] =
      id === keeperId ? TOKEN_COLORS.gk : TOKEN_COLORS[guest ? 'guest' : GROUP.ATTENDING]
    const grad = ctx.createRadialGradient(cx - radius * 0.35, cy - radius * 0.35, radius * 0.15, cx, cy, radius)
    grad.addColorStop(0, light)
    grad.addColorStop(1, dark)
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.font = `700 ${fontSize}px -apple-system, "Apple SD Gothic Neo", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const label = fitCanvasText(ctx, name, labelWidth)
    // 이름이 배경 잔디에 묻히지 않게 어두운 테두리를 한 번 두른다.
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'
    ctx.strokeText(label, cx, cy + 0.5)
    ctx.fillStyle = textColor
    ctx.fillText(label, cx, cy + 0.5)
    void id
  }
  ctx.restore()
}

// 4쿼터 미니 작전판 + 결과표 + 골/어시 공유 그림
export async function buildShareImageBlob(match, roster) {
  const W = 1080
  const gap = 24
  const cellW = (W - gap * 3) / 2
  const pitchH = Math.round(cellW * 0.79)
  const cellH = pitchH + 52
  // 골/어시 명단: 출석 순서대로, 불참이지만 기록이 남은 선수도 포함한다.
  // (그 선수의 골은 점수에 계속 들어가므로 명단에서 빠지면 합계와 맞지 않는다)
  const scorerIds = [
    ...attendanceOrder(match),
    ...[...new Set(match.quarters.flatMap((qq) => Object.keys(qq.stats)))].filter(
      (id) => id !== OWN_GOAL_ID && match.attendance[id] == null,
    ),
  ]
  const scorers = scorerIds
    .map((id) => ({ name: roster.find((r) => r.id === id)?.name || id, ...playerTotals(match, id) }))
    .filter((r) => r.g || r.a)
  const own = playerTotals(match, OWN_GOAL_ID).g
  const scorerRows = Math.ceil((scorers.length + (own ? 1 : 0)) / 2)
  const H = 170 + cellH * 2 + gap + 40 + 58 * 4 + (scorerRows ? 70 + scorerRows * 52 : 30) + 30
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = '#14201a'
  ctx.fillRect(0, 0, W, 150)
  const logo = await loadLogo()
  let textX = 32
  if (logo) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(32 + 45, 75, 45, 0, Math.PI * 2)
    ctx.clip()
    ctx.drawImage(logo, 32, 30, 90, 90)
    ctx.restore()
    textX = 142
  }
  const total = matchScore(match)
  const result = total.us > total.them ? '승' : total.us < total.them ? '패' : '무'
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = '800 46px -apple-system, "Apple SD Gothic Neo", sans-serif'
  ctx.fillText(`${match.date.replace(/-/g, '.')} 경기결과`, textX, 68)
  ctx.font = '600 24px -apple-system, "Apple SD Gothic Neo", sans-serif'
  const attendanceText = `출석 ${Object.keys(match.attendance).length}명`
  const attendanceWidth = ctx.measureText(attendanceText).width
  ctx.font = '700 30px -apple-system, "Apple SD Gothic Neo", sans-serif'
  const scoreSuffix = `   ${total.us} : ${total.them}  ${result}`
  const suffixWidth = ctx.measureText(scoreSuffix).width
  const nameText = fitCanvasText(
    ctx,
    `vs ${match.opponent || '상대팀'}`,
    Math.max(80, W - 32 - attendanceWidth - 24 - textX - suffixWidth),
  )
  ctx.fillText(nameText + scoreSuffix, textX, 118)
  ctx.textAlign = 'right'
  ctx.font = '600 24px -apple-system, "Apple SD Gothic Neo", sans-serif'
  ctx.fillText(attendanceText, W - 32, 118)

  match.quarters.forEach((_, i) => {
    const x = gap + (i % 2) * (cellW + gap)
    const y = 170 + Math.floor(i / 2) * (cellH + gap)
    const s = quarterScore(match, i)
    ctx.fillStyle = '#14201a'
    ctx.textAlign = 'left'
    ctx.font = '800 30px -apple-system, "Apple SD Gothic Neo", sans-serif'
    ctx.fillText(`${i + 1}쿼터`, x, y + 34)
    ctx.textAlign = 'right'
    ctx.fillText(`${s.us} : ${s.them}`, x + cellW, y + 34)
    drawMiniPitch(ctx, x, y + 48, cellW, pitchH, match, roster, i)
  })

  let y = 170 + cellH * 2 + gap + 10
  ctx.fillStyle = '#14201a'
  ctx.textAlign = 'left'
  ctx.font = '800 30px -apple-system, "Apple SD Gothic Neo", sans-serif'
  ctx.fillText('쿼터별 경기결과', gap, y + 30)
  y += 46
  const rows = [
    ['구분', '1Q', '2Q', '3Q', '4Q', '합계'],
    ['우리', ...match.quarters.map((_, i) => quarterScore(match, i).us), total.us],
    [match.opponent || '상대', ...match.quarters.map((_, i) => quarterScore(match, i).them), total.them],
    ['결과', ...match.quarters.map((_, i) => {
      const s = quarterScore(match, i)
      return s.us > s.them ? '승' : s.us < s.them ? '패' : '무'
    }), result],
  ]
  const colW = [(W - gap * 2) * 0.28, ...Array(5).fill(((W - gap * 2) * 0.72) / 5)]
  rows.forEach((row, ri) => {
    const ry = y + ri * 58
    ctx.fillStyle = ri === 0 ? '#1d7a3c' : ri % 2 ? '#f3f6f2' : '#ffffff'
    ctx.fillRect(gap, ry, W - gap * 2, 58)
    let cx = gap
    row.forEach((v, ci) => {
      ctx.fillStyle = ri === 0 ? '#ffffff' : '#14201a'
      ctx.font = `${ri === 0 || ci === 0 ? 700 : 800} ${ci === 0 ? 24 : 28}px -apple-system, "Apple SD Gothic Neo", sans-serif`
      ctx.textAlign = ci === 0 ? 'left' : 'center'
      ctx.textBaseline = 'middle'
      const label = ci === 0 && ri > 0 ? fitCanvasText(ctx, String(v), colW[0] - 40) : String(v)
      ctx.fillText(label, ci === 0 ? cx + 18 : cx + colW[ci] / 2, ry + 30)
      cx += colW[ci]
    })
  })
  ctx.strokeStyle = '#dfe6e0'
  ctx.strokeRect(gap, y, W - gap * 2, 58 * 4)
  y += 58 * 4 + 26
  if (scorerRows) {
    ctx.fillStyle = '#14201a'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.font = '800 30px -apple-system, "Apple SD Gothic Neo", sans-serif'
    ctx.fillText('골 · 어시 기록', gap, y + 30)
    y += 48
    const items = [...scorers.map((r) => `${r.name}  골 ${r.g} · 어시 ${r.a}`)]
    if (own) items.push(`자책/미기록  골 ${own}`)
    items.forEach((text, i) => {
      const x = gap + (i % 2) * ((W - gap * 2) / 2)
      const ry = y + Math.floor(i / 2) * 52
      ctx.fillStyle = '#f3f6f2'
      roundRect(ctx, x, ry, (W - gap * 2) / 2 - 10, 44, 9)
      ctx.fill()
      ctx.fillStyle = '#14201a'
      ctx.font = '700 23px -apple-system, "Apple SD Gothic Neo", sans-serif'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x + 16, ry + 23)
    })
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob failed'))), 'image/png')
  })
}
