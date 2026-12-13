// 동기화 큐의 순수 함수들 (단위 테스트 가능하게 App.jsx 밖으로 뺐다)
//
// - retryDelay: 5xx/네트워크 오류 때 다음 재시도까지 기다리는 시간.
//   횟수 제한 없이 계속 재시도하고, 간격만 2.5s → 최대 30s 로 늘린다(#19).
// - serializePending/parsePending: 새로고침·앱 재진입에도 미전송 변경을 잃지 않게
//   브라우저 저장소에 남기는 형식(#19).

// 편집을 멈춘 뒤 다른 기기 변경을 반영하기까지 기다리는 시간(#17)
export const REMOTE_HOLD_MS = 4000
export const PENDING_QUEUE_KEY = 't-board-pending-v1'
export const MAX_PENDING_ITEMS = 50

export function retryDelay(retries) {
  const n = Math.max(0, Number(retries) || 0)
  return Math.min(30000, Math.round(2500 * Math.pow(1.5, Math.max(0, n - 1))))
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function validDate(date) {
  if (!DATE_RE.test(String(date || ''))) return false
  const [y, m, d] = String(date).split('-').map(Number)
  const dt = new Date(y, m - 1, d)
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d
}

// 큐 항목을 저장 가능한 최소 형태로 줄인다 (함수·플래그는 저장하지 않는다).
export function serializePending(queue) {
  if (!Array.isArray(queue)) return '[]'
  return JSON.stringify(
    queue
      .filter((m) => m && m.id && validDate(m.date))
      .slice(-MAX_PENDING_ITEMS)
      .map((m) => ({
        id: String(m.id),
        date: m.date,
        patch: m.patch || null,
        ops: Array.isArray(m.ops) ? m.ops : undefined,
        roster: m.roster || null,
      })),
  )
}

// 저장된 큐를 재전송 가능한 항목으로 되살린다.
// 예전 /state(players) 스냅샷은 v2가 기준이므로 다시 보내지 않는다(legacyDone).
export function parsePending(raw) {
  if (!raw) return []
  let list
  try {
    list = JSON.parse(raw)
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  return list
    .filter((m) => m && typeof m === 'object' && m.id && validDate(m.date))
    .slice(-MAX_PENDING_ITEMS)
    .map((m) => ({
      id: String(m.id),
      date: m.date,
      patch: m.patch || null,
      ops: Array.isArray(m.ops) ? m.ops : undefined,
      roster: m.roster || null,
      players: null,
      retries: 0,
      legacyDone: true,
      matchDone: false,
      rosterDone: false,
    }))
}
