import { GROUP } from './board'

// 동그란 선수 말 (벤치/작전판 공용)
export default function Token({
  player,
  onPointerDown,
  ghost = false,
  floating = false,
  style,
  className = '',
}) {
  const groupClass =
    player.group === GROUP.GUEST
      ? 'token-guest'
      : player.group === GROUP.ABSENT
        ? 'token-absent'
        : 'token-attending'

  return (
    <div
      className={`token ${groupClass} ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${className}`}
      style={style}
      data-player-id={player.id}
      data-group={player.group}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, player) : undefined}
    >
      <span className="token-name">{player.name}</span>
    </div>
  )
}
