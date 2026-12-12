import { GROUP } from './board'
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
          {onField > 0 && <em>{onField} 필드 · </em>}
          {total}명
        </span>
      </div>
      <div className="token-grid">
        {players.length === 0 ? (
          <p className="group-empty">{emptyText}</p>
        ) : (
          players.map((p) => (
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

export default function Bench({
  zones,
  players,
  totals,
  dragging,
  hoverZone,
  onPointerDown,
}) {
  const bench = (group) => players.filter((p) => !p.pos && p.group === group)
  const onField = (group) => players.filter((p) => p.pos && p.group === group).length

  const dragGroup = dragging ? players.find((p) => p.id === dragging.id)?.group : null
  const canDropToBench = () => dragGroup !== null

  return (
    <aside className="bench" aria-label="선수 명단">
      <Group
        zoneKey="attending"
        title="참석"
        dotClass="dot-attending"
        emptyText="벤치에 남은 참석 선수가 없습니다"
        players={bench(GROUP.ATTENDING)}
        total={totals.attending}
        onField={onField(GROUP.ATTENDING)}
        zoneRef={zones.attending}
        dragging={dragging}
        hoverZone={hoverZone}
        onPointerDown={onPointerDown}
        canAccept={canDropToBench}
      />
      <Group
        zoneKey="guest"
        title="용병"
        dotClass="dot-guest"
        emptyText="용병 명단이 비었습니다"
        players={bench(GROUP.GUEST)}
        total={totals.guest}
        onField={onField(GROUP.GUEST)}
        zoneRef={zones.guest}
        dragging={dragging}
        hoverZone={hoverZone}
        onPointerDown={onPointerDown}
        canAccept={canDropToBench}
      />
      <Group
        zoneKey="absent"
        title="불참"
        dotClass="dot-absent"
        emptyText="불참 선수가 없습니다"
        players={bench(GROUP.ABSENT)}
        total={totals.absent}
        onField={0}
        zoneRef={zones.absent}
        dragging={dragging}
        hoverZone={hoverZone}
        onPointerDown={onPointerDown}
        canAccept={canDropToBench}
      />
    </aside>
  )
}
