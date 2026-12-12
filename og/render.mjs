// 공유 썸네일(public/og-image.png)을 og-source.html 로부터 다시 만든다.
//   LD_LIBRARY_PATH=... node og/render.mjs   (playwright-core + chromium 필요)
// 결과: og/og-raw.png (2400x1260) → 1200x630 로 줄여 public/og-image.png 로 저장
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const modulePath = process.env.PLAYWRIGHT_CORE || 'playwright-core'
const { chromium } = await import(modulePath)

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 })
const page = await ctx.newPage()
await page.goto('file://' + path.resolve(import.meta.dirname, 'og-source.html'), { waitUntil: 'load' })
await page.waitForTimeout(600)
const raw = path.resolve(import.meta.dirname, 'og-raw.png')
await page.screenshot({ path: raw })
await browser.close()

execFileSync('python3', [
  '-c',
  `from PIL import Image
im = Image.open(${JSON.stringify(raw)}).convert('RGB').resize((1200, 630), Image.LANCZOS)
im.quantize(colors=256, method=Image.MEDIANCUT, dither=Image.FLOYDSTEINBERG).convert('RGB').save(${JSON.stringify(
    path.resolve(import.meta.dirname, '../public/og-image.png'),
  )}, optimize=True)`,
], { stdio: 'inherit' })
console.log('public/og-image.png (1200x630) 갱신 완료')
