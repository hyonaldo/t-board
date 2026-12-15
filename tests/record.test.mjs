// 경기 기록 모델 단위 테스트 (마이그레이션·점수 연동·출전·통계·CSV)
import assert from 'node:assert'
import { fitTextToWidth } from '../src/board.js'
import {
  OWN_GOAL_ID,
  activeGoalkeeperId,
  applyPlayersToRecord,
  badgeMap,
  breakPair,
  fieldSlotCount,
  formPair,
  describeRemoteChange,
  diffPatch,
  emptyMatch,
  goalkeeperId,
  isGoalkeeper,
  isMatchEmpty,
  migrateLegacy,
  normalizeMatch,
  playTotal,
  playValue,
  playersFromMatch,
  quarterScore,
  recordedIds,
  reportText,
  firstArrivalNames,
  formatAvgOrder,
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

check('#31 골 박스 가장자리(x 37.2~62.8, y>=92.5)에 놓은 말도 GK(출전 0)로 인식', () => {
  for (const pos of [
    { x: 37.2, y: 92.5 },
    { x: 62.8, y: 92.5 },
    { x: 38, y: 96 },
    { x: 62, y: 96 },
    { x: 50, y: 92.5 },
  ]) {
    const m = emptyMatch('2026-12-14')
    m.attendance = { gk: 1 }
    m.quarters[0].positions = { gk: pos }
    assert.equal(goalkeeperId(m, 0), 'gk')
    assert.equal(playValue(m, 0, 'gk'), 0)
  }
  // 골 박스 바깥은 GK가 아니다
  for (const pos of [
    { x: 37.0, y: 95 },
    { x: 63.0, y: 95 },
    { x: 50, y: 92.4 },
  ]) {
    const m = emptyMatch('2026-12-14')
    m.attendance = { df: 1 }
    m.quarters[0].positions = { df: pos }
    assert.equal(goalkeeperId(m, 0), null)
    assert.equal(playValue(m, 0, 'df'), 1)
  }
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

// --- 불참 이동 후 남은 기록('!' 경고) ------------------------------------
check('recordedIds: 출전·골·어시가 있는 선수만 기록 있음으로 본다', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { played: 1, scored: 2, assisted: 3, bench: 4, half: 5 }
  m.quarters[0].positions = { played: { x: 50, y: 60 }, scored: { x: 30, y: 70 }, assisted: { x: 70, y: 70 } }
  m.quarters[0].stats = { scored: { g: 1, a: 0 }, assisted: { g: 0, a: 1 }, [OWN_GOAL_ID]: { g: 2 } }
  m.quarters[1].playOverride = { half: 0.5 }
  const ids = recordedIds(m)
  assert(ids.has('played') && ids.has('scored') && ids.has('assisted') && ids.has('half'))
  assert(!ids.has('bench'), '벤치에만 있는 선수는 기록 없음')
  assert(!ids.has(OWN_GOAL_ID), '자책/미기록은 선수가 아니다')
})

check('불참으로 옮기면 출석·현재 쿼터 배치는 지우고 다른 쿼터 기록은 남긴다', () => {
  const match = emptyMatch('2026-12-13')
  const roster = [{ id: 'a', name: '득점자', guest: false, hidden: false }]
  match.attendance = { a: 1 }
  match.quarters[0].positions = { a: { x: 50, y: 60 } }
  match.quarters[0].stats = { a: { g: 1, a: 0 } }
  const players = [{ id: 'a', name: '득점자', group: 'absent', pos: null }]
  // 4Q(인덱스 3)에서 불참으로 옮긴 상황
  const { match: next } = applyPlayersToRecord(roster, match, players, 3)
  assert.equal(next.attendance.a, undefined)
  // 1Q 배치와 골은 남아 있다 (지우면 점수가 조용히 사라진다) → 말에는 '!' 경고
  assert.deepEqual(next.quarters[0].positions.a, { x: 50, y: 60 })
  assert.equal(next.quarters[0].stats.a.g, 1)
  assert(recordedIds(next).has('a'))
  // 그래서 배지 계산에는 남지만, 불참 말에서는 Token이 숫자를 숨긴다(브라우저 테스트로 확인)
  assert.equal(badgeMap(next).a, '1')
})

// --- 명단에서 지운(숨김) 득점자: 시즌 통계·이름 유지 -------------------
check('숨긴 득점자도 시즌 통계에 이름과 득점이 남는다', () => {
  const m = emptyMatch('2026-12-13')
  m.attendance = { gone: 1, stay: 2 }
  m.quarters[0].positions = { gone: { x: 50, y: 60 }, stay: { x: 30, y: 70 } }
  m.quarters[0].stats = { gone: { g: 2, a: 0 } }
  const roster = [
    { id: 'gone', name: '떠난선수', guest: false, hidden: true },
    { id: 'stay', name: '남은선수', guest: false, hidden: false },
  ]
  const stats = seasonStats([m], roster)
  const row = stats.find((r) => r.id === 'gone')
  assert(row, '숨김 선수의 통계 행이 있어야 한다')
  assert.equal(row.name, '떠난선수')
  assert.equal(row.g, 2)
  assert.equal(row.play, 1)
})

// --- 교체 페어(한 자리에 2명) -------------------------------------------
function pairMatch() {
  const m = emptyMatch('2026-12-14')
  m.attendance = { a: 1, b: 2, c: 3 }
  m.quarters[0].positions = { a: { x: 50, y: 70 }, c: { x: 20, y: 80 } }
  return m
}

check('교체 페어: 붙이면 한 자리(1자리)·두 선수 0.5Q·불참은 참석으로', () => {
  const m = pairMatch()
  m.attendance.b = undefined
  delete m.attendance.b
  const n = formPair(m, 0, 'a', 'b')
  assert(n, 'pair created')
  assert.deepEqual(n.quarters[0].pairs, [['a', 'b']])
  // 두 선수 좌표가 같은 자리
  assert.deepEqual(n.quarters[0].positions.a, { x: 50, y: 70 })
  assert.deepEqual(n.quarters[0].positions.b, { x: 50, y: 70 })
  // 필드 자리 수: 페어 2명 + 단독 1명 = 2자리
  assert.equal(fieldSlotCount(n, 0), 2)
  // 출전: 페어 두 선수 모두 0.5, 단독 1
  assert.equal(playValue(n, 0, 'a'), 0.5)
  assert.equal(playValue(n, 0, 'b'), 0.5)
  assert.equal(playValue(n, 0, 'c'), 1)
  // 불참이던 b 는 참석(출석 순서 맨 뒤)으로 바뀐다
  assert.equal(n.attendance.b, 4)
  // 에너지 = 4 - 출전 → 3.5칸
  assert.equal(badgeMap(n).a, '0.5')
  assert.equal(badgeMap(n).b, '0.5')
})

check('교체 페어: 기록 표에서 직접 지정한 출전값이 우선한다', () => {
  const n = formPair(pairMatch(), 0, 'a', 'c')
  n.quarters[0].playOverride = { a: 1 }
  assert.equal(playValue(n, 0, 'a'), 1)
  assert.equal(playValue(n, 0, 'c'), 0.5)
})

check('교체 페어: 떼면 붙였던 선수는 벤치, 남은 선수는 다시 1Q', () => {
  const n = formPair(pairMatch(), 0, 'a', 'c')
  const off = breakPair(n, 0, 'c')
  assert(off, 'pair broken')
  assert.deepEqual(off.quarters[0].pairs, [])
  assert.equal(off.quarters[0].positions.c, undefined)
  assert.deepEqual(off.quarters[0].positions.a, { x: 50, y: 70 })
  assert.equal(off.attendance.c, 3) // 그래도 참석(벤치)
  assert.equal(playValue(off, 0, 'a'), 1)
  assert.equal(playValue(off, 0, 'c'), 0)
  assert.equal(fieldSlotCount(off, 0), 1)
})

check('교체 페어: 기준선수를 떼도 남은 선수가 그 자리에 1Q 로 남는다', () => {
  const off = breakPair(formPair(pairMatch(), 0, 'a', 'c'), 0, 'a')
  assert.deepEqual(off.quarters[0].pairs, [])
  assert.deepEqual(off.quarters[0].positions.c, { x: 50, y: 70 })
  assert.equal(playValue(off, 0, 'c'), 1)
  assert.equal(playValue(off, 0, 'a'), 0)
})

check('교체 페어: 한 선수는 한 페어에만·같은 선수·배치 없는 선수는 붙지 않는다', () => {
  const m = pairMatch()
  assert.equal(formPair(m, 0, 'a', 'a'), null)
  const n = formPair(m, 0, 'a', 'c')
  assert.equal(formPair(n, 0, 'a', 'b'), null) // 이미 페어
  assert.equal(formPair(n, 0, 'c', 'b'), null) // 이미 페어
  assert.equal(formPair(m, 0, 'zz', 'b'), null) // 기준선수 배치 없음
})

check('교체 페어: 깨진 pairs 값은 조용히 버린다(배치 없는 선수·중복·3명째)', () => {
  const m = pairMatch()
  const raw = normalizeMatch(
    {
      ...m,
      quarters: [
        {
          positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 }, c: { x: 20, y: 80 } },
          pairs: [
            ['a', 'b'],
            ['b', 'c'], // 중복 → 버림
            ['a'], // 길이 오류 → 버림
            ['c', 'zz'], // 배치 없는 선수 → 버림
            ['x', 'x'], // 같은 선수 → 버림
            'nope', // 형식 오류 → 버림
          ],
        },
      ],
    },
    '2026-12-14',
  )
  assert.deepEqual(raw.quarters[0].pairs, [['a', 'b']])
  assert.equal(fieldSlotCount(raw, 0), 2)
})

check('교체 페어: 1~4쿼터 어디서나 같은 규칙으로 동작한다', () => {
  let m = pairMatch()
  m.quarters = [0, 1, 2, 3].map((i) => ({
    positions: { a: { x: 50, y: 60 + i }, c: { x: 20, y: 80 } },
    opponentScore: 0,
    stats: {},
    playOverride: {},
    pairs: [],
  }))
  for (let q = 0; q < 4; q += 1) m = formPair(m, q, 'a', 'c')
  for (let q = 0; q < 4; q += 1) {
    assert.deepEqual(m.quarters[q].pairs, [['a', 'c']], `${q + 1}Q pairs`)
    assert.equal(fieldSlotCount(m, q), 1, `${q + 1}Q slots`)
    assert.equal(playValue(m, q, 'a'), 0.5)
    assert.equal(playValue(m, q, 'c'), 0.5)
  }
  // 4쿼터 모두 0.5 → 합계 2Q
  assert.equal(playTotal(m, 'a'), 2)
  assert.equal(playTotal(m, 'c'), 2)
  // 시즌 통계도 같은 값
  const row = seasonStats([m], [
    { id: 'a', name: '효균', guest: false, hidden: false },
  ]).find((r) => r.id === 'a')
  assert.equal(row.play, 2)
})

check('교체 페어: 짝 선수를 불참으로 옮기면 페어가 풀리고 남은 선수는 1Q', () => {
  const n = formPair(pairMatch(), 0, 'a', 'c')
  const players = playersFromMatch(
    [
      { id: 'a', name: '효균', guest: false, hidden: false },
      { id: 'b', name: '나', guest: false, hidden: false },
      { id: 'c', name: '상민', guest: false, hidden: false },
    ],
    n,
    0,
  )
  assert.equal(players.find((p) => p.id === 'c').pairRole, 'sub')
  assert.equal(players.find((p) => p.id === 'a').pairRole, 'base')
  const next = players.map((p) => (p.id === 'c' ? { ...p, group: 'absent', pos: null } : p))
  const { match: after } = applyPlayersToRecord(
    [
      { id: 'a', name: '효균', guest: false, hidden: false },
      { id: 'b', name: '나', guest: false, hidden: false },
      { id: 'c', name: '상민', guest: false, hidden: false },
    ],
    n,
    next,
    0,
  )
  assert.deepEqual(after.quarters[0].pairs, [])
  assert.equal(playValue(after, 0, 'a'), 1)
  assert.equal(after.attendance.c, undefined)
})

check('교체 페어: 저장/동기화 데이터에 pairs 가 남고 좌표는 한 자리로 맞춰진다', () => {
  const m = pairMatch()
  const raw = normalizeMatch(
    {
      ...m,
      quarters: [
        {
          positions: { a: { x: 50, y: 70 }, c: { x: 12.5, y: 88 } },
          pairs: [['a', 'c']],
        },
      ],
    },
    '2026-12-14',
  )
  assert.deepEqual(raw.quarters[0].pairs, [['a', 'c']])
  assert.deepEqual(raw.quarters[0].positions.c, { x: 50, y: 70 })
  // diff 패치에도 pairs 가 실린다(서버 병합용)
  const patch = diffPatch(m, raw)
  assert(patch && patch.quarters && patch.quarters[0].pairs, 'patch has pairs')
})

// --- 시즌 CSV 도착순서 통계 (2026-12-14 사용자 요청) ----------------------
function arrivalMatches() {
  const roster = [
    { id: 'a', name: '가선수', guest: false, hidden: false },
    { id: 'b', name: '나선수', guest: true, hidden: false },
    { id: 'c', name: '다선수', guest: false, hidden: false },
  ]
  const m1 = emptyMatch('2026-03-01')
  m1.attendance = { a: 1, b: 2 }
  m1.quarters[0].positions = { a: { x: 50, y: 70 }, b: { x: 30, y: 70 } }
  m1.quarters[0].stats = { a: { g: 1, a: 0 } }
  const m2 = emptyMatch('2026-03-08')
  m2.attendance = { a: 3, b: 1, c: 2 }
  m2.quarters[0].positions = { a: { x: 50, y: 70 } }
  return { roster, matches: [m1, m2] }
}

check('도착순서 집계: 평균 도착순서(1자리) · 1등 도착 횟수', () => {
  const { roster, matches } = arrivalMatches()
  const rows = seasonStats(matches, roster)
  const a = rows.find((r) => r.id === 'a')
  const b = rows.find((r) => r.id === 'b')
  const c = rows.find((r) => r.id === 'c')
  // a: 1, 3 → 평균 2.0 / 1등 1회
  assert.equal(a.orderCount, 2)
  assert.equal(a.avgOrder, 2)
  assert.equal(a.firstArrivals, 1)
  assert.equal(formatAvgOrder(a.avgOrder), '2.0')
  // b: 2, 1 → 평균 1.5 / 1등 1회 (용병도 같은 규칙)
  assert.equal(b.avgOrder, 1.5)
  assert.equal(b.firstArrivals, 1)
  assert.equal(b.guest, true)
  // c: 2 한 경기만 → 2.0 / 1등 0회
  assert.equal(c.avgOrder, 2)
  assert.equal(c.firstArrivals, 0)
})

check('도착순서 집계: 출석 기록이 없으면 avgOrder=null · CSV는 -', () => {
  const roster = [{ id: 'x', name: '불참만', guest: false, hidden: false }]
  const m = emptyMatch('2026-03-01')
  m.quarters[0].stats = { x: { g: 1, a: 0 } } // 출석 없이 골만(불참 득점자)
  const row = seasonStats([m], roster).find((r) => r.id === 'x')
  assert.equal(row.attended, 0)
  assert.equal(row.avgOrder, null)
  assert.equal(row.firstArrivals, 0)
  assert.equal(formatAvgOrder(row.avgOrder), '-')
  const csv = seasonCsv(2026, [m], roster)
  assert(csv.includes('불참만,,0,0,1,0,-,0'), csv)
})

check('도착순서 CSV: 헤더·선수 행·경기별 1등 도착', () => {
  const { roster, matches } = arrivalMatches()
  const csv = seasonCsv(2026, matches, roster)
  const rows = csv.split('\r\n')
  assert.equal(rows[0], '\uFEFF2026 시즌 기록')
  assert.equal(rows[1], '이름,용병,출석,출전(Q),골,어시,평균 도착순서,1등 도착')
  assert(rows.includes('가선수,,2,2,1,0,2.0,1'), rows.slice(2, 6).join(' | '))
  assert(rows.includes('나선수,용병,2,1,0,0,1.5,1'), rows.slice(2, 6).join(' | '))
  // 경기별 표: 1등 도착 선수 이름
  const header2 = rows.indexOf('날짜,상대팀,우리,상대,결과,출석,1등 도착')
  assert(header2 > 0, '경기별 헤더')
  assert.equal(rows[header2 + 1], '2026-03-01,,1,0,승,2,가선수')
  assert.equal(rows[header2 + 2], '2026-03-08,,0,0,무,3,나선수')
})

check('도착순서: 1등 도착 선수 이름 · 골 순위 정렬은 그대로', () => {
  const { roster, matches } = arrivalMatches()
  assert.deepEqual(firstArrivalNames(matches[0], roster), ['가선수'])
  assert.deepEqual(firstArrivalNames(matches[1], roster), ['나선수'])
  const rows = seasonStats(matches, roster)
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b', 'c']) // 골 → 출전 → 이름 순
  assert.deepEqual(firstArrivalNames(emptyMatch('2026-03-09'), roster), [])
})

// ---- #38: 벤치(참석/불참)에서 골 박스로 바로 놓으면 그 선수가 골키퍼(GK·0Q) ----
function keeperRoster() {
  return [
    { id: 'old', name: '기존키퍼', guest: false, hidden: false },
    { id: 'bench', name: '벤치선수', guest: false, hidden: false },
    { id: 'abs1', name: '불참선수', guest: false, hidden: false },
  ]
}

check('#38 골 박스에 이미 한 명 있어도 방금 놓은 선수가 골키퍼(0Q)가 된다', () => {
  const roster = keeperRoster()
  const match = emptyMatch('2026-12-14')
  match.attendance = { old: 1, bench: 2 }
  match.quarters[0].positions = { old: { x: 50, y: 96 } }
  const prev = normalizeMatch(match, match.date)
  // 지정이 없을 때(예전 규칙)는 골문 중앙에 가까운 기존 선수가 골키퍼
  assert.equal(goalkeeperId(prev, 0), 'old')

  // 참석 명단에서 골 박스 왼쪽으로 바로 끌어다 놓은 경우
  const players = playersFromMatch(roster, prev, 0).map((p) =>
    p.id === 'bench' ? { ...p, pos: { x: 44, y: 95 } } : p,
  )
  const next = applyPlayersToRecord(roster, prev, players, 0, { keeper: 'bench' })
  assert.equal(next.match.quarters[0].keeper, 'bench')
  assert.equal(goalkeeperId(next.match, 0), 'bench')
  assert.equal(activeGoalkeeperId(next.match, 0), 'bench')
  assert.equal(playValue(next.match, 0, 'bench'), 0)
  assert.equal(playValue(next.match, 0, 'old'), 1) // 이전 골키퍼는 다시 1Q
})

check('#38 불참 선수를 골 박스로 바로 놓으면 참석 + 골키퍼(0Q)가 된다', () => {
  const roster = keeperRoster()
  const match = emptyMatch('2026-12-14')
  match.quarters[0].positions = {}
  const prev = normalizeMatch(match, match.date)
  const players = playersFromMatch(roster, prev, 0).map((p) =>
    p.id === 'abs1' ? { ...p, group: 'attending', pos: { x: 58, y: 94 } } : p,
  )
  const next = applyPlayersToRecord(roster, prev, players, 0, { keeper: 'abs1' })
  assert.equal(next.match.attendance.abs1 != null, true)
  assert.equal(goalkeeperId(next.match, 0), 'abs1')
  assert.equal(playValue(next.match, 0, 'abs1'), 0)
  assert.equal(activeGoalkeeperId(next.match, 0), 'abs1')
})

check('#38 골 박스에서 벗어나거나 벤치로 돌아가면 골키퍼 지정이 풀린다', () => {
  const roster = keeperRoster()
  const match = emptyMatch('2026-12-14')
  match.attendance = { old: 1, bench: 2 }
  match.quarters[0].positions = { old: { x: 50, y: 96 }, bench: { x: 44, y: 95 } }
  match.quarters[0].keeper = 'bench'
  const prev = normalizeMatch(match, match.date)
  assert.equal(goalkeeperId(prev, 0), 'bench')

  // 골키퍼를 골 박스 밖(수비 라인)으로 끌어올린 경우
  const moved = playersFromMatch(roster, prev, 0).map((p) =>
    p.id === 'bench' ? { ...p, pos: { x: 44, y: 80 } } : p,
  )
  const up = applyPlayersToRecord(roster, prev, moved, 0)
  assert.equal(up.match.quarters[0].keeper, undefined)
  assert.equal(playValue(up.match, 0, 'bench'), 1)
  // 지정이 풀리면 예전 규칙으로 돌아간다 — 골 박스에 남은 선수가 골키퍼
  assert.equal(activeGoalkeeperId(up.match, 0), 'old')
  assert.equal(playValue(up.match, 0, 'old'), 0)

  // 벤치로 돌아간 경우
  const benched = playersFromMatch(roster, prev, 0).map((p) =>
    p.id === 'bench' ? { ...p, pos: null } : p,
  )
  const back = applyPlayersToRecord(roster, prev, benched, 0)
  assert.equal(back.match.quarters[0].keeper, undefined)
  assert.equal(goalkeeperId(back.match, 0), 'old')
})

check('#38 저장된 골키퍼 지정도 자리를 벗어나면 normalizeMatch 가 지운다', () => {
  const away = emptyMatch('2026-12-14')
  away.quarters[1].positions = { gk: { x: 50, y: 80 } }
  away.quarters[1].keeper = 'gk'
  assert.equal(normalizeMatch(away, '2026-12-14').quarters[1].keeper, undefined)

  const outside = emptyMatch('2026-12-14')
  outside.quarters[1].positions = { gk: { x: 30, y: 96 } } // 골 박스 왼쪽 밖
  outside.quarters[1].keeper = 'gk'
  assert.equal(normalizeMatch(outside, '2026-12-14').quarters[1].keeper, undefined)

  const noPos = emptyMatch('2026-12-14')
  noPos.quarters[1].keeper = 'ghost' // 배치 없는 선수
  assert.equal(normalizeMatch(noPos, '2026-12-14').quarters[1].keeper, undefined)

  const wrongType = emptyMatch('2026-12-14')
  wrongType.quarters[1].positions = { gk: { x: 50, y: 96 } }
  wrongType.quarters[1].keeper = { id: 'gk' }
  assert.equal(normalizeMatch(wrongType, '2026-12-14').quarters[1].keeper, undefined)
})

check('#38 교체 페어로 묶인 선수는 골키퍼가 아니다(각 0.5Q)', () => {
  const match = emptyMatch('2026-12-14')
  match.attendance = { a: 1, b: 2 }
  match.quarters[0].positions = { a: { x: 50, y: 96 } }
  match.quarters[0].keeper = 'a'
  const paired = formPair(match, 0, 'a', 'b')
  assert.equal(paired.quarters[0].keeper, undefined)
  assert.equal(playValue(paired, 0, 'a'), 0.5)
  assert.equal(playValue(paired, 0, 'b'), 0.5)
  assert.equal(activeGoalkeeperId(paired, 0), null)
})

check('QA#4 activeGoalkeeperId: GK 출전을 수동 0.5/1로 바꿔도 위치 기준으로 GK 보라색을 유지한다', () => {
  const match = emptyMatch('2026-12-14')
  match.attendance = { gk: 1 }
  match.quarters[0].positions = { gk: { x: 50, y: 96 } }
  match.quarters[0].keeper = 'gk'
  match.quarters[0].playOverride = { gk: 0.5 }
  const m = normalizeMatch(match, match.date)
  assert.equal(goalkeeperId(m, 0), 'gk')
  assert.equal(playValue(m, 0, 'gk'), 0.5)
  assert.equal(activeGoalkeeperId(m, 0), 'gk')

  m.quarters[0].playOverride = { gk: 1 }
  assert.equal(playValue(m, 0, 'gk'), 1)
  assert.equal(activeGoalkeeperId(m, 0), 'gk')
})

check('QA#2 isMatchEmpty: 빈 경기는 true, 편집(상대팀·출석·배치·득점 등)이 있으면 false', () => {
  const empty = emptyMatch('2026-12-05')
  assert.equal(isMatchEmpty(empty), true)
  assert.equal(isMatchEmpty(null), true)

  const withOpp = { ...emptyMatch('2026-12-05'), opponent: 'FC상대' }
  assert.equal(isMatchEmpty(withOpp), false)

  const withAttend = { ...emptyMatch('2026-12-05'), attendance: { p1: 1 } }
  assert.equal(isMatchEmpty(withAttend), false)

  const withPos = emptyMatch('2026-12-05')
  withPos.quarters[0].positions = { p1: { x: 50, y: 50 } }
  assert.equal(isMatchEmpty(withPos), false)

  const withScore = emptyMatch('2026-12-05')
  withScore.quarters[1].opponentScore = 1
  assert.equal(isMatchEmpty(withScore), false)
})

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
