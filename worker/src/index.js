// T-Board 작전판 동기화용 Cloudflare Worker (KV 기반)
//
// 레거시 API (호환 유지):
//   GET /state, PUT /state            — KV 키 board:default, { players, updatedAt }
//
// v2 API:
//   GET   /v2/roster                  — 명단 조회. 없으면 { roster: null, version: 0, updatedAt: 0 }
//   PUT   /v2/roster                  — { roster, baseVersion } 낙관적 잠금. 버전 불일치 시 409
//   GET   /v2/match/:date             — 경기 조회. 없으면 { match: null, version: 0, updatedAt: 0 }
//   PUT   /v2/match/:date             — { match, baseVersion } 낙관적 잠금 (생성/마이그레이션용)
//   PATCH /v2/match/:date             — { mutationId, patch?, ops? } 깊은 병합 + 증감 연산.
//                                       baseVersion 없이 병합 적용해 동시 수정 시 증감 손실을 막고,
//                                       mutationId 중복(최근 100개)은 재적용하지 않는다.
//   GET   /v2/matches?year=YYYY       — 해당 연도 경기 전체, 날짜순
//
// KV 키: board:default (레거시), roster:v2, match:YYYY-MM-DD
// v2 저장 값: { roster|match, version, updatedAt }

const STATE_KEY = 'board:default'
const ROSTER_KEY = 'roster:v2'
const MATCH_PREFIX = 'match:'

const MAX_BODY_BYTES = 256 * 1024
const MAX_ROSTER_SIZE = 200
const MAX_ID_LENGTH = 64
const MAX_NAME_LENGTH = 100
const MAX_OPPONENT_LENGTH = 100
const MAX_MUTATION_ID_LENGTH = 128
const MAX_MUTATION_IDS = 100
const MAX_MAP_ENTRIES = 500
const MAX_OPS = 100
const MAX_LEGACY_PLAYERS = 1000
const MAX_JSON_DEPTH = 100

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
}

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function badRequest(message) {
  throw new HttpError(400, message)
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value))
}

// ---------------------------------------------------------------------------
// 입력 검증 공통
// ---------------------------------------------------------------------------

// 프로토타입 오염 키를 재귀적으로 거부한다.
function assertNoDangerousKeys(value, depth = 0) {
  if (depth > MAX_JSON_DEPTH) badRequest('JSON nesting too deep')
  if (Array.isArray(value)) {
    for (const item of value) assertNoDangerousKeys(item, depth + 1)
    return
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (DANGEROUS_KEYS.has(key)) badRequest(`Forbidden key: ${key}`)
      assertNoDangerousKeys(value[key], depth + 1)
    }
  }
}

// 본문 크기 상한(content-length와 실제 본문 모두)과 JSON 파싱을 검증한다.
async function readJsonBody(request) {
  const contentLength = request.headers.get('content-length')
  if (contentLength !== null) {
    const declared = Number(contentLength)
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      badRequest('Request body too large')
    }
  }

  const text = await request.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    badRequest('Request body too large')
  }

  let body
  try {
    body = JSON.parse(text)
  } catch {
    badRequest('Invalid JSON')
  }
  if (!isPlainObject(body)) badRequest('JSON object body required')
  assertNoDangerousKeys(body)
  return body
}

function assertBaseVersion(body) {
  const { baseVersion } = body
  if (!Number.isInteger(baseVersion) || baseVersion < 0) {
    badRequest('baseVersion must be a non-negative integer')
  }
  return baseVersion
}

function assertId(value, label = 'id') {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_ID_LENGTH) {
    badRequest(`${label} must be a string of 1..${MAX_ID_LENGTH} characters`)
  }
  return value
}

function assertMapEntries(map, label) {
  if (!isPlainObject(map)) badRequest(`${label} must be an object`)
  const keys = Object.keys(map)
  if (keys.length > MAX_MAP_ENTRIES) badRequest(`${label} has too many entries`)
  for (const key of keys) assertId(key, `${label} key`)
  return keys
}

function assertScore(value, label) {
  if (!Number.isInteger(value) || value < 0 || value > 99) {
    badRequest(`${label} must be an integer between 0 and 99`)
  }
  return value
}

// YYYY-MM-DD 형식의 실날짜인지 검증한다.
function assertValidDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) badRequest('date must be in YYYY-MM-DD format')
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) {
    badRequest('date is not a real calendar date')
  }
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
  if (day > daysInMonth) badRequest('date is not a real calendar date')
  return date
}

function assertValidYear(year) {
  if (typeof year !== 'string' || !/^\d{4}$/.test(year) || Number(year) < 1) {
    badRequest('year must be in YYYY format')
  }
  return year
}

// ---------------------------------------------------------------------------
// 명단 정규화/검증
// ---------------------------------------------------------------------------

function normalizeRoster(roster) {
  if (!Array.isArray(roster)) badRequest('roster must be an array')
  if (roster.length > MAX_ROSTER_SIZE) {
    badRequest(`roster must have at most ${MAX_ROSTER_SIZE} entries`)
  }
  const seen = new Set()
  return roster.map((entry) => {
    if (!isPlainObject(entry)) badRequest('roster entries must be objects')
    const id = assertId(entry.id, 'roster id')
    if (seen.has(id)) badRequest(`duplicate roster id: ${id}`)
    seen.add(id)
    if (
      typeof entry.name !== 'string' ||
      entry.name.length === 0 ||
      entry.name.length > MAX_NAME_LENGTH
    ) {
      badRequest(`roster name must be a string of 1..${MAX_NAME_LENGTH} characters`)
    }
    const guest = entry.guest === undefined ? false : entry.guest
    const hidden = entry.hidden === undefined ? false : entry.hidden
    if (typeof guest !== 'boolean') badRequest('roster guest must be a boolean')
    if (typeof hidden !== 'boolean') badRequest('roster hidden must be a boolean')
    // 알려진 필드는 정규화하고, 그 외 필드는 그대로 보존한다(전방 호환).
    return { ...entry, id, name: entry.name, guest, hidden }
  })
}

// ---------------------------------------------------------------------------
// 경기 정규화/검증
// ---------------------------------------------------------------------------

function normalizeQuarter(quarter) {
  if (quarter === null || quarter === undefined) quarter = {}
  if (!isPlainObject(quarter)) badRequest('each quarter must be an object')

  const positions = quarter.positions === undefined ? {} : quarter.positions
  for (const playerId of assertMapEntries(positions, 'positions')) {
    const pos = positions[playerId]
    if (!isPlainObject(pos)) badRequest('positions values must be objects')
    for (const axis of ['x', 'y']) {
      const value = pos[axis]
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
        badRequest(`positions ${axis} must be a number between 0 and 100`)
      }
    }
    positions[playerId] = { ...pos, x: pos.x, y: pos.y }
  }

  const opponentScore =
    quarter.opponentScore === undefined ? 0 : assertScore(quarter.opponentScore, 'opponentScore')

  const stats = quarter.stats === undefined ? {} : quarter.stats
  for (const playerId of assertMapEntries(stats, 'stats')) {
    const entry = stats[playerId]
    if (!isPlainObject(entry)) badRequest('stats values must be objects')
    const g = entry.g === undefined ? 0 : assertScore(entry.g, 'stats g')
    const a = entry.a === undefined ? 0 : assertScore(entry.a, 'stats a')
    stats[playerId] = { ...entry, g, a }
  }

  const playOverride = quarter.playOverride === undefined ? {} : quarter.playOverride
  for (const playerId of assertMapEntries(playOverride, 'playOverride')) {
    const value = playOverride[playerId]
    if (value !== 0 && value !== 0.5 && value !== 1) {
      badRequest('playOverride values must be 0, 0.5 or 1')
    }
  }

  // 교체 페어 [[기준선수, 교체선수], ...] — 한 자리에 2명.
  // 형식이 틀린 값은 400 으로 거부하고, 배치가 없는 선수를 가리키는 페어는
  // 예전/구버전 클라이언트가 배치를 지운 경우이므로 조용히 뺀다(저장을 막지 않는다).
  const rawPairs = quarter.pairs === undefined ? [] : quarter.pairs
  if (!Array.isArray(rawPairs)) badRequest('pairs must be an array')
  if (rawPairs.length > MAX_MAP_ENTRIES) badRequest('pairs has too many entries')
  const paired = new Set()
  const pairs = []
  for (const pair of rawPairs) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      badRequest('each pair must be an array of 2 player ids')
    }
    const base = assertId(pair[0], 'pair id')
    const sub = assertId(pair[1], 'pair id')
    if (base === sub) badRequest('pair ids must differ')
    if (paired.has(base) || paired.has(sub)) {
      badRequest('a player can be in at most one pair')
    }
    if (!positions[base] || !positions[sub]) continue
    paired.add(base)
    paired.add(sub)
    // 페어는 한 자리: 교체 선수 좌표를 기준선수 자리로 맞춘다
    positions[sub] = { ...positions[base], x: positions[base].x, y: positions[base].y }
    pairs.push([base, sub])
  }

  return { ...quarter, positions, opponentScore, stats, playOverride, pairs }
}

function normalizeMutationIds(mutationIds) {
  if (mutationIds === undefined) return []
  if (!Array.isArray(mutationIds)) badRequest('mutationIds must be an array')
  if (mutationIds.length > MAX_MUTATION_IDS * 10) badRequest('mutationIds has too many entries')
  const seen = new Set()
  const result = []
  for (const id of mutationIds) {
    if (typeof id !== 'string' || id.length === 0 || id.length > MAX_MUTATION_ID_LENGTH) {
      badRequest(`mutationIds entries must be strings of 1..${MAX_MUTATION_ID_LENGTH} characters`)
    }
    if (!seen.has(id)) {
      seen.add(id)
      result.push(id)
    }
  }
  return result.slice(-MAX_MUTATION_IDS)
}

// 경기를 검증하고 quarters를 정확히 4개로 정규화한다(부족하면 채우고, 넘치면 자른다).
function normalizeMatch(input, date) {
  if (!isPlainObject(input)) badRequest('match must be an object')
  if (input.date !== undefined && input.date !== date) {
    badRequest('match date must match the path date')
  }

  const opponent = input.opponent === undefined ? '' : input.opponent
  if (typeof opponent !== 'string' || opponent.length > MAX_OPPONENT_LENGTH) {
    badRequest(`opponent must be a string of at most ${MAX_OPPONENT_LENGTH} characters`)
  }

  const attendance = input.attendance === undefined ? {} : input.attendance
  for (const playerId of assertMapEntries(attendance, 'attendance')) {
    const seq = attendance[playerId]
    if (!Number.isInteger(seq) || seq < 1 || seq > 10000) {
      badRequest('attendance seq must be a positive integer')
    }
  }

  const rawQuarters = input.quarters === undefined ? [] : input.quarters
  if (!Array.isArray(rawQuarters)) badRequest('quarters must be an array')
  const quarters = rawQuarters.slice(0, 4).map(normalizeQuarter)
  while (quarters.length < 4) quarters.push(normalizeQuarter({}))

  return {
    ...input,
    date,
    opponent,
    attendance,
    quarters,
    mutationIds: normalizeMutationIds(input.mutationIds),
  }
}

function emptyMatch(date) {
  return normalizeMatch({ date }, date)
}

// 깊은 병합: 객체는 재귀 병합, null은 키 삭제, 배열/원시값은 교체.
function deepMerge(target, patch) {
  for (const key of Object.keys(patch)) {
    if (DANGEROUS_KEYS.has(key)) badRequest(`Forbidden key: ${key}`)
    const value = patch[key]
    if (value === null) {
      delete target[key]
    } else if (isPlainObject(value) && isPlainObject(target[key])) {
      deepMerge(target[key], value)
    } else {
      target[key] = clone(value)
    }
  }
  return target
}

function assertOps(ops) {
  if (!Array.isArray(ops)) badRequest('ops must be an array')
  if (ops.length > MAX_OPS) badRequest(`ops must have at most ${MAX_OPS} entries`)
  for (const op of ops) {
    if (!isPlainObject(op)) badRequest('each op must be an object')
    if (!Number.isInteger(op.quarter) || op.quarter < 0 || op.quarter > 3) {
      badRequest('op quarter must be an integer between 0 and 3')
    }
    if (op.delta !== 1 && op.delta !== -1) badRequest('op delta must be 1 or -1')
    if (op.type === 'stat') {
      assertId(op.playerId, 'op playerId')
      if (op.field !== 'g' && op.field !== 'a') badRequest("op field must be 'g' or 'a'")
    } else if (op.type !== 'opponentScore') {
      badRequest("op type must be 'stat' or 'opponentScore'")
    }
  }
  return ops
}

function clampScore(value) {
  return Math.min(99, Math.max(0, value))
}

function applyOps(match, ops) {
  for (const op of ops) {
    const quarter = match.quarters[op.quarter]
    if (op.type === 'opponentScore') {
      quarter.opponentScore = clampScore(quarter.opponentScore + op.delta)
    } else {
      const entry = quarter.stats[op.playerId] || { g: 0, a: 0 }
      entry[op.field] = clampScore(entry[op.field] + op.delta)
      quarter.stats[op.playerId] = entry
    }
  }
}

// ---------------------------------------------------------------------------
// 키별 직렬화
//
// KV에는 compare-and-set이 없다. 두 기기가 거의 동시에 저장하면 둘 다 같은
// 버전을 읽고 같은 다음 버전으로 덮어써 한쪽 변경이 조용히 사라졌다(#20).
// 같은 키에 대한 읽기-수정-쓰기를 한 워커 인스턴스 안에서 줄 세워, 뒤에 온 요청은
// 앞 요청이 쓴 최신 상태를 다시 읽고 병합하게 한다.
// ---------------------------------------------------------------------------
const keyLocks = new Map()

function withKeyLock(key, fn) {
  const previous = keyLocks.get(key) || Promise.resolve()
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const tail = previous.then(() => gate)
  keyLocks.set(key, tail)
  return previous
    .then(fn)
    .finally(() => {
      release()
      if (keyLocks.get(key) === tail) keyLocks.delete(key)
    })
}

// ---------------------------------------------------------------------------
// KV 저장/조회
// ---------------------------------------------------------------------------

async function loadRecord(env, key, field, normalize) {
  const raw = await env.T_BOARD_KV.get(key)
  if (!raw) return null
  let record
  try {
    record = JSON.parse(raw)
  } catch {
    throw new HttpError(500, 'Stored data is corrupt')
  }
  if (
    !isPlainObject(record) ||
    !Number.isInteger(record.version) ||
    record.version < 1 ||
    typeof record.updatedAt !== 'number'
  ) {
    throw new HttpError(500, 'Stored data is corrupt')
  }
  let data
  try {
    data = normalize(record[field])
  } catch {
    throw new HttpError(500, 'Stored data is corrupt')
  }
  return { data, version: record.version, updatedAt: record.updatedAt }
}

async function saveRecord(env, key, field, data, previous, baseVersion = 0) {
  // 같은 버전 번호가 두 번 나오지 않게 항상 현재 버전보다 크게 올린다.
  const floor = Math.max(previous ? previous.version : 0, Number.isInteger(baseVersion) ? baseVersion : 0)
  const version = floor + 1
  // 같은 밀리초에 연속 저장돼도 updatedAt이 뒤로 가지 않게 한다.
  const updatedAt = Math.max(Date.now(), previous ? previous.updatedAt + 1 : 0)
  await env.T_BOARD_KV.put(key, JSON.stringify({ [field]: data, version, updatedAt }))
  return { data, version, updatedAt }
}

function loadRoster(env) {
  return loadRecord(env, ROSTER_KEY, 'roster', normalizeRoster)
}

function loadMatch(env, date) {
  return loadRecord(env, MATCH_PREFIX + date, 'match', (match) => normalizeMatch(match, date))
}

// ---------------------------------------------------------------------------
// 핸들러
// ---------------------------------------------------------------------------

async function handleLegacyState(request, env) {
  if (request.method === 'GET') {
    const raw = await env.T_BOARD_KV.get(STATE_KEY)
    if (!raw) return jsonResponse({ players: null, updatedAt: 0 })
    return new Response(raw, {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json; charset=utf-8' },
    })
  }
  if (request.method === 'PUT') {
    const body = await readJsonBody(request)
    if (!Array.isArray(body.players)) badRequest('players array required')
    if (body.players.length > MAX_LEGACY_PLAYERS) badRequest('players array too large')
    const payload = { players: body.players, updatedAt: Date.now() }
    await env.T_BOARD_KV.put(STATE_KEY, JSON.stringify(payload))
    return jsonResponse({ ok: true, updatedAt: payload.updatedAt })
  }
  return jsonResponse({ error: 'Method Not Allowed' }, 405)
}

async function handleRoster(request, env) {
  if (request.method === 'GET') {
    const record = await loadRoster(env)
    if (!record) return jsonResponse({ roster: null, version: 0, updatedAt: 0 })
    return jsonResponse({ roster: record.data, version: record.version, updatedAt: record.updatedAt })
  }
  if (request.method === 'PUT') {
    const body = await readJsonBody(request)
    const baseVersion = assertBaseVersion(body)
    return withKeyLock(ROSTER_KEY, async () => {
      const current = await loadRoster(env)
      const currentVersion = current ? current.version : 0
      if (baseVersion !== currentVersion) {
        return jsonResponse(
          { error: 'Version conflict', version: currentVersion, roster: current ? current.data : null },
          409,
        )
      }
      const roster = normalizeRoster(body.roster)
      const saved = await saveRecord(env, ROSTER_KEY, 'roster', roster, current, baseVersion)
      return jsonResponse({ ok: true, roster: saved.data, version: saved.version, updatedAt: saved.updatedAt })
    })
  }
  return jsonResponse({ error: 'Method Not Allowed' }, 405)
}

async function handleMatch(request, env, date) {
  assertValidDate(date)

  if (request.method === 'GET') {
    const record = await loadMatch(env, date)
    if (!record) return jsonResponse({ match: null, version: 0, updatedAt: 0 })
    return jsonResponse({ match: record.data, version: record.version, updatedAt: record.updatedAt })
  }

  if (request.method === 'PUT') {
    const body = await readJsonBody(request)
    const baseVersion = assertBaseVersion(body)
    return withKeyLock(MATCH_PREFIX + date, async () => {
      const current = await loadMatch(env, date)
      const currentVersion = current ? current.version : 0
      if (baseVersion !== currentVersion) {
        return jsonResponse(
          { error: 'Version conflict', version: currentVersion, match: current ? current.data : null },
          409,
        )
      }
      const match = normalizeMatch(body.match, date)
      const saved = await saveRecord(env, MATCH_PREFIX + date, 'match', match, current, baseVersion)
      return jsonResponse({ ok: true, match: saved.data, version: saved.version, updatedAt: saved.updatedAt })
    })
  }

  if (request.method === 'PATCH') {
    const body = await readJsonBody(request)
    const { mutationId, patch, ops } = body
    if (
      typeof mutationId !== 'string' ||
      mutationId.length === 0 ||
      mutationId.length > MAX_MUTATION_ID_LENGTH
    ) {
      badRequest(`mutationId must be a string of 1..${MAX_MUTATION_ID_LENGTH} characters`)
    }
    // 구 클라이언트가 patch: null 로 보내는 경우도 받아준다
    if (patch !== undefined && patch !== null && !isPlainObject(patch)) badRequest('patch must be an object')
    if (ops !== undefined && ops !== null) assertOps(ops)
    if ((patch === undefined || patch === null) && (ops === undefined || ops === null)) {
      badRequest('patch or ops required')
    }
    // 클라이언트가 마지막으로 본 버전(선택). 더 새 버전이면 conflicted 로 알려준다.
    const baseVersion = body.baseVersion === undefined ? null : assertBaseVersion(body)

    return withKeyLock(MATCH_PREFIX + date, async () => {
      const current = await loadMatch(env, date)
      const match = current ? current.data : emptyMatch(date)
      const currentVersion = current ? current.version : 0

      // 중복 mutation은 재적용하지 않고 현재 상태를 그대로 돌려준다.
      if (match.mutationIds.includes(mutationId)) {
        return jsonResponse({
          ok: true,
          match,
          version: currentVersion,
          updatedAt: current.updatedAt,
          deduped: true,
          conflicted: false,
        })
      }

      // patch를 먼저 병합한 뒤 ops 증감을 적용한다. mutationIds는 patch로 바꿀 수 없다.
      const merged = clone(match)
      if (patch !== undefined && patch !== null) {
        const { mutationIds: _ignored, ...rest } = patch
        // 구버전 클라이언트는 pairs 를 모른 채 quarters 배열을 통째로 보낸다.
        // 그대로 덮으면 다른 기기가 만든 교체 페어가 조용히 사라지므로,
        // pairs 키가 아예 없는 쿼터는 지금 저장된 페어를 보존한다.
        // (새 클라이언트는 페어를 지울 때도 pairs: [] 를 보낸다)
        if (Array.isArray(rest.quarters)) {
          rest.quarters = rest.quarters.map((q, index) => {
            if (!isPlainObject(q) || Object.prototype.hasOwnProperty.call(q, 'pairs')) return q
            const current = merged.quarters?.[index]
            const pairs = Array.isArray(current?.pairs) ? current.pairs : []
            return pairs.length ? { ...q, pairs } : q
          })
        }
        deepMerge(merged, rest)
      }
      const normalized = normalizeMatch(merged, date)
      if (ops !== undefined && ops !== null) applyOps(normalized, ops)
      normalized.mutationIds = [...normalized.mutationIds, mutationId].slice(-MAX_MUTATION_IDS)

      const conflicted = baseVersion !== null && baseVersion < currentVersion
      const saved = await saveRecord(
        env,
        MATCH_PREFIX + date,
        'match',
        normalized,
        current,
        baseVersion === null ? currentVersion : Math.max(baseVersion, currentVersion),
      )
      return jsonResponse({
        ok: true,
        match: saved.data,
        version: saved.version,
        updatedAt: saved.updatedAt,
        deduped: false,
        conflicted,
      })
    })
  }

  return jsonResponse({ error: 'Method Not Allowed' }, 405)
}

async function handleMatches(request, env, url) {
  if (request.method !== 'GET') return jsonResponse({ error: 'Method Not Allowed' }, 405)
  const year = assertValidYear(url.searchParams.get('year'))
  const prefix = `${MATCH_PREFIX}${year}-`

  const keys = []
  let cursor
  // KV list 페이지네이션(cursor)을 끝까지 따라간다.
  for (let page = 0; page < 100; page += 1) {
    const result = await env.T_BOARD_KV.list(cursor ? { prefix, cursor } : { prefix })
    for (const key of result.keys || []) keys.push(key.name)
    if (result.list_complete || !result.cursor) break
    cursor = result.cursor
  }

  const dates = keys
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(MATCH_PREFIX.length))
    .filter((date) => {
      try {
        assertValidDate(date)
        return true
      } catch {
        return false
      }
    })
    .sort()

  const matches = []
  for (const date of dates) {
    let record = null
    try {
      record = await loadMatch(env, date)
    } catch {
      record = null // 깨진 항목 하나 때문에 전체 목록이 실패하지 않게 건너뛴다.
    }
    if (record) {
      matches.push({ match: record.data, version: record.version, updatedAt: record.updatedAt })
    }
  }
  return jsonResponse({ matches })
}

// ---------------------------------------------------------------------------

export default {
  async fetch(request, env) {
    try {
      // CORS 프리플라이트 처리
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: CORS_HEADERS })
      }

      const url = new URL(request.url)
      const pathname =
        url.pathname.length > 1 && url.pathname.endsWith('/')
          ? url.pathname.slice(0, -1)
          : url.pathname

      if (pathname === '/state') return await handleLegacyState(request, env)
      if (pathname === '/v2/roster') return await handleRoster(request, env)
      if (pathname === '/v2/matches') return await handleMatches(request, env, url)

      const matchRoute = /^\/v2\/match\/([^/]+)$/.exec(pathname)
      if (matchRoute) {
        let date
        try {
          date = decodeURIComponent(matchRoute[1])
        } catch {
          badRequest('date must be in YYYY-MM-DD format')
        }
        return await handleMatch(request, env, date)
      }

      return jsonResponse({ error: 'Not Found' }, 404)
    } catch (error) {
      if (error instanceof HttpError) {
        return jsonResponse({ error: error.message }, error.status)
      }
      // Cloudflare KV 일일 무료 쓰기 한도 초과 시 클라이언트가 구분할 수 있게 429로 전달한다.
      if (error && typeof error.message === 'string' && error.message.includes('429')) {
        return jsonResponse({ error: 'KV write limit exceeded' }, 429)
      }
      return jsonResponse({ error: 'Internal Server Error' }, 500)
    }
  },
}
