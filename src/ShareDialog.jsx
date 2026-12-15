import { useEffect, useRef, useState } from 'react'
import { buildBoardImageBlob, buildShareImageBlob, downloadBlob } from './capture'
import { activeGoalkeeperId, reportText } from './record'

// ⋯ > 이미지 저장 확장: 결과 그림 미리보기 + [결과 이미지 저장] 하나로 공유/다운로드
export default function ShareDialog({ match, roster, quarter, pitchRef, players, onClose, showToast }) {
  const [onlyQuarter, setOnlyQuarter] = useState(false)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const blobRef = useRef(null)

  useEffect(() => {
    let alive = true
    let url = ''
    setBusy(true)
    const build = onlyQuarter
      ? buildBoardImageBlob(pitchRef.current, players, activeGoalkeeperId(match, quarter), {
          matchDate: match.date,
          quarter,
        })
      : buildShareImageBlob(match, roster)
    build
      .then((blob) => {
        if (!alive) return
        blobRef.current = blob
        url = URL.createObjectURL(blob)
        setPreview(url)
      })
      .catch(() => alive && showToast('그림 만들기에 실패했습니다'))
      .finally(() => alive && setBusy(false))
    return () => {
      alive = false
      if (url) URL.revokeObjectURL(url)
    }
    // 미리보기는 열 때와 토글 때만 다시 만든다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyQuarter])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const save = async () => {
    const blob = blobRef.current
    if (!blob) return
    const filename = onlyQuarter
      ? `${match.date} ${quarter + 1}쿼터 작전판.png`
      : `${match.date} 경기결과.png`
    const file = new File([blob], filename, { type: 'image/png' })
    // 폰에서는 공유 시트로 밴드/사진/파일 중 고르게 하고, 안 되면 다운로드
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `${match.date} 경기결과`, text: reportText(match, roster) })
        showToast('공유했습니다')
        return
      } catch (err) {
        if (err && err.name === 'AbortError') return
      }
    }
    downloadBlob(blob, filename)
    showToast('결과 이미지를 저장했습니다')
  }

  const copyText = async () => {
    const text = reportText(match, roster)
    try {
      await navigator.clipboard.writeText(text)
      showToast('결과 글을 복사했습니다')
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
        showToast('결과 글을 복사했습니다')
      } catch {
        showToast('복사에 실패했습니다')
      }
      ta.remove()
    }
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal share-modal" role="dialog" aria-modal="true" aria-label="결과 공유">
        <header className="modal-head">
          <h2>결과 공유</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </header>
        <label className="share-toggle">
          <input
            type="checkbox"
            checked={onlyQuarter}
            onChange={(e) => setOnlyQuarter(e.target.checked)}
          />
          현재 쿼터({quarter + 1}Q) 작전판만
        </label>
        <div className="share-preview">
          {preview ? (
            <img src={preview} alt="경기결과 그림 미리보기" />
          ) : (
            <p>{busy ? '그림 만드는 중…' : '미리보기가 없어요'}</p>
          )}
        </div>
        <p className="modal-note">
          폰에서는 공유 시트가 열려 밴드·사진·파일 중 고를 수 있어요. 안 되는 환경에서는 바로 다운로드돼요.
        </p>
        <div className="share-actions">
          <button type="button" className="add-btn" onClick={save} disabled={busy || !preview}>
            결과 이미지 저장
          </button>
          <button type="button" className="mini-btn" onClick={copyText}>
            결과 글 복사
          </button>
        </div>
      </div>
    </div>
  )
}
