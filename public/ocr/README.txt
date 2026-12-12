/ocr/ 폴더는 브라우저에서 바로 도는 한국어 OCR(밴드 투표 캡처 읽기) 자산입니다.
외부 AI API나 CDN을 쓰지 않고 이 사이트에서만 내려받습니다 (추가 비용 없음).

  tesseract.min.js                    tesseract.js 5.1.1 (Apache-2.0)
  worker.min.js                       tesseract.js 5.1.1 워커
  core/tesseract-core-simd-lstm.wasm.js   tesseract.js-core 5.1.1 (Apache-2.0)
  core/tesseract-core-lstm.wasm.js        SIMD 미지원 브라우저용
  lang/kor.traineddata.gz              한국어 학습 데이터 (tessdata 4.0.0_best_int)

갱신 방법: npm i tesseract.js@5 후 node_modules 에서 위 파일을 이 폴더로 복사한다.
