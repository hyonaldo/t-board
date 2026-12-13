// T-Board 작전판 상태 관리 (명단, 좌표 규칙, 로컬 저장)
//
// 좌표 규칙 (중요)
// - pos = { x, y } : x, y 모두 0~100 비율 좌표
// - y 는 예전 풀코트(상대 골대 0 → 우리 골대 100) 기준 값을 그대로 보관한다.
//   화면에는 우리 진영(y 50~100)만 그리므로, 그릴 때 yScreen = (y - 50) * 2 로 환산하고
//   드래그로 놓을 때 y = 50 + (화면 세로 위치) / 2 로 되돌려 저장한다.
//   이렇게 하면 예전에 저장된 작전판/서버 동기화 데이터와 충돌 없이 그대로 이어진다.
//
// 명단 규칙
// - 모든 말은 group: 'attending'(참석) | 'absent'(불참) 두 상태만 가진다.
// - 용병은 별도 영역 없이 같은 명단에서 guest: true 로만 구분한다(색으로 표시).

export const SYNC_API_URL = 'https://t-board-sync.hunsu-omok.workers.dev/state'
export const POLL_INTERVAL_MS = 2000

const STORAGE_KEY = 't-board-state-v1' // 기존 키 유지 (저장 데이터 호환)

export const GROUP = {
  ATTENDING: 'attending',
  ABSENT: 'absent',
}

export const FIELD_TARGET = 11
export const MAX_NAME_LENGTH = 12

// 초기 명단 (참석 14명 + 용병 9명, 불참 10명) — 성 제외 이름 위주
export const INITIAL_ATTENDING = [
  '효균', '민규', '정혁', '대두', '창현', '순용', '범혁',
  '영현', '춘페이', '용석', '준희', '용현', '상민', '재성',
]

export const INITIAL_ABSENT = [
  '석현', '원철', '회화', '정우', '창훈',
  '성윤', '승태', '우성', '성호', '성제',
]

export const INITIAL_GUESTS = Array.from({ length: 9 }, (_, i) => `용병${i + 1}`)

const GUEST_ID = /^guest-\d+$/

export function isGuestPlayer(player) {
  return Boolean(player && (player.guest || GUEST_ID.test(player.id || '')))
}

// 저장/동기화 데이터 정리 (예전 'guest' 그룹 → 참석 + 용병 표시)
export function normalizePlayers(list) {
  if (!Array.isArray(list)) return []
  return list
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      const next = { ...p }
      if (next.group === 'guest') {
        next.group = GROUP.ATTENDING
        next.guest = true
      }
      if (next.group !== GROUP.ATTENDING && next.group !== GROUP.ABSENT) {
        next.group = GROUP.ATTENDING
      }
      if (GUEST_ID.test(String(next.id || ''))) next.guest = true
      if (!next.name || typeof next.name !== 'string') next.name = '이름없음'
      // 불참 선수는 작전판에 올라가 있을 수 없다 (예전 버전에서 남은 좌표 정리)
      if (next.group === GROUP.ABSENT && next.pos) next.pos = null
      return next
    })
}

export function createInitialPlayers() {
  return [
    ...INITIAL_ATTENDING.map((name, i) => ({
      id: `att-${i}`,
      name,
      group: GROUP.ATTENDING,
      guest: false,
      pos: null, // { x: 0..100, y: 0..100 } 또는 null(벤치)
    })),
    ...INITIAL_GUESTS.map((name, i) => ({
      id: `guest-${i}`,
      name,
      group: GROUP.ATTENDING,
      guest: true,
      pos: null,
    })),
    ...INITIAL_ABSENT.map((name, i) => ({
      id: `abs-${i}`,
      name,
      group: GROUP.ABSENT,
      guest: false,
      pos: null,
    })),
  ]
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n))
}

export const clampPitchX = (n) => clamp(n, 5, 95)
// 화면(우리 진영) 세로 비율 → 저장 좌표
export const screenYToPosY = (pct) => clamp(50 + clamp(pct, 6, 94) / 2, 53, 97)
// 저장 좌표 → 화면(우리 진영) 세로 비율
export const posYToScreenY = (y) => clamp((y - 50) * 2, 0, 100)

// 이름순(가나다) 정렬 — 명단이 흐트러지지 않고 항상 같은 자리에 오도록
export function sortByName(list) {
  return [...list].sort((a, b) =>
    String(a.name).localeCompare(String(b.name), 'ko-KR', { numeric: true }),
  )
}

// 참석/불참 캐러셀 정렬 규칙: 용병이 맨 앞 그룹(용병끼리 이름순),
// 그 뒤 일반 선수는 용병을 빼고 이름순. 드롭 자리 표시도 이 규칙으로 계산한다.
export function compareBenchPlayers(a, b) {
  const guestA = isGuestPlayer(a) ? 0 : 1
  const guestB = isGuestPlayer(b) ? 0 : 1
  if (guestA !== guestB) return guestA - guestB
  return String(a.name).localeCompare(String(b.name), 'ko-KR', { numeric: true })
}

export function sortBenchPlayers(list) {
  return [...list].sort(compareBenchPlayers)
}

// 상대 진영(y < 50)에 남아 있는 말을 하프라인 안쪽으로 정리한다.
export function normalizeToHalfCourt(list) {
  let changed = false
  const next = list.map((p) => {
    if (!p || !p.pos) return p
    if (p.pos.y >= 50) return p
    changed = true
    return { ...p, pos: { x: clampPitchX(p.pos.x), y: 54 } }
  })
  return { players: next, changed }
}

// 좌표 폭을 넘는 글자는 말줄임(…)으로 잘라 겹침을 막는다 (상대팀 이름 30자 등)
export function fitTextToWidth(text, maxWidth, measure) {
  const s = String(text ?? '')
  if (!s || maxWidth <= 0) return ''
  if (measure(s) <= maxWidth) return s
  const ell = '…'
  if (measure(ell) > maxWidth) return ''
  let lo = 0
  let hi = s.length
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (measure(s.slice(0, mid) + ell) <= maxWidth) lo = mid
    else hi = mid - 1
  }
  return s.slice(0, lo) + ell
}

export function loadPlayers() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return createInitialPlayers()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return normalizeToHalfCourt(normalizePlayers(parsed)).players
    }
  } catch {
    // 저장 데이터 손상 시 초기값 사용
  }
  return createInitialPlayers()
}

export function savePlayers(players) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(players))
  } catch {
    // ignore (사파리 사생활 보호 모드 등)
  }
}

export function countGroups(players) {
  let onPitch = 0
  let attending = 0
  let absent = 0
  for (const p of players) {
    if (p.pos) onPitch += 1
    if (p.group === GROUP.ATTENDING) attending += 1
    else if (p.group === GROUP.ABSENT) absent += 1
  }
  return { onPitch, attending, absent, total: players.length }
}
