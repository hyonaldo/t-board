// 밴드 투표 파서·매칭 단위 테스트 (브라우저 없이 node 로 실행)
//   node tests/parse.test.mjs

import fs from 'node:fs'
import { GROUP } from '../src/board.js'
import {
  buildImportPlan,
  extractNames,
  matchNames,
  parseVoteText,
} from '../src/rosterImport.js'

let passed = 0
let failed = 0
const failures = []

function check(name, cond, detail = '') {
  if (cond) {
    passed += 1
    console.log(`PASS  ${name}`)
  } else {
    failed += 1
    failures.push(name)
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
  }
}

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// 실제 샘플 캡처(IMG_5221)를 tesseract 로 읽은 결과 그대로 (2026-12-12 측정)
const OCR_SAMPLE = `17:22                                  0001 50 0)
< 축구
황재성
2026년 12월 7일 08:39 읽음 31
,#712/12(토) 경기 공지 *@7
일자:12/12(토) 오전 07시30분~09시30분
구장: 용산고
상대: \\1\\41 『( (상대유니폼:흰색)
유니폼: 빨간색
(글 투표중
12/12 7:30-9:30 (유니폼 : 빨간색)
23명 참여
참                                         11
-292222222222
@  정민규, 이정혁, 방대두, 장용석, 고준석(98), 마춘페
이, 홍정우, 이준희, 박효균, 오창훈, 하성제
불                                        12
-2992222222222
@  조성윤, 남창현, 허성호, 김영훈, 윤석현, 강순용, 이원
준, 변병주, 구범혁, 서영현, 남승태, 황재성
미참여 인원 40 >
10000 309, 2'깨풍(\\[. 27하0), 강성구, 강인한, 고지웅, 구
세모, 권용현, 금한수, 금한수, 김무성, 김상민, 김우성, 김태산,
김학복, 김현목, 김효중, 명서현, 모재현, 문병윤. 박수민, 박재형,
@08 덧글을 남겨주세요.                엇벨0`

console.log('== 실제 OCR 결과 파싱 ==')
const ocr = parseVoteText(OCR_SAMPLE)
check('섹션 인식', ocr.found)
check(
  '참 11명',
  eq(ocr.attending, [
    '정민규', '이정혁', '방대두', '장용석', '고준석', '마춘페이',
    '홍정우', '이준희', '박효균', '오창훈', '하성제',
  ]),
  JSON.stringify(ocr.attending),
)
check(
  '불 12명',
  eq(ocr.absent, [
    '조성윤', '남창현', '허성호', '김영훈', '윤석현', '강순용', '이원준',
    '변병주', '구범혁', '서영현', '남승태', '황재성',
  ]),
  JSON.stringify(ocr.absent),
)
check('미참여 인원은 읽지 않음', !ocr.attending.concat(ocr.absent).some((n) => n.includes('강성구')))

console.log('\n== 붙여넣은 깨끗한 글 ==')
const clean = `참 11 >
정민규, 이정혁, 방대두, 장용석, 고준석(98), 마춘페이, 홍정우, 이준희, 박효균, 오창훈, 하성제
불 12 >
조성윤, 남창현, 허성호, 김영훈, 윤석현, 강순용, 이원준, 변병주, 구범혁, 서영현, 남승태, 황재성
미참여 인원 40 >
김학복, 김현목, 김효중`
const pasted = parseVoteText(clean)
check('붙여넣기 참 11 · 불 12', pasted.attending.length === 11 && pasted.absent.length === 12, JSON.stringify(pasted))
check('괄호 숫자 제거', pasted.attending.includes('고준석'))

console.log('\n== 표기 변형 ==')
const variantsText = `참석 3
홍길동, 김철수
불참 1
이영희`
const v = parseVoteText(variantsText)
check('참석/불참 머리글도 인식', eq(v.attending, ['홍길동', '김철수']) && eq(v.absent, ['이영희']), JSON.stringify(v))
check('머리글 없으면 found=false', parseVoteText('홍길동, 김철수').found === false)
check('이름 중간 줄바꿈 이어붙이기', eq(extractNames(['마춘페', '이, 홍정우']), ['마춘페이', '홍정우']))
check('잡음 섞인 줄에서 이름만', eq(extractNames(['@  정민규, 이정혁']), ['정민규', '이정혁']))
check('한 글자 조각 버림', eq(extractNames(['가, 나, 다']), []))
check('중복 이름 한 번만', parseVoteText('참 2\n홍길동, 홍길동').attending.length === 1)

console.log('\n== 이름 매칭 ==')
const roster = [
  { id: 'a1', name: '효균', group: GROUP.ATTENDING, guest: false, pos: null },
  { id: 'a2', name: '민규', group: GROUP.ATTENDING, guest: false, pos: null },
  { id: 'a3', name: '창훈', group: GROUP.ABSENT, guest: false, pos: null },
  { id: 'a4', name: '영현', group: GROUP.ATTENDING, guest: false, pos: { x: 40, y: 80 } },
  { id: 'g1', name: '용병1', group: GROUP.ATTENDING, guest: true, pos: null },
  { id: 'g2', name: '용병2', group: GROUP.ATTENDING, guest: true, pos: null },
]
const tokens = [
  { name: '박효균', group: GROUP.ATTENDING },
  { name: '정민규', group: GROUP.ATTENDING },
  { name: '오창훈', group: GROUP.ABSENT },
  { name: '서영현', group: GROUP.ABSENT },
  { name: '박효군', group: GROUP.ATTENDING },
]
const matched = matchNames(tokens, roster)
check('성 붙은 이름 정확 매칭', matched[0].player?.id === 'a1' && matched[0].kind === 'exact', JSON.stringify(matched[0]))
check('정확 매칭 (정민규 → 민규)', matched[1].player?.id === 'a2', JSON.stringify(matched[1]))
check('정확 매칭 (오창훈 → 창훈)', matched[2].player?.id === 'a3', JSON.stringify(matched[2]))
check('정확 매칭 (서영현 → 영현)', matched[3].player?.id === 'a4', JSON.stringify(matched[3]))
check('한 글자 오인식: 상태가 다르면 새 회원으로', matched[4].player === null, JSON.stringify(matched[4]))
const sameGroup = matchNames([{ name: '박효군', group: GROUP.ATTENDING }], roster)
// 2026-12-14: 한 글자 차이는 '명단에 없는 다른 회원'으로 본다 (밴드 이름은 회원 목록에서 고른 값)
check('한 글자 차이 이름은 새 회원 후보로 둔다 (다른 사람일 수 있음)', sameGroup[0].player === null, JSON.stringify(sameGroup[0]))

console.log('\n== 반영 계획 ==')
const parsed = {
  attending: ['박효균', '정민규', '오창훈', '고준석'],
  absent: ['서영현', '김영훈'],
}
const { next, stats } = buildImportPlan(roster, parsed)
const byId = (id) => next.find((p) => p.id === id)
check('불참 → 참석 (오창훈)', byId('a3').group === GROUP.ATTENDING)
check('참석 → 불참 (영현): 필드에서 내려옴', byId('a4').group === GROUP.ABSENT && byId('a4').pos === null, JSON.stringify(byId('a4')))
check('매칭된 말은 그대로 (효균)', byId('a1').group === GROUP.ATTENDING)
check('용병 말 유지', byId('g1')?.group === GROUP.ATTENDING && byId('g2')?.group === GROUP.ATTENDING)
check('새 회원 추가 (준석)', next.some((p) => p.name === '준석' && p.group === GROUP.ATTENDING), JSON.stringify(next.map((p) => p.name)))
check('새 회원 추가 (영훈, 불참)', next.some((p) => p.name === '영훈' && p.group === GROUP.ABSENT), JSON.stringify(next.map((p) => p.name)))
check('통계', stats.attending === 1 && stats.absent === 1 && stats.added === 2 && stats.fuzzy === 0, JSON.stringify(stats))
check('원본 명단 불변', roster.every((p, i) => p.group === [GROUP.ATTENDING, GROUP.ATTENDING, GROUP.ABSENT, GROUP.ATTENDING, GROUP.ATTENDING, GROUP.ATTENDING][i]))

console.log('\n== 필드 말이 참석으로 유지 ==')
const onPitch = [{ id: 'p1', name: '효균', group: GROUP.ABSENT, guest: false, pos: null }]
const plan2 = buildImportPlan(onPitch, { attending: ['박효균'], absent: [] })
check('불참이었던 말이 참석으로 (필드 없음)', plan2.next[0].group === GROUP.ATTENDING && plan2.next[0].pos === null)

console.log('\n== 샘플 이미지 → 초기 명단 반영 (실전 기대값) ==')
const initial = [
  ['a1', '효균'], ['a2', '민규'], ['a3', '정혁'], ['a4', '대두'], ['a5', '창현'], ['a6', '순용'],
  ['a7', '범혁'], ['a8', '영현'], ['a9', '춘페이'], ['a10', '용석'], ['a11', '준희'], ['a12', '용현'],
  ['a13', '상민'], ['a14', '재성'],
].map(([id, name]) => ({ id, name, group: GROUP.ATTENDING, guest: false, pos: null }))
  .concat([['b1', '석현'], ['b2', '원철'], ['b3', '회화'], ['b4', '정우'], ['b5', '창훈'], ['b6', '성윤'],
    ['b7', '승태'], ['b8', '우성'], ['b9', '성호'], ['b10', '성제']]
    .map(([id, name]) => ({ id, name, group: GROUP.ABSENT, guest: false, pos: null })))
  .concat(Array.from({ length: 9 }, (_, i) => ({ id: `guest-${i}`, name: `용병${i + 1}`, group: GROUP.ATTENDING, guest: true, pos: null })))

const samplePlan = buildImportPlan(initial, ocr)
const nameOf = (id) => samplePlan.next.find((p) => p.id === id)?.group
check('창현(참석) → 불참', nameOf('a5') === GROUP.ABSENT)
check('정우(불참) → 참석', nameOf('b4') === GROUP.ATTENDING)
check('효균 참석 유지', nameOf('a1') === GROUP.ATTENDING)
check('용병 9명 그대로', samplePlan.next.filter((p) => p.guest).length === 9 && samplePlan.next.filter((p) => p.guest).every((p) => p.group === GROUP.ATTENDING))
check(
  '참 11 · 불 12 모두 명단에 반영 · 새 회원 4 (준석·영훈·원준·병주)',
  samplePlan.stats.added === 4 &&
    ['준석', '영훈', '원준', '병주'].every((n) => samplePlan.next.some((p) => p.name === n)) &&
    samplePlan.stats.fuzzy === 0,
  JSON.stringify({ stats: samplePlan.stats, att: samplePlan.next.filter((p) => p.group === GROUP.ATTENDING && !p.guest).map((p) => p.name), abs: samplePlan.next.filter((p) => p.group === GROUP.ABSENT).map((p) => p.name) }),
)
const voteAtt = ['민규', '정혁', '대두', '용석', '춘페이', '정우', '준희', '효균', '창훈', '성제', '준석']
const voteAbs = ['성윤', '창현', '성호', '영훈', '석현', '순용', '원준', '변병주→병주', '범혁', '영현', '승태', '재성']
check(
  '참 11명 전원 참석 상태',
  voteAtt.every((n) => samplePlan.next.find((p) => p.name === n)?.group === GROUP.ATTENDING),
  JSON.stringify(voteAtt.filter((n) => samplePlan.next.find((p) => p.name === n)?.group !== GROUP.ATTENDING)),
)
check(
  '불 12명 전원 불참 상태',
  voteAbs.every((n) => samplePlan.next.find((p) => p.name === (n.includes('→') ? n.split('→')[1] : n))?.group === GROUP.ABSENT),
  JSON.stringify(voteAbs.filter((n) => samplePlan.next.find((p) => p.name === (n.includes('→') ? n.split('→')[1] : n))?.group !== GROUP.ABSENT)),
)

if (process.env.PRINT_SAMPLE) {
  console.log(JSON.stringify(samplePlan.next, null, 1))
}

// 샘플 이미지 파일 존재 확인 (브라우저 테스트에서 사용)
check('테스트용 샘플 이미지 존재', fs.existsSync(new URL('./fixtures/band-vote-sample.jpg', import.meta.url)))

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
if (failures.length) console.log(`실패 항목:\n- ${failures.join('\n- ')}`)
process.exit(failed ? 1 : 0)
