import { useEffect, useRef, useState } from 'react'

// 초기 명단 (참석 14명, 불참 10명, 용병 1~9) — 성 제외 이름 위주
const INITIAL_ATTENDING = [
  '효균', '민규', '정혁', '대두', '창현', '순용', '범혁',
  '영현', '춘페이', '용석', '준희', '용현', '상민', '재성',
]

const INITIAL_ABSENT = [
  '석현', '원철', '회화', '정우', '창훈',
  '성윤', '승태', '우성', '성호', '성제',
]

const INITIAL_GUESTS = Array.from({ length: 9 }, (_, i) => `용병${i + 1}`)

// 기존 저장 데이터(성 포함 이름)도 현재 명단 이름으로 자동 치환하기 위한 매핑
const NAME_BY_ID = Object.fromEntries([
  ...INITIAL_ATTENDING.map((name, i) => [`att-${i}`, name]),
  ...INITIAL_GUESTS.map((name, i) => [`guest-${i}`, name]),
  ...INITIAL_ABSENT.map((name, i) => [`abs-${i}`, name]),
])

function normalizePlayers(list) {
  return list.map((p) => (NAME_BY_ID[p.id] ? { ...p, name: NAME_BY_ID[p.id] } : p))
}

const STORAGE_KEY = 't-board-state-v1'
const SYNC_API_URL = 'https://t-board-sync.hunsu-omok.workers.dev/state'
const POLL_INTERVAL_MS = 2000

function createInitialPlayers() {
  return [
    ...INITIAL_ATTENDING.map((name, i) => ({
      id: `att-${i}`,
      name,
      group: 'attending', // 'attending' | 'absent' | 'guest'
      pos: null, // { x: 0..100, y: 0..100 } (작전판 비율 좌표) 또는 null(벤치)
    })),
    ...INITIAL_GUESTS.map((name, i) => ({
      id: `guest-${i}`,
      name,
      group: 'guest',
      pos: null,
    })),
    ...INITIAL_ABSENT.map((name, i) => ({
      id: `abs-${i}`,
      name,
      group: 'absent',
      pos: null,
    })),
  ]
}

function loadPlayers() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return createInitialPlayers()
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed) && parsed.length > 0) return normalizePlayers(parsed)
  } catch {
    // 저장 데이터 손상 시 초기값 사용
  }
  return createInitialPlayers()
}

export default function App() {
  const [players, setPlayers] = useState(loadPlayers)
  const [toggleMode, setToggleMode] = useState(false)
  const [dragging, setDragging] = useState(null) // { id, clientX, clientY, startX, startY, moved }
  const [syncStatus, setSyncStatus] = useState('connecting') // 'connecting' | 'synced' | 'saving' | 'error'
  const pitchRef = useRef(null)
  const draggingRef = useRef(null)
  const lastSyncedAtRef = useRef(0)
  const savingCountRef = useRef(0)

  draggingRef.current = dragging

  // 로컬 캐시 저장
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(players))
    } catch {
      // ignore
    }
  }, [players])

  // 서버(Cloudflare KV)에 상태 저장
  const pushState = async (nextPlayers) => {
    savingCountRef.current += 1
    setSyncStatus('saving')
    try {
      const res = await fetch(SYNC_API_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ players: nextPlayers }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = await res.json()
      if (typeof data.updatedAt === 'number') {
        lastSyncedAtRef.current = Math.max(lastSyncedAtRef.current, data.updatedAt)
      }
      setSyncStatus('synced')
    } catch {
      setSyncStatus('error')
    } finally {
      savingCountRef.current = Math.max(0, savingCountRef.current - 1)
    }
  }

  // 로컬 상태 변경과 동시에 서버 동기화 수행
  const commitPlayers = (updater) => {
    setPlayers((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      void pushState(next)
      return next
    })
  }

  // 최초 로드 및 2초 주기 서버 상태 폴링
  useEffect(() => {
    let active = true

    const pullState = async (force = false) => {
      if (!force && (document.hidden || draggingRef.current || savingCountRef.current > 0)) {
        return
      }
      try {
        const res = await fetch(SYNC_API_URL, { cache: 'no-store' })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = await res.json()
        if (!active) return
        if (
          Array.isArray(data.players) &&
          data.players.length > 0 &&
          typeof data.updatedAt === 'number' &&
          data.updatedAt > lastSyncedAtRef.current
        ) {
          lastSyncedAtRef.current = data.updatedAt
          setPlayers(normalizePlayers(data.players))
        }
        if (savingCountRef.current === 0) {
          setSyncStatus('synced')
        }
      } catch {
        if (active && savingCountRef.current === 0) {
          setSyncStatus('error')
        }
      }
    }

    void pullState(true)
    const timer = window.setInterval(() => void pullState(false), POLL_INTERVAL_MS)
    const onVisible = () => {
      if (!document.hidden) void pullState(true)
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  // 드래그 중 전역 포인터 이동/종료 처리
  useEffect(() => {
    if (!dragging) return

    const onMove = (e) => {
      const dx = e.clientX - dragging.startX
      const dy = e.clientY - dragging.startY
      const moved = dragging.moved || Math.hypot(dx, dy) > 4
      setDragging((prev) => (prev ? { ...prev, clientX: e.clientX, clientY: e.clientY, moved } : null))
    }

    const onUp = (e) => {
      const current = dragging
      setDragging(null)

      // 참/불 전환 모드에서 클릭(드래그 아님) 시 참석 ↔ 불참 토글
      if (toggleMode && !current.moved) {
        commitPlayers((prev) =>
          prev.map((p) => {
            if (p.id !== current.id || p.group === 'guest') return p
            return { ...p, group: p.group === 'attending' ? 'absent' : 'attending' }
          }),
        )
        return
      }

      if (!current.moved) return

      const pitch = pitchRef.current
      if (!pitch) return
      const rect = pitch.getBoundingClientRect()
      const inside =
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom

      if (inside) {
        // 작전판 안쪽 여백을 고려해 4% ~ 96% 범위로 클램프
        const rawX = ((e.clientX - rect.left) / rect.width) * 100
        const rawY = ((e.clientY - rect.top) / rect.height) * 100
        const x = Math.max(4, Math.min(96, rawX))
        const y = Math.max(4, Math.min(96, rawY))
        commitPlayers((prev) => prev.map((p) => (p.id === current.id ? { ...p, pos: { x, y } } : p)))
      } else {
        // 작전판 밖으로 놓으면 벤치로 복귀
        commitPlayers((prev) => prev.map((p) => (p.id === current.id ? { ...p, pos: null } : p)))
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [dragging, toggleMode])

  const startDrag = (e, player) => {
    e.preventDefault()
    setDragging({
      id: player.id,
      clientX: e.clientX,
      clientY: e.clientY,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    })
  }

  const returnToBench = (id) => {
    commitPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, pos: null } : p)))
  }

  const clearPitch = () => {
    commitPlayers((prev) => prev.map((p) => ({ ...p, pos: null })))
  }

  const resetAll = () => {
    commitPlayers(createInitialPlayers())
    setToggleMode(false)
  }

  const onPitch = players.filter((p) => p.pos !== null)
  const benchAttending = players.filter((p) => p.pos === null && p.group === 'attending')
  const benchGuests = players.filter((p) => p.pos === null && p.group === 'guest')
  const benchAbsent = players.filter((p) => p.pos === null && p.group === 'absent')
  const totalAttending = players.filter((p) => p.group === 'attending').length
  const totalAbsent = players.filter((p) => p.group === 'absent').length

  const draggedPlayer = dragging ? players.find((p) => p.id === dragging.id) : null
  const pitchCountClass =
    onPitch.length === 11 ? 'count-exact' : onPitch.length > 11 ? 'count-over' : 'count-normal'

  return (
    <div className="app">
      {/* 왼쪽: 선수 말 패널 */}
      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="brand">
            <h1>T-Board</h1>
            <div className="brand-meta">
              <span className="subtitle">T축구 작전판</span>
              <span className={`sync-badge sync-${syncStatus}`}>
                {syncStatus === 'synced'
                  ? '실시간 동기화'
                  : syncStatus === 'saving'
                    ? '저장 중...'
                    : syncStatus === 'error'
                      ? '동기화 오류'
                      : '연결 중...'}
              </span>
            </div>
          </div>
          <div className={`pitch-counter ${pitchCountClass}`} title="작전판에 올라간 선수 수">
            <span className="counter-label">필드</span>
            <strong className="counter-num">{onPitch.length}</strong>
            <span className="counter-unit">명</span>
          </div>
        </div>

        <div className="toolbar">
          <button
            type="button"
            className={`tool-btn ${toggleMode ? 'active' : ''}`}
            onClick={() => setToggleMode((v) => !v)}
          >
            {toggleMode ? '참/불 전환 중 (클릭)' : '참/불 전환'}
          </button>
          <button type="button" className="tool-btn" onClick={clearPitch}>
            필드 비우기
          </button>
          <button type="button" className="tool-btn subtle" onClick={resetAll}>
            초기화
          </button>
        </div>

        <p className="hint">
          {toggleMode
            ? '선수 말을 클릭하면 참석 ↔ 불참이 바뀜.'
            : '말을 끌어 작전판에 배치. 작전판 말 더블클릭 시 복귀.'}
        </p>

        {/* 참석 */}
        <section className="group">
          <div className="group-head">
            <span className="dot dot-attending" />
            <h2>참석</h2>
            <span className="badge">
              {benchAttending.length} / {totalAttending}
            </span>
          </div>
          <div className="token-grid">
            {benchAttending.map((p) => (
              <div
                key={p.id}
                className={`token token-attending ${dragging?.id === p.id && dragging.moved ? 'ghost-origin' : ''}`}
                onPointerDown={(e) => startDrag(e, p)}
              >
                {p.name}
              </div>
            ))}
          </div>
        </section>

        {/* 용병 */}
        <section className="group">
          <div className="group-head">
            <span className="dot dot-guest" />
            <h2>용병</h2>
            <span className="badge">{benchGuests.length} / 9</span>
          </div>
          <div className="token-grid">
            {benchGuests.map((p) => (
              <div
                key={p.id}
                className={`token token-guest ${dragging?.id === p.id && dragging.moved ? 'ghost-origin' : ''}`}
                onPointerDown={(e) => startDrag(e, p)}
              >
                {p.name}
              </div>
            ))}
          </div>
        </section>

        {/* 불참 */}
        <section className="group">
          <div className="group-head">
            <span className="dot dot-absent" />
            <h2>불참</h2>
            <span className="badge">
              {benchAbsent.length} / {totalAbsent}
            </span>
          </div>
          <div className="token-grid">
            {benchAbsent.map((p) => (
              <div
                key={p.id}
                className={`token token-absent ${dragging?.id === p.id && dragging.moved ? 'ghost-origin' : ''}`}
                onPointerDown={(e) => startDrag(e, p)}
              >
                {p.name}
              </div>
            ))}
          </div>
        </section>
      </aside>

      {/* 오른쪽: 세로 축구 작전판 */}
      <main className="pitch-area">
        <div className="pitch-wrap">
          <div className="pitch" ref={pitchRef}>
            {/* 축구장 라인 (SVG) */}
            <svg className="pitch-lines" viewBox="0 0 680 1050" preserveAspectRatio="none" aria-hidden="true">
              {/* 외곽선 */}
              <rect x="24" y="24" width="632" height="1002" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              {/* 하프라인 & 센터 서클 */}
              <line x1="24" y1="525" x2="656" y2="525" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <circle cx="340" cy="525" r="90" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <circle cx="340" cy="525" r="6" fill="rgba(255,255,255,0.9)" />

              {/* 상단 페널티 박스 & 골 에어리어 */}
              <rect x="140" y="24" width="400" height="160" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <rect x="245" y="24" width="190" height="58" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <circle cx="340" cy="130" r="5" fill="rgba(255,255,255,0.9)" />
              <path d="M 262 184 A 90 90 0 0 0 418 184" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />

              {/* 하단 페널티 박스 & 골 에어리어 */}
              <rect x="140" y="866" width="400" height="160" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <rect x="245" y="968" width="190" height="58" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
              <circle cx="340" cy="920" r="5" fill="rgba(255,255,255,0.9)" />
              <path d="M 262 866 A 90 90 0 0 1 418 866" fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="4" />
            </svg>

            {/* 작전판 상단 인원 표시 배지 */}
            <div className={`pitch-floating-count ${pitchCountClass}`}>
              필드 <strong>{onPitch.length}</strong>명
            </div>

            {/* 작전판에 배치된 선수 말들 */}
            {onPitch.map((p) => (
              <div
                key={p.id}
                className={`token token-on-pitch token-${p.group} ${dragging?.id === p.id && dragging.moved ? 'ghost-origin' : ''}`}
                style={{ left: `${p.pos.x}%`, top: `${p.pos.y}%` }}
                onPointerDown={(e) => startDrag(e, p)}
                onDoubleClick={() => returnToBench(p.id)}
                title="끌어서 이동 / 더블클릭 시 벤치로 복귀"
              >
                {p.name}
              </div>
            ))}
          </div>
        </div>
      </main>

      {/* 드래그 중인 말 플로팅 표시 */}
      {draggedPlayer && dragging.moved && (
        <div
          className={`token token-dragging token-${draggedPlayer.group}`}
          style={{ left: dragging.clientX, top: dragging.clientY }}
        >
          {draggedPlayer.name}
        </div>
      )}
    </div>
  )
}
