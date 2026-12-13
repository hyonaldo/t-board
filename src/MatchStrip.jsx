import { useEffect, useState } from 'react'
import { matchScore, quarterScore } from './record'

// 작전판 상단 경기 정보: PC·모바일 모두 2줄
//  1줄: 날짜 · vs · 상대팀 (팀명이 넉넉히 들어가고, 오른쪽은 뒤에 붙을 기능 자리로 비워 둔다)
//  2줄: 1~4Q 칩(점수) · 합계
export default function MatchStrip({ match, quarter, onQuarter, onDate, onOpponent }) {
  const [opp, setOpp] = useState(match.opponent)
  useEffect(() => setOpp(match.opponent), [match.opponent, match.date])
  const total = matchScore(match)

  const commitOpponent = () => {
    const v = opp.trim().slice(0, 30)
    if (v !== match.opponent) onOpponent(v)
    setOpp(v)
  }

  return (
    <div className="match-strip" aria-label="경기 정보">
      <div className="match-row match-row-main">
        <div className="match-date-field">
          {/* 좁은 화면에서는 연도가 잘리고 달력 아이콘이 겹치므로 월.일만 보여주고,
              실제 날짜 입력은 그 위에 투명하게 두어 탭하면 달력이 열리게 한다(#21). */}
          <span className="match-date-short" aria-hidden="true">
            {match.date.slice(5).replace('-', '.')}
          </span>
          <input
            type="date"
            className="match-date"
            value={match.date}
            aria-label="경기 날짜"
            onChange={(e) => e.target.value && onDate(e.target.value)}
          />
        </div>
        <span className="match-vs" aria-hidden="true">vs</span>
        <input
          type="text"
          className="match-opp"
          value={opp}
          placeholder="상대팀"
          maxLength={30}
          aria-label="상대팀 이름"
          title={opp || '상대팀 이름'}
          onChange={(e) => setOpp(e.target.value)}
          onBlur={commitOpponent}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
        {/* 1줄 오른쪽: 경기장·메모 등 나중에 붙일 기능 자리 (지금은 비어 있다) */}
        <div className="match-tools" />
      </div>
      <div className="match-row match-row-quarters">
        <div className="quarter-chips" role="tablist" aria-label="쿼터 선택">
          {match.quarters.map((_, i) => {
            const s = quarterScore(match, i)
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={quarter === i}
                className={`quarter-chip ${quarter === i ? 'on' : ''}`}
                onClick={() => onQuarter(i)}
              >
                {i + 1}Q <strong>{s.us}:{s.them}</strong>
              </button>
            )
          })}
        </div>
        <span className="match-total" aria-label={`합계 ${total.us} 대 ${total.them}`}>
          합계 <strong>{total.us}:{total.them}</strong>
        </span>
      </div>
    </div>
  )
}
