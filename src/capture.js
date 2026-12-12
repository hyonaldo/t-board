import { GROUP, isGuestPlayer, posYToScreenY } from './board'

const TOKEN_COLORS = {
  [GROUP.ATTENDING]: ['#5b9bf8', '#1d4ed8', '#ffffff'],
  guest: ['#fcd34d', '#d97706', '#1f1300'],
  [GROUP.ABSENT]: ['#94a3b8', '#475569', '#f1f5f9'],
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

function dateLabel() {
  const now = new Date()
  const week = ['일', '월', '화', '수', '목', '금', '토'][now.getDay()]
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}. ${pad(now.getMonth() + 1)}. ${pad(now.getDate())}. (${week}) ${pad(now.getHours())}:${pad(now.getMinutes())} 기준`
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

// 현재 작전판을 PNG 이미지로 만들어 내려받는다.
export async function saveBoardImage(pitchEl, players) {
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
  ctx.fillText(dateLabel(), textX, headerH / 2 + titleSize * 0.62)

  const onPitch = players.filter((p) => p.pos)
  ctx.textAlign = 'right'
  ctx.fillStyle = onPitch.length === 11 ? '#86efac' : onPitch.length > 11 ? '#fdba74' : '#cbd5e1'
  ctx.font = `800 ${Math.round(titleSize * 0.85)}px -apple-system, "Apple SD Gothic Neo", sans-serif`
  ctx.fillText(`필드 ${onPitch.length}명`, W - 18, headerH / 2)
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
    const cx = (p.pos.x / 100) * W
    const cy = top + (posYToScreenY(p.pos.y) / 100) * H
    const [light, dark, textColor] =
      TOKEN_COLORS[isGuestPlayer(p) && p.group !== GROUP.ABSENT ? 'guest' : p.group] ||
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

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob failed'))), 'image/png')
  })

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `T축구-작전판-${stamp()}.png`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 4000)
  return blob
}
