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
  ordered = false,
  badgeKind = 'play',
  badgeOf = null,
  energyOf = null,
  warnOf = null,
}) {
  const hover = hoverZone === zoneKey
  const accepts = canAccept ? canAccept() : true
  // 참석 영역은 '도착 순서'(ordered) 그대로, 불참 영역은 기존 정렬(용병→이름순) 유지.
  const sorted = ordered ? players : sortBenchPlayers(players)
  const cells = sorted.map((p) => (
    <Token
      key={p.id}
      player={p}
      source="bench"
      badge={badgeOf ? badgeOf(p.id) : badgeMap[p.id]}
      badgeKind={badgeKind}
      energy={energyOf ? energyOf(p.id) : null}
      warn={warnOf ? Boolean(warnOf(p.id)) : false}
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

export default function Bench({
  zones,
  players,
  totals,
  dragging,
  hoverZone,
  onPointerDown,
  landedId,
  badgeMap,
  attendOrder,
  recordedIds,
  children,
}) {
  const bench = (group) => players.filter((p) => !p.pos && p.group === group)
  // 교체 페어 2명은 한 자리 — 위 카운터(필드 X / 11)와 같은 기준으로 센다
  const onField = (group) =>
    players.filter((p) => p.pos && p.group === group && p.pairRole !== 'sub').length
  // 불참인데 오늘 기록이 남은 선수 → 조용한 '!' 경고 (토스트 없음)
  const warnOf = (id) => Boolean(recordedIds && recordedIds.has(id))

  const dragPlayer = dragging ? players.find((p) => p.id === dragging.id) : null
  const dragGroup = dragPlayer?.group ?? null
  const canDrop = () => dragGroup !== null

  // 참석 명단은 출석(도착) 순서대로 놓고, 말 위 숫자는 앞에서부터 1·2·3… (그 자리에서 다시 매긴다)
  const attending = bench(GROUP.ATTENDING)
  const orderedAttending = [...attending].sort(
    (a, b) => (attendOrder?.[a.id] ?? 9999) - (attendOrder?.[b.id] ?? 9999),
  )
  const orderBadge = new Map(orderedAttending.map((p, i) => [p.id, String(i + 1)]))
  const orderOf = (id) => orderBadge.get(id)
  // 참석 말: 상단 도착 순서(흰 숫자) + 하단 4칸 에너지(남은 출전 여유 = 4 - 출전Q)
  const energyOf = (id) => Math.max(0, Math.min(4, 4 - Number(badgeMap[id] || 0)))

  return (
    <aside className="bench" aria-label="선수 명단">
      <Group
        zoneKey="attending"
        title="참석"
        dotClass="dot-attending"
        emptyText="참석 명단이 비었습니다"
        players={orderedAttending}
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
        ordered
        badgeKind="order"
        badgeOf={orderOf}
        energyOf={energyOf}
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
        badgeKind="play"
        warnOf={warnOf}
      />
      {children}
    </aside>
  )
}
