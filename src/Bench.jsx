import { useEffect, useRef } from 'react'
import { GROUP, compareBenchPlayers, sortBenchPlayers } from './board'
import Token from './Token'

function Group({
  zoneKey,
  title,
  dotClass,
  emptyText,
  players,
  total,
  onField,
  zoneRef,
  dragging,
  hoverZone,
  onPointerDown,
  canAccept,
  dragPlayer,
  landedId,
  badgeMap = {},
}) {
  // 훅은 JSX에서 참조하기 전에 선언해야 한다.
  // (선언 전에 placeholderRef를 참조하면 드래그 중 렌더가 죽어 검은 화면이 된다)
  const placeholderRef = useRef(null)
  const hover = hoverZone === zoneKey
  const accepts = canAccept ? canAccept() : true
  const sorted = sortBenchPlayers(players)
  // 캐러셀 안에서 순서 변경은 없다. 용병이 맨 앞(용병끼리 이름순), 그 뒤 일반 선수 이름순으로
  // 항상 정렬을 유지하고, 말을 다시 넣으면 그 정렬 자리로 자동 정렬된다.
  // 자리 표시는 그 자동 위치를 알려줄 뿐이다.
  const showPlaceholder = Boolean(hover && accepts && dragPlayer && dragging?.moved)
  const alreadyHere = showPlaceholder && !dragPlayer.pos && dragPlayer.group === zoneKey
  const placeholderAt = showPlaceholder && !alreadyHere
    ? sorted.findIndex((p) => compareBenchPlayers(p, dragPlayer) > 0)
    : -1
  const insertIndex = placeholderAt === -1 ? sorted.length : placeholderAt
  useEffect(() => {
    if (!showPlaceholder) return
    // 자리 표시가 보이도록 캐러셀만 가로로 스크롤한다.
    // scrollIntoView는 페이지 전체를 세로로 밀어 드롭 영역 좌표를 바꿀 수 있어 쓰지 않는다.
    const el = placeholderRef.current
    const grid = el?.parentElement
    if (!el || !grid || grid.scrollWidth <= grid.clientWidth + 4) return
    const gridRect = grid.getBoundingClientRect()
    const elRect = el.getBoundingClientRect()
    if (elRect.left < gridRect.left + 8) {
      grid.scrollBy({ left: elRect.left - gridRect.left - 8, behavior: 'smooth' })
    } else if (elRect.right > gridRect.right - 8) {
      grid.scrollBy({ left: elRect.right - gridRect.right + 8, behavior: 'smooth' })
    }
  }, [showPlaceholder, insertIndex, alreadyHere])
  const placeholder = showPlaceholder ? (
    <div key="__drop-placeholder" ref={placeholderRef} className={`drop-placeholder ${alreadyHere ? 'is-here' : ''}`} aria-hidden="true">
      <span>{alreadyHere ? '여기 있음' : '이름순 자리'}</span>
    </div>
  ) : null
  const cells = []
  sorted.forEach((p, i) => {
    if (showPlaceholder && !alreadyHere && i === insertIndex) cells.push(placeholder)
    cells.push(
      <Token
        key={p.id}
        player={p}
        source="bench"
        badge={badgeMap[p.id]}
        landed={landedId === p.id}
        ghost={dragging?.id === p.id && dragging.moved}
        onPointerDown={onPointerDown}
      />,
    )
  })
  if (showPlaceholder && (alreadyHere || insertIndex >= sorted.length)) cells.push(placeholder)

  return (
    <section
      className={`group ${hover && accepts ? 'drop-hover' : ''} ${hover && !accepts ? 'drop-blocked' : ''}`}
      ref={zoneRef}
      data-zone={zoneKey}
      aria-label={title}
    >
      <div className="group-head">
        <span className={`dot ${dotClass}`} />
        <h2>{title}</h2>
        {hover && accepts && dragging?.moved ? (
          <span className="drop-chip">놓으면 {title}</span>
        ) : (
          <span className="badge">
            {onField > 0 && <em>필드 {onField} · </em>}
            {total}명
          </span>
        )}
      </div>
      <div className="token-grid">
        {sorted.length === 0 && !showPlaceholder ? (
          <p className="group-empty">{emptyText}</p>
        ) : (
          cells
        )}
      </div>
    </section>
  )
}

export default function Bench({ zones, players, totals, dragging, hoverZone, onPointerDown, landedId, badgeMap, children }) {
  const bench = (group) => players.filter((p) => !p.pos && p.group === group)
  const onField = (group) => players.filter((p) => p.pos && p.group === group).length

  const dragPlayer = dragging ? players.find((p) => p.id === dragging.id) : null
  const dragGroup = dragPlayer?.group ?? null
  const canDrop = () => dragGroup !== null

  return (
    <aside className="bench" aria-label="선수 명단">
      <Group
        zoneKey="attending"
        title="참석"
        dotClass="dot-attending"
        emptyText="참석 명단이 비었습니다"
        players={bench(GROUP.ATTENDING)}
        total={totals.attending}
        onField={onField(GROUP.ATTENDING)}
        zoneRef={zones.attending}
        dragging={dragging}
        hoverZone={hoverZone}
        onPointerDown={onPointerDown}
        canAccept={canDrop}
        dragPlayer={dragPlayer}
        landedId={landedId}
        badgeMap={badgeMap}
      />
      <Group
        zoneKey="absent"
        title="불참"
        dotClass="dot-absent"
        emptyText="끌어다 놓으면 불참으로 바뀝니다"
        players={bench(GROUP.ABSENT)}
        total={totals.absent}
        onField={0}
        zoneRef={zones.absent}
        dragging={dragging}
        hoverZone={hoverZone}
        onPointerDown={onPointerDown}
        canAccept={canDrop}
        dragPlayer={dragPlayer}
        landedId={landedId}
        badgeMap={badgeMap}
      />
      {children}
    </aside>
  )
}
