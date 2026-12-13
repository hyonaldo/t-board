// 경기 기록 모델 단위 테스트 (마이그레이션·점수 연동·출전·통계·CSV)
import assert from 'node:assert'
import { fitTextToWidth } from '../src/board.js'
import {
  OWN_GOAL_ID,
  applyPlayersToRecord,
  badgeMap,
  describeRemoteChange,
  diffPatch,
  emptyMatch,
  goalkeeperId,
  isGoalkeeper,
  migrateLegacy,
  playTotal,
  playValue,
  playersFromMatch,
  quarterScore,
  reportText,
  seasonCsv,
  seasonStats,
} from '../src/record.js'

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

check('마이그레이션: guest 변환·참석 순서·1Q 배치·좌표 유지', () => {
  const { roster, match } = migrateLegacy(
    [
      { id: 'a', name: '가', group: 'attending', guest: false, pos: { x: 40, y: 80 } },
      { id: 'old', name: '옛용병', group: 'guest', pos: null },
      { id: 'b', name: '나', group: 'absent', guest: false, pos: { x: 50, y: 90 } },
      { id: 'c', name: '다', group: 'attending', guest: false, pos: { x: 50, y: 30 } },
    ],
    '2026-12-13',
  )
  assert.equal(roster.find((r) => r.id === 'old').guest, true)
  assert.deepEqual(match.attendance, { a: 1, old: 2, c: 3 })
  assert.deepEqual(match.quarters[0].positions.a, { x: 40, y: 80 })
  assert.equal(match.quarters[0].positions.b, undefined)
  assert.equal(match.quarters[0].positions.c.y, 54) // 상대진영 정리
})

check('우리 점수 = 골 합계 (자책 포함)', () => {
  const m = emptyMatch('2026-12-13')
  m.quarters[0].stats = { a: { g: 2, a: 1 }, [OWN_GOAL_ID]: { g: 1, a: 0 } }
  m.quarters[0].opponentScore = 1
  assert.deepEqual(quarterScore(m, 0), { us: 3, them: 1 })
})

check('출전: 배치 1 · GK 0 · 교체 0.5 둘 다', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { a: 1, b: 2, gk: 3 }
  m.quarters[0].positions = { a: { x: 50, y: 75 }, gk: { x: 50, y: 95 } }
  m.quarters[0].playOverride = { a: 0.5, b: 0.5 }
  assert.equal(playTotal(m, 'a'), 0.5)
  assert.equal(playTotal(m, 'b'), 0.5)
  assert.equal(playTotal(m, 'gk'), 0)
  m.quarters[1].positions = { a: { x: 50, y: 75 } }
  assert.equal(playTotal(m, 'a'), 1.5)
  assert.deepEqual(badgeMap(m), { a: '1.5', b: '0.5' })
})

check('players 반영: 출석 순서 부여·불참 제거·숨김', () => {
  const { roster, match } = migrateLegacy(
    [
      { id: 'a', name: '가', group: 'attending', pos: null },
      { id: 'b', name: '나', group: 'absent', pos: null },
      { id: 'c', name: '다', group: 'attending', pos: null },
    ],
    '2026-12-13',
  )
  const players = playersFromMatch(roster, match, 0).filter((p) => p.id !== 'c')
  players.find((p) => p.id === 'b').group = 'attending'
  const next = applyPlayersToRecord(roster, match, players, 0)
  assert.equal(next.match.attendance.b, 3)
  assert.equal(next.match.attendance.c, undefined)
  assert.equal(next.roster.find((r) => r.id === 'c').hidden, true)
})

check('diffPatch: 변경분만 + 삭제 null', () => {
  const patch = diffPatch(
    { opponent: 'A', attendance: { a: 1, b: 2 } },
    { opponent: 'B', attendance: { a: 1 } },
  )
  assert.deepEqual(patch, { opponent: 'B', attendance: { b: null } })
})

check('시즌 통계 + CSV BOM', () => {
  const roster = [
    { id: 'a', name: '가선수', guest: false, hidden: false },
    { id: 'b', name: '나선수', guest: true, hidden: true },
  ]
  const m1 = emptyMatch('2026-01-04')
  m1.attendance = { a: 1, b: 2 }
  m1.quarters[0].positions = { a: { x: 50, y: 75 } }
  m1.quarters[0].stats = { a: { g: 2, a: 1 }, b: { g: 1, a: 0 } }
  const rows = seasonStats([m1], roster)
  assert.equal(rows[0].name, '가선수')
  assert.equal(rows[0].g, 2)
  assert.equal(rows.find((r) => r.id === 'b').hidden, true)
  const csv = seasonCsv(2026, [m1], roster)
  assert.equal(csv.charCodeAt(0), 0xfeff)
  assert.ok(csv.includes('가선수'))
  assert.ok(reportText(m1, roster).includes('2 : 0') || reportText(m1, roster).includes('3 : 0'))
})

check('이미지 글자 말줄임: 폭을 넘으면 …로 자른다', () => {
  const measure = (t) => t.length * 10
  assert.equal(fitTextToWidth('짧은이름', 100, measure), '짧은이름')
  const long = fitTextToWidth('성남시판교테크노밸리연합축구단A팀B팀C팀D', 120, measure)
  assert(long.endsWith('…'), long)
  assert(measure(long) <= 120, `${measure(long)}`)
  assert.equal(fitTextToWidth('', 100, measure), '')
})

// --- #23: 중앙 수비수를 골키퍼로 오인하지 않는다 --------------------------
check('#23 중앙 수비수(y=93.5, x=40/60)는 골키퍼가 아니다', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { cb1: 1, cb2: 2, gk: 3 }
  m.quarters[0].positions = {
    cb1: { x: 40, y: 93.5 },
    cb2: { x: 60, y: 93.5 },
    gk: { x: 50, y: 96 },
  }
  assert.equal(goalkeeperId(m, 0), 'gk')
  assert.equal(playValue(m, 0, 'cb1'), 1)
  assert.equal(playValue(m, 0, 'cb2'), 1)
  assert.equal(playValue(m, 0, 'gk'), 0)
  // 출전 배지도 수비수에게는 붙는다(예전에는 사라졌다)
  assert.deepEqual(badgeMap(m), { cb1: '1', cb2: '1' })
})

check('#23 골키퍼 자동 0은 한 쿼터에 한 명에게만', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { near: 1, far: 2 }
  m.quarters[0].positions = { far: { x: 46, y: 95 }, near: { x: 50, y: 96.5 } }
  assert.equal(goalkeeperId(m, 0), 'near')
  assert.equal(isGoalkeeper(m, 0, 'far'), false)
  assert.equal(playValue(m, 0, 'far'), 1)
  assert.equal(playValue(m, 0, 'near'), 0)
})

check('#23 골키퍼 자리 판정: 골문 밖·골문 앞쪽은 골키퍼가 아니다', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { wide: 1, high: 2, gk: 3 }
  m.quarters[0].positions = {
    wide: { x: 30, y: 96 },
    high: { x: 50, y: 94 },
    gk: { x: 50, y: 95 },
  }
  assert.equal(goalkeeperId(m, 0), 'gk')
  assert.equal(playValue(m, 0, 'wide'), 1)
  assert.equal(playValue(m, 0, 'high'), 1)
  assert.equal(playValue(m, 0, 'gk'), 0)
})

// --- #17: 다른 기기 변경 요약 ------------------------------------------
check('#17 원격 변경 요약: 상대 점수·골·배치', () => {
  const prev = emptyMatch('2026-12-13')
  prev.attendance = { a: 1, b: 2 }
  prev.quarters[0].positions = { a: { x: 50, y: 60 } }
  prev.quarters[3].opponentScore = 0
  const next = emptyMatch('2026-12-13')
  next.attendance = { a: 1, b: 2 }
  next.quarters[0].positions = { a: { x: 60, y: 60 }, b: { x: 40, y: 80 } }
  next.quarters[3].opponentScore = 6
  next.quarters[0].stats = { a: { g: 2, a: 0 } }
  assert.equal(describeRemoteChange(prev, next), '4Q 상대 점수 0→6 · 1Q 골 +2 · 1Q 배치 2명')
  assert.equal(describeRemoteChange(prev, prev), '')
})

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
