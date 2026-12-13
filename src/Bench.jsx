import { GROUP, sortBenchPlayers } from './board'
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
  const hover = hoverZone === zoneKey
  const accepts = canAccept ? canAccept() : true
  const sorted = sortBenchPlayers(players)
  // 명단 안에서 순서 변경·자리 이동은 없다. 용병이 맨 앞(용병끼리 이름순), 그 뒤
  // 일반 선수 이름순으로 항상 고정되고, 말을 넣으면 그 정렬 자리로 자동 정렬된다.
  // 드래그 중 자리 표시를 끼워 넣으면 나머지 말이 밀려 영역이 불안해지므로,
  // 하이라이트와 '놓으면 참석/불참' 칩으로만 알린다.
  const cells = sorted.map((p) => (
    <Token
      key={p.id}
      player={p}
      source="bench"
      badge={badgeMap[p.id]}
      landed={landedId === p.id}
      ghost={dragging?.id === p.id && dragging.moved}
      onPointerDown={onPointerDown}
    />
  ))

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
        {sorted.length === 0 ? (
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
