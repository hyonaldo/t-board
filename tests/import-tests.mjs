// 명단 업로드(밴드 참/불 반영) 테스트 — tests/regression.mjs 에서 불러 쓴다.

import fs from 'node:fs'

// 2026-12-14 사용자가 보낸 새 밴드 투표 캡처 (참 11 · 불 12 · 미참여 40)
export const NEW_CAPTURE_IMAGE =
  '/workspace/attachments/2026-12-14/IMG_5254-4a98fe80469f4d20bc02618cc0945953.jpg'

export const VOTE_TEXT = `참 3 >
박가선수, 나선수, 불참나
불 2 >
필드맨, 김새회
미참여 인원 12 >
아무개, 김아무개`

export function realisticRoster() {
  const attending = ['효균', '민규', '정혁', '대두', '창현', '순용', '범혁', '영현', '춘페이', '용석', '준희', '용현', '상민', '재성']
  const absent = ['석현', '원철', '회화', '정우', '창훈', '성윤', '승태', '우성', '성호', '성제']
  return [
    ...attending.map((name, i) => ({ id: `att-${i}`, name, group: 'attending', guest: false, pos: null })),
    ...Array.from({ length: 9 }, (_, i) => ({ id: `guest-${i}`, name: `용병${i + 1}`, group: 'attending', guest: true, pos: null })),
    ...absent.map((name, i) => ({ id: `abs-${i}`, name, group: 'absent', guest: false, pos: null })),
  ]
}

export async function rosterImportTests(browser, ctx) {
  const { check, makePage, exists, zoneToken, pitchToken, toastText, sleep, SAMPLE_IMAGE } = ctx
  console.log('\n== 명단 업로드 (밴드 참/불 반영) ==')

  // ---- 데스크톱: 버튼 노출 + 붙여넣기 반영 ----
  const { context, page, state } = await makePage(browser, {
    viewport: { width: 1280, height: 900 },
    seed: ctx.seedPlayers(),
  })

  const openBtn = page.locator('[data-testid="import-open"]')
  check('상단 바에 명단 업로드 버튼 노출(⋯ 메뉴 아님)', await openBtn.isVisible())
  const btnText = (await openBtn.innerText()).replace(/\s+/g, ' ').trim()
  check('상단 버튼 이름 "명단 업로드"', btnText.includes('명단 업로드'), btnText)
  check('말 추가 버튼도 그대로 노출', await page.getByRole('button', { name: /말 추가|추가/ }).first().isVisible())
  await page.getByRole('button', { name: '더보기' }).click()
  const menuNames = await page.$$eval('.menu [role="menuitem"]', (els) => els.map((e) => e.textContent.trim()))
  check('⋯ 메뉴에 명단 업로드 항목 없음', !menuNames.some((n) => n.includes('명단 업로드')), menuNames.join(' | '))
  await page.keyboard.press('Escape')
  await sleep(150)

  await openBtn.click()
  check('업로드 창 열림', await exists(page, '.import-modal'))
  check('이미지 선택 버튼 있음', await page.getByRole('button', { name: /캡처 이미지 선택/ }).isVisible())
  const fileInput = page.locator('[data-testid="import-file"]')
  check('이미지 파일 입력 연결', (await fileInput.count()) === 1)

  // 참·불 구분이 없는 글 → 반영하지 않고 안내
  await page.locator('[data-testid="import-text"]').fill('그냥 이름만 있는 글')
  await page.getByRole('button', { name: '붙여넣은 글 반영' }).click()
  await sleep(200)
  check('참·불 없는 글은 반영 거부 + 안내', (await exists(page, '.import-error')) && (await exists(page, '.import-modal')))

  // 정상 글 → 즉시 반영
  await page.locator('[data-testid="import-text"]').fill(VOTE_TEXT)
  await page.getByRole('button', { name: '붙여넣은 글 반영' }).click()
  await sleep(600)
  check('붙여넣기 반영 후 창이 닫힘', !(await exists(page, '.import-modal')))
  const toast = await toastText(page)
  check('반영 요약 토스트 (참석 3 · 불참 2)', toast.includes('참석 3') && toast.includes('불참 2'), toast)
  check('불참이었던 불참나 → 참석 명단', await exists(page, zoneToken('attending', 'abs2')))
  check('참석이었던 필드맨 → 불참 명단(필드에서 내려옴)', (await exists(page, zoneToken('absent', 'pitch1'))) && !(await exists(page, pitchToken('pitch1'))))
  check('용병 말은 그대로 유지', await exists(page, zoneToken('attending', 'g1')) && await exists(page, zoneToken('attending', 'g2')))
  const newMember = await page.$$eval('[data-zone="absent"] .token', (els) => els.map((e) => e.textContent.trim()))
  check('명단에 없던 새 회원은 새 말로 추가(불참, 성 빼고)', newMember.includes('새회'), newMember.join(','))
  const allNames = await page.$$eval('.bench .token', (els) => els.map((e) => e.textContent.trim()))
  check('미참여 인원은 명단에 넣지 않음', !allNames.includes('아무개') && !allNames.includes('김아무개'), allNames.join(','))
  const putAfterImport = JSON.parse(JSON.stringify(state.puts.at(-1) || {}))
  check('반영 결과 서버 저장(PUT)도 발생', Array.isArray(putAfterImport.players) && putAfterImport.players.length > 0)

  // 되돌리기 한 번으로 원복
  await page.getByRole('button', { name: '되돌리기' }).click()
  await sleep(400)
  check('되돌리기로 명단 업로드 이전으로 복원', (await exists(page, zoneToken('absent', 'abs2')))
    && (await exists(page, pitchToken('pitch1')))
    && !(await exists(page, zoneToken('absent', 'pitch1'))))
  check('붙여넣기: 페이지 에러 없음', state.pageErrors.length === 0, state.pageErrors.join(' | '))
  await context.close()

  // ---- 데스크톱: 실제 캡처 이미지 OCR ----
  console.log('\n-- 실제 밴드 캡처 OCR --')
  const ocrPage = await makePage(browser, { viewport: { width: 1280, height: 900 }, seed: realisticRoster() })
  const started = Date.now()
  await ocrPage.page.locator('[data-testid="import-open"]').click()
  await ocrPage.page.locator('[data-testid="import-file"]').setInputFiles(SAMPLE_IMAGE)
  await ocrPage.page.waitForSelector('.import-progress', { timeout: 15000 }).catch(() => {})
  const progressSeen = await exists(ocrPage.page, '.import-progress')
  check('OCR 진행 표시', progressSeen)
  await ocrPage.page.waitForFunction('!document.querySelector(".import-modal")', null, { timeout: 180000 }).catch(() => {})
  const ocrSeconds = ((Date.now() - started) / 1000).toFixed(1)
  const ocrToast = await toastText(ocrPage.page)
  check(`실제 캡처 OCR → 참석 11 · 불참 12 반영 (${ocrSeconds}s)`, ocrToast.includes('참석 11') && ocrToast.includes('불참 12'), ocrToast)
  check('OCR: 창현(참석) → 불참', await exists(ocrPage.page, zoneToken('absent', 'att-4')))
  check('OCR: 정우(불참) → 참석', await exists(ocrPage.page, zoneToken('attending', 'abs-3')))
  check('OCR: 창훈(불참) → 참석', await exists(ocrPage.page, zoneToken('attending', 'abs-4')))
  check('OCR: 성제(불참) → 참석', await exists(ocrPage.page, zoneToken('attending', 'abs-9')))
  check('OCR: 효균(참석) 유지', await exists(ocrPage.page, zoneToken('attending', 'att-0')))
  const ocrGuests = await ocrPage.page.$$eval('.bench .token[data-guest="true"]', (els) => els.length)
  check('OCR: 용병 9명 그대로', ocrGuests === 9, `guests=${ocrGuests}`)
  const ocrNames = await ocrPage.page.$$eval('.bench .token', (els) => els.map((e) => e.textContent.trim()))
  // 2026-12-14: 한 글자 차이(원준 vs 원철)도 다른 회원으로 보고 새 말을 만든다
  check('OCR: 새 회원(준석·영훈·원준·병주) 자동 추가',
    ['준석', '영훈', '원준', '병주'].every((n) => ocrNames.includes(n)), ocrNames.join(','))
  check('OCR: 미참여 인원 미반영', !ocrNames.includes('강성구') && !ocrNames.includes('김학복'))
  check('OCR: 페이지 에러 없음', ocrPage.state.pageErrors.length === 0, ocrPage.state.pageErrors.join(' | '))
  await ocrPage.page.getByRole('button', { name: '되돌리기' }).click()
  await sleep(400)
  check('OCR 반영도 되돌리기로 원복', (await exists(ocrPage.page, zoneToken('attending', 'att-4')))
    && (await exists(ocrPage.page, zoneToken('absent', 'abs-3'))))
  await ocrPage.context.close()

  // ---- 새 밴드 캡처(2026-12-14 IMG_5254) 실제 OCR ----
  // 참 11: 정민규·이정혁·방대두·장용석·고준석(98)·마춘페이·홍정우·이준희·박효균·오창훈·하성제
  // 불 12: 조성윤·남창현·허성호·김영훈·윤석현·강순용·이원준·변병주·구범혁·서영현·남승태·황재성
  // 미참여 인원 40 은 읽지 않는다. (줄바꿈으로 끊긴 '마춘페/이' '이원/준' 도 이어 붙여야 한다)
  if (NEW_CAPTURE_IMAGE && fs.existsSync(NEW_CAPTURE_IMAGE)) {
    console.log('\n-- 새 밴드 캡처 OCR (2026-12-14) --')
    const EXPECT_ATTENDING = [
      '민규', '정혁', '대두', '용석', '준석', '춘페이', '정우', '준희', '효균', '창훈', '성제',
    ]
    const EXPECT_ABSENT = [
      '성윤', '창현', '성호', '영훈', '석현', '순용', '원준', '병주', '범혁', '영현', '승태', '재성',
    ]
    const newCapture = await makePage(browser, {
      viewport: { width: 1280, height: 900 },
      seed: realisticRoster(),
    })
    const startedNew = Date.now()
    await newCapture.page.locator('[data-testid="import-open"]').click()
    await newCapture.page.locator('[data-testid="import-file"]').setInputFiles(NEW_CAPTURE_IMAGE)
    await newCapture.page.waitForSelector('.import-progress', { timeout: 15000 }).catch(() => {})
    await newCapture.page
      .waitForFunction('!document.querySelector(".import-modal")', null, { timeout: 240000 })
      .catch(() => {})
    const secondsNew = ((Date.now() - startedNew) / 1000).toFixed(1)
    const toastNew = await toastText(newCapture.page)
    check(`새 캡처 OCR → 참석 11 · 불참 12 반영 (${secondsNew}s)`,
      toastNew.includes('참석 11') && toastNew.includes('불참 12'), toastNew)
    const zoneNames = async (zone) =>
      newCapture.page.$$eval(`[data-zone="${zone}"] .token:not([data-guest="true"]) .token-name`,
        (els) => els.map((e) => e.textContent.trim()).sort())
    const gotAtt = await zoneNames('attending')
    const gotAbs = await zoneNames('absent')
    // 투표에 적힌 11명은 모두 참석, 12명은 모두 불참이어야 한다.
    // (투표에 없는 기존 명단은 그대로 둔다: 상민·용현 참석, 원철·회화·우성 불참)
    const notAttending = EXPECT_ATTENDING.filter((n) => !gotAtt.includes(n))
    const notAbsent = EXPECT_ABSENT.filter((n) => !gotAbs.includes(n))
    check('새 캡처: 참석 11명 모두 참석 상태', notAttending.length === 0, notAttending.join(','))
    check('새 캡처: 불참 12명 모두 불참 상태', notAbsent.length === 0, notAbsent.join(','))
    check('새 캡처: 같은 이름이 양쪽에 없음',
      EXPECT_ATTENDING.every((n) => !gotAbs.includes(n)) && EXPECT_ABSENT.every((n) => !gotAtt.includes(n)),
      `att=${gotAtt.join(',')} abs=${gotAbs.join(',')}`)
    check('새 캡처: 새 회원 4명(준석·영훈·원준·병주)', /새 회원 4/.test(toastNew), toastNew)
    check('새 캡처: 괄호 이름 고준석(98) → 준석',
      gotAtt.includes('준석') && !gotAtt.concat(gotAbs).some((n) => /[0-9()（）]/.test(n)),
      gotAtt.join(','))
    check('새 캡처: 줄바꿈으로 끊긴 이름 이어 붙임 (춘페이·원준)',
      gotAtt.includes('춘페이') && gotAbs.includes('원준'), `${gotAtt.join(',')} | ${gotAbs.join(',')}`)
    check('새 캡처: 새 회원 3명(준석·영훈·병주) 추가 + 원준',
      ['준석', '영훈', '병주', '원준'].every((n) => gotAtt.concat(gotAbs).includes(n)))
    const benchAll = await newCapture.page.$$eval('.bench .token .token-name', (els) =>
      els.map((e) => e.textContent.trim()))
    check('새 캡처: 미참여 인원 40명은 명단에 넣지 않음',
      ['강성구', '김학복', '김한수', '박수민', '박재형', '문병운', '모재현', '명서현', '김태산',
        '김우성', '김상민', '김무성', '권용현', '구세모', '고지웅', '강인한', 'Jihoor', '白仲基']
        .every((n) => !benchAll.some((b) => b.includes(n))),
      benchAll.join(','))
    check('새 캡처: 용병 9명 그대로',
      (await newCapture.page.locator('.bench .token[data-guest="true"]').count()) === 9)
    check('새 캡처: 페이지 에러 없음', newCapture.state.pageErrors.length === 0,
      newCapture.state.pageErrors.join(' | '))
    const dlDir = process.env.DOWNLOAD_DIR || (fs.existsSync('/workspace') ? '/workspace/downloads' : '/tmp/tboard-downloads')
    fs.mkdirSync(dlDir, { recursive: true })
    await newCapture.page.screenshot({
      path: `${dlDir}/tboard-newcapture-ocr-result.png`,
      fullPage: false,
    })
    // 되돌리기로 원복
    await newCapture.page.getByRole('button', { name: '되돌리기' }).click()
    await sleep(400)
    check('새 캡처 OCR 반영도 되돌리기로 원복',
      !(await exists(newCapture.page, zoneToken('attending', 'abs-0'))) ||
        (await exists(newCapture.page, zoneToken('absent', 'att-4'))))
    await newCapture.context.close()
  }

  // ---- 모바일: 상단 바에 두 버튼이 함께 보이고, 시트에서 반영 ----
  console.log('\n-- 모바일 --')
  for (const width of [390, 360]) {
    const mobile = await makePage(browser, {
      viewport: { width, height: 844 },
      seed: ctx.seedPlayers(16),
      hasTouch: true,
    })
    const importBtn = mobile.page.locator('[data-testid="import-open"]')
    const addBtn = mobile.page.locator('.action-btn.add')
    const bothVisible = (await importBtn.isVisible()) && (await addBtn.isVisible())
    const label = (await importBtn.innerText()).replace(/\s+/g, ' ').trim()
    const noOverflow = await mobile.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
    const inBar = await mobile.page.evaluate(() => {
      const bar = document.querySelector('.topbar').getBoundingClientRect()
      return [...document.querySelectorAll('.actions .action-btn')].every((el) => {
        const r = el.getBoundingClientRect()
        return r.left >= bar.left - 1 && r.right <= bar.right + 1 && r.bottom <= bar.bottom + 1
      })
    })
    check(`모바일 ${width}px: 명단·말 추가 버튼이 한 줄에 함께 보임`, bothVisible && inBar, `label=${label} inBar=${inBar}`)
    // 390px에서는 [명단 업로드] 전체 라벨이 한 줄로 들어가고, 360px에서는 짧은 라벨 유지
    const labelOk = width >= 390 ? label.includes('명단 업로드') : /명단/.test(label) && !label.includes('업로드')
    check(`모바일 ${width}px: 라벨 한 줄 + 가로 오버플로 없음`, noOverflow && labelOk, `${label} overflow=${!noOverflow}`)

    await importBtn.click()
    await sleep(200)
    const sheet = await mobile.page.evaluate(() => {
      const el = document.querySelector('.import-modal')
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { bottom: r.bottom, top: r.top, width: r.width, vw: window.innerWidth, vh: window.innerHeight }
    })
    check(`모바일 ${width}px: 업로드 시트가 화면 아래에 붙음`, Boolean(sheet && sheet.bottom >= sheet.vh - 2 && sheet.width >= sheet.vw - 2), JSON.stringify(sheet))
    await mobile.page.locator('[data-testid="import-text"]').fill(VOTE_TEXT)
    await mobile.page.getByRole('button', { name: '붙여넣은 글 반영' }).click()
    await sleep(600)
    check(`모바일 ${width}px: 붙여넣기 반영`, await exists(mobile.page, zoneToken('absent', 'pitch1')))
    const mToast = await toastText(mobile.page)
    check(`모바일 ${width}px: 반영 토스트`, mToast.includes('참석 3') && mToast.includes('불참 2'), mToast)
    check(`모바일 ${width}px: 페이지 에러 없음`, mobile.state.pageErrors.length === 0, mobile.state.pageErrors.join(' | '))
    await mobile.context.close()
  }
}
