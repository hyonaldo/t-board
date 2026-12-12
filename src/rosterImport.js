// 네이버 밴드 '참/불' 투표 캡처(또는 붙여넣은 글)를 작전판 명단에 반영하는 순수 로직.
//
// 브라우저(DOM)에 의존하지 않으므로 node 테스트(tests/parse.test.mjs)에서 그대로 검증한다.
//
// 처리 순서
//   1) parseVoteText(text)  : '참'/'참석' 섹션과 '불'/'불참' 섹션을 나누고 이름만 뽑는다.
//                             '미참여 인원' 섹션부터는 읽지 않는다.
//   2) buildImportPlan(players, parsed) : 기존 말과 이름을 맞추고(성 제외·정확 일치 우선),
//                             참석/불참 상태를 계산한다. 명단에 없는 이름은 새 회원 말로 추가한다.
//
// 되돌리기(Undo)는 호출하는 쪽(App)이 기존 commitPlayers 로 처리한다.

import { GROUP } from './board.js'

const STOP_WORDS = new Set([
  '참', '참석', '불', '불참', '투표', '참여', '인원', '미참여', '미참',
  '명', '경기', '공지', '댓글', '읽음', '유니폼', '일자', '구장', '상대',
  '남자', '여자', '축구', '밴드', '투표중',
])

const MAX_NEW_MEMBERS = 30

// 괄호 안 부가 표기 제거: 고준석(98) → 고준석, 白仲基 (Mr. Zero) → 白仲基
export function stripBrackets(line) {
  return String(line || '')
    .replace(/[（(][^)）]*[)）]/g, ' ')
    .replace(/[[【][^\]】]*[\]】]/g, ' ')
}

// 한 줄에서 이름 후보만 남긴다. (숫자·기호·이모지를 버리고 한글 덩어리 중 가장 긴 것)
export function sanitizeName(data) {
  const cleaned = String(data || '')
    .replace(/[^\uAC00-\uD7A3\s]/g, ' ')
    .trim()
  if (!cleaned) return ''
  const runs = cleaned.split(/\s+/).filter(Boolean)
  if (runs.length === 1) return runs[0]
  // "렛 정민규" 처럼 앞에 잡음이 붙은 경우 가장 긴 한글 덩어리를 이름으로 본다
  return runs.reduce((best, run) => (run.length >= best.length ? run : best), '')
}

// 섹션 머리글 판정: "참", "참 11", "참석 11 >", "불", "불 12" …
const HEADER_ATTENDING = /(?:^|\s)(?:참석|참)\s*\d{0,3}\s*[>›»]?\s*$/
const HEADER_ABSENT = /(?:^|\s)(?:불참|불)\s*\d{0,3}\s*[>›»]?\s*$/
const HEADER_NON_PARTICIPANT = /미\s*참\s*여/

function headerKind(line) {
  const t = stripBrackets(line).trim()
  if (!t) return null
  if (HEADER_NON_PARTICIPANT.test(t)) return 'none'
  // 머리글에는 한글이 '참'/'불' 계열만 있어야 한다 (이름 줄과 헷갈리지 않게)
  const letters = (t.match(/[\uAC00-\uD7A3]+/g) || []).join('')
  if (!letters) return null
  if (HEADER_ATTENDING.test(t) && letters === '참') return 'attending'
  if (HEADER_ATTENDING.test(t) && letters === '참석') return 'attending'
  if (HEADER_ABSENT.test(t) && letters === '불') return 'absent'
  if (HEADER_ABSENT.test(t) && letters === '불참') return 'absent'
  return null
}

// 섹션에 모인 줄들 → 이름 배열
// 밴드 앱이 이름 중간에서 줄을 바꾸므로(마춘페 / 이,) 줄 끝이 쉼표가 아니면
// 다음 줄 첫 조각과 이어 붙인다.
export function extractNames(lines) {
  const out = []
  let carry = ''
  for (const rawLine of lines) {
    const line = stripBrackets(rawLine).replace(/[^\uAC00-\uD7A3,、·\s]/g, ' ')
    if (!line.trim()) continue
    const endsWithSeparator = /[,、·]\s*$/.test(line)
    const fragments = line.split(/[,、·]/)
    const local = []
    for (let i = 0; i < fragments.length; i += 1) {
      const frag = fragments[i]
      const isLast = i === fragments.length - 1
      let name = sanitizeName(frag)
      if (i === 0 && carry) {
        name = sanitizeName(`${carry}${name}`)
        carry = ''
      }
      if (!name) continue
      if (isLast && !endsWithSeparator) {
        // 다음 줄로 이어질 수 있는 조각 — 아직 확정하지 않는다
        carry = name
        continue
      }
      local.push(name)
    }
    out.push(...local)
  }
  if (carry) out.push(carry)
  return out.filter(isPlausibleName)
}

function isPlausibleName(name) {
  if (!name) return false
  if (name.length < 2 || name.length > 6) return false
  if (STOP_WORDS.has(name)) return false
  return /^[\uAC00-\uD7A3]+$/.test(name)
}

function dedupe(names) {
  const seen = new Set()
  const out = []
  for (const n of names) {
    if (seen.has(n)) continue
    seen.add(n)
    out.push(n)
  }
  return out
}

// 참/불 섹션 파싱. 섹션을 하나도 못 찾으면 found=false.
export function parseVoteText(text) {
  const lines = String(text || '').split(/\r?\n/)
  let section = null
  let sawHeader = false
  const buckets = { attending: [], absent: [] }
  for (const line of lines) {
    const kind = headerKind(line)
    if (kind === 'none') {
      section = null
      sawHeader = true
      continue
    }
    if (kind) {
      section = kind
      sawHeader = true
      continue
    }
    if (section) buckets[section].push(line)
  }

  const attending = dedupe(extractNames(buckets.attending))
  // 불참에 다시 나온 이름은 불참으로 본다 (참 목록에서 제거)
  const absentSet = new Set(dedupe(extractNames(buckets.absent)))
  const absent = [...absentSet]
  const attendingOnly = attending.filter((n) => !absentSet.has(n))

  return {
    found: sawHeader && (attendingOnly.length > 0 || absent.length > 0),
    attending: attendingOnly,
    absent,
    total: attendingOnly.length + absent.length,
  }
}

// ---------------------------------------------------------------- 이름 매칭

export function normalizeName(name) {
  return String(name || '').replace(/[\s.,·'"`]/g, '')
}

// 성(맨 앞 1글자)을 뗀 이름: 박효균 → 효균, 마춘페이 → 춘페이
export function givenName(name) {
  const n = normalizeName(name)
  return n.length >= 3 ? n.slice(1) : n
}

function variants(name) {
  const n = normalizeName(name)
  const g = givenName(n)
  return n === g ? [n] : [n, g]
}

export function levenshtein(a, b) {
  if (a === b) return 0
  const m = a.length
  const n = b.length
  if (!m) return n
  if (!n) return m
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i += 1) {
    const cur = [i]
    for (let j = 1; j <= n; j += 1) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }
    prev = cur
  }
  return prev[n]
}

function bestDistance(token, player) {
  let best = Infinity
  for (const a of variants(token)) {
    for (const b of variants(player.name)) {
      if (a.length < 2 || b.length < 2) continue
      best = Math.min(best, levenshtein(a, b))
    }
  }
  return best
}

// 이름 목록 → 기존 말 매칭 결과
//   exact : 이름이 그대로(성만 다르게) 맞음 → 그 사람의 참석/불참을 바꾼다
//   same  : 한 글자만 다른 오인식 후보이고 상태가 이미 같음 → 아무 것도 바꾸지 않고
//           같은 사람으로 보고 새 회원을 만들지 않는다 (추측으로 남의 상태를 바꾸지는 않음)
//   null  : 명단에 없는 이름 → 새 회원 말로 추가
// 확실하지 않은 유사 이름으로 기존 선수의 참석/불참을 뒤집지 않는 것이 원칙이다.
export function matchNames(tokens, players) {
  const used = new Set()
  const result = tokens.map((token) => ({ token, player: null, kind: null }))

  // 1단계: 정확 일치 (부분 일치가 남의 말을 가져가지 않도록 먼저 처리)
  for (const item of result) {
    const forms = variants(item.token.name)
    const exact = players.find((p) => {
      if (used.has(p.id)) return false
      return variants(p.name).some((v) => forms.includes(v))
    })
    if (exact) {
      item.player = exact
      item.kind = 'exact'
      used.add(exact.id)
    }
  }

  // 2단계: 한 글자 차이 유사 후보 — 상태가 같은 경우에만 '같은 사람'으로 인정
  for (const item of result) {
    if (item.player) continue
    const candidates = players
      .filter((p) => !used.has(p.id))
      .map((p) => ({ player: p, d: bestDistance(item.token.name, p) }))
      .filter((c) => c.d > 0 && c.d <= 1)
      .sort((a, b) => a.d - b.d)
    if (candidates.length === 1 && candidates[0].player.group === item.token.group) {
      item.player = candidates[0].player
      item.kind = 'same'
      used.add(candidates[0].player.id)
    }
  }

  return result
}

// ---------------------------------------------------------------- 반영 계획

function makeId() {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

// players: 현재 명단, parsed: parseVoteText 결과
// → { next, stats:{attending, absent, added, fuzzy, unchanged}, remaining:{attending, absent} }
//   attending/absent 는 실제로 상태가 바뀐 말의 수, added 는 새로 만든 말의 수.
export function buildImportPlan(players, parsed) {
  const tokens = [
    ...(parsed.attending || []).map((name) => ({ name, group: GROUP.ATTENDING })),
    ...(parsed.absent || []).map((name) => ({ name, group: GROUP.ABSENT })),
  ]
  const matches = matchNames(tokens, players)
  const nextGroup = new Map()
  const stats = { attending: 0, absent: 0, added: 0, fuzzy: 0, unchanged: 0 }

  for (const m of matches) {
    if (m.player) {
      if (m.kind === 'same') stats.fuzzy += 1
      nextGroup.set(m.player.id, m.token.group)
    }
  }

  const next = players.map((p) => {
    const group = nextGroup.get(p.id)
    if (!group || group === p.group) {
      if (group) stats.unchanged += 1
      if (group === GROUP.ABSENT && p.pos) return { ...p, pos: null, group }
      return p
    }
    if (group === GROUP.ATTENDING) {
      stats.attending += 1
      // 필드에 서 있던 말은 자리를 그대로 둔다
      return { ...p, group }
    }
    stats.absent += 1
    // 불참으로 바뀌면 작전판에서 내린다
    return { ...p, group, pos: null }
  })

  const existingNames = new Set(players.map((p) => normalizeName(p.name)))
  for (const m of matches) {
    if (m.player) continue
    if (stats.added >= MAX_NEW_MEMBERS) break
    const token = normalizeName(m.token.name)
    const name = (givenName(token) || token).slice(0, 12)
    if (!name || existingNames.has(name)) continue
    existingNames.add(name)
    next.push({
      id: makeId(),
      name,
      group: m.token.group,
      guest: false,
      pos: null,
    })
    stats.added += 1
  }

  return { next, stats }
}
