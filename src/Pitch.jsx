import { GROUP, posYToScreenY } from './board'
import Token from './Token'

// 우리 진영(하프 코트) 작전판 — 아래가 우리 골대, 위가 하프라인
function PitchLines() {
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
  onPointerDown,
  onBackgroundPointerDown,
  badgeMap = {},
  children,
}) {
  const onPitch = players.filter((p) => p.pos)
  const showConvertHint = dragGroup === GROUP.ABSENT && dragMoved

  return (
    <div
      className={`pitch-frame ${dropActive ? 'is-drop-active' : ''} ${showConvertHint ? 'is-converting' : ''}`}
    >
      <div className="pitch" ref={pitchRef} onPointerDown={onBackgroundPointerDown}>
        <div className="pitch-turf" aria-hidden="true" />
        <PitchLines />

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
          </div>
        )}

        {onPitch.map((p) => (
          <Token
            key={p.id}
            player={p}
            className="token-on-pitch"
            source="pitch"
            // 말 위 숫자 대신 4칸 에너지 (남은 에너지 = 4 - 출전 Q횟수)
            energy={Math.max(0, Math.min(4, 4 - Number(badgeMap[p.id] || 0)))}
            landed={landedId === p.id}
            ghost={dragPlayerId === p.id && dragMoved}
            style={{ left: `${p.pos.x}%`, top: `${posYToScreenY(p.pos.y)}%` }}
            onPointerDown={onPointerDown}
          />
        ))}

        {dropActive && dropPoint && (
          <div
            className="drop-marker"
            aria-hidden="true"
            style={{ left: `${dropPoint.x}%`, top: `${dropPoint.y}%` }}
          />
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
