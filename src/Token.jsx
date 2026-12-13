import { GROUP, isGuestPlayer } from './board.js'

// 4칸 에너지 게이지 (남은 출전 여유 = 4 - 출전Q). 0.5칸은 반만 채운다.
function EnergyCells({ value, className = '' }) {
  if (value == null) return null
  const cells = [0, 1, 2, 3].map((i) => {
    const fill = Math.max(0, Math.min(1, value - i))
    return { i, pct: `${Math.round(fill * 100)}%` }
  })
  return (
    <span className={`energy ${className}`} aria-hidden="true">
      {cells.map(({ i, pct }) => (
        <i className="energy-cell" key={i}>
          <b style={{ width: pct }} />
        </i>
      ))}
    </span>
  )
}

const playText = (used) =>
  Number.isInteger(used) ? String(used) : Number(used).toFixed(1)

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
  mergeTarget = false,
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
  const energyLabel =
    energyValue == null
      ? null
      : `${player.name} 출전 ${playText(4 - energyValue)}쿼터 · 에너지 ${energyValue}칸`

  return (
    <div
      className={`token ${groupClass} ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${landed ? 'just-landed' : ''} ${mergeTarget ? 'merge-target' : ''} ${className}`}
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
      <EnergyCells value={energyValue} />
      <span className="token-name">{player.name}</span>
    </div>
  )
}

// 교체 페어 말 — 한 자리(말 하나 크기) 안에 두 선수를 좌/우 반씩 나눠 보여준다.
//  왼쪽: 먼저 그 자리에 있던 선수(base, 파랑) · 오른쪽: 포개 붙인 교체 선수(sub, 청록)
//  체력 게이지는 말 아래에 두 선수 것으로 나란히 둔다(이름을 가리지 않는다).
//  불참 선수는 페어에 들어오는 순간 참석이 되므로 항상 참석 색이다.
export function PairToken({
  base,
  sub,
  baseEnergy = null,
  subEnergy = null,
  baseOrder = null,
  subOrder = null,
  onPointerDown,
  ghost = false,
  floating = false,
  landed = false,
  mergeTarget = false,
  source = 'pitch',
  style,
  className = '',
}) {
  const baseClass = isGuestPlayer(base) ? 'pair-guest' : ''
  const subClass = isGuestPlayer(sub) ? 'pair-guest' : ''
  return (
    <div
      className={`token token-pair ${ghost ? 'ghost-origin' : ''} ${floating ? 'token-dragging' : ''} ${landed ? 'just-landed' : ''} ${mergeTarget ? 'merge-target' : ''} ${className}`}
      style={style}
      data-player-id={base.id}
      data-pair="true"
      data-pair-sub={sub.id}
      data-pair-energy-base={baseEnergy == null ? undefined : baseEnergy}
      data-pair-energy-sub={subEnergy == null ? undefined : subEnergy}
      data-pair-order-base={baseOrder == null ? undefined : baseOrder}
      data-pair-order-sub={subOrder == null ? undefined : subOrder}
      aria-label={`${base.name} / ${sub.name} 교체 페어 · ${base.name} ${playText(4 - (baseEnergy ?? 4))}Q · ${sub.name} ${playText(4 - (subEnergy ?? 4))}Q · 눌러서 옮기기, 두 번 탭하면 분리`}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, base, source) : undefined}
    >
      <span className={`pair-half pair-base ${baseClass}`}>
        {baseOrder != null && <span className="pair-order pair-order-base" aria-hidden="true">{baseOrder}</span>}
        <span className="token-name">{base.name}</span>
      </span>
      <span className={`pair-half pair-sub ${subClass}`}>
        {subOrder != null && <span className="pair-order pair-order-sub" aria-hidden="true">{subOrder}</span>}
        <span className="token-name">{sub.name}</span>
      </span>
      <span className="pair-divider" aria-hidden="true" />
      <span className="pair-gauges" aria-hidden="true">
        <EnergyCells value={baseEnergy} className="energy-pair" />
        <EnergyCells value={subEnergy} className="energy-pair" />
      </span>
    </div>
  )
}
