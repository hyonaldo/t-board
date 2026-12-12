import { GROUP, isGuestPlayer, sortByName } from './board'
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
}) {
  const hover = hoverZone === zoneKey
  const accepts = canAccept ? canAccept() : true
  const sorted = sortByName(players)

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
        <span className="badge">
          {onField > 0 && <em>필드 {onField} · </em>}
          {total}명
        </span>
      </div>
      <div className="token-grid">
        {sorted.length === 0 ? (
          <p className="group-empty">{emptyText}</p>
        ) : (
          sorted.map((p) => (
            <Token
              key={p.id}
              player={p}
              ghost={dragging?.id === p.id && dragging.moved}
              onPointerDown={onPointerDown}
            />
          ))
        )}
      </div>
    </section>
  )
}

export default function Bench({ zones, players, totals, dragging, hoverZone, onPointerDown }) {
  const bench = (group) => players.filter((p) => !p.pos && p.group === group)
  const onField = (group) => players.filter((p) => p.pos && p.group === group).length
  const guestCount = players.filter((p) => isGuestPlayer(p)).length

  const dragGroup = dragging ? players.find((p) => p.id === dragging.id)?.group : null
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
      />
      <p className="bench-note">
        참석·불참 사이로 끌어 옮기면 상태가 바뀝니다 · 용병 {guestCount}명 포함
      </p>
    </aside>
  )
}
