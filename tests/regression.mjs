// T-Board 전체 리그레션 테스트
//
// 배포 전에는 새로 바꾼 기능만이 아니라 이 스크립트의 모든 항목을 통과해야 한다.
// (사용자 지시 2026-12-12: "항상 모든 기능에 대해 리그레션 테스트 완료 한 뒤 배포")
//
// 실행:
//   npm run build
//   node tests/regression.mjs                                  # dist 를 내부 서버로 서빙 (기본)
//   BASE_URL=http://127.0.0.1:4173 node tests/regression.mjs    # 외부 서버 사용
//
// 동기화 API는 가로채서 가짜 상태로 대체한다. 운영 데이터는 건드리지 않는다(PUT 차단).

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { rosterImportTests } from './import-tests.mjs'

const DIST_DIR = fileURLToPath(new URL('../dist/', import.meta.url))
const SAMPLE_IMAGE = fileURLToPath(new URL('./fixtures/band-vote-sample.jpg', import.meta.url))

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gz': 'application/gzip',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
}

// BASE_URL 이 없으면 dist 를 내부 서버로 서빙한다 (한 줄로 테스트 가능)
async function resolveBaseUrl() {
  if (process.env.BASE_URL) return process.env.BASE_URL
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist 가 없습니다. 먼저 `npm run build` 를 실행하세요.')
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    let file = path.join(DIST_DIR, decodeURIComponent(url.pathname))
    if (url.pathname === '/' || url.pathname.endsWith('/')) file = path.join(DIST_DIR, 'index.html')
    if (!file.startsWith(DIST_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.statusCode = 404
      res.end('not found')
      return
    }
    res.setHeader('content-type', MIME[path.extname(file)] || 'application/octet-stream')
    fs.createReadStream(file).pipe(res)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  process.on('exit', () => server.close())
  return `http://127.0.0.1:${server.address().port}`
}

const BASE_URL = await resolveBaseUrl()
const SYNC_URL = 'https://t-board-sync.hunsu-omok.workers.dev/state'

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function seedPlayers(extraAttending = 0) {
  const players = [
    { id: 'a1', name: '가선수', group: 'attending', guest: false, pos: null },
    { id: 'a2', name: '나선수', group: 'attending', guest: false, pos: null },
    { id: 'g2', name: '용병2', group: 'attending', guest: true, pos: null },
    { id: 'g10', name: '용병10', group: 'attending', guest: true, pos: null },
    { id: 'g1', name: '용병1', group: 'attending', guest: true, pos: null },
    { id: 'pitch1', name: '필드맨', group: 'attending', guest: false, pos: { x: 50, y: 75 } },
    { id: 'abs1', name: '불참가', group: 'absent', guest: false, pos: null },
    { id: 'abs2', name: '불참나', group: 'absent', guest: false, pos: null },
    { id: 'gabs', name: '용병3', group: 'absent', guest: true, pos: null },
  ]
  for (let i = 1; i <= extraAttending; i += 1) {
    players.push({
      id: `fill${i}`,
      name: `선수${String(i).padStart(2, '0')}`,
      group: 'attending',
      guest: false,
      pos: null,
    })
  }
  return players
}

async function makePage(browser, { viewport, seed, hasTouch = false }) {
  const context = await browser.newContext({ viewport, hasTouch, isMobile: hasTouch })
  const page = await context.newPage()
  const state = { puts: [], pageErrors: [], consoleErrors: [], updatedAt: 2000 }
  page.on('pageerror', (e) => state.pageErrors.push(String(e)))
  page.on('console', (m) => {
    if (m.type() === 'error') state.consoleErrors.push(m.text())
  })
  page.on('dialog', (d) => d.accept())
  await page.route(SYNC_URL, async (route) => {
    const req = route.request()
    if (req.method() === 'PUT') {
      try {
        state.puts.push(JSON.parse(req.postData() || '{}'))
      } catch {
        /* ignore */
      }
      state.updatedAt += 1
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, updatedAt: state.updatedAt }),
      })
    } else {
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({ players: seed, updatedAt: 1000 }),
      })
    }
  })
  await page.goto(BASE_URL, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-zone="attending"] .token', { timeout: 10000 })
  await sleep(400)
  return { context, page, state }
}

const zoneToken = (zone, id) => `[data-zone="${zone}"] [data-player-id="${id}"]`
const pitchToken = (id) => `.pitch [data-player-id="${id}"]`

async function exists(page, selector) {
  return (await page.locator(selector).count()) > 0
}

async function center(page, selector) {
  const box = await page.locator(selector).first().boundingBox()
  if (!box) throw new Error(`no bounding box: ${selector}`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box }
}

// 말을 끌어서 목표 좌표에 놓는다. 캐러셀에서는 세로로 먼저 움직여야
// 스크롤이 아니라 말 드래그로 판정되므로, 시작 직후 세로 이동을 넣는다.
async function dragTo(page, fromSelector, target, { onHold = null, verticalFirst = 36 } = {}) {
  const from = await center(page, fromSelector)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  const dir = target.y >= from.y ? 1 : -1
  await page.mouse.move(from.x, from.y + dir * verticalFirst, { steps: 6 })
  await sleep(80)
  await page.mouse.move(target.x, target.y, { steps: 18 })
  await sleep(150)
  if (onHold) await onHold()
  await page.mouse.up()
  await sleep(350)
}

async function zoneCenter(page, zone) {
  return center(page, `[data-zone="${zone}"] .token-grid`)
}

async function pitchPoint(page, xPct, yPct) {
  const box = await page.locator('.pitch').boundingBox()
  return { x: box.x + (box.width * xPct) / 100, y: box.y + (box.height * yPct) / 100 }
}

async function toastText(page) {
  const t = page.locator('.toast')
  return (await t.count()) ? (await t.first().innerText()).trim() : ''
}

async function desktopTests(browser) {
  console.log('\n== 데스크톱 (1280x900) ==')
  const { context, page, state } = await makePage(browser, {
    viewport: { width: 1280, height: 900 },
    seed: seedPlayers(),
  })

  check('초기 렌더: 제목/작전판/참석·불참 영역', await exists(page, '.pitch') && await exists(page, '[data-zone="absent"]'))
  check('초기 렌더: 필드 말 표시', await exists(page, pitchToken('pitch1')))

  const attendingOrder = await page.$$eval('[data-zone="attending"] .token', (els) =>
    els.map((e) => e.getAttribute('data-player-id')),
  )
  check(
    '정렬: 용병 맨 앞(용병끼리 이름순) → 일반 이름순',
    JSON.stringify(attendingOrder) === JSON.stringify(['g1', 'g2', 'g10', 'a1', 'a2']),
    `actual=${attendingOrder.join(',')}`,
  )
  const guestClass = await page.locator(zoneToken('attending', 'g1')).getAttribute('class')
  check('용병 주황 표시(token-guest)', (guestClass || '').includes('token-guest'), guestClass || '')

  // 참석 → 작전판
  await dragTo(page, zoneToken('attending', 'a1'), await pitchPoint(page, 35, 55))
  check('참석 → 작전판 배치', await exists(page, pitchToken('a1')))

  // 작전판 내 이동
  const before = state.puts.at(-1)?.players?.find((p) => p.id === 'a1')?.pos
  await dragTo(page, pitchToken('a1'), await pitchPoint(page, 65, 80), { verticalFirst: 10 })
  const after = state.puts.at(-1)?.players?.find((p) => p.id === 'a1')?.pos
  check(
    '작전판 내 위치 이동 (pos 저장, y 풀코트 기준 50~100)',
    Boolean(before && after && Math.abs(after.x - before.x) > 10 && after.y >= 50 && after.y <= 100),
    `before=${JSON.stringify(before)} after=${JSON.stringify(after)}`,
  )

  // 작전판 → 참석 (검은 화면 버그 경로)
  let placeholderSeen = false
  let chipSeen = false
  await dragTo(page, pitchToken('a1'), await zoneCenter(page, 'attending'), {
    onHold: async () => {
      placeholderSeen = await exists(page, '[data-zone="attending"] .drop-placeholder')
      chipSeen = (await page.locator('[data-zone="attending"] .drop-chip').count()) > 0
    },
  })
  check('작전판 → 참석 이동 (검은 화면 없음)', await exists(page, zoneToken('attending', 'a1')))
  check('드롭 자리 표시(점선) + 놓으면 참석 칩', placeholderSeen && chipSeen)

  // 참석 → 불참 (검은 화면 버그 경로)
  await dragTo(page, zoneToken('attending', 'a1'), await zoneCenter(page, 'absent'))
  check('참석 → 불참 이동 (검은 화면 없음)', await exists(page, zoneToken('absent', 'a1')))

  // 불참 → 참석 (검은 화면 버그 경로)
  await dragTo(page, zoneToken('absent', 'a1'), await zoneCenter(page, 'attending'))
  check('불참 → 참석 이동 (검은 화면 없음)', await exists(page, zoneToken('attending', 'a1')))

  // 불참 → 작전판 (자동 참석 전환)
  await dragTo(page, zoneToken('absent', 'abs1'), await pitchPoint(page, 50, 45))
  const abs1Group = await page.locator(pitchToken('abs1')).getAttribute('data-group').catch(() => null)
  check('불참 → 작전판 배치 + 참석 전환', (await exists(page, pitchToken('abs1'))) && abs1Group === 'attending')

  // 작전판 → 불참
  await dragTo(page, pitchToken('abs1'), await zoneCenter(page, 'absent'))
  check('작전판 → 불참 이동 (검은 화면 없음)', await exists(page, zoneToken('absent', 'abs1')))

  // 용병(불참) → 참석: 자리 표시가 용병 그룹 뒤·일반 앞인지
  let placeholderIndex = -1
  let cellIds = []
  await dragTo(page, zoneToken('absent', 'gabs'), await zoneCenter(page, 'attending'), {
    onHold: async () => {
      cellIds = await page.$$eval('[data-zone="attending"] .token-grid > *', (els) =>
        els.map((e) => e.getAttribute('data-player-id') || (e.classList.contains('drop-placeholder') ? '__ph' : '?')),
      )
      placeholderIndex = cellIds.indexOf('__ph')
    },
  })
  check(
    '용병 넣을 자리 표시: 용병 그룹 안 이름순 자리(용병2·용병10 사이, 일반 선수 앞)',
    placeholderIndex === 2,
    `cells=${cellIds.join(',')}`,
  )
  const orderAfterGuest = await page.$$eval('[data-zone="attending"] .token', (els) =>
    els.map((e) => e.getAttribute('data-player-id')),
  )
  check(
    '용병 이동 후 정렬 유지 (용병1,2,3,10 → 일반)',
    JSON.stringify(orderAfterGuest) === JSON.stringify(['g1', 'g2', 'gabs', 'g10', 'a1', 'a2']),
    `actual=${orderAfterGuest.join(',')}`,
  )

  // 더블클릭 벤치 복귀
  await dragTo(page, zoneToken('attending', 'a2'), await pitchPoint(page, 40, 60))
  check('더블클릭 준비: a2 필드 배치', await exists(page, pitchToken('a2')))
  const a2c = await center(page, pitchToken('a2'))
  await page.mouse.dblclick(a2c.x, a2c.y)
  await sleep(400)
  check('더블클릭 벤치 복귀', await exists(page, zoneToken('attending', 'a2')))

  // 작전판 밖으로 끌어내기 → 벤치 복귀
  await dragTo(page, zoneToken('attending', 'a2'), await pitchPoint(page, 40, 60))
  await dragTo(page, pitchToken('a2'), { x: 60, y: 24 }, { verticalFirst: 10 })
  check('작전판 밖으로 끌어내기 → 벤치 복귀', await exists(page, zoneToken('attending', 'a2')))

  // 이미 있는 명단에 드롭
  await dragTo(page, zoneToken('attending', 'a2'), await zoneCenter(page, 'attending'))
  check('이미 있는 명단에 드롭: 유지 + 안내 토스트', (await exists(page, zoneToken('attending', 'a2'))) && (await toastText(page)).includes('이미 참석'))

  // 엉뚱한 곳 드롭 → 원래 자리
  await dragTo(page, zoneToken('attending', 'a2'), { x: 60, y: 24 })
  check('엉뚱한 곳 드롭: 원래 자리 복귀 안내', (await exists(page, zoneToken('attending', 'a2'))) && (await toastText(page)).includes('원래 자리'))

  // 되돌리기 버튼
  await dragTo(page, zoneToken('attending', 'a1'), await zoneCenter(page, 'absent'))
  await page.getByRole('button', { name: '되돌리기' }).click()
  await sleep(350)
  check('되돌리기 버튼', await exists(page, zoneToken('attending', 'a1')))

  // Ctrl+Z
  await dragTo(page, zoneToken('attending', 'a1'), await zoneCenter(page, 'absent'))
  await page.keyboard.press('Control+z')
  await sleep(350)
  check('되돌리기 Ctrl+Z', await exists(page, zoneToken('attending', 'a1')))

  // 말 추가 / 이름 변경 / 삭제
  await page.getByRole('button', { name: /말 추가/ }).click()
  await page.getByLabel('추가할 선수 이름').fill('새선수')
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await sleep(300)
  check('말 추가 → 참석 명단', await page.locator('[data-zone="attending"] .token', { hasText: '새선수' }).count() === 1)
  const row = page.locator('.roster-list li', { hasText: '새선수' })
  await row.getByRole('button', { name: '이름' }).click()
  await page.getByLabel('새선수 새 이름').fill('바뀐이름')
  await page.getByRole('button', { name: '저장' }).click()
  await sleep(300)
  check('이름 변경', await page.locator('.roster-list li', { hasText: '바뀐이름' }).count() === 1)
  await page.locator('.roster-list li', { hasText: '바뀐이름' }).getByRole('button', { name: '삭제' }).click()
  await sleep(300)
  check('말 삭제', await page.locator('.roster-list li', { hasText: '바뀐이름' }).count() === 0)
  await page.getByRole('button', { name: '닫기' }).click()
  await sleep(200)

  // ⋯ 메뉴 이미지 저장 (PNG 다운로드)
  const downloadPromise = page.waitForEvent('download', { timeout: 10000 }).catch(() => null)
  await page.getByRole('button', { name: '더보기' }).click()
  await page.getByRole('menuitem', { name: /이미지 저장/ }).click()
  const download = await downloadPromise
  check('⋯ 이미지 저장 PNG 다운로드', Boolean(download && download.suggestedFilename().endsWith('.png')), download?.suggestedFilename() || 'no download')

  // 필드 비우기
  check('필드 비우기 준비: 필드에 말 있음', (await page.locator('.pitch .token-on-pitch').count()) > 0)
  await page.getByRole('button', { name: '더보기' }).click()
  await page.getByRole('menuitem', { name: /필드 비우기/ }).click()
  await sleep(350)
  check('⋯ 필드 비우기', (await page.locator('.pitch .token-on-pitch').count()) === 0)

  // 동기화 저장 내용 검증
  const lastPut = state.puts.at(-1)
  check(
    '동기화: PUT으로 상태 저장 (players 배열, pos 범위)',
    Boolean(lastPut?.players?.length > 0 && lastPut.players.every((p) => !p.pos || (p.pos.x >= 0 && p.pos.x <= 100 && p.pos.y >= 50 && p.pos.y <= 100))),
    `puts=${state.puts.length}`,
  )

  // 명단 초기화
  await page.getByRole('button', { name: '더보기' }).click()
  await page.getByRole('menuitem', { name: /명단 초기화/ }).click()
  await sleep(400)
  check('⋯ 명단 초기화 → 초기 명단', await page.locator('[data-zone="attending"] .token', { hasText: '효균' }).count() === 1)

  check('데스크톱: 페이지 에러 없음 (검은 화면 크래시 없음)', state.pageErrors.length === 0, state.pageErrors.join(' | '))
  await context.close()
}

async function mobileTests(browser) {
  console.log('\n== 모바일 (390x844, 터치) ==')
  const { context, page, state } = await makePage(browser, {
    viewport: { width: 390, height: 844 },
    seed: seedPlayers(16),
    hasTouch: true,
  })

  check('모바일 초기 렌더', await exists(page, '.pitch') && await exists(page, '[data-zone="attending"] .token'))
  const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
  check('모바일 가로 오버플로 없음', noOverflow)

  const grid = page.locator('[data-zone="attending"] .token-grid')
  const scrollable = await grid.evaluate((el) => el.scrollWidth > el.clientWidth + 4)
  check('모바일 참석 캐러셀 가로 스크롤 가능', scrollable)

  const touchAction = await page.locator(zoneToken('attending', 'g1')).evaluate((el) => getComputedStyle(el).touchAction)
  check('캐러셀 말 touch-action: pan-x (네이티브 가로 스크롤)', touchAction === 'pan-x', touchAction)

  // 천천히 가로 드래그 → 1:1 스크롤 (마우스 경로; 터치는 pan-x 네이티브가 담당)
  await grid.evaluate((el) => { el.scrollLeft = 0 })
  const t = await center(page, zoneToken('attending', 'g2'))
  await page.mouse.move(t.x, t.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i += 1) {
    await page.mouse.move(t.x - i * 10, t.y)
    await sleep(50)
  }
  const slowScroll = await grid.evaluate((el) => el.scrollLeft)
  await page.mouse.up()
  await sleep(300)
  check('캐러셀 천천히 가로 드래그 1:1 스크롤', slowScroll > 70 && slowScroll < 170, `scrollLeft=${slowScroll}`)

  // 빠른 플릭
  await grid.evaluate((el) => { el.scrollLeft = 0 })
  await sleep(100)
  const t2 = await center(page, zoneToken('attending', 'g2'))
  await page.mouse.move(t2.x, t2.y)
  await page.mouse.down()
  await page.mouse.move(t2.x - 160, t2.y, { steps: 3 })
  await page.mouse.up()
  await sleep(300)
  const flickScroll = await grid.evaluate((el) => el.scrollLeft)
  check('캐러셀 빠른 플릭 스크롤', flickScroll > 60, `scrollLeft=${flickScroll}`)

  // 세로 드래그로 빼내기: 참석 → 작전판
  await grid.evaluate((el) => { el.scrollLeft = 0 })
  await sleep(150)
  await dragTo(page, zoneToken('attending', 'a1'), await pitchPoint(page, 25, 55))
  check('모바일 세로 드래그 빼내기: 참석 → 작전판', await exists(page, pitchToken('a1')))

  // 작전판 → 참석 (버그 경로, 모바일)
  await dragTo(page, pitchToken('a1'), await zoneCenter(page, 'attending'))
  check('모바일 작전판 → 참석 (검은 화면 없음)', await exists(page, zoneToken('attending', 'a1')))

  // 참석 → 불참 / 불참 → 참석 (모바일)
  await grid.evaluate((el) => { el.scrollLeft = 0 })
  await sleep(150)
  await dragTo(page, zoneToken('attending', 'a2'), await zoneCenter(page, 'absent'))
  check('모바일 참석 → 불참 (검은 화면 없음)', await exists(page, zoneToken('absent', 'a2')))
  await dragTo(page, zoneToken('absent', 'a2'), await zoneCenter(page, 'attending'))
  check('모바일 불참 → 참석 (검은 화면 없음)', await exists(page, zoneToken('attending', 'a2')))

  check('모바일: 페이지 에러 없음', state.pageErrors.length === 0, state.pageErrors.join(' | '))
  await context.close()
}

async function legacyTests(browser) {
  console.log('\n== 예전 데이터 정규화 ==')
  const legacy = [
    { id: 'old1', name: '옛용병', group: 'guest', pos: null },
    { id: 'old2', name: '옛불참', group: 'absent', pos: { x: 50, y: 20 } },
    { id: 'old3', name: '옛필드', group: 'attending', guest: false, pos: { x: 50, y: 30 } },
  ]
  const { context, page, state } = await makePage(browser, {
    viewport: { width: 1280, height: 900 },
    seed: legacy,
  })
  check("예전 group:'guest' → 참석 + 용병 표시", await exists(page, zoneToken('attending', 'old1')) &&
    (await page.locator(zoneToken('attending', 'old1')).getAttribute('data-guest')) === 'true')
  check('예전 불참 좌표 정리 (작전판에 없음)', await exists(page, zoneToken('absent', 'old2')) && !(await exists(page, pitchToken('old2'))))
  check('예전 상대진영(y<50) 말 하프라인 안쪽 정리', await exists(page, pitchToken('old3')))
  await sleep(600)
  const normalizedPut = state.puts.find((p) => p.players?.some((x) => x.id === 'old1' && x.group === 'attending' && x.guest === true))
  check('정규화 결과 서버 반영 PUT', Boolean(normalizedPut))
  check('예전 데이터: 페이지 에러 없음', state.pageErrors.length === 0, state.pageErrors.join(' | '))
  await context.close()
}

async function brandAndShareTests(browser) {
  console.log('\n== 로고·공유 썸네일 ==')
  const { context, page, state } = await makePage(browser, {
    viewport: { width: 1280, height: 900 },
    seed: seedPlayers(),
  })

  // 1) 상단 왼쪽 로고
  const brand = page.locator('.brand-mark')
  const isImg = (await brand.count()) === 1 && (await brand.evaluate((el) => el.tagName === 'IMG' && el.naturalWidth > 0))
  check('상단 로고 이미지 표시(축구공 대체)', isImg)
  const style = await brand.evaluate((el) => {
    const s = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return { radius: s.borderRadius, w: r.width, h: r.height }
  })
  check(
    '상단 로고 원형·정사각',
    Math.abs(style.w - style.h) < 1 && style.w >= 24 && (style.radius === '50%' || parseFloat(style.radius) >= style.w / 2 - 0.5),
    JSON.stringify(style),
  )
  const insideBar = await page.evaluate(() => {
    const img = document.querySelector('.brand-mark').getBoundingClientRect()
    const bar = document.querySelector('.topbar').getBoundingClientRect()
    return img.top >= bar.top - 0.5 && img.bottom <= bar.bottom + 0.5 && img.left >= bar.left - 0.5
  })
  check('상단 로고가 상단 바 안에 들어감', insideBar)

  // 최상단 왼쪽 모서리가 실제로 로고 자리인지 (문서 순서상 첫 요소)
  const firstInTopbar = await page.evaluate(() => {
    const bar = document.querySelector('.topbar')
    const first = bar.querySelector('.brand-mark')
    return Boolean(first && first.getBoundingClientRect().left <= bar.getBoundingClientRect().left + 24)
  })
  check('로고가 상단 바 왼쪽 끝에 위치', firstInTopbar)

  // 2) 아이콘 파일 응답 및 크기
  const origin = BASE_URL.replace(/\/$/, '')
  for (const [name, w, h] of [
    ['/favicon-32.png', 32, 32],
    ['/favicon-16.png', 16, 16],
    ['/apple-touch-icon.png', 180, 180],
    ['/logo-tfc.png', 512, 512],
    ['/og-image.png', 1200, 630],
  ]) {
    const res = await page.request.get(origin + name)
    const buf = await res.body()
    const okPng = buf.length > 100 && buf.slice(1, 4).toString() === 'PNG'
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    check(`${name} 200 + PNG ${w}x${h}`, res.status() === 200 && okPng && width === w && height === h, `status=${res.status()} ${width}x${height}`)
  }
  const iconLink = await page.evaluate(() => ({
    icon: document.querySelector('link[rel="icon"]')?.getAttribute('href') || '',
    apple: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') || '',
  }))
  check('index.html 아이콘 링크(favicon·apple-touch) 교체', iconLink.icon.includes('favicon-32.png') && iconLink.apple.includes('apple-touch-icon.png'), JSON.stringify(iconLink))

  // 3) OG / Twitter 메타태그
  const meta = await page.evaluate(() => {
    const out = {}
    for (const m of document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]')) {
      out[m.getAttribute('property') || m.getAttribute('name')] = m.getAttribute('content')
    }
    return out
  })
  const ABS = 'https://t-board-sooty.vercel.app'
  check('og:image 절대 URL', meta['og:image'] === `${ABS}/og-image.png?v=1`, meta['og:image'])
  check('og:image:width/height 1200x630', meta['og:image:width'] === '1200' && meta['og:image:height'] === '630')
  check('og:title/description/url 설정', Boolean(meta['og:title']?.includes('T-Board')) && Boolean(meta['og:description']) && meta['og:url'] === `${ABS}/`, JSON.stringify({ t: meta['og:title'], u: meta['og:url'] }))
  check('twitter:card summary_large_image + twitter:image', meta['twitter:card'] === 'summary_large_image' && meta['twitter:image'] === meta['og:image'])

  // 4) 실제 og-image.png 로드 (1200x630)
  const ogLoaded = await page.evaluate(async (src) => {
    const img = new Image()
    img.src = src
    try {
      await img.decode()
    } catch {
      return null
    }
    return { w: img.naturalWidth, h: img.naturalHeight }
  }, `${origin}/og-image.png`)
  check('공유 썸네일 이미지 로드 1200x630', ogLoaded?.w === 1200 && ogLoaded?.h === 630, JSON.stringify(ogLoaded))

  // 5) 이미지 저장 PNG 머리말에 로고(빨간 링)가 들어가는지
  const dlPromise = page.waitForEvent('download', { timeout: 10000 }).catch(() => null)
  await page.getByRole('button', { name: '더보기' }).click()
  await page.getByRole('menuitem', { name: /이미지 저장/ }).click()
  const dl = await dlPromise
  if (dl) {
    const file = `/tmp/tboard-branded-${Date.now()}.png`
    await dl.saveAs(file)
    const b64 = fs.readFileSync(file).toString('base64')
    const redPixels = await page.evaluate(async (data) => {
      const img = new Image()
      img.src = `data:image/png;base64,${data}`
      await img.decode()
      const c = document.createElement('canvas')
      c.width = img.naturalWidth
      c.height = img.naturalHeight
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const headerH = Math.floor(img.naturalHeight * 0.12)
      const d = ctx.getImageData(0, 0, Math.min(320, img.naturalWidth), headerH).data
      let n = 0
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] > 140 && d[i + 1] < 110 && d[i + 2] < 110) n += 1
      }
      return { w: img.naturalWidth, h: img.naturalHeight, red: n }
    }, b64)
    check('이미지 저장 PNG 머리말에 로고 포함', redPixels.red > 150, JSON.stringify(redPixels))
  } else {
    check('이미지 저장 PNG 머리말에 로고 포함', false, 'no download')
  }

  check('로고/공유: 페이지 에러 없음', state.pageErrors.length === 0, state.pageErrors.join(' | '))
  await context.close()
}

// 저장 실패 시 자동 재시도 (조용한 데이터 유실 방지)
async function syncRetryTests(browser) {
  console.log('\n== 동기화 재시도 ==')
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  const state = { puts: 0, ok: 0, errors: [] }
  page.on('pageerror', (e) => state.errors.push(String(e)))
  await page.route(SYNC_URL, async (route) => {
    if (route.request().method() === 'PUT') {
      state.puts += 1
      // 처음 두 번은 실패 → 그 뒤 성공 (재시도가 실제로 도는지 확인)
      if (state.puts <= 2) return route.fulfill({ status: 500, body: '{}' })
      state.ok += 1
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, updatedAt: Date.now() }) })
    }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ players: seedPlayers(), updatedAt: 1000 }) })
  })
  await page.goto(BASE_URL, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-zone="attending"] .token')

  await dragTo(page, zoneToken('attending', 'a1'), await zoneCenter(page, 'absent'))
  await sleep(600)
  const errBadge = await page.locator('.sync-badge').count()
  check('저장 실패 시 오류 배지', errBadge > 0, `badge=${errBadge}`)
  await sleep(6000)
  const badgeAfter = await page.locator('.sync-badge').count()
  check('자동 재시도로 저장 성공 → 배지 사라짐', badgeAfter === 0 && state.ok > 0, `badge=${badgeAfter} puts=${state.puts} ok=${state.ok}`)
  check('재시도 중에도 화면 조작 유지', await exists(page, zoneToken('absent', 'a1')))
  check('재시도: 페이지 에러 없음', state.errors.length === 0, state.errors.join(' | '))
  await context.close()
}

// ONLY=import 처럼 한 묶음만 돌려 디버깅할 수 있다 (배포 전에는 비워두고 전부 실행)
const ONLY = process.env.ONLY || ''
const run = (name) => !ONLY || ONLY === name

const browser = await chromium.launch()
try {
  if (run('desktop')) await desktopTests(browser)
  if (run('mobile')) await mobileTests(browser)
  if (run('legacy')) await legacyTests(browser)
  if (run('brand')) await brandAndShareTests(browser)
  if (run('sync')) await syncRetryTests(browser)
  if (run('import')) await rosterImportTests(browser, {
    check,
    makePage,
    exists,
    zoneToken,
    pitchToken,
    toastText,
    sleep,
    seedPlayers,
    SAMPLE_IMAGE,
  })
} finally {
  await browser.close()
}

console.log(`\n결과: ${passed} 통과, ${failed} 실패`)
if (failures.length) console.log(`실패 항목:\n- ${failures.join('\n- ')}`)
process.exit(failed ? 1 : 0)
