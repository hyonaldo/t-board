import { GROUP, isGuestPlayer } from './board'

// 동그란 선수 말 (벤치/작전판 공용)
export default function Token({
  player,
  onPointerDown,
  ghost = false,
  floating = false,
  landed = false,
  source = 'bench',
  order = null,
  style,
  className = '',
}) {
  const groupClass =
    player.group === GROUP.ABSENT
      ? 'token-absent'
      : isGuestPlayer(player)
        ? 'token-guest'
        : 'token-attending'

  return (
    <div
      className={`token ${groupClass} ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${landed ? 'just-landed' : ''} ${className}`}
      style={style}
      data-player-id={player.id}
      data-group={player.group}
      data-guest={isGuestPlayer(player) ? 'true' : 'false'}
      data-order={order || undefined}
      aria-label={order ? `${player.name} 출석 ${order}번` : player.name}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, player, source) : undefined}
    >
      <span className="token-name">{player.name}</span>
    </div>
  )
}
