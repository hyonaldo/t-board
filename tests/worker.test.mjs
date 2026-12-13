// t-board Worker 단위 테스트 — node tests/worker.test.mjs 로 실행한다.
// fake KV(Map 기반)를 주입해 worker fetch를 직접 호출한다.
import worker from '../worker/src/index.js'

// ---------------------------------------------------------------------------
// fake KV / 요청 헬퍼
// ---------------------------------------------------------------------------

class FakeKV {
  constructor({ pageSize = 1000 } = {}) {
    this.store = new Map()
    this.pageSize = pageSize
  }

  async get(key) {
    return this.store.has(key) ? this.store.get(key) : null
  }

  async put(key, value) {
    this.store.set(key, value)
  }

  async list({ prefix = '', cursor } = {}) {
    const names = [...this.store.keys()].filter((key) => key.startsWith(prefix)).sort()
    const offset = cursor ? Number(cursor) : 0
    const page = names.slice(offset, offset + this.pageSize)
    const nextOffset = offset + page.length
    const complete = nextOffset >= names.length
    return {
      keys: page.map((name) => ({ name })),
      list_complete: complete,
      cursor: complete ? undefined : String(nextOffset),
    }
  }
}

function makeEnv(options) {
  return { T_BOARD_KV: new FakeKV(options) }
}

async function call(env, method, path, body, headers = {}) {
  const init = { method, headers: { ...headers } }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
    if (!init.headers['Content-Type']) init.headers['Content-Type'] = 'application/json'
  }
  const response = await worker.fetch(new Request(`http://worker.test${path}`, init), env)
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: response.status, headers: response.headers, json, text }
}

// ---------------------------------------------------------------------------
// 작은 테스트 러너
// ---------------------------------------------------------------------------

let passed = 0
let failed = 0
const failures = []

async function test(name, fn) {
  try {
    await fn()
    passed += 1
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failed += 1
    failures.push(name)
    console.log(`  ✗ ${name}\n      ${error.message}`)
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed')
}

function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error(`${message || 'not equal'}: expected ${e}, got ${a}`)
}

function assertStatus(result, status, message) {
  if (result.status !== status) {
    throw new Error(
      `${message || 'status'}: expected ${status}, got ${result.status} (${result.text})`,
    )
  }
}

const emptyQuarter = () => ({ positions: {}, opponentScore: 0, stats: {}, playOverride: {}, pairs: [] })
const sampleRoster = () => [
  { id: 'p1', name: '홍길동', guest: false, hidden: false },
  { id: 'p2', name: '김철수', guest: true, hidden: false },
]

// ---------------------------------------------------------------------------
// 레거시 /state 호환
// ---------------------------------------------------------------------------

await test('레거시 GET /state: 비어 있으면 players null', async () => {
  const env = makeEnv()
  const res = await call(env, 'GET', '/state')
  assertStatus(res, 200)
  assertEqual(res.json, { players: null, updatedAt: 0 })
})

await test('레거시 PUT/GET /state 왕복', async () => {
  const env = makeEnv()
  const players = [{ id: 'p1', name: '홍길동', x: 50, y: 50 }]
  const put = await call(env, 'PUT', '/state', { players })
  assertStatus(put, 200)
  assert(put.json.ok === true && put.json.updatedAt > 0, 'PUT 응답 형태')
  const get = await call(env, 'GET', '/state')
  assertStatus(get, 200)
  assertEqual(get.json.players, players)
  assert(get.json.updatedAt === put.json.updatedAt, 'updatedAt 유지')
})

await test('레거시 PUT /state: players 배열이 아니면 400', async () => {
  const env = makeEnv()
  assertStatus(await call(env, 'PUT', '/state', { players: 'nope' }), 400)
  assertStatus(await call(env, 'PUT', '/state', {}), 400)
})

// ---------------------------------------------------------------------------
// CORS
// ---------------------------------------------------------------------------

await test('CORS preflight: OPTIONS 204 + PATCH 허용', async () => {
  const env = makeEnv()
  const res = await call(env, 'OPTIONS', '/v2/match/2026-12-13')
  assertStatus(res, 204)
  assert(res.headers.get('access-control-allow-origin') === '*', 'allow-origin *')
  const methods = res.headers.get('access-control-allow-methods') || ''
  for (const method of ['GET', 'PUT', 'PATCH', 'OPTIONS']) {
    assert(methods.includes(method), `allow-methods에 ${method} 포함: ${methods}`)
  }
  const get = await call(env, 'GET', '/v2/roster')
  assert(get.headers.get('access-control-allow-origin') === '*', '일반 응답에도 CORS')
})

// ---------------------------------------------------------------------------
// roster
// ---------------------------------------------------------------------------

await test('roster GET: 없으면 roster null, version 0', async () => {
  const env = makeEnv()
  const res = await call(env, 'GET', '/v2/roster')
  assertStatus(res, 200)
  assertEqual(res.json, { roster: null, version: 0, updatedAt: 0 })
})

await test('roster 생성(baseVersion 0) 후 갱신, 버전 증가', async () => {
  const env = makeEnv()
  const created = await call(env, 'PUT', '/v2/roster', { roster: sampleRoster(), baseVersion: 0 })
  assertStatus(created, 200)
  assert(created.json.version === 1 && created.json.updatedAt > 0, '생성 version 1')
  assertEqual(created.json.roster, sampleRoster())

  const updatedRoster = [...sampleRoster(), { id: 'p3', name: '이영희' }]
  const updated = await call(env, 'PUT', '/v2/roster', { roster: updatedRoster, baseVersion: 1 })
  assertStatus(updated, 200)
  assert(updated.json.version === 2, '갱신 version 2')
  // guest/hidden 기본값 false로 정규화
  assertEqual(updated.json.roster[2], { id: 'p3', name: '이영희', guest: false, hidden: false })

  const get = await call(env, 'GET', '/v2/roster')
  assert(get.json.version === 2, 'GET version 2')
  assertEqual(get.json.roster, updated.json.roster)
})

await test('roster 버전 충돌: 409와 현재 version/roster 반환', async () => {
  const env = makeEnv()
  await call(env, 'PUT', '/v2/roster', { roster: sampleRoster(), baseVersion: 0 })
  const conflict = await call(env, 'PUT', '/v2/roster', { roster: [], baseVersion: 0 })
  assertStatus(conflict, 409)
  assert(conflict.json.version === 1, '409에 현재 version')
  assertEqual(conflict.json.roster, sampleRoster())
  assert(typeof conflict.json.error === 'string', '409에 error')
  // 충돌한 쓰기는 반영되지 않는다
  const get = await call(env, 'GET', '/v2/roster')
  assertEqual(get.json.roster, sampleRoster())
})

await test('roster 없음 + baseVersion 비0이면 409 (roster null)', async () => {
  const env = makeEnv()
  const res = await call(env, 'PUT', '/v2/roster', { roster: sampleRoster(), baseVersion: 3 })
  assertStatus(res, 409)
  assert(res.json.version === 0 && res.json.roster === null, '409 본문')
})

await test('roster 검증: 200명 초과/중복 id/긴 이름/타입 오류 400', async () => {
  const env = makeEnv()
  const tooMany = Array.from({ length: 201 }, (_, i) => ({ id: `p${i}`, name: `선수${i}` }))
  assertStatus(await call(env, 'PUT', '/v2/roster', { roster: tooMany, baseVersion: 0 }), 400, '201명')
  const exactly200 = tooMany.slice(0, 200)
  assertStatus(await call(env, 'PUT', '/v2/roster', { roster: exactly200, baseVersion: 0 }), 200, '200명 허용')

  const env2 = makeEnv()
  const dup = [
    { id: 'p1', name: '가' },
    { id: 'p1', name: '나' },
  ]
  assertStatus(await call(env2, 'PUT', '/v2/roster', { roster: dup, baseVersion: 0 }), 400, '중복 id')
  assertStatus(
    await call(env2, 'PUT', '/v2/roster', { roster: [{ id: 'p1', name: '가'.repeat(101) }], baseVersion: 0 }),
    400,
    '긴 이름',
  )
  assertStatus(
    await call(env2, 'PUT', '/v2/roster', { roster: [{ id: 'x'.repeat(65), name: '가' }], baseVersion: 0 }),
    400,
    '긴 id',
  )
  assertStatus(
    await call(env2, 'PUT', '/v2/roster', { roster: [{ id: 'p1', name: '가', guest: 'yes' }], baseVersion: 0 }),
    400,
    'guest 타입',
  )
  assertStatus(await call(env2, 'PUT', '/v2/roster', { roster: 'nope', baseVersion: 0 }), 400, 'roster 타입')
  assertStatus(await call(env2, 'PUT', '/v2/roster', { roster: [] }), 400, 'baseVersion 누락')
  assertStatus(await call(env2, 'PUT', '/v2/roster', { roster: [], baseVersion: 1.5 }), 400, 'baseVersion 소수')
})

// ---------------------------------------------------------------------------
// match 조회/생성/정규화
// ---------------------------------------------------------------------------

await test('match GET: 없으면 match null, version 0', async () => {
  const env = makeEnv()
  const res = await call(env, 'GET', '/v2/match/2026-12-13')
  assertStatus(res, 200)
  assert(res.json.match === null && res.json.version === 0, '빈 match 응답')
})

await test('match PUT 생성/갱신과 버전 충돌 409', async () => {
  const env = makeEnv()
  const match = {
    date: '2026-12-13',
    opponent: '상대FC',
    attendance: { p1: 1, p2: 2 },
    quarters: [
      { positions: { p1: { x: 50, y: 80 } }, opponentScore: 1, stats: { p1: { g: 2, a: 1 } }, playOverride: { p2: 0.5 }, pairs: [] },
      emptyQuarter(),
      emptyQuarter(),
      emptyQuarter(),
    ],
  }
  const created = await call(env, 'PUT', '/v2/match/2026-12-13', { match, baseVersion: 0 })
  assertStatus(created, 200)
  assert(created.json.version === 1, '생성 version 1')
  assertEqual(created.json.match.quarters[0], match.quarters[0])
  assertEqual(created.json.match.mutationIds, [])

  const conflict = await call(env, 'PUT', '/v2/match/2026-12-13', { match, baseVersion: 0 })
  assertStatus(conflict, 409)
  assert(conflict.json.version === 1, '409 version')
  assertEqual(conflict.json.match.opponent, '상대FC')

  const updated = await call(env, 'PUT', '/v2/match/2026-12-13', {
    match: { ...match, opponent: '다른FC' },
    baseVersion: 1,
  })
  assertStatus(updated, 200)
  assert(updated.json.version === 2 && updated.json.match.opponent === '다른FC', '갱신')
})

await test('match 정규화: quarters 부족하면 채우고 넘치면 4개로 자른다', async () => {
  const env = makeEnv()
  const two = await call(env, 'PUT', '/v2/match/2026-01-04', {
    match: { date: '2026-01-04', quarters: [{ opponentScore: 3 }] },
    baseVersion: 0,
  })
  assertStatus(two, 200)
  assert(two.json.match.quarters.length === 4, '4개로 채움')
  assert(two.json.match.quarters[0].opponentScore === 3, '기존 값 유지')
  assertEqual(two.json.match.quarters[1], emptyQuarter())
  assert(two.json.match.opponent === '' && typeof two.json.match.attendance === 'object', '기본값')

  const six = await call(env, 'PUT', '/v2/match/2026-01-11', {
    match: { quarters: Array.from({ length: 6 }, () => emptyQuarter()) },
    baseVersion: 0,
  })
  assertStatus(six, 200)
  assert(six.json.match.quarters.length === 4, '4개로 자름')
  assert(six.json.match.date === '2026-01-11', 'date를 경로에서 채움')
})

await test('match 날짜 검증: 실날짜가 아니면 400', async () => {
  const env = makeEnv()
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '2023-02-29', 'not-a-date', '2026-2-3', '20261213']) {
    assertStatus(await call(env, 'GET', `/v2/match/${bad}`), 400, `GET ${bad}`)
    assertStatus(
      await call(env, 'PATCH', `/v2/match/${bad}`, { mutationId: 'm1', patch: { opponent: 'x' } }),
      400,
      `PATCH ${bad}`,
    )
  }
  assertStatus(await call(env, 'GET', '/v2/match/2024-02-29'), 200, '윤년 2/29 허용')
})

await test('match 검증: positions/stats/attendance/playOverride/opponent 범위', async () => {
  const env = makeEnv()
  const put = (match) => call(env, 'PUT', '/v2/match/2026-12-13', { match, baseVersion: 0 })
  const q = (over) => ({ quarters: [{ ...emptyQuarter(), ...over }] })

  assertStatus(await put(q({ positions: { p1: { x: 101, y: 50 } } })), 400, 'x 범위 초과')
  assertStatus(await put(q({ positions: { p1: { x: '50', y: 50 } } })), 400, 'x 문자열')
  assertStatus(await put(q({ positions: { p1: { x: 50 } } })), 400, 'y 누락')
  assertStatus(await put(q({ opponentScore: 100 })), 400, 'opponentScore 초과')
  assertStatus(await put(q({ opponentScore: 1.5 })), 400, 'opponentScore 소수')
  assertStatus(await put(q({ stats: { p1: { g: -1, a: 0 } } })), 400, 'stats 음수')
  assertStatus(await put(q({ stats: { p1: { g: 0, a: 100 } } })), 400, 'stats 초과')
  assertStatus(await put(q({ playOverride: { p1: 0.3 } })), 400, 'playOverride 0.3')
  assertStatus(await put({ attendance: { p1: 0 } }), 400, 'attendance seq 0')
  assertStatus(await put({ attendance: { p1: -2 } }), 400, 'attendance seq 음수')
  assertStatus(await put({ opponent: '가'.repeat(101) }), 400, 'opponent 길이')
  assertStatus(await put({ date: '2026-12-14' }), 400, 'date 불일치')
  assertStatus(await put({ quarters: 'nope' }), 400, 'quarters 타입')
  // 경계값은 허용
  assertStatus(
    await put({
      attendance: { p1: 1 },
      quarters: [
        {
          positions: { p1: { x: 0, y: 100 } },
          opponentScore: 99,
          stats: { p1: { g: 99, a: 0 } },
          playOverride: { p1: 1, p2: 0 },
        },
      ],
    }),
    200,
    '경계값 허용',
  )
})

// ---------------------------------------------------------------------------
// PATCH 병합 / ops / dedupe
// ---------------------------------------------------------------------------

await test('PATCH: 없으면 빈 match 생성 후 patch 적용', async () => {
  const env = makeEnv()
  const res = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm1',
    patch: { opponent: '상대FC', attendance: { p1: 1, p2: 2 } },
  })
  assertStatus(res, 200)
  assert(res.json.ok === true && res.json.version === 1 && res.json.deduped === false, 'PATCH 응답')
  assert(res.json.match.opponent === '상대FC', 'opponent 적용')
  assertEqual(res.json.match.attendance, { p1: 1, p2: 2 })
  assert(res.json.match.quarters.length === 4, 'quarters 4개')
  assertEqual(res.json.match.mutationIds, ['m1'])
})

await test('PATCH 깊은 병합: 중첩 객체 병합, null은 키 삭제, 배열은 교체', async () => {
  const env = makeEnv()
  await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm1',
    patch: { opponent: '상대FC', attendance: { p1: 1, p2: 2, p3: 3 } },
  })
  const merged = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm2',
    patch: { attendance: { p2: null, p4: 4 } },
  })
  assertStatus(merged, 200)
  assert(merged.json.version === 2, 'version 증가')
  assertEqual(merged.json.match.attendance, { p1: 1, p3: 3, p4: 4 })
  assert(merged.json.match.opponent === '상대FC', '건드리지 않은 필드 유지')

  const quarters = [emptyQuarter(), emptyQuarter(), emptyQuarter(), emptyQuarter()]
  quarters[0].positions = { p1: { x: 10, y: 20 } }
  const replaced = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm3',
    patch: { quarters },
  })
  assertStatus(replaced, 200)
  assertEqual(replaced.json.match.quarters[0].positions, { p1: { x: 10, y: 20 } })

  const cleared = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm4',
    patch: { opponent: null },
  })
  assertStatus(cleared, 200)
  assert(cleared.json.match.opponent === '', 'null 삭제 후 기본값으로 정규화')
})

await test('PATCH 잘못된 patch는 400이고 저장/버전/mutation 기록이 남지 않는다', async () => {
  const env = makeEnv()
  await call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId: 'm1', patch: { opponent: '상대FC' } })
  const bad = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm2',
    patch: { attendance: { p1: 0 } },
  })
  assertStatus(bad, 400)
  const get = await call(env, 'GET', '/v2/match/2026-12-13')
  assert(get.json.version === 1, 'version 그대로')
  assertEqual(get.json.match.mutationIds, ['m1'])
  // 같은 mutationId로 고쳐서 다시 보내면 적용된다
  const retry = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm2',
    patch: { attendance: { p1: 1 } },
  })
  assertStatus(retry, 200)
  assert(retry.json.version === 2 && retry.json.deduped === false, '재시도 적용')
})

await test('ops stat/opponentScore 증감과 0..99 클램프', async () => {
  const env = makeEnv()
  // 구 클라이언트처럼 patch: null 을 함께 보내도 ops가 적용돼야 한다
  const patch = (mutationId, ops) => call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId, patch: null, ops })

  let res = await patch('m1', [
    { type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: 1 },
    { type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: 1 },
    { type: 'stat', quarter: 0, playerId: 'p1', field: 'a', delta: 1 },
    { type: 'opponentScore', quarter: 0, delta: 1 },
  ])
  assertStatus(res, 200)
  assertEqual(res.json.match.quarters[0].stats.p1, { g: 2, a: 1 })
  assert(res.json.match.quarters[0].opponentScore === 1, '상대 점수 +1')

  res = await patch('m2', [
    { type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: -1 },
    { type: 'stat', quarter: 1, playerId: 'p9', field: 'g', delta: -1 },
    { type: 'opponentScore', quarter: 1, delta: -1 },
  ])
  assertStatus(res, 200)
  assert(res.json.match.quarters[0].stats.p1.g === 1, '골 -1')
  assert(res.json.match.quarters[1].stats.p9.g === 0, '0 아래로 안 내려감')
  assert(res.json.match.quarters[1].opponentScore === 0, '상대 점수 0 클램프')

  // 99에서 +1 해도 99
  await call(env, 'PUT', '/v2/match/2026-12-20', {
    match: { quarters: [{ ...emptyQuarter(), opponentScore: 99, stats: { p1: { g: 99, a: 0 } } }] },
    baseVersion: 0,
  })
  res = await call(env, 'PATCH', '/v2/match/2026-12-20', {
    mutationId: 'm1',
    ops: [
      { type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: 1 },
      { type: 'opponentScore', quarter: 0, delta: 1 },
    ],
  })
  assertStatus(res, 200)
  assert(res.json.match.quarters[0].stats.p1.g === 99, '골 99 클램프')
  assert(res.json.match.quarters[0].opponentScore === 99, '상대 점수 99 클램프')
})

await test('ops 검증: 잘못된 quarter/delta/field/type은 400', async () => {
  const env = makeEnv()
  const patch = (ops) => call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId: 'm1', ops })
  assertStatus(await patch([{ type: 'stat', quarter: 4, playerId: 'p1', field: 'g', delta: 1 }]), 400, 'quarter 4')
  assertStatus(await patch([{ type: 'stat', quarter: -1, playerId: 'p1', field: 'g', delta: 1 }]), 400, 'quarter -1')
  assertStatus(await patch([{ type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: 2 }]), 400, 'delta 2')
  assertStatus(await patch([{ type: 'stat', quarter: 0, playerId: 'p1', field: 'x', delta: 1 }]), 400, 'field x')
  assertStatus(await patch([{ type: 'stat', quarter: 0, field: 'g', delta: 1 }]), 400, 'playerId 누락')
  assertStatus(await patch([{ type: 'unknown', quarter: 0, delta: 1 }]), 400, 'type unknown')
  assertStatus(await patch('nope'), 400, 'ops 타입')
})

await test('PATCH patch+ops 동시: patch 병합 후 ops 적용', async () => {
  const env = makeEnv()
  const res = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm1',
    patch: { opponent: '상대FC' },
    ops: [{ type: 'stat', quarter: 2, playerId: 'p1', field: 'g', delta: 1 }],
  })
  assertStatus(res, 200)
  assert(res.json.match.opponent === '상대FC', 'patch 적용')
  assert(res.json.match.quarters[2].stats.p1.g === 1, 'ops 적용')
})

await test('mutationId dedupe: 같은 id 재전송은 재적용 없이 현재 상태 반환', async () => {
  const env = makeEnv()
  const body = {
    mutationId: 'dup-1',
    ops: [{ type: 'stat', quarter: 0, playerId: 'p1', field: 'g', delta: 1 }],
  }
  const first = await call(env, 'PATCH', '/v2/match/2026-12-13', body)
  assertStatus(first, 200)
  assert(first.json.version === 1 && first.json.deduped === false, '첫 적용')

  const second = await call(env, 'PATCH', '/v2/match/2026-12-13', body)
  assertStatus(second, 200)
  assert(second.json.deduped === true, 'deduped 표시')
  assert(second.json.version === 1, 'version 증가 없음')
  assert(second.json.match.quarters[0].stats.p1.g === 1, '골 중복 증가 없음')
  assert(second.json.updatedAt === first.json.updatedAt, 'updatedAt 그대로')

  const third = await call(env, 'PATCH', '/v2/match/2026-12-13', { ...body, mutationId: 'dup-2' })
  assert(third.json.version === 2 && third.json.match.quarters[0].stats.p1.g === 2, '다른 id는 적용')
})

await test('mutationIds는 최근 100개만 보관', async () => {
  const env = makeEnv()
  for (let i = 0; i < 105; i += 1) {
    const res = await call(env, 'PATCH', '/v2/match/2026-12-13', {
      mutationId: `m${i}`,
      ops: [{ type: 'opponentScore', quarter: 0, delta: 1 }],
    })
    assertStatus(res, 200)
  }
  const get = await call(env, 'GET', '/v2/match/2026-12-13')
  assert(get.json.version === 105, 'version 105')
  assert(get.json.match.mutationIds.length === 100, '100개 보관')
  assert(get.json.match.mutationIds[0] === 'm5', '오래된 것부터 밀려남')
  assert(get.json.match.mutationIds[99] === 'm104', '최신 유지')
  // 밀려난 id는 다시 적용되고, 보관 중인 id는 dedupe된다
  const evicted = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm0',
    patch: { opponent: '다시' },
  })
  assert(evicted.json.deduped === false, '밀려난 id 재적용')
  const kept = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm104',
    patch: { opponent: '중복' },
  })
  assert(kept.json.deduped === true, '보관 중인 id dedupe')
})

await test('PATCH 검증: mutationId 누락, patch/ops 둘 다 없음', async () => {
  const env = makeEnv()
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', { patch: { opponent: 'x' } }), 400, 'mutationId 누락')
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId: '' , patch: {} }), 400, 'mutationId 빈 문자열')
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId: 'm1' }), 400, 'patch/ops 없음')
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', { mutationId: 'm1', patch: [] }), 400, 'patch 배열')
})

// ---------------------------------------------------------------------------
// 연도 목록
// ---------------------------------------------------------------------------

await test('GET /v2/matches?year: 해당 연도만 날짜순 (KV 페이지네이션 포함)', async () => {
  const env = makeEnv({ pageSize: 2 })
  const create = (date, opponent) =>
    call(env, 'PUT', `/v2/match/${date}`, { match: { date, opponent }, baseVersion: 0 })
  await create('2026-03-01', 'C')
  await create('2025-12-31', '작년')
  await create('2026-01-04', 'A')
  await create('2027-01-03', '내년')
  await create('2026-02-01', 'B')
  await call(env, 'PUT', '/v2/roster', { roster: sampleRoster(), baseVersion: 0 })
  await call(env, 'PUT', '/state', { players: [] })

  const res = await call(env, 'GET', '/v2/matches?year=2026')
  assertStatus(res, 200)
  assertEqual(
    res.json.matches.map((entry) => entry.match.date),
    ['2026-01-04', '2026-02-01', '2026-03-01'],
  )
  assertEqual(
    res.json.matches.map((entry) => entry.match.opponent),
    ['A', 'B', 'C'],
  )
  assert(res.json.matches.every((entry) => entry.version === 1 && entry.updatedAt > 0), 'version/updatedAt 포함')

  const empty = await call(env, 'GET', '/v2/matches?year=2030')
  assertStatus(empty, 200)
  assertEqual(empty.json, { matches: [] })
})

await test('GET /v2/matches year 검증', async () => {
  const env = makeEnv()
  assertStatus(await call(env, 'GET', '/v2/matches'), 400, 'year 누락')
  assertStatus(await call(env, 'GET', '/v2/matches?year=26'), 400, 'year 2자리')
  assertStatus(await call(env, 'GET', '/v2/matches?year=abcd'), 400, 'year 문자')
  assertStatus(await call(env, 'GET', '/v2/matches?year=2026-01'), 400, 'year 형식')
  assertStatus(await call(env, 'GET', '/v2/matches?year=0000'), 400, 'year 0000')
})

// ---------------------------------------------------------------------------
// 오염 키 / 크기 / JSON 검증
// ---------------------------------------------------------------------------

await test('프로토타입 오염 키 재귀 거부', async () => {
  const env = makeEnv()
  assertStatus(
    await call(env, 'PATCH', '/v2/match/2026-12-13', '{"mutationId":"m1","patch":{"__proto__":{"polluted":1}}}'),
    400,
    'patch __proto__',
  )
  assertStatus(
    await call(env, 'PATCH', '/v2/match/2026-12-13', '{"mutationId":"m1","patch":{"attendance":{"p1":1},"x":{"constructor":1}}}'),
    400,
    '중첩 constructor',
  )
  assertStatus(
    await call(env, 'PUT', '/v2/roster', '{"roster":[{"id":"p1","name":"가","prototype":1}],"baseVersion":0}'),
    400,
    'roster prototype',
  )
  assertStatus(
    await call(env, 'PUT', '/state', '{"players":[{"__proto__":{"polluted":1}}]}'),
    400,
    '레거시 __proto__',
  )
  assert({}.polluted === undefined, '프로토타입 오염 없음')
})

await test('본문 크기 상한 256KB: 실제 본문과 content-length 모두 검사', async () => {
  const env = makeEnv()
  const big = JSON.stringify({
    mutationId: 'm1',
    patch: { opponent: 'x'.repeat(300 * 1024) },
  })
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', big), 400, '실제 본문 초과')

  const declared = await call(
    env,
    'PATCH',
    '/v2/match/2026-12-13',
    { mutationId: 'm1', patch: { opponent: 'x' } },
    { 'Content-Length': String(300 * 1024) },
  )
  assertStatus(declared, 400, 'content-length 초과 선언')

  // 상한 아래 정상 본문은 통과 (opponent 길이 제한에 걸리지 않게 attendance 사용)
  const attendance = {}
  for (let i = 0; i < 500; i += 1) attendance[`player-${i}`] = i + 1
  const ok = await call(env, 'PATCH', '/v2/match/2026-12-13', {
    mutationId: 'm2',
    patch: { attendance },
  })
  assertStatus(ok, 200, '정상 크기 통과')
})

await test('JSON 파싱 실패/객체가 아닌 본문은 400', async () => {
  const env = makeEnv()
  assertStatus(await call(env, 'PUT', '/v2/roster', '{not json'), 400, '깨진 JSON')
  assertStatus(await call(env, 'PUT', '/v2/roster', '[1,2,3]'), 400, '배열 본문')
  assertStatus(await call(env, 'PUT', '/v2/roster', ''), 400, '빈 본문')
  assertStatus(await call(env, 'PATCH', '/v2/match/2026-12-13', 'null'), 400, 'null 본문')
})

// ---------------------------------------------------------------------------
// 라우팅
// ---------------------------------------------------------------------------

await test('알 수 없는 경로는 404, 잘못된 메서드는 405', async () => {
  const env = makeEnv()
  assertStatus(await call(env, 'GET', '/nope'), 404)
  assertStatus(await call(env, 'GET', '/v2/unknown'), 404)
  assertStatus(await call(env, 'DELETE', '/v2/roster'), 405)
  assertStatus(await call(env, 'POST', '/v2/match/2026-12-13', {}), 405)
  assertStatus(await call(env, 'PUT', '/v2/matches?year=2026', {}), 405)
  assertStatus(await call(env, 'DELETE', '/state'), 405)
})

// ---------------------------------------------------------------------------
// 동시 저장 (#20)
// ---------------------------------------------------------------------------

await test('#20 동시 PATCH: 같은 버전에서 출발해도 모든 변경이 남고 버전이 겹치지 않는다', async () => {
  const env = makeEnv()
  const date = '2026-12-13'
  assertStatus(
    await call(env, 'PUT', `/v2/match/${date}`, {
      match: { date, opponent: '', attendance: {}, quarters: [] },
      baseVersion: 0,
    }),
    200,
  )
  // 두 기기가 같은 baseVersion(1)을 들고 서로 다른 쿼터를 동시에 바꿨다.
  const writes = [0, 1, 2, 3, 4].map((i) =>
    call(env, 'PATCH', `/v2/match/${date}`, {
      mutationId: `burst-${i}`,
      baseVersion: 1,
      ops: [{ type: 'opponentScore', quarter: i % 4, delta: 1 }],
      patch: { opponent: `상대${i}` },
    }),
  )
  const results = await Promise.all(writes)
  for (const res of results) assertStatus(res, 200)

  const versions = results.map((r) => r.json.version)
  assertEqual(new Set(versions).size, versions.length, `버전이 겹쳤다: ${versions.join(',')}`)
  for (let i = 1; i < versions.length; i += 1) {
    assert(versions[i] > versions[i - 1], `버전이 증가하지 않았다: ${versions.join(',')}`)
  }

  const after = await call(env, 'GET', `/v2/match/${date}`)
  const sum = after.json.match.quarters.reduce((n, q) => n + q.opponentScore, 0)
  // 다섯 번의 증감이 하나도 유실되지 않아야 한다
  assertEqual(sum, 5, `상대 점수 합계 유실: ${sum}`)
  // patch도 마지막 요청의 값으로 남아 있다(덮어쓴 흔적이 아니라 순서대로 적용)
  assert(after.json.match.opponent.startsWith('상대'), after.json.match.opponent)
})

await test('#20 PATCH baseVersion이 서버보다 뒤처지면 conflicted=true 로 알린다', async () => {
  const env = makeEnv()
  const date = '2026-12-13'
  await call(env, 'PUT', `/v2/match/${date}`, {
    match: { date, quarters: [] },
    baseVersion: 0,
  })
  const first = await call(env, 'PATCH', `/v2/match/${date}`, {
    mutationId: 'a',
    baseVersion: 1,
    ops: [{ type: 'opponentScore', quarter: 0, delta: 1 }],
  })
  assertStatus(first, 200)
  assertEqual(first.json.conflicted, false, '내 버전에서 시작했으니 충돌 아님')

  const stale = await call(env, 'PATCH', `/v2/match/${date}`, {
    mutationId: 'b',
    baseVersion: 1,
    ops: [{ type: 'opponentScore', quarter: 0, delta: 1 }],
  })
  assertStatus(stale, 200, '증감은 병합해서 200')
  assertEqual(stale.json.conflicted, true, '다른 기기 변경 감지')
  assert(stale.json.version > first.json.version, '버전은 항상 증가')
  assertEqual(stale.json.match.quarters[0].opponentScore, 2, '양쪽 증감 모두 반영')
})

await test('#20 동시 PUT: 진 쪽은 409로 되돌려 조용히 덮어쓰지 않는다', async () => {
  const env = makeEnv()
  const date = '2026-12-13'
  await call(env, 'PUT', `/v2/match/${date}`, { match: { date, quarters: [] }, baseVersion: 0 })
  const [a, b] = await Promise.all([
    call(env, 'PUT', `/v2/match/${date}`, { match: { date, opponent: 'A', quarters: [] }, baseVersion: 1 }),
    call(env, 'PUT', `/v2/match/${date}`, { match: { date, opponent: 'B', quarters: [] }, baseVersion: 1 }),
  ])
  const statuses = [a.status, b.status].sort()
  assertEqual(statuses, [200, 409], `동시 PUT 결과 ${statuses.join(',')}`)
})

// ---------------------------------------------------------------------------

await test('교체 페어: pairs 저장·좌표 한 자리 정규화·1~4쿼터 모두 검증', async () => {
  const env = makeEnv()
  const q = (extra) => ({ ...emptyQuarter(), ...extra })
  const match = {
    date: '2026-12-14',
    opponent: '',
    attendance: { a: 1, b: 2, c: 3 },
    quarters: [
      q({ positions: { a: { x: 50, y: 70 }, b: { x: 10, y: 90 }, c: { x: 30, y: 60 } }, pairs: [['a', 'b']] }),
      q({ positions: { a: { x: 50, y: 70 }, c: { x: 30, y: 60 } }, pairs: [['a', 'c']] }),
      q({ positions: { b: { x: 40, y: 70 }, c: { x: 30, y: 60 } }, pairs: [['b', 'c']] }),
      q({ positions: { a: { x: 40, y: 70 }, b: { x: 44, y: 72 } }, pairs: [['a', 'b']] }),
    ],
  }
  const res = await call(env, 'PUT', '/v2/match/2026-12-14', { match, baseVersion: 0 })
  assertStatus(res, 200)
  for (let i = 0; i < 4; i += 1) {
    const qq = res.json.match.quarters[i]
    assert(Array.isArray(qq.pairs) && qq.pairs.length === 1, `${i + 1}Q pair saved`)
    const [base, sub] = qq.pairs[0]
    assertEqual(qq.positions[sub], qq.positions[base])
  }
  const read = await call(env, 'GET', '/v2/match/2026-12-14')
  assertStatus(read, 200)
  assertEqual(read.json.match.quarters[2].pairs, [['b', 'c']])
})

await test('교체 페어: 형식 오류는 400, 배치 없는 선수 페어는 조용히 제거', async () => {
  const env = makeEnv()
  const put = (quarters) =>
    call(env, 'PUT', '/v2/match/2026-12-15', {
      match: { date: '2026-12-15', opponent: '', attendance: { a: 1, b: 2 }, quarters },
      baseVersion: 0,
    })
  const ok = await put([{ positions: { a: { x: 50, y: 70 } }, pairs: [['a', 'b']] }])
  assertStatus(ok, 200)
  assertEqual(ok.json.match.quarters[0].pairs, []) // 배치 없는 b → 페어만 제거
  let version = ok.json.version

  const bad = [
    [['a', 'a']], // 같은 선수
    [['a']], // 길이 1
    [['a', 'b', 'c']], // 길이 3
    [[1, 2]], // 문자열 아님
    [['a', 'b'], ['a', 'b']], // 중복
    'nope', // 배열 아님
  ]
  for (const pairs of bad) {
    const res = await call(env, 'PUT', '/v2/match/2026-12-15', {
      match: {
        date: '2026-12-15',
        opponent: '',
        attendance: { a: 1, b: 2 },
        quarters: [{ positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 } }, pairs }],
      },
      baseVersion: version,
    })
    assert(res.status === 400, `pairs ${JSON.stringify(pairs)} → ${res.status}`)
  }
})

await test('교체 페어: PATCH 로 추가/해제되고 배열은 통째로 교체된다', async () => {
  const env = makeEnv()
  const base = {
    date: '2026-12-16',
    opponent: '',
    attendance: { a: 1, b: 2 },
    quarters: [
      { positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 } }, opponentScore: 0, stats: {}, playOverride: {}, pairs: [] },
      emptyQuarter(),
      emptyQuarter(),
      emptyQuarter(),
    ],
  }
  await call(env, 'PUT', '/v2/match/2026-12-16', { match: base, baseVersion: 0 })
  // 실제 클라이언트는 quarters 배열을 통째로 보낸다(diffPatch: 배열은 교체)
  const add = await call(env, 'PATCH', '/v2/match/2026-12-16', {
    mutationId: 'm-pair-1',
    patch: {
      quarters: [
        { positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 } }, opponentScore: 0, stats: {}, playOverride: {}, pairs: [['a', 'b']] },
        emptyQuarter(),
        emptyQuarter(),
        emptyQuarter(),
      ],
    },
  })
  assertStatus(add, 200)
  assertEqual(add.json.match.quarters[0].pairs, [['a', 'b']])
  const drop = await call(env, 'PATCH', '/v2/match/2026-12-16', {
    mutationId: 'm-pair-2',
    patch: {
      quarters: [
        { positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 } }, opponentScore: 0, stats: {}, playOverride: {}, pairs: [] },
        emptyQuarter(),
        emptyQuarter(),
        emptyQuarter(),
      ],
    },
  })
  assertStatus(drop, 200)
  assertEqual(drop.json.match.quarters[0].pairs, [])
})

await test('교체 페어: 구버전 클라이언트가 pairs 없이 quarters 를 보내도 페어가 유지된다', async () => {
  const env = makeEnv()
  const base = {
    date: '2026-12-17',
    opponent: '',
    attendance: { a: 1, b: 2, c: 3 },
    quarters: [
      {
        positions: { a: { x: 50, y: 70 }, b: { x: 50, y: 70 }, c: { x: 20, y: 80 } },
        opponentScore: 0,
        stats: {},
        playOverride: {},
        pairs: [['a', 'b']],
      },
      emptyQuarter(),
      emptyQuarter(),
      emptyQuarter(),
    ],
  }
  await call(env, 'PUT', '/v2/match/2026-12-17', { match: base, baseVersion: 0 })
  // 구버전 앱: pairs 키 없이 좌표만 바꿔 보낸다
  const oldClient = {
    quarters: [
      { positions: { a: { x: 40, y: 66 }, b: { x: 50, y: 70 }, c: { x: 20, y: 80 } }, opponentScore: 0, stats: {}, playOverride: {} },
      emptyQuarter(),
      emptyQuarter(),
      emptyQuarter(),
    ],
  }
  const res = await call(env, 'PATCH', '/v2/match/2026-12-17', { mutationId: 'old-1', patch: oldClient })
  assertStatus(res, 200)
  assertEqual(res.json.match.quarters[0].pairs, [['a', 'b']], 'old client keeps pairs')
  // 페어는 한 자리: 좌표가 기준선수 자리로 맞춰진다
  assertEqual(res.json.match.quarters[0].positions.b, { x: 40, y: 66 })
  // 새 클라이언트는 pairs: [] 로 페어를 지운다
  const cleared = await call(env, 'PATCH', '/v2/match/2026-12-17', {
    mutationId: 'new-1',
    patch: {
      quarters: [
        { positions: { a: { x: 40, y: 66 }, b: { x: 50, y: 70 }, c: { x: 20, y: 80 } }, opponentScore: 0, stats: {}, playOverride: {}, pairs: [] },
        emptyQuarter(),
        emptyQuarter(),
        emptyQuarter(),
      ],
    },
  })
  assertStatus(cleared, 200)
  assertEqual(cleared.json.match.quarters[0].pairs, [])
})

await test('KV 쓰기 한도 초과(429) 에러는 500 대신 429로 반환한다', async () => {
  const env = makeEnv()
  env.T_BOARD_KV.put = async () => {
    throw new Error('KV PUT failed: 429 Too Many Requests')
  }
  const res = await call(env, 'PATCH', '/v2/match/2026-12-17', {
    mutationId: 'quota-1',
    patch: { opponent: '한도FC' },
  })
  assertStatus(res, 429)
})

console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) {
  console.log(`실패: ${failures.join(', ')}`)
  process.exit(1)
}
