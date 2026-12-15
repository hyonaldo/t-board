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
  return { positions: {}, opponentScore: 0, stats: {}, playOverride: {}, pairs: [] }
}

export function emptyMatch(date) {
  return {
    date,
    opponent: '',
    attendance: {},
    quarters: Array.from({ length: QUARTER_COUNT }, emptyQuarter),
  }
}

export function isMatchEmpty(match) {
  if (!match) return true
  if (String(match.opponent || '').trim()) return false
  if (Object.keys(match.attendance || {}).length > 0) return false
  for (const q of match.quarters || []) {
    if (!q) continue
    if (Object.keys(q.positions || {}).length > 0) return false
    if (Object.keys(q.stats || {}).length > 0) return false
    if (Object.keys(q.playOverride || {}).length > 0) return false
    if (Number(q.opponentScore) > 0) return false
    if (Array.isArray(q.pairs) && q.pairs.length > 0) return false
    if (q.keeper) return false
  }
  return true
}

const clampInt = (n, min, max) => Math.max(min, Math.min(max, Math.round(Number(n) || 0)))

// 교체 페어(한 자리에 2명) 정리 규칙:
//  - pairs = [[기준선수, 교체선수], ...] — 기준선수는 먼저 그 자리에 있던 말
//  - 두 선수 모두 그 쿼터에 배치(positions)가 있어야 하고, 한 선수는 한 페어에만 들어간다
//  - 페어는 '한 자리'이므로 두 선수의 좌표를 기준선수 좌표로 맞춘다
//  - 형식이 깨진 값(길이≠2, 같은 선수, 배치 없는 선수, 중복)은 조용히 버린다
//   (서버에 예전/다른 기기 데이터가 섞여도 화면이 깨지지 않게)
export function normalizePairs(rawPairs, positions) {
  const out = []
  if (!Array.isArray(rawPairs)) return out
  const used = new Set()
  for (const pair of rawPairs) {
    if (!Array.isArray(pair) || pair.length !== 2) continue
    const base = typeof pair[0] === 'string' ? pair[0] : null
    const sub = typeof pair[1] === 'string' ? pair[1] : null
    if (!base || !sub || base === sub) continue
    if (used.has(base) || used.has(sub)) continue
    if (!positions[base] || !positions[sub]) continue
    used.add(base)
    used.add(sub)
    out.push([base, sub])
  }
  return out
}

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
  const pairs = normalizePairs(src.pairs, positions)
  // 한 자리에 두 명: 교체 선수 좌표를 기준선수 자리로 붙인다
  for (const [base, sub] of pairs) positions[sub] = { ...positions[base] }
  // 골키퍼 지정(#38): 골 박스 안에 마지막으로 놓은 선수를 기억한다.
  // 자리를 벗어났거나(박스 밖·벤치·불참) 교체 페어로 묶인 선수는 골키퍼가 아니다.
  const pairedIds = new Set(pairs.flat())
  const keeper =
    typeof src.keeper === 'string' &&
    positions[src.keeper] &&
    !pairedIds.has(src.keeper) &&
    isGoalkeeperPos(positions[src.keeper])
      ? src.keeper
      : null
  return {
    positions,
    opponentScore: clampInt(src.opponentScore, 0, 99),
    stats,
    playOverride,
    pairs,
    ...(keeper ? { keeper } : {}),
  }
}

// ---- 교체 페어 조회 도우미 ----------------------------------------------
// partnerOf: 선수 id → 짝 선수 id (양방향)
// baseOf   : 교체 선수 id → 기준 선수 id
export function pairInfo(match, quarter) {
  const q = match?.quarters?.[quarter]
  const pairs = Array.isArray(q?.pairs) ? q.pairs : []
  const partnerOf = new Map()
  const baseOf = new Map()
  for (const [base, sub] of pairs) {
    partnerOf.set(base, sub)
    partnerOf.set(sub, base)
    baseOf.set(sub, base)
  }
  return { pairs, partnerOf, baseOf }
}

export function pairPartner(match, quarter, id) {
  return pairInfo(match, quarter).partnerOf.get(id) || null
}

export function isPaired(match, quarter, id) {
  return pairInfo(match, quarter).partnerOf.has(id)
}

// 필드 자리 수: 교체 페어 2명이 붙어 있어도 1자리로 센다.
// 예) 단독 10자리 + 페어 1자리 = 11자리 (선수는 12명) → '필드 11 / 11'
export function fieldSlotCount(match, quarter) {
  const q = match?.quarters?.[quarter]
  if (!q) return 0
  const placed = Object.keys(q.positions || {}).length
  const pairs = (Array.isArray(q.pairs) ? q.pairs : []).filter(
    ([base, sub]) => q.positions?.[base] && q.positions?.[sub],
  ).length
  return Math.max(0, placed - pairs)
}

// 교체 페어 붙이기: base 자리에 sub 를 포개어 묶는다. 불참 선수는 참석으로 바뀐다.
// 이미 페어에 속한 선수·배치 없는 기준선수·같은 선수는 null(변경 없음).
export function formPair(match, quarter, baseId, subId) {
  if (!baseId || !subId || baseId === subId) return null
  const next = normalizeMatch(match, match.date)
  const q = next.quarters[quarter]
  if (!q.positions[baseId]) return null
  if (q.pairs.some(([a, b]) => a === baseId || b === baseId || a === subId || b === subId)) return null
  if (next.attendance[subId] == null) {
    const maxSeq = Math.max(0, ...Object.values(next.attendance))
    next.attendance[subId] = maxSeq + 1
  }
  q.positions[subId] = { ...q.positions[baseId] }
  q.pairs = [...q.pairs, [baseId, subId]]
  return normalizeMatch(next, next.date)
}

// 교체 페어 떼기: benchId 선수를 그 자리에서 빼 벤치(참석)로 돌려보낸다.
// 남은 선수는 그 자리에 그대로 있고, 자동 출전은 다시 1Q 가 된다(페어의 0.5 사라짐).
export function breakPair(match, quarter, benchId) {
  const next = normalizeMatch(match, match.date)
  const q = next.quarters[quarter]
  const pair = q.pairs.find(([a, b]) => a === benchId || b === benchId)
  if (!pair) return null
  q.pairs = q.pairs.filter((p) => p !== pair)
  delete q.positions[benchId]
  return normalizeMatch(next, next.date)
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
  const { partnerOf, baseOf } = pairInfo(match, quarter)
  return roster
    .filter((r) => !r.hidden)
    .map((r) => {
      const attending = match.attendance[r.id] != null
      const pos = attending ? q.positions[r.id] || null : null
      // 교체 페어: pairWith=짝 id, pairRole='base'(먼저 놓인 말) | 'sub'(포개 붙인 말)
      const pairWith = pos ? partnerOf.get(r.id) || null : null
      return {
        id: r.id,
        name: r.name,
        guest: r.guest,
        group: attending ? GROUP.ATTENDING : GROUP.ABSENT,
        pos: pos ? { x: pos.x, y: pos.y } : null,
        pairWith,
        pairRole: pairWith ? (baseOf.has(r.id) ? 'sub' : 'base') : null,
      }
    })
}

// players 변경(드래그/명단 편집/가져오기)을 명단+경기에 반영한다.
// - 참석으로 새로 들어온 선수는 다음 출석 순서를 받는다.
// - 불참이 되면 출석 순서와 현재 쿼터 배치가 지워진다(다른 쿼터 기록은 유지).
// - players에 없는 선수는 숨김으로 본다(명단에서 지워도 과거 통계 이름 유지).
// keeper: 골 박스에 방금 놓은 선수 id(#38). 넘기면 그 선수를 이번 쿼터 골키퍼로 지정하고,
// 넘기지 않으면 기존 지정을 그대로 둔다(자리를 벗어난 지정은 normalizeMatch 가 지운다).
export function applyPlayersToRecord(roster, match, players, quarter, { keeper } = {}) {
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
  if (keeper) q.keeper = keeper
  // 배치를 잃은 선수의 교체 페어는 여기서 정리된다(짝만 남아 1Q 로 돌아간다).
  return { roster: [...byId.values()], match: normalizeMatch(nextMatch, nextMatch.date) }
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

// 참석자 순서(도착 순서) 이동: 명단에서 끈 선수를 대상 선수 앞/뒤로 옮기고
// 출석 순서를 1..N 으로 다시 매긴다. 서버에 이 순서가 저장되어 새로고침·다른 기기에서도 유지된다.
export function reorderAttendance(match, draggedId, targetId, placeAfter = false) {
  const order = attendanceOrder(match)
  if (!order.includes(draggedId) || !order.includes(targetId) || draggedId === targetId) return null
  const next = order.filter((id) => id !== draggedId)
  let index = next.indexOf(targetId)
  if (index < 0) return null
  if (placeAfter) index += 1
  next.splice(index, 0, draggedId)
  const renumbered = normalizeMatch(match, match.date)
  renumbered.attendance = {}
  next.forEach((id, i) => {
    renumbered.attendance[id] = i + 1
  })
  return renumbered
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

// 다른 기기(원격)에서 바뀐 내용을 사람이 읽을 수 있게 한 줄로 요약한다(#17).
// 가장 눈에 띄는 상대 점수 변화를 먼저, 그다음 골/어시, 상대팀 이름, 배치 순서로 모은다.
export function describeRemoteChange(prev, next) {
  if (!prev || !next) return ''
  const parts = []
  const a = normalizeMatch(prev, prev.date || next.date)
  const b = normalizeMatch(next, next.date || prev.date)
  for (let q = 0; q < QUARTER_COUNT; q += 1) {
    const qa = a.quarters[q]
    const qb = b.quarters[q]
    if (qa.opponentScore !== qb.opponentScore) {
      parts.push(`${q + 1}Q 상대 점수 ${qa.opponentScore}→${qb.opponentScore}`)
    }
  }
  for (let q = 0; q < QUARTER_COUNT; q += 1) {
    const qa = a.quarters[q]
    const qb = b.quarters[q]
    let g = 0
    let as = 0
    for (const id of new Set([...Object.keys(qa.stats), ...Object.keys(qb.stats)])) {
      g += (qb.stats[id]?.g || 0) - (qa.stats[id]?.g || 0)
      as += (qb.stats[id]?.a || 0) - (qa.stats[id]?.a || 0)
    }
    if (g) parts.push(`${q + 1}Q 골 ${g > 0 ? '+' : ''}${g}`)
    if (as) parts.push(`${q + 1}Q 어시 ${as > 0 ? '+' : ''}${as}`)
  }
  if (a.opponent !== b.opponent) {
    parts.push(`상대팀 ${a.opponent || '없음'}→${b.opponent || '없음'}`)
  }
  for (let q = 0; q < QUARTER_COUNT; q += 1) {
    const qa = a.quarters[q].positions
    const qb = b.quarters[q].positions
    let moved = 0
    for (const id of new Set([...Object.keys(qa), ...Object.keys(qb)])) {
      const pa = qa[id]
      const pb = qb[id]
      if (!pa || !pb) moved += 1
      else if (Math.abs(pa.x - pb.x) > 0.5 || Math.abs(pa.y - pb.y) > 0.5) moved += 1
    }
    if (moved) parts.push(`${q + 1}Q 배치 ${moved}명`)
  }
  return parts.slice(0, 3).join(' · ')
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

// 골키퍼 자리: 작전판에 그려진 골 에어리어(골 박스) 표시 영역과 일치시킨다(#31).
// Pitch.jsx SVG(680x540) 골 에어리어: x 253.25~426.75(37.24~62.76%), y 458.9~511(화면 85.0~94.6% → pos.y 92.5~97.3).
// 가장자리에 놓은 말도 GK(출전 0)로 인식되도록 경계값을 그대로 맞춘다.
export const GK_ZONE = { minY: 92.5, minX: 37.2, maxX: 62.8 }

export function isGoalkeeperPos(pos) {
  return Boolean(
    pos &&
      Number.isFinite(pos.x) &&
      Number.isFinite(pos.y) &&
      pos.y >= GK_ZONE.minY &&
      pos.x >= GK_ZONE.minX &&
      pos.x <= GK_ZONE.maxX,
  )
}

// 자동 출전 0은 한 쿼터에 한 명(골키퍼)에게만 적용한다.
// 1) 골 박스에 마지막으로 놓은 선수(q.keeper, #38)를 먼저 본다.
// 2) 지정이 없으면(예전 데이터·다른 기기 저장분) 예전 규칙대로 골키퍼 자리 안에서
//    골대 중앙(50, 100)에 가장 가까운 한 명을 고른다. 거리가 같으면 출석 순서가 앞선 선수.
export function goalkeeperId(match, quarter) {
  const q = match?.quarters?.[quarter]
  if (!q) return null
  const { partnerOf } = pairInfo(match, quarter)
  const designated = q.keeper
  if (
    typeof designated === 'string' &&
    isGoalkeeperPos(q.positions?.[designated]) &&
    !partnerOf.has(designated)
  ) {
    return designated
  }
  let best = null
  let bestScore = Infinity
  for (const [id, pos] of Object.entries(q.positions || {})) {
    if (!isGoalkeeperPos(pos)) continue
    // 교체 페어는 그 쿼터를 나눠 뛰므로(0.5Q) 골키퍼로 보지 않는다
    if (partnerOf.has(id)) continue
    const dist = Math.hypot(pos.x - 50, (pos.y - 100) * 0.6)
    const tie = (Number(match.attendance?.[id]) || 999) * 0.001
    const score = dist + tie
    if (score < bestScore) {
      bestScore = score
      best = id
    }
  }
  return best
}

// 화면에서 보라색(GK)으로 표시할 골키퍼 — 골키퍼 위치 기준으로 유지(수동 출전 변경과 무관).
export function activeGoalkeeperId(match, quarter) {
  return goalkeeperId(match, quarter)
}

export function isGoalkeeper(match, quarter, id) {
  return goalkeeperId(match, quarter) === id
}

// 쿼터 출전 값: 수동 지정(playOverride)이 있으면 그 값,
// 없으면 배치=1, 골키퍼 자리(한 명)=0, 미배치=0.
// 교체 0.5는 쿼터 중간 교체로 나간 선수와 들어온 선수 둘 다 기록 표에서 지정한다.
export function playValue(match, quarter, id) {
  const q = match.quarters[quarter]
  if (q.playOverride[id] != null) return q.playOverride[id]
  const pos = q.positions[id]
  if (!pos) return 0
  // 교체 페어의 두 선수는 그 쿼터를 나눠 뛰는 것으로 보고 자동 0.5Q
  // (기록 표에서 직접 지정한 값이 있으면 위 playOverride 가 먼저다)
  if (isPaired(match, quarter, id)) return 0.5
  return isGoalkeeper(match, quarter, id) ? 0 : 1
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

// 오늘 경기에 기록이 남아 있는 선수 id 집합: 출전 > 0 또는 골/어시 > 0.
// 참석→불참으로 옮겨도 다른 쿼터의 배치·통계는 남겨 두므로(applyPlayersToRecord),
// 그런 선수는 불참 말에 조용한 '!' 경고를 달아 실수를 알아채게 한다.
// (경고만 하고 기록을 지우지는 않는다 — 지우면 골/점수가 조용히 사라진다.)
export function recordedIds(match) {
  const ids = new Set()
  for (const q of match.quarters) {
    for (const id of Object.keys(q.positions)) ids.add(id)
    for (const id of Object.keys(q.playOverride)) ids.add(id)
    for (const id of Object.keys(q.stats)) ids.add(id)
  }
  ids.delete(OWN_GOAL_ID)
  const out = new Set()
  for (const id of ids) {
    const { g, a } = playerTotals(match, id)
    if (g > 0 || a > 0 || playTotal(match, id) > 0) out.add(id)
  }
  return out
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

// 시즌 통계 집계: 경기 목록 → 선수별 출석/출전/골/어시 + 도착 순서
// 도착 순서는 경기마다 attendance[id] 에 이미 저장된 번호(1부터)를 그대로 모아 쓴다.
//   avgOrder     : 출석한 경기의 도착순서 평균(소수 1자리, 기록 없으면 null)
//   firstArrivals: 1등 도착(=도착순서 1) 횟수 — 연말 '얼리버드상' 근거
// 저장 구조는 바꾸지 않는다(이미 있는 번호를 집계만 한다).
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
        orderSum: 0,
        orderCount: 0,
        firstArrivals: 0,
      })
    }
    return rows.get(id)
  }
  for (const match of matches) {
    const m = normalizeMatch(match, match?.date)
    for (const [id, seq] of Object.entries(m.attendance)) {
      const row = ensure(id)
      row.attended += 1
      const n = Number(seq)
      if (Number.isFinite(n) && n > 0) {
        row.orderSum += n
        row.orderCount += 1
        if (n === 1) row.firstArrivals += 1
      }
    }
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
  return [...rows.values()]
    .map((r) => ({
      ...r,
      avgOrder: r.orderCount ? r.orderSum / r.orderCount : null,
    }))
    .sort(
      (x, y) => y.g - x.g || y.a - x.a || y.play - x.play || x.name.localeCompare(y.name, 'ko'),
    )
}

// 도착순서 표기: 평균은 소수 1자리, 기록이 없으면 '-'
export function formatAvgOrder(avgOrder) {
  return avgOrder == null || !Number.isFinite(Number(avgOrder))
    ? '-'
    : Number(avgOrder).toFixed(1)
}

// 그 경기의 1등 도착 선수 이름 목록(도착순서 1인 선수).
export function firstArrivalNames(match, roster) {
  const m = normalizeMatch(match, match?.date)
  const nameOf = new Map(roster.map((r) => [r.id, r.name]))
  return Object.entries(m.attendance)
    .filter(([, seq]) => Number(seq) === 1)
    .map(([id]) => nameOf.get(id) || '(삭제된 선수)')
}

const csvCell = (v) => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

// 연말에 시트로 열어보는 CSV (한글 깨짐 방지 BOM 포함)
// 도착순서 열 덕분에 골/어시뿐 아니라 도착 순서로도 시상을 뽑을 수 있다.
export function seasonCsv(year, matches, roster) {
  const lines = []
  lines.push([`${year} 시즌 기록`].map(csvCell).join(','))
  lines.push(['이름', '용병', '출석', '출전(Q)', '골', '어시', '평균 도착순서', '1등 도착'].join(','))
  for (const r of seasonStats(matches, roster)) {
    lines.push(
      [r.name, r.guest ? '용병' : '', r.attended, r.play, r.g, r.a, formatAvgOrder(r.avgOrder), r.firstArrivals]
        .map(csvCell)
        .join(','),
    )
  }
  lines.push('')
  lines.push(['날짜', '상대팀', '우리', '상대', '결과', '출석', '1등 도착'].join(','))
  const sorted = [...matches].sort((a, b) => String(a.date).localeCompare(String(b.date)))
  for (const raw of sorted) {
    const m = normalizeMatch(raw, raw?.date)
    const s = matchScore(m)
    const result = s.us > s.them ? '승' : s.us < s.them ? '패' : '무'
    lines.push(
      [
        m.date,
        m.opponent,
        s.us,
        s.them,
        result,
        Object.keys(m.attendance).length,
        firstArrivalNames(m, roster).join(' / '),
      ]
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
