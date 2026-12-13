import {
  OWN_GOAL_ID,
  attendanceOrder,
  isGoalkeeper,
  matchScore,
  playTotal,
  playValue,
  playerTotals,
  quarterScore,
  recordedIds,
} from './record'

// −/+ 를 누를 때 버튼이 포커스를 받아 브라우저가 스크롤 컨테이너를 끌어내리는 것을 막는다(#18).
// 포커스 이동 전에 잡아둔 스크롤 위치를 다시 되돌려 참석 영역이 밀리지 않게 한다.
function keepScroll(fn) {
  return (e) => {
    if (e && e.cancelable && e.pointerType !== undefined) e.preventDefault()
    const scroller = e?.currentTarget?.closest?.('.bench')
    const top = scroller ? scroller.scrollTop : null
    fn()
    if (scroller && top != null) {
      requestAnimationFrame(() => {
        if (scroller.scrollTop !== top) scroller.scrollTop = top
      })
    }
  }
}

// 불참 아래 기록 영역: 쿼터별 기록 + 참석자별 기록
// 골/어시 −/+는 선택한 쿼터에 적용되고, 표시는 경기 합계다.
export default function RecordPanel({
  match,
  roster,
  quarter,
  onStat,
  onOpponentScore,
  onPlayCycle,
  onOpenStats,
}) {
  const nameOf = new Map(roster.map((r) => [r.id, r]))
  // 참석자별 기록은 이름 가나다순, 용병 그룹은 맨 아래 (출석 순서는 통계·결과 글에만 남긴다)
  // 불참으로 옮겼는데 오늘 기록이 남은 선수도 표에 남깁니다(불참 표시).
  // 점수는 그 선수의 골을 계속 세므로, 표에서 사라지면 합계와 맞지 않게 됩니다.
  const absentRecorded = recordedIds(match)
  for (const id of [...absentRecorded]) if (match.attendance[id] != null) absentRecorded.delete(id)
  const ids = [...new Set([...attendanceOrder(match), ...absentRecorded])].sort((a, b) => {
    const guestDiff = (nameOf.get(a)?.guest ? 1 : 0) - (nameOf.get(b)?.guest ? 1 : 0)
    if (guestDiff) return guestDiff
    return (nameOf.get(a)?.name || a).localeCompare(nameOf.get(b)?.name || b, 'ko')
  })
  const total = matchScore(match)
  const cur = quarterScore(match, quarter)
  const own = playerTotals(match, OWN_GOAL_ID)
  const ownCur = match.quarters[quarter].stats[OWN_GOAL_ID]?.g || 0

  const statBtn = (id, field, delta, label) => (
    <button
      type="button"
      className="stat-btn"
      aria-label={label}
      onPointerDown={keepScroll(() => {})}
      onClick={keepScroll(() => onStat(id, field, delta))}
    >
      {delta > 0 ? '+' : '−'}
    </button>
  )

  return (
    <section className="record-panel" aria-label="경기 기록">
      <div className="record-head">
        <h2>경기 기록</h2>
        <button type="button" className="mini-btn" onClick={onOpenStats}>
          시즌 통계
        </button>
      </div>

      <table className="record-table" aria-label="쿼터별 기록">
        <thead>
          <tr>
            <th>구분</th>
            {match.quarters.map((_, i) => (
              <th key={i} className={quarter === i ? 'cur' : ''}>{i + 1}Q</th>
            ))}
            <th>합계</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th>우리</th>
            {match.quarters.map((_, i) => (
              <td key={i} className={quarter === i ? 'cur' : ''}>{quarterScore(match, i).us}</td>
            ))}
            <td className="sum">{total.us}</td>
          </tr>
          <tr>
            <th title={match.opponent || '상대'}>{match.opponent || '상대'}</th>
            {match.quarters.map((_, i) => (
              <td key={i} className={quarter === i ? 'cur' : ''}>{quarterScore(match, i).them}</td>
            ))}
            <td className="sum">{total.them}</td>
          </tr>
        </tbody>
      </table>

      <div className="opp-score-row">
        <span>
          {quarter + 1}Q 상대 점수 <strong>{cur.them}</strong>
        </span>
        <span className="stat-ctrl">
          <button type="button" className="stat-btn" aria-label="상대 점수 빼기" onPointerDown={keepScroll(() => {})} onClick={keepScroll(() => onOpponentScore(-1))}>−</button>
          <button type="button" className="stat-btn" aria-label="상대 점수 더하기" onPointerDown={keepScroll(() => {})} onClick={keepScroll(() => onOpponentScore(1))}>+</button>
        </span>
      </div>
      <p className="record-note">
        우리 점수는 골 합계로 자동 계산돼요. 골/어시 −/+는 {quarter + 1}Q에 기록되고 숫자는 합계예요.
      </p>

      <h3 className="record-sub">참석자별 기록</h3>
      <p className="record-note">
        출전은 배치 1 · GK 0 자동, 숫자를 누르면 교체 0.5로 바꿀 수 있어요.
        쿼터 중간 교체로 나간 선수와 들어온 선수 둘 다 0.5로 세요.
      </p>
      {ids.length === 0 ? (
        <p className="record-empty">참석자가 없어요. 말을 참석으로 옮기면 여기에 기록이 생겨요.</p>
      ) : (
        <table className="record-table players" aria-label="참석자별 기록">
          <thead>
            <tr>
              <th>이름</th>
              <th>출전</th>
              <th>골</th>
              <th>어시</th>
            </tr>
          </thead>
          <tbody>
            {ids.map((id) => {
              const t = playerTotals(match, id)
              const play = playTotal(match, id)
              const curPlay = playValue(match, quarter, id)
              const name = nameOf.get(id)?.name || id
              const absent = match.attendance[id] == null
              const gk = isGoalkeeper(match, quarter, id)
              return (
                <tr key={id} className={absent ? 'row-absent' : undefined}>
                  <th>
                    {name}
                    {nameOf.get(id)?.guest && <span className="chip chip-guest">용병</span>}
                    {absent && (
                      <span className="chip chip-absent" title="불참인데 오늘 기록이 남아 있어요">
                        불참
                      </span>
                    )}
                    {gk && (
                      <span className="chip chip-gk" title="골키퍼 자리 · 이번 쿼터 출전 0">
                        GK
                      </span>
                    )}
                  </th>
                  <td>
                    {absent ? (
                      <span className="play-static" title="불참 · 남은 출전 기록">
                        {play}Q
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="play-btn"
                        aria-label={`${name} ${quarter + 1}쿼터 출전 ${curPlay}${gk ? ' (골키퍼 자리)' : ''}, 눌러서 교체 0.5 등으로 변경`}
                        title={`${quarter + 1}Q 출전 ${curPlay}${gk ? ' · GK 자리' : ''} · 눌러서 변경`}
                        onClick={keepScroll(() => onPlayCycle(id))}
                      >
                        {play}Q
                      </button>
                    )}
                  </td>
                  <td>
                    <span className="stat-ctrl">
                      {statBtn(id, 'g', -1, `${name} 골 빼기`)}
                      <strong>{t.g}</strong>
                      {statBtn(id, 'g', 1, `${name} 골 더하기`)}
                    </span>
                  </td>
                  <td>
                    <span className="stat-ctrl">
                      {statBtn(id, 'a', -1, `${name} 어시 빼기`)}
                      <strong>{t.a}</strong>
                      {statBtn(id, 'a', 1, `${name} 어시 더하기`)}
                    </span>
                  </td>
                </tr>
              )
            })}
            <tr className="own-goal-row">
              <th>자책/미기록</th>
              <td>—</td>
              <td>
                <span className="stat-ctrl">
                  {statBtn(OWN_GOAL_ID, 'g', -1, '자책/미기록 골 빼기')}
                  <strong>{own.g}</strong>
                  {statBtn(OWN_GOAL_ID, 'g', 1, '자책/미기록 골 더하기')}
                </span>
              </td>
              <td>—</td>
            </tr>
          </tbody>
        </table>
      )}
      {absentRecorded.size > 0 && (
        <p className="record-note record-warn">
          불참인데 오늘 기록이 남은 선수 {absentRecorded.size}명 · 말의 ! 표시를 확인하세요.
        </p>
      )}
      {ownCur > 0 && <p className="record-note">{quarter + 1}Q 자책/미기록 {ownCur}골 포함</p>}
    </section>
  )
}
