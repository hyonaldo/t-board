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
  orderEdit = false,
  headerAction = null,
  loading = false,
  skeletonCount = 6,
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
      className={`group ${hover && accepts ? 'drop-hover' : ''} ${hover && !accepts ? 'drop-blocked' : ''} ${orderEdit ? 'is-order-edit' : ''} ${loading ? 'is-loading' : ''}`}
      ref={zoneRef}
      data-zone={zoneKey}
      data-order-edit={orderEdit ? 'true' : undefined}
      data-loading={loading ? 'true' : undefined}
      aria-busy={loading ? 'true' : undefined}
      aria-label={title}
    >
      <div className="group-head">
        <span className={`dot ${dotClass}`} />
        <h2>{title}</h2>
        {!loading && headerAction}
        {loading ? (
          <span className="badge badge-loading">불러오는 중...</span>
        ) : hover && accepts && dragging?.moved ? (
          <span className="drop-chip">놓으면 {title}</span>
        ) : (
          <span className="badge">
            {onField > 0 && <em>필드 {onField} · </em>}
            {total}명
          </span>
        )}
      </div>
      <div className="token-grid">
        {loading ? (
          Array.from({ length: skeletonCount }, (_, i) => (
            <span key={i} className="token-skeleton" aria-hidden="true" />
          ))
        ) : sorted.length === 0 ? (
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
  orderEdit = false,
  onToggleOrderEdit = null,
  loading = false,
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

  // 참석 명단은 출석(도착) 순서대로 놓고, 말 위 숫자는 전체 도착 순서(1·2·3…)로 선수별 고정한다.
  // 필드에 올라간 선수가 벤치에서 빠져도 본인 번호는 유지되고 나머지 번호가 당겨지지 않는다(#27).
  const attending = bench(GROUP.ATTENDING)
  const orderedAttending = [...attending].sort(
    (a, b) => (attendOrder?.[a.id] ?? 9999) - (attendOrder?.[b.id] ?? 9999),
  )
  const orderOf = (id) => (attendOrder?.[id] != null ? String(attendOrder[id]) : null)
  // 참석 말: 상단 도착 순서(흰 숫자) + 하단 4칸 에너지(남은 출전 여유 = 4 - 출전Q)
  const energyOf = (id) => Math.max(0, Math.min(4, 4 - Number(badgeMap[id] || 0)))

  return (
    <aside
      className="bench"
      aria-label="선수 명단"
      data-loading={loading ? 'true' : undefined}
      aria-busy={loading ? 'true' : undefined}
    >
      <Group
        zoneKey="attending"
        title="참석"
        dotClass="dot-attending"
        emptyText={totals.attending > 0 ? '전원 출전 중' : '참석 명단이 비었습니다'}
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
        orderEdit={orderEdit}
        loading={loading}
        skeletonCount={6}
        headerAction={
          onToggleOrderEdit ? (
            <button
              type="button"
              className={`order-edit-btn ${orderEdit ? 'is-editing' : ''}`}
              data-testid="order-edit-btn"
              aria-pressed={orderEdit}
              onClick={onToggleOrderEdit}
              title={orderEdit ? '도착 순서 저장' : '도착 순서 편집'}
            >
              {orderEdit ? '완료' : '도착 순서 편집'}
            </button>
          ) : null
        }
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
        loading={loading}
        skeletonCount={4}
      />
      {children}
    </aside>
  )
}
