// 동기화 큐 단위 테스트 — 재시도 정책(#19)과 대기 큐 보존 형식(#19)
import assert from 'node:assert'
import {
  PENDING_QUEUE_KEY,
  REMOTE_HOLD_MS,
  parsePending,
  retryDelay,
  serializePending,
} from '../src/sync.js'

let passed = 0
let failed = 0
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (e) {
    failed += 1
    console.log(`FAIL  ${name} — ${e.message}`)
  }
}

check('#19 재시도는 횟수 제한이 없다 (8회 뒤에도 계속, 간격만 늘어남)', () => {
  let previous = 0
  for (let n = 1; n <= 40; n += 1) {
    const d = retryDelay(n)
    assert(Number.isFinite(d) && d > 0, `retryDelay(${n}) = ${d}`)
    assert(d <= 30000, `상한 30초: ${d}`)
    assert(d >= previous || d === 30000, `간격이 줄지 않는다: ${previous} → ${d}`)
    previous = d
  }
  // 8회 근처에서도 멈추지 않고 값이 정해진다 (예전 코드는 8회에서 포기했다)
  assert(retryDelay(8) >= 2500)
  assert(retryDelay(9) <= 30000)
  assert(retryDelay(100) <= 30000)
})

check('#19 대기 큐 직렬화: 함수·플래그 없이 필요한 값만 남는다', () => {
  const raw = serializePending([
    {
      id: 'm1',
      date: '2026-12-13',
      patch: { quarters: [] },
      ops: [{ type: 'stat', quarter: 0, playerId: 'a', field: 'g', delta: 1 }],
      roster: null,
      players: [{ id: 'a' }],
      retries: 3,
      matchDone: false,
    },
  ])
  const parsed = JSON.parse(raw)
  assert.equal(parsed.length, 1)
  assert.deepEqual(Object.keys(parsed[0]).sort(), ['date', 'id', 'ops', 'patch', 'roster'])
  assert.equal(raw.includes('matchDone'), false)
})

check('#19 새로고침 뒤 큐 복원: 다시 보낼 수 있는 형태로 돌아온다', () => {
  const raw = serializePending([{ id: 'm1', date: '2026-12-13', ops: [{ type: 'opponentScore', quarter: 0, delta: 1 }] }])
  const queue = parsePending(raw)
  assert.equal(queue.length, 1)
  assert.equal(queue[0].id, 'm1')
  assert.equal(queue[0].date, '2026-12-13')
  assert.equal(queue[0].matchDone, false)
  assert.equal(queue[0].rosterDone, false)
  // 예전 /state 스냅샷은 새로고침 뒤 다시 보내지 않는다
  assert.equal(queue[0].legacyDone, true)
  assert.equal(queue[0].players, null)
})

check('#19 깨진 저장값·잘못된 날짜는 무시한다', () => {
  assert.deepEqual(parsePending('not json'), [])
  assert.deepEqual(parsePending('{"a":1}'), [])
  const queue = parsePending(
    JSON.stringify([
      { id: 'ok', date: '2026-12-13', patch: { opponent: 'X' } },
      { id: 'bad', date: '2026-13-40', patch: { opponent: 'Y' } },
      { date: '2026-12-13' },
    ]),
  )
  assert.equal(queue.length, 1)
  assert.equal(queue[0].id, 'ok')
})

check('#17 편집 보류 시간은 4초, 저장 키 이름 고정', () => {
  assert.equal(REMOTE_HOLD_MS, 4000)
  assert.equal(PENDING_QUEUE_KEY, 't-board-pending-v1')
})

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
