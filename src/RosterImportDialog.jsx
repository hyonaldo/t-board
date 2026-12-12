import { useEffect, useRef, useState } from 'react'
import { recognizeImage } from './ocr.js'
import { parseVoteText } from './rosterImport.js'

// 밴드 투표 캡처(또는 붙여넣은 글)를 읽어 곧바로 명단에 반영하는 가벼운 창.
// 미리보기·수정 단계 없이 바로 반영하고, 잘못되면 상단 [되돌리기]로 되돌린다.
export default function RosterImportDialog({ onApply, onClose }) {
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [status, setStatus] = useState('')
  const [message, setMessage] = useState('')
  const [text, setText] = useState('')
  const [fileName, setFileName] = useState('')
  const fileRef = useRef(null)
  const aliveRef = useRef(true)
  const busyRef = useRef(false)

  useEffect(() => {
    aliveRef.current = true
    const onKey = (e) => {
      if (e.key === 'Escape' && !busyRef.current) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      aliveRef.current = false
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const setWork = (on) => {
    busyRef.current = on
    setBusy(on)
  }

  const readImage = async (file) => {
    if (!file || busyRef.current) return
    setMessage('')
    setFileName(file.name || '')
    setWork(true)
    setProgress(0)
    setStatus('이미지 준비 중')
    try {
      const report = (p, label) => {
        if (!aliveRef.current) return
        setProgress(p)
        if (label) setStatus(label)
      }
      // 1차: 이진화(Otsu) — 밴드 캡처에서 가장 잘 읽힌다
      let raw = await recognizeImage(file, { onProgress: report, mode: 'otsu' })
      let parsed = parseVoteText(raw)
      // 2차: 참/불을 못 찾았으면 대비 강조로 다시 시도
      if (!parsed.found) {
        report(0, '다시 읽는 중')
        raw = await recognizeImage(file, { onProgress: report, mode: 'contrast' })
        parsed = parseVoteText(raw)
      }
      if (!aliveRef.current) return
      if (!parsed.found) {
        setWork(false)
        setMessage('캡처에서 참·불 명단을 찾지 못했습니다. 인원 숫자가 함께 보이게 다시 캡처하거나, 아래에 글을 붙여넣어 주세요.')
        return
      }
      const applied = onApply(parsed, '캡처')
      if (aliveRef.current) setWork(false)
      if (applied) onClose()
    } catch (err) {
      console.warn('[import]', err)
      if (!aliveRef.current) return
      setWork(false)
      setMessage('이미지를 읽지 못했습니다. 잠시 후 다시 시도하거나 아래에 글을 붙여넣어 주세요.')
    }
  }

  const applyText = (e) => {
    e.preventDefault()
    if (busyRef.current) return
    const parsed = parseVoteText(text)
    if (!parsed.found) {
      setMessage('참·불 구분을 찾지 못했습니다. "참 11" / "불 12" 처럼 인원 수가 있는 줄과 이름 목록을 함께 붙여넣어 주세요.')
      return
    }
    const applied = onApply(parsed, '붙여넣기')
    if (applied) onClose()
  }

  return (
    <div
      className="modal-backdrop"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !busyRef.current) onClose()
      }}
    >
      <div className="modal import-modal" role="dialog" aria-modal="true" aria-label="명단 업로드">
        <header className="modal-head">
          <h2>명단 업로드</h2>
          <button
            type="button"
            className="modal-close"
            onClick={() => !busyRef.current && onClose()}
            aria-label="닫기"
          >
            ✕
          </button>
        </header>

        <p className="import-lead">밴드 투표 캡처를 고르면 참석·불참이 바로 명단에 반영됩니다.</p>

        <button
          type="button"
          className="import-file-btn"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          <span className="import-file-icon" aria-hidden="true">
            📷
          </span>
          <span>{busy ? '읽는 중…' : '캡처 이미지 선택'}</span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="import-file-input"
          data-testid="import-file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void readImage(file)
          }}
        />

        {busy && (
          <div className="import-progress" role="status" aria-live="polite">
            <div className="import-progress-track">
              <span style={{ width: `${Math.max(4, Math.round(progress * 100))}%` }} />
            </div>
            <span className="import-progress-label">
              {status} {Math.round(progress * 100)}%{fileName ? ` · ${fileName}` : ''}
            </span>
          </div>
        )}

        {message && (
          <p className="import-error" role="alert">
            {message}
          </p>
        )}

        <div className="import-divider">
          <span>또는 투표 글 붙여넣기</span>
        </div>

        <form className="import-text-form" onSubmit={applyText}>
          <textarea
            className="import-textarea"
            data-testid="import-text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
            spellCheck={false}
            aria-label="밴드 투표 글 붙여넣기"
            placeholder={'참 11\n정민규, 이정혁, 방대두, …\n불 12\n조성윤, 남창현, …'}
          />
          <button type="submit" className="add-btn import-apply" disabled={busy || !text.trim()}>
            붙여넣은 글 반영
          </button>
        </form>

        <p className="modal-note">
          잘못 반영됐으면 상단 <strong>되돌리기</strong> 한 번으로 원래 명단으로 돌아갑니다.
        </p>
      </div>
    </div>
  )
}
