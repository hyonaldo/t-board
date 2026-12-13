import { useEffect, useState } from 'react'
import { downloadBlob } from './capture'
import { formatAvgOrder, matchScore, normalizeMatch, seasonCsv, seasonStats } from './record'

// 시즌 통계: 연도 선택, 순위, 경기 목록, CSV 내보내기
export default function StatsDialog({ roster, currentDate, loadYear, onOpenMatch, onClose, showToast }) {
  const [year, setYear] = useState(Number(currentDate.slice(0, 4)))
  const [matches, setMatches] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setMatches(null)
    setError('')
    loadYear(year)
      .then((list) => alive && setMatches(list))
      .catch(() => alive && setError('기록을 불러오지 못했습니다. 연결을 확인해 주세요.'))
    return () => {
      alive = false
    }
  }, [year, loadYear])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows = matches ? seasonStats(matches, roster) : []
  const sortedMatches = matches
    ? [...matches].sort((a, b) => String(b.date).localeCompare(String(a.date)))
    : []

  const exportCsv = () => {
    if (!matches) return
    const blob = new Blob([seasonCsv(year, matches, roster)], { type: 'text/csv;charset=utf-8' })
    downloadBlob(blob, `t-board-${year}-시즌기록.csv`)
    showToast('CSV를 저장했습니다')
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal stats-modal" role="dialog" aria-modal="true" aria-label="시즌 통계">
        <header className="modal-head">
          <h2>시즌 통계</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="닫기">✕</button>
        </header>
        <div className="stats-controls">
          <label>
            연도
            <select
              value={year}
              aria-label="통계 연도"
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {Array.from({ length: 7 }, (_, i) => Number(currentDate.slice(0, 4)) - 3 + i).map((y) => (
                <option key={y} value={y}>{y}년</option>
              ))}
            </select>
          </label>
          <button type="button" className="mini-btn" onClick={exportCsv} disabled={!matches}>
            CSV 내보내기
          </button>
        </div>
        {error && <p className="import-error">{error}</p>}
        {!matches && !error && <p className="modal-note">불러오는 중…</p>}
        {matches && matches.length === 0 && (
          <p className="modal-note">{year}년 경기 기록이 없어요.</p>
        )}
        {matches && matches.length > 0 && (
          <>
            <table className="record-table season" aria-label="선수별 시즌 순위">
              <thead>
                <tr>
                  <th>이름</th><th>출석</th><th>출전</th><th>골</th><th>어시</th>
                  <th title="평균 도착순서 · 1등 도착 횟수">도착</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <th>
                      {r.name}
                      {r.guest && <span className="chip chip-guest">용병</span>}
                      {r.hidden && <span className="chip chip-absent">숨김</span>}
                    </th>
                    <td>{r.attended}</td>
                    <td>{r.play}Q</td>
                    <td><strong>{r.g}</strong></td>
                    <td>{r.a}</td>
                    <td className="arr-cell" title={`평균 도착순서 ${formatAvgOrder(r.avgOrder)} · 1등 도착 ${r.firstArrivals}회`}>
                      <span>{formatAvgOrder(r.avgOrder)}</span>
                      <small>1등 {r.firstArrivals}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="record-note">도착: 평균 도착순서 · 1등 도착 횟수 (CSV에도 같은 값이 들어갑니다)</p>
            <h3 className="record-sub">경기 목록</h3>
            <ul className="match-list">
              {sortedMatches.map((raw) => {
                const m = normalizeMatch(raw, raw.date)
                const s = matchScore(m)
                return (
                  <li key={m.date}>
                    <button type="button" onClick={() => onOpenMatch(m.date)}>
                      <span>{m.date}</span>
                      <span>vs {m.opponent || '상대팀'}</span>
                      <strong>{s.us} : {s.them}</strong>
                      <span>출석 {Object.keys(m.attendance).length}명</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
