// 브라우저 자체 OCR (tesseract.js, 한국어) — 외부 AI API·추가 비용 없음.
//
// · 라이브러리·워커·언어 데이터·코어는 모두 우리 사이트의 /ocr/ 아래 정적 파일로 서빙한다
//   (CDN 을 쓰지 않으므로 CSP·오프라인·프로덕션 번들에서도 그대로 동작한다).
// · 무거운 파일(tesseract.min.js, 워커, wasm 코어, kor.traineddata)은 명단 업로드를 처음
//   누를 때만 불러오므로 작전판 첫 화면 로딩에는 영향이 없다.
// · 밴드 앱 캡처는 흰 배경에 회색 글씨라, 2배 확대 → 그레이스케일 → Otsu 이진화가 가장 잘 읽힌다.

export const OCR_BASE = `${import.meta.env.BASE_URL}ocr/`

const TARGET_PIXELS = 6_800_000
const MAX_PIXELS = 8_600_000

const STATUS_KO = {
  'loading tesseract core': '인식 엔진 준비 중',
  'initializing tesseract': '인식 엔진 준비 중',
  'loading language traineddata': '한국어 데이터 준비 중',
  'initializing api': '인식 준비 중',
  'recognizing text': '글자 읽는 중',
}

let tesseractPromise = null
let workerPromise = null
let progressHandler = null

function loadTesseract() {
  if (typeof window !== 'undefined' && window.Tesseract) return Promise.resolve(window.Tesseract)
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script')
      script.src = `${OCR_BASE}tesseract.min.js`
      script.async = true
      script.onload = () => {
        if (window.Tesseract) resolve(window.Tesseract)
        else reject(new Error('OCR 엔진을 불러오지 못했습니다'))
      }
      script.onerror = () => reject(new Error('OCR 엔진을 불러오지 못했습니다'))
      document.head.appendChild(script)
    }).catch((err) => {
      tesseractPromise = null
      throw err
    })
  }
  return tesseractPromise
}

async function getWorker(Tesseract) {
  if (!workerPromise) {
    // 워커는 한 번만 만들어 재사용한다 (두 번째 업로드부터는 바로 인식)
    workerPromise = Tesseract.createWorker('kor', 1, {
      workerPath: `${OCR_BASE}worker.min.js`,
      corePath: `${OCR_BASE}core`,
      langPath: `${OCR_BASE}lang`,
      logger: (m) => {
        if (!progressHandler) return
        const label = STATUS_KO[m.status] || '준비 중'
        progressHandler(Number(m.progress) || 0, label)
      },
      errorHandler: (e) => console.warn('[ocr]', e),
    }).catch((err) => {
      workerPromise = null
      throw err
    })
  }
  return workerPromise
}

// 캡처 파일 → ImageBitmap (createImageBitmap 미지원 브라우저는 Image 로 대체)
async function decodeImage(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file)
    } catch {
      /* fall through */
    }
  }
  const url = URL.createObjectURL(file)
  try {
    return await new Promise((resolve, reject) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => reject(new Error('이미지를 열지 못했습니다'))
      img.src = url
    })
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

function scaleFor(width, height) {
  const pixels = width * height
  let scale = Math.sqrt(TARGET_PIXELS / pixels)
  scale = Math.min(scale, 2.2)
  scale = Math.max(scale, 1)
  if (pixels * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / pixels)
  return scale
}

// 인식용 캔버스로 전처리: 확대 → 그레이스케일 → (Otsu 이진화 | 대비 강조)
export function prepareCanvas(source, { mode = 'otsu' } = {}) {
  const sw = source.width || source.naturalWidth
  const sh = source.height || source.naturalHeight
  if (!sw || !sh) throw new Error('이미지 크기를 읽지 못했습니다')
  const scale = scaleFor(sw, sh)
  const width = Math.round(sw * scale)
  const height = Math.round(sh * scale)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, width, height)

  const image = ctx.getImageData(0, 0, width, height)
  const px = image.data
  const histogram = new Uint32Array(256)
  for (let i = 0; i < px.length; i += 4) {
    const gray = Math.round(0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2])
    px[i] = gray
    px[i + 1] = gray
    px[i + 2] = gray
    histogram[gray] += 1
  }

  if (mode === 'otsu') {
    const threshold = otsuThreshold(histogram, width * height)
    for (let i = 0; i < px.length; i += 4) {
      const v = px[i] < threshold ? 0 : 255
      px[i] = v
      px[i + 1] = v
      px[i + 2] = v
    }
  } else {
    // 대비 강조 (이진화가 잘 안 되는 사진·다크 모드 캡처용 보조 경로)
    const contrast = 1.4
    for (let i = 0; i < px.length; i += 4) {
      const v = Math.max(0, Math.min(255, (px[i] - 118) * contrast + 118))
      px[i] = v
      px[i + 1] = v
      px[i + 2] = v
    }
  }
  ctx.putImageData(image, 0, 0)
  void histogram
  return canvas
}

function otsuThreshold(histogram, total) {
  let sum = 0
  for (let i = 0; i < 256; i += 1) sum += i * histogram[i]
  let sumB = 0
  let weightB = 0
  let best = 0
  let threshold = 128
  for (let i = 0; i < 256; i += 1) {
    weightB += histogram[i]
    if (!weightB) continue
    const weightF = total - weightB
    if (!weightF) break
    sumB += i * histogram[i]
    const meanB = sumB / weightB
    const meanF = (sum - sumB) / weightF
    const between = weightB * weightF * (meanB - meanF) * (meanB - meanF)
    if (between > best) {
      best = between
      threshold = i
    }
  }
  return threshold
}

async function recognizeCanvas(canvas, onProgress) {
  const Tesseract = await loadTesseract()
  progressHandler = onProgress || null
  onProgress?.(0, '인식 엔진 준비 중')
  const worker = await getWorker(Tesseract)
  await worker.setParameters({
    tessedit_pageseg_mode: '6', // 한 덩어리의 글 블록으로 읽기 (밴드 캡처에 가장 안정적)
    preserve_interword_spaces: '1',
  })
  const { data } = await worker.recognize(canvas)
  return data?.text || ''
}

// 이미지 파일 → 인식된 텍스트. mode 로 전처리 방식을 고른다.
export async function recognizeImage(file, { onProgress = null, mode = 'otsu' } = {}) {
  const source = await decodeImage(file)
  try {
    const canvas = prepareCanvas(source, { mode })
    return await recognizeCanvas(canvas, onProgress)
  } finally {
    if (source.close) source.close()
  }
}
