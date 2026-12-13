import { GROUP, isGuestPlayer } from './board.js'

// 동그란 선수 말 (벤치/작전판 공용)
// badge 종류
//  - order: 참석 영역 '도착 순서' (흰 배지, 앞에서부터 1·2·3…)
//  - play : (벤치) 출전 쿼터 수 배지
// energy: 작전판 말 위 4칸 에너지 게이지 (0~4, 0.5 단위는 반 칸)
//   남은 에너지 = 4 - 출전 Q횟수 → 0Q 출전은 꽉 참, 2.5Q 출전은 1.5칸
// warn: 불참인데 오늘 기록(출전·골·어시)이 남아 있을 때 조용히 달리는 '!' 경고
//   (불참 말에는 숫자 배지·게이지를 절대 붙이지 않는다)
export default function Token({
  player,
  onPointerDown,
  ghost = false,
  floating = false,
  landed = false,
  source = 'bench',
  badge = null,
  badgeKind = 'play',
  energy = null,
  warn = false,
  style,
  className = '',
}) {
  const groupClass =
    player.group === GROUP.ABSENT
      ? 'token-absent'
      : isGuestPlayer(player)
        ? 'token-guest'
        : 'token-attending'

  // 불참 말에는 어떤 경우에도 숫자 배지·에너지 게이지를 붙이지 않는다.
  // (득점·출전 기록이 남은 선수를 참석→불참으로 옮겼을 때 초록 숫자가 따라붙던 버그)
  const isAbsent = player.group === GROUP.ABSENT
  const badgeValue = isAbsent ? null : badge
  const energyValue = isAbsent ? null : energy
  // 경고는 불참 말에만 (참석으로 돌리면 즉시 사라진다)
  const warnOn = isAbsent && Boolean(warn)

  const badgeLabel =
    badgeValue == null
      ? null
      : badgeKind === 'order'
        ? `${player.name} 도착 순서 ${badgeValue}`
        : `${player.name} 출전 ${badgeValue}쿼터`
  const energyCells =
    energyValue == null
      ? null
      : [0, 1, 2, 3].map((i) => {
          const fill = Math.max(0, Math.min(1, energyValue - i))
          return { i, fill, pct: `${Math.round(fill * 100)}%` }
        })
  const energyLabel =
    energyValue == null
      ? null
      : `${player.name} 출전 ${Number.isInteger(4 - energyValue) ? 4 - energyValue : (4 - energyValue).toFixed(1)}쿼터 · 에너지 ${energyValue}칸`

  return (
    <div
      className={`token ${groupClass} ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${landed ? 'just-landed' : ''} ${className}`}
      style={style}
      data-player-id={player.id}
      data-group={player.group}
      data-guest={isGuestPlayer(player) ? 'true' : 'false'}
      data-badge={badgeValue || undefined}
      data-badge-kind={badgeValue == null ? undefined : badgeKind}
      data-energy={energyValue == null ? undefined : energyValue}
      data-warn={warnOn ? 'record' : undefined}
      aria-label={warnOn ? `${player.name} 불참 · 오늘 기록이 남아 있음` : energyLabel || badgeLabel || player.name}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, player, source) : undefined}
    >
      {warnOn && (
        <span className="token-warn" aria-hidden="true" title="불참인데 오늘 기록이 남아 있어요">
          !
        </span>
      )}
      {energyCells && (
        <span className="energy" aria-hidden="true">
          {energyCells.map(({ i, pct }) => (
            <i className="energy-cell" key={i}>
              <b style={{ width: pct }} />
            </i>
          ))}
        </span>
      )}
      <span className="token-name">{player.name}</span>
    </div>
  )
}
