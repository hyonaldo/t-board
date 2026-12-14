import { GROUP, posYToScreenY } from './board'
import Token, { PairToken } from './Token'

// 우리 진영(하프 코트) 작전판 — 아래가 우리 골대, 위가 하프라인
function PitchLines({ gkHighlight = false }) {
  const LINE = 'rgba(255,255,255,0.86)'
  const sw = 4
  return (
    <svg
      className="pitch-lines"
      viewBox="0 0 680 540"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      {/* 잔디 결 */}
      <defs>
        <linearGradient id="pitchGlow" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.10" />
          <stop offset="55%" stopColor="#ffffff" stopOpacity="0.02" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.16" />
        </linearGradient>
      </defs>

      <rect x="0" y="0" width="680" height="540" fill="url(#pitchGlow)" />

      {/* 경기장 외곽 (하프라인 ~ 우리 골라인) */}
      <rect x="18" y="14" width="644" height="497" fill="none" stroke={LINE} strokeWidth={sw} />

      {/* 하프라인 & 센터서클 (하프라인에서 우리 진영으로 반원) */}
      <line x1="18" y1="14" x2="662" y2="14" stroke={LINE} strokeWidth={sw} />
      <path d="M 253.4 14 A 86.6 86.6 0 0 0 426.6 14" fill="none" stroke={LINE} strokeWidth={sw} />
      <circle cx="340" cy="14" r="4.5" fill="rgba(255,255,255,0.95)" />

      {/* 공격 방향 안내 (작전판 크기에 맞춰 같이 커지고 작아짐) */}
      <text
        x="34"
        y="44"
        fill="rgba(255,255,255,0.42)"
        fontSize="13"
        fontWeight="700"
        letterSpacing="1"
      >
        ▲ 공격 방향
      </text>

      {/* 페널티 박스 */}
      <rect x="149.1" y="354.7" width="381.8" height="156.3" fill="none" stroke={LINE} strokeWidth={sw} />
      {/* 골키퍼 자리(골 에어리어) 표시 — 은은한 보라 음영 + 작은 GK 라벨.
          말을 끌고 있을 때는 조금 더 진하게 보여 '여기에 놓으면 골키퍼'를 알린다. */}
      <g className={`gk-zone ${gkHighlight ? 'is-highlight' : ''}`} data-gk-zone="true">
        <rect x="256.6" y="462.2" width="166.8" height="45.5" rx="7" className="gk-zone-fill" />
        <text x="270" y="490" className="gk-zone-label" textAnchor="start">
          GK
        </text>
      </g>
      {/* 골 에어리어 */}
      <rect x="253.25" y="458.9" width="173.5" height="52.1" fill="none" stroke={LINE} strokeWidth={sw} />
      {/* 페널티 스팟 */}
      <circle cx="340" cy="406.8" r="4.5" fill="rgba(255,255,255,0.95)" />
      {/* 페널티 아크 */}
      <path d="M 270.8 354.7 A 86.6 86.6 0 0 0 409.2 354.7" fill="none" stroke={LINE} strokeWidth={sw} />

      {/* 골대 그물 */}
      <rect x="305.4" y="511" width="69.2" height="15" fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="3" />
      <path
        d="M 305.4 516 H 374.6 M 305.4 521 H 374.6 M 322.7 511 V 526 M 340 511 V 526 M 357.3 511 V 526"
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="1.6"
      />

      {/* 코너 아크 */}
      <path d="M 18 501.5 A 9.5 9.5 0 0 1 27.5 511" fill="none" stroke={LINE} strokeWidth={sw} />
      <path d="M 662 501.5 A 9.5 9.5 0 0 0 652.5 511" fill="none" stroke={LINE} strokeWidth={sw} />
    </svg>
  )
}

export default function Pitch({
  pitchRef,
  players,
  dragPlayerId,
  dragMoved,
  dragGroup,
  dropActive,
  dropPoint,
  landedId,
  pairTargetId = null,
  onPointerDown,
  onBackgroundPointerDown,
  badgeMap = {},
  gkId = null,
  gkZoneHighlight = false,
  children,
}) {
  const onPitch = players.filter((p) => p.pos)
  const byId = new Map(players.map((p) => [p.id, p]))
  // 교체 페어는 한 자리에 한 덩어리로 그린다 (기준선수 말 위에 교체선수를 포갠 모양)
  const pairBases = onPitch.filter((p) => p.pairRole === 'base' && p.pairWith)
  const singles = onPitch.filter((p) => !p.pairWith)
  const energyOf = (id) => Math.max(0, Math.min(4, 4 - Number(badgeMap[id] || 0)))
  const showConvertHint = dragGroup === GROUP.ABSENT && dragMoved && !pairTargetId
  const showPairHint = Boolean(pairTargetId)
  const isDragging = (p) =>
    dragMoved && (dragPlayerId === p.id || (p.pairWith && dragPlayerId === p.pairWith))

  return (
    <div
      className={`pitch-frame ${dropActive ? 'is-drop-active' : ''} ${showConvertHint ? 'is-converting' : ''}`}
    >
      <div className="pitch" ref={pitchRef} onPointerDown={onBackgroundPointerDown}>
        <div className="pitch-turf" aria-hidden="true" />
        <PitchLines gkHighlight={gkZoneHighlight} />

        <div className="zone-labels" aria-hidden="true">
          <span>공격</span>
          <span>미드</span>
          <span>수비</span>
        </div>

        <div className="pitch-watermark" aria-hidden="true">
          우리 진영
        </div>

        {onPitch.length === 0 && (
          <div className="pitch-empty" aria-hidden="true">
            <strong>선수 말을 끌어다 놓으세요</strong>
            <span>불참 선수를 그대로 끌어오면 참석으로 바뀝니다</span>
            <span>이미 있는 말 위에 포개 놓으면 교체 페어가 됩니다</span>
          </div>
        )}

        {singles.map((p) => (
          <Token
            key={p.id}
            player={p}
            className="token-on-pitch"
            source="pitch"
            energy={energyOf(p.id)}
            gk={p.id === gkId}
            landed={landedId === p.id}
            ghost={dragMoved && dragPlayerId === p.id}
            mergeTarget={pairTargetId === p.id}
            style={{ left: `${p.pos.x}%`, top: `${posYToScreenY(p.pos.y)}%` }}
            onPointerDown={onPointerDown}
          />
        ))}

        {pairBases.map((p) => {
          const sub = byId.get(p.pairWith)
          if (!sub) return null
          return (
            <PairToken
              key={`pair-${p.id}`}
              base={p}
              sub={sub}
              className="token-on-pitch"
              baseEnergy={energyOf(p.id)}
              subEnergy={energyOf(sub.id)}
              landed={landedId === p.id || landedId === sub.id}
              ghost={isDragging(p)}
              mergeTarget={false}
              style={{ left: `${p.pos.x}%`, top: `${posYToScreenY(p.pos.y)}%` }}
              onPointerDown={onPointerDown}
            />
          )
        })}

        {dropActive && dropPoint && (
          <div
            className="drop-marker"
            aria-hidden="true"
            style={{ left: `${dropPoint.x}%`, top: `${dropPoint.y}%` }}
          />
        )}

        {showPairHint && (
          <div className="pitch-pair-hint" aria-hidden="true">
            놓으면 <strong>교체 페어</strong>로 붙습니다 · 0.5Q
          </div>
        )}

        {showConvertHint && (
          <div className="pitch-convert-hint" aria-hidden="true">
            놓으면 <strong>참석</strong>으로 전환
          </div>
        )}

        {children}
      </div>
    </div>
  )
}
