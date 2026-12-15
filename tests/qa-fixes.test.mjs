// QA 7건 일괄 수정 회귀 테스트 (로컬 전용, 서버/KV 무접근)
import assert from 'node:assert'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')

let passed = 0
let failed = 0
function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log(`PASS  ${name}`)
  } catch (err) {
    failed += 1
    console.error(`FAIL  ${name}\n      ${err.message}`)
  }
}

check('QA#1 window.confirm 제거 및 앱 내 확인 모달(role="alertdialog") 사용', () => {
  const app = read('src/App.jsx')
  assert.equal(app.includes('window.confirm('), false, 'window.confirm() should not exist in src/App.jsx')
  assert.equal(app.includes('role="alertdialog"'), true, 'in-app confirm modal should have role="alertdialog"')
  assert.equal(app.includes('setConfirmDialog'), true, 'setConfirmDialog should be used for destructive actions')
})

check('QA#2 빈 경기(isMatchEmpty)는 시즌 목록·로컬 캐시에서 제외한다', () => {
  const app = read('src/App.jsx')
  assert.equal(app.includes('isMatchEmpty(match)'), true, 'empty match should not be cached')
  assert.equal(app.includes('.filter((m) => !isMatchEmpty(m))'), true, 'loadYearMatches should filter empty matches')
})

check('QA#3 ShareDialog 현재 쿼터 작전판 이미지에 경기 날짜(matchDate)를 전달한다', () => {
  const share = read('src/ShareDialog.jsx')
  assert.equal(share.includes('matchDate: match.date'), true, 'ShareDialog should pass matchDate: match.date')
})

check('QA#5 Bench 참석 전원 필드 시 "전원 출전 중" 문구를 표시한다', () => {
  const bench = read('src/Bench.jsx')
  assert.equal(
    bench.includes("totals.attending > 0 ? '전원 출전 중' : '참석 명단이 비었습니다'"),
    true,
    'Bench should show 전원 출전 중 when all attending players are on field',
  )
})

check('QA#6 RosterDialog 상태 칩을 버튼(chip-toggle)으로 클릭해 참석↔불참 전환한다', () => {
  const roster = read('src/RosterDialog.jsx')
  const app = read('src/App.jsx')
  assert.equal(roster.includes('chip-toggle'), true, 'RosterDialog should render clickable chip-toggle button')
  assert.equal(roster.includes('onToggleGroup?.(p)'), true, 'RosterDialog should call onToggleGroup on chip click')
  assert.equal(app.includes('onToggleGroup={togglePlayerGroup}'), true, 'App should pass togglePlayerGroup to RosterDialog')
})

check('QA#7 도착 순서 이동 토스트 오타 "앞로" 제거 및 "앞으로" 수정', () => {
  const app = read('src/App.jsx')
  assert.equal(app.includes("target.after ? '뒤' : '앞'}로"), false, 'old typo 앞로 should not exist')
  assert.equal(app.includes("target.after ? '뒤로' : '앞으로'} 이동"), true, 'should use 뒤로/앞으로 이동')
})

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
process.exit(failed ? 1 : 0)
