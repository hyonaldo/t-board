// 경기 기록 데이터 모델 (날짜별 경기, 쿼터, 골/어시, 시즌 통계)
//
// match = {
//   date: 'YYYY-MM-DD', opponent: '',
//   attendance: { [playerId]: 출석순서(1부터) },
//   quarters: [ { positions:{id:{x,y}}, opponentScore, stats:{id:{g,a}}, playOverride:{id:0|0.5|1} } x4 ],
// }
// 우리 점수는 저장하지 않는다. 골 합계(자책/미기록 OWN_GOAL_ID 포함)로 항상 계산해
// 개인 골 기록과 팀 점수가 어긋나는 버그를 구조적으로 없앤다.
// pos 좌표 규칙은 기존과 동일: x/y 0~100, y는 풀코트 기준(상대 골대 0 → 우리 골대 100).

import { GROUP, isGuestPlayer, normalizePlayers, normalizeToHalfCourt } from './board.js'

export const OWN_GOAL_ID = '__own__'
export const QUARTER_COUNT = 4

export function todayKey(now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function isValidDateKey(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) return false
  const [y, m, d] = s.split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

export function emptyQuarter() {
  return { positions: {}, opponentScore: 0, stats: {}, playOverride: {} }
}

export function emptyMatch(date) {
  return {
    date,
    opponent: '',
    attendance: {},
    quarters: Array.from({ length: QUARTER_COUNT }, emptyQuarter),
  }
}

const clampInt = (n, min, max) => Math.max(min, Math.min(max, Math.round(Number(n) || 0)))

function normalizeQuarter(q) {
  const src = q && typeof q === 'object' ? q : {}
  const positions = {}
  for (const [id, pos] of Object.entries(src.positions || {})) {
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
      positions[id] = {
        x: Math.max(0, Math.min(100, pos.x)),
        y: Math.max(0, Math.min(100, pos.y)),
      }
    }
  }
  const stats = {}
  for (const [id, s] of Object.entries(src.stats || {})) {
    if (!s || typeof s !== 'object') continue
    const g = clampInt(s.g, 0, 99)
    const a = clampInt(s.a, 0, 99)
    if (g || a) stats[id] = { g, a }
  }
  const playOverride = {}
  for (const [id, v] of Object.entries(src.playOverride || {})) {
    if (v === 0 || v === 0.5 || v === 1) playOverride[id] = v
  }
  return {
    positions,
    opponentScore: clampInt(src.opponentScore, 0, 99),
    stats,
    playOverride,
  }
}

export function normalizeMatch(raw, date) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const attendance = {}
  for (const [id, seq] of Object.entries(src.attendance || {})) {
    const n = Number(seq)
    if (Number.isFinite(n) && n > 0) attendance[id] = n
  }
  const quarters = Array.from({ length: QUARTER_COUNT }, (_, i) =>
    normalizeQuarter(Array.isArray(src.quarters) ? src.quarters[i] : null),
  )
  return {
    date: isValidDateKey(src.date) ? src.date : date,
    opponent: String(src.opponent || '').slice(0, 30),
    attendance,
    quarters,
  }
}

export function normalizeRoster(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  const out = []
  for (const r of raw) {
    if (!r || typeof r !== 'object' || !r.id || seen.has(r.id)) continue
    seen.add(r.id)
    out.push({
      id: String(r.id),
      name: String(r.name || '이름없음').slice(0, 12),
      guest: Boolean(r.guest),
      hidden: Boolean(r.hidden),
    })
  }
  return out
}

// 기존 /state players → 명단 + 오늘 경기(참석 순서, 1Q 배치)로 마이그레이션
export function migrateLegacy(players, date) {
  const normalized = normalizeToHalfCourt(normalizePlayers(players)).players
  const roster = normalized.map((p) => ({
    id: p.id,
    name: p.name,
    guest: isGuestPlayer(p),
    hidden: false,
  }))
  const match = emptyMatch(date)
  let seq = 0
  for (const p of normalized) {
    if (p.group === GROUP.ATTENDING) {
      seq += 1
      match.attendance[p.id] = seq
      if (p.pos) match.quarters[0].positions[p.id] = { x: p.pos.x, y: p.pos.y }
    }
  }
  return { roster, match }
}

// 명단+경기 → 기존 UI가 쓰는 players 배열 (현재 쿼터 기준)
export function playersFromMatch(roster, match, quarter) {
  const q = match.quarters[quarter] || emptyQuarter()
  return roster
    .filter((r) => !r.hidden)
    .map((r) => {
      const attending = match.attendance[r.id] != null
      const pos = attending ? q.positions[r.id] || null : null
      return {
        id: r.id,
        name: r.name,
        guest: r.guest,
        group: attending ? GROUP.ATTENDING : GROUP.ABSENT,
        pos: pos ? { x: pos.x, y: pos.y } : null,
      }
    })
}

// players 변경(드래그/명단 편집/가져오기)을 명단+경기에 반영한다.
// - 참석으로 새로 들어온 선수는 다음 출석 순서를 받는다.
// - 불참이 되면 출석 순서와 현재 쿼터 배치가 지워진다(다른 쿼터 기록은 유지).
// - players에 없는 선수는 숨김으로 본다(명단에서 지워도 과거 통계 이름 유지).
export function applyPlayersToRecord(roster, match, players, quarter) {
  const byId = new Map(roster.map((r) => [r.id, { ...r }]))
  const nextMatch = normalizeMatch(match, match.date)
  const q = nextMatch.quarters[quarter]
  let maxSeq = Math.max(0, ...Object.values(nextMatch.attendance))

  for (const p of players) {
    const prev = byId.get(p.id)
    byId.set(p.id, {
      id: p.id,
      name: p.name,
      guest: isGuestPlayer(p),
      hidden: false,
    })
    if (p.group === GROUP.ATTENDING) {
      if (nextMatch.attendance[p.id] == null) {
        maxSeq += 1
        nextMatch.attendance[p.id] = maxSeq
      }
      if (p.pos) q.positions[p.id] = { x: p.pos.x, y: p.pos.y }
      else delete q.positions[p.id]
    } else {
      delete nextMatch.attendance[p.id]
      delete q.positions[p.id]
    }
    void prev
  }
  // players에서 사라진 선수 = 숨김(은퇴). 출석/배치에서도 뺀다.
  const visibleIds = new Set(players.map((p) => p.id))
  for (const r of byId.values()) {
    if (!visibleIds.has(r.id) && !r.hidden) {
      r.hidden = true
      delete nextMatch.attendance[r.id]
      delete q.positions[r.id]
    }
  }
  return { roster: [...byId.values()], match: nextMatch }
}

export function attendanceOrder(match) {
  return Object.entries(match.attendance)
    .sort((a, b) => a[1] - b[1])
    .map(([id]) => id)
}

export function orderMap(match) {
  const map = {}
  attendanceOrder(match).forEach((id, i) => {
    map[id] = i + 1
  })
  return map
}

// 쿼터 우리 점수 = 골 합계 (자책/미기록 포함)
export function quarterScore(match, quarter) {
  const q = match.quarters[quarter]
  const us = Object.values(q.stats).reduce((sum, s) => sum + (s.g || 0), 0)
  return { us, them: q.opponentScore || 0 }
}

export function matchScore(match) {
  return match.quarters.reduce(
    (acc, _, i) => {
      const s = quarterScore(match, i)
      return { us: acc.us + s.us, them: acc.them + s.them }
    },
    { us: 0, them: 0 },
  )
}

export function playerTotals(match, id) {
  let g = 0
  let a = 0
  for (const q of match.quarters) {
    g += q.stats[id]?.g || 0
    a += q.stats[id]?.a || 0
  }
  return { g, a }
}

// GK 박스: 골 에어리어 안쪽 (화면 아래쪽, 풀코트 y 92 이상 + 중앙 폭)
export function isGoalkeeperPos(pos) {
  return Boolean(pos && pos.y >= 92 && pos.x >= 32 && pos.x <= 68)
}

// 쿼터 출전 값: 수동 지정(playOverride)이 있으면 그 값,
// 없으면 배치=1, GK 박스=0, 미배치=0.
// 교체 0.5는 쿼터 중간 교체로 나간 선수와 들어온 선수 둘 다 기록 표에서 지정한다.
export function playValue(match, quarter, id) {
  const q = match.quarters[quarter]
  if (q.playOverride[id] != null) return q.playOverride[id]
  const pos = q.positions[id]
  if (!pos) return 0
  return isGoalkeeperPos(pos) ? 0 : 1
}

export function playTotal(match, id) {
  return match.quarters.reduce((sum, _, i) => sum + playValue(match, i, id), 0)
}

// 선수 말 배지: 1~4쿼터 출전 총합 (예: 1Q 풀타임 + 3Q 교체 0.5 = 1.5).
// 어느 쿼터 작전판을 봐도 같은 숫자가 붙는다. 0이면 배지를 숨긴다.
export function badgeMap(match) {
  const ids = new Set(Object.keys(match.attendance))
  for (const q of match.quarters) {
    for (const id of Object.keys(q.positions)) ids.add(id)
    for (const id of Object.keys(q.playOverride)) ids.add(id)
  }
  const map = {}
  for (const id of ids) {
    const total = playTotal(match, id)
    if (total > 0) map[id] = Number.isInteger(total) ? String(total) : total.toFixed(1)
  }
  return map
}

// 깊은 병합 패치 만들기: prev→next에서 바뀐 부분만, 삭제는 null
export function diffPatch(prev, next) {
  if (JSON.stringify(prev) === JSON.stringify(next)) return undefined
  if (
    !prev || !next || typeof prev !== 'object' || typeof next !== 'object' ||
    Array.isArray(prev) || Array.isArray(next)
  ) {
    return next
  }
  const patch = {}
  for (const key of Object.keys(next)) {
    const d = diffPatch(prev[key], next[key])
    if (d !== undefined) patch[key] = d
  }
  for (const key of Object.keys(prev)) {
    if (!(key in next)) patch[key] = null
  }
  return Object.keys(patch).length ? patch : undefined
}

// 시즌 통계 집계: 경기 목록 → 선수별 출석/출전/골/어시
export function seasonStats(matches, roster) {
  const nameOf = new Map(roster.map((r) => [r.id, r]))
  const rows = new Map()
  const ensure = (id) => {
    if (!rows.has(id)) {
      rows.set(id, {
        id,
        name: nameOf.get(id)?.name || '(삭제된 선수)',
        guest: Boolean(nameOf.get(id)?.guest),
        hidden: Boolean(nameOf.get(id)?.hidden),
        attended: 0,
        play: 0,
        g: 0,
        a: 0,
      })
    }
    return rows.get(id)
  }
  for (const match of matches) {
    const m = normalizeMatch(match, match?.date)
    for (const id of Object.keys(m.attendance)) ensure(id).attended += 1
    const ids = new Set([
      ...Object.keys(m.attendance),
      ...m.quarters.flatMap((q) => Object.keys(q.stats)),
    ])
    for (const id of ids) {
      if (id === OWN_GOAL_ID) continue
      const row = ensure(id)
      row.play += playTotal(m, id)
      const t = playerTotals(m, id)
      row.g += t.g
      row.a += t.a
    }
  }
  return [...rows.values()].sort(
    (x, y) => y.g - x.g || y.a - x.a || y.play - x.play || x.name.localeCompare(y.name, 'ko'),
  )
}

const csvCell = (v) => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// 연말에 시트로 열어보는 CSV (한글 깨짐 방지 BOM 포함)
export function seasonCsv(year, matches, roster) {
  const lines = []
  lines.push([`${year} 시즌 기록`].map(csvCell).join(','))
  lines.push(['이름', '용병', '출석', '출전(Q)', '골', '어시'].join(','))
  for (const r of seasonStats(matches, roster)) {
    lines.push([r.name, r.guest ? '용병' : '', r.attended, r.play, r.g, r.a].map(csvCell).join(','))
  }
  lines.push('')
  lines.push(['날짜', '상대팀', '우리', '상대', '결과', '출석'].join(','))
  const sorted = [...matches].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  for (const raw of sorted) {
    const m = normalizeMatch(raw, raw?.date)
    const s = matchScore(m)
    const result = s.us > s.them ? '승' : s.us < s.them ? '패' : '무'
    lines.push(
      [m.date, m.opponent, s.us, s.them, result, Object.keys(m.attendance).length]
        .map(csvCell)
        .join(','),
    )
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

// 밴드/복사용 결과 글
export function reportText(match, roster) {
  const m = normalizeMatch(match, match.date)
  const nameOf = new Map(roster.map((r) => [r.id, r.name]))
  const total = matchScore(m)
  const result = total.us > total.them ? '승' : total.us < total.them ? '패' : '무'
  const lines = [
    `${m.date.replace(/-/g, '.')} 경기결과`,
    '',
    `vs ${m.opponent || '상대팀'}  ${total.us} : ${total.them} (${result})`,
    m.quarters.map((_, i) => {
      const s = quarterScore(m, i)
      return `${i + 1}Q ${s.us}:${s.them}`
    }).join(' | '),
  ]
  const scorers = attendanceOrder(m)
    .map((id) => ({ name: nameOf.get(id) || id, ...playerTotals(m, id) }))
    .filter((r) => r.g || r.a)
  const own = playerTotals(m, OWN_GOAL_ID).g
  if (scorers.length || own) {
    lines.push('', '[골 · 어시]')
    for (const r of scorers) lines.push(`${r.name} 골 ${r.g} · 어시 ${r.a}`)
    if (own) lines.push(`자책/미기록 골 ${own}`)
  }
  const att = attendanceOrder(m).map((id, i) => `${i + 1}. ${nameOf.get(id) || id}`)
  if (att.length) lines.push('', `[출석 ${att.length}명]`, att.join(', '))
  return lines.join('\n')
}
