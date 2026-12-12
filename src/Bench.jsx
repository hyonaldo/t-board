import { useEffect, useRef } from 'react'
import { GROUP, sortByName } from './board'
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
}) {
  const hover = hoverZone === zoneKey
  const accepts = canAccept ? canAccept() : true
  const sorted = sortByName(players)
  // 캐러셀 안에서 순서 변경은 없다. 항상 이름순(가나다) 정렬을 유지하고,
  // 말을 다시 넣으면 그 이름순 자리로 자동 정렬된다. 자리 표시는 그 자동 위치를 알려줄 뿐이다.
  const showPlaceholder = Boolean(hover && accepts && dragPlayer && dragging?.moved)
  const alreadyHere = showPlaceholder && !dragPlayer.pos && dragPlayer.group === zoneKey
  const placeholderAt = showPlaceholder && !alreadyHere
    ? sorted.findIndex((p) => p.name.localeCompare(dragPlayer.name, 'ko-KR', { numeric: true }) > 0)
    : -1
  const insertIndex = placeholderAt === -1 ? sorted.length : placeholderAt
  const placeholder = showPlaceholder ? (
    <div key="__drop-placeholder" ref={placeholderRef} className={`drop-placeholder ${alreadyHere ? 'is-here' : ''}`} aria-hidden="true">
      <span>{alreadyHere ? '여기 있음' : '이름순 자리'}</span>
    </div>
  ) : null
  const placeholderRef = useRef(null)
  useEffect(() => {
    if (showPlaceholder) {
      placeholderRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
    }
  }, [showPlaceholder, insertIndex, alreadyHere])
  const cells = []
  sorted.forEach((p, i) => {
    if (showPlaceholder && !alreadyHere && i === insertIndex) cells.push(placeholder)
    cells.push(
      <Token
        key={p.id}
        player={p}
        source="bench"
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

export default function Bench({ zones, players, totals, dragging, hoverZone, onPointerDown, landedId }) {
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
      />
    </aside>
  )
}
