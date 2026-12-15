// 결과 이미지(미니 작전판) 단위 테스트 — 말이 서로 겹쳐 이름이 가려지지 않는지(#22).
import assert from 'node:assert'
import { formatBoardDateLabel, layoutMiniPitchTokens } from '../src/capture.js'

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

// 라이브 결과 이미지와 같은 셀 크기 (W=1080, gap=24 → cellW=504, pitchH≈398)
const W = 504
const H = 398

function entries(names) {
  return new Map(names.map((name, i) => [`p${i}`, { name, guest: false }]))
}

function minPairDistance(tokens) {
  let min = Infinity
  for (let i = 0; i < tokens.length; i += 1) {
    for (let j = i + 1; j < tokens.length; j += 1) {
      min = Math.min(min, Math.hypot(tokens[i].cx - tokens[j].cx, tokens[i].cy - tokens[j].cy))
    }
  }
  return min
}

// 4-4-2: FW3(y=60) MF3(y=72) DF4(y=87) GK1(y=95) — 이슈 재현 배치
const positions = {
  p0: { x: 30, y: 60 },
  p1: { x: 50, y: 60 },
  p2: { x: 70, y: 60 },
  p3: { x: 25, y: 72 },
  p4: { x: 50, y: 72 },
  p5: { x: 75, y: 72 },
  p6: { x: 15, y: 87 },
  p7: { x: 40, y: 87 },
  p8: { x: 60, y: 87 },
  p9: { x: 85, y: 87 },
  p10: { x: 50, y: 95 },
}
const names = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카']

check('#22 4-4-2(수비 y=87·GK y=95)에서 말끼리 겹치지 않는다', () => {
  const tokens = layoutMiniPitchTokens(positions, entries(names), W, H)
  assert.equal(tokens.length, 11)
  const r = tokens[0].r
  const min = minPairDistance(tokens)
  assert(min >= r * 2 - 1, `min distance ${min.toFixed(1)} < diameter ${(r * 2).toFixed(1)}`)
  for (const t of tokens) {
    assert(t.cx - r >= -0.5 && t.cx + r <= W + 0.5, `x out of pitch: ${t.cx}`)
    assert(t.cy - r >= -0.5 && t.cy + r <= H + 0.5, `y out of pitch: ${t.cy}`)
  }
})

check('#22 말 반지름이 이전(31px)보다 작아져 아래쪽 간격이 넓어진다', () => {
  const tokens = layoutMiniPitchTokens(positions, entries(names), W, H)
  assert(tokens[0].r <= 27, `radius ${tokens[0].r}`)
  assert(tokens[0].r >= 16)
  // 이름이 들어갈 폭이 반지름에 맞춰 정해진다
  assert(tokens[0].labelWidth <= tokens[0].r * 2)
  assert(tokens[0].fontSize >= 10)
})

check('#22 거의 같은 자리에 둔 말도 최소 간격까지 벌어진다', () => {
  const tokens = layoutMiniPitchTokens(
    { a: { x: 50, y: 95 }, b: { x: 50, y: 95.2 } },
    new Map([
      ['a', { name: '골키퍼', guest: false }],
      ['b', { name: '수비수', guest: false }],
    ]),
    W,
    H,
  )
  assert.equal(tokens.length, 2)
  const d = Math.hypot(tokens[0].cx - tokens[1].cx, tokens[0].cy - tokens[1].cy)
  assert(d >= tokens[0].r * 2 - 1, `distance ${d.toFixed(1)}`)
})

check('#22 명단에 없는 선수 좌표는 그리지 않는다', () => {
  const tokens = layoutMiniPitchTokens({ ghost: { x: 50, y: 70 } }, entries(names), W, H)
  assert.equal(tokens.length, 0)
})

check('교체 페어: 미니 작전판에서도 한 자리로 그린다 (두 이름 한 말)', () => {
  const pairPositions = {
    ...positions,
    p1: { x: 50, y: 60 }, // p0 자리에 포개 붙은 교체 선수
  }
  const tokens = layoutMiniPitchTokens(pairPositions, entries(names), W, H, [['p0', 'p1']])
  assert.equal(tokens.length, 10, `pair must be one slot, got ${tokens.length}`)
  assert(tokens.every((t) => t.id !== 'p1'), 'sub token is not drawn separately')
  const pair = tokens.find((t) => t.id === 'p0')
  assert(pair && pair.pairName === '가/나', JSON.stringify(pair && pair.pairName))
  assert(pair.subName === '나')
  assert(pair.pairFontSize >= 8)
  // 나머지 자리 간격은 그대로 확보된다
  const min = minPairDistance(tokens)
  assert(min >= tokens[0].r * 2 - 1, `min distance ${min.toFixed(1)}`)
})

check('QA#3 formatBoardDateLabel: 현재 쿼터 작전판 헤더에 오늘이 아닌 경기 날짜가 표시된다', () => {
  assert.equal(formatBoardDateLabel('2026-12-05', 0), '2026. 12. 05. (토) · 1쿼터')
  assert.equal(formatBoardDateLabel('2026-12-05', 2), '2026. 12. 05. (토) · 3쿼터')
  assert.equal(formatBoardDateLabel('2026-12-05'), '2026. 12. 05. (토)')
})

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
