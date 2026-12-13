import { GROUP, isGuestPlayer } from './board.js'

// 동그란 선수 말 (벤치/작전판 공용)
// badge 종류
//  - order: 참석 영역 '도착 순서' (흰 배지, 앞에서부터 1·2·3…)
//  - play : (벤치) 출전 쿼터 수 배지
// energy: 작전판 말 위 4칸 에너지 게이지 (0~4, 0.5 단위는 반 칸)
//   남은 에너지 = 4 - 출전 Q횟수 → 0Q 출전은 꽉 참, 2.5Q 출전은 1.5칸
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
  style,
  className = '',
}) {
  const groupClass =
    player.group === GROUP.ABSENT
      ? 'token-absent'
      : isGuestPlayer(player)
        ? 'token-guest'
        : 'token-attending'

  const badgeLabel =
    badge == null
      ? null
      : badgeKind === 'order'
        ? `${player.name} 도착 순서 ${badge}`
        : `${player.name} 출전 ${badge}쿼터`
  const energyCells =
    energy == null
      ? null
      : [0, 1, 2, 3].map((i) => {
          const fill = Math.max(0, Math.min(1, energy - i))
          return { i, fill, pct: `${Math.round(fill * 100)}%` }
        })
  const energyLabel =
    energy == null
      ? null
      : `${player.name} 출전 ${Number.isInteger(4 - energy) ? 4 - energy : (4 - energy).toFixed(1)}쿼터 · 에너지 ${energy}칸`

  return (
    <div
      className={`token ${groupClass} ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${landed ? 'just-landed' : ''} ${className}`}
      style={style}
      data-player-id={player.id}
      data-group={player.group}
      data-guest={isGuestPlayer(player) ? 'true' : 'false'}
      data-badge={badge || undefined}
      data-badge-kind={badge == null ? undefined : badgeKind}
      data-energy={energy == null ? undefined : energy}
      aria-label={energyLabel || badgeLabel || player.name}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, player, source) : undefined}
    >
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
