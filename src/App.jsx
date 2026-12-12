import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  FIELD_TARGET,
  GROUP,
  MAX_NAME_LENGTH,
  POLL_INTERVAL_MS,
  SYNC_API_URL,
  clampPitchX,
  countGroups,
  createInitialPlayers,
  loadPlayers,
  normalizePlayers,
  normalizeToHalfCourt,
  savePlayers,
  screenYToPosY,
} from './board'
import Bench from './Bench'
import Pitch from './Pitch'
import RosterDialog from './RosterDialog'
import Token from './Token'
import { saveBoardImage } from './capture'

const SYNC_LABEL = {
  connecting: '연결 중...',
  synced: '실시간 동기화',
  saving: '저장 중...',
  error: '동기화 오류',
}

const DOUBLE_TAP_MS = 380

function makeId() {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export default function App() {
  const [players, setPlayers] = useState(loadPlayers)
  const [drag, setDrag] = useState(null)
  const [hoverZone, setHoverZone] = useState(null)
  const [syncStatus, setSyncStatus] = useState('connecting')
  const [undoDepth, setUndoDepth] = useState(0)
  const [toast, setToast] = useState(null)
  const [capturing, setCapturing] = useState(false)
  const [rosterOpen, setRosterOpen] = useState(false)

  const pitchRef = useRef(null)
  const zoneRefs = {
    attending: useRef(null),
    absent: useRef(null),
  }
  const dragRef = useRef(null)
  const playersRef = useRef(players)
  const undoRef = useRef([])
  const lastSyncedAtRef = useRef(0)
  const savingCountRef = useRef(0)
  const toastTimerRef = useRef(0)
  const lastTapRef = useRef(null)
  const writeChainRef = useRef(Promise.resolve())

  playersRef.current = players

  const showToast = useCallback((message) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), 1800)
  }, [])

  // 로컬 캐시 저장
  useEffect(() => {
    savePlayers(players)
  }, [players])

  // 서버(Cloudflare KV)에 상태 저장
  // 빠르게 여러 번 바뀌어도 마지막 상태가 최종으로 남도록 전송을 순서대로 처리한다.
  const pushState = useCallback((nextPlayers) => {
    savingCountRef.current += 1
    setSyncStatus('saving')
    writeChainRef.current = writeChainRef.current.then(async () => {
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
    })
    return writeChainRef.current
  }, [])

  // 로컬 상태 변경 → 화면 + 서버 동시 반영 (React 상태 갱신 함수 밖에서 계산해 중복 전송 방지)
  const commitPlayers = useCallback(
    (updater, { undo = true } = {}) => {
      const prev = playersRef.current
      const next = typeof updater === 'function' ? updater(prev) : updater
      if (!Array.isArray(next) || next === prev) return
      if (undo) {
        undoRef.current.push(prev)
        if (undoRef.current.length > 40) undoRef.current.shift()
        setUndoDepth(undoRef.current.length)
      }
      playersRef.current = next
      setPlayers(next)
      void pushState(next)
    },
    [pushState],
  )

  const undo = useCallback(() => {
    const prev = undoRef.current.pop()
    setUndoDepth(undoRef.current.length)
    if (!prev) return
    playersRef.current = prev
    setPlayers(prev)
    void pushState(prev)
    showToast('되돌렸습니다')
  }, [pushState, showToast])

  // 최초 로드 및 2초 주기 서버 상태 폴링
  useEffect(() => {
    let active = true

    const pullState = async (force = false) => {
      if (!force && (document.hidden || dragRef.current || savingCountRef.current > 0)) {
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
          const normalized = normalizeToHalfCourt(normalizePlayers(data.players))
          playersRef.current = normalized.players
          setPlayers(normalized.players)
          undoRef.current = []
          setUndoDepth(0)
          // 예전 풀코트 좌표나 예전 '용병' 그룹을 정리했다면 서버 상태도 새 기준으로 맞춰 둔다
          const reshaped = JSON.stringify(normalized.players) !== JSON.stringify(data.players)
          if (normalized.changed || reshaped) void pushState(normalized.players)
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
  }, [pushState])

  // 현재 포인터 좌표가 어느 드롭 영역 위인지 판정
  const zoneAt = useCallback((clientX, clientY) => {
    const rect = pitchRef.current?.getBoundingClientRect()
    if (
      rect &&
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      return 'pitch'
    }
    for (const key of ['attending', 'absent']) {
      const el = zoneRefs[key].current
      if (!el) continue
      const r = el.getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return key
      }
    }
    return null
  }, [])

  // 드래그 중 전역 포인터 이동/종료 처리
  useEffect(() => {
    if (!drag) return

    const onMove = (e) => {
      const current = dragRef.current
      if (!current) return
      const dx = e.clientX - current.startX
      const dy = e.clientY - current.startY
      const moved = current.moved || Math.hypot(dx, dy) > 6
      const next = { ...current, clientX: e.clientX, clientY: e.clientY, moved }
      dragRef.current = next
      setDrag(next)
      setHoverZone(moved ? zoneAt(e.clientX, e.clientY) : null)
    }

    const onUp = (e) => {
      const current = dragRef.current
      dragRef.current = null
      setDrag(null)
      setHoverZone(null)
      if (!current || !current.moved) return

      // 실제로 움직인 드래그 뒤에는 더블탭 판정을 초기화한다
      lastTapRef.current = null

      const player = playersRef.current.find((p) => p.id === current.id)
      if (!player) return
      const zone = zoneAt(e.clientX, e.clientY)

      // 1) 작전판에 놓기 — 불참 선수는 자동으로 참석으로 바뀐다
      if (zone === 'pitch') {
        const rect = pitchRef.current.getBoundingClientRect()
        const xPct = ((e.clientX - rect.left) / rect.width) * 100
        const yPct = ((e.clientY - rect.top) / rect.height) * 100
        const pos = { x: clampPitchX(xPct), y: screenYToPosY(yPct) }
        const converted = player.group === GROUP.ABSENT
        commitPlayers((prev) =>
          prev.map((p) =>
            p.id === current.id
              ? { ...p, pos, group: GROUP.ATTENDING }
              : p,
          ),
        )
        if (converted) showToast(`${player.name} · 불참 → 참석`)
        if (navigator.vibrate) navigator.vibrate(8)
        return
      }

      // 2) 불참 영역에 놓기 — 참석/필드 선수는 불참으로 바뀐다
      if (zone === 'absent') {
        if (player.group === GROUP.ABSENT && !player.pos) return
        commitPlayers((prev) =>
          prev.map((p) =>
            p.id === current.id ? { ...p, group: GROUP.ABSENT, pos: null } : p,
          ),
        )
        showToast(`${player.name} · 불참`)
        return
      }

      // 3) 참석 영역에 놓기 — 불참 선수는 참석으로 바뀌고, 필드 선수는 벤치로 돌아온다
      if (zone === 'attending') {
        if (player.group === GROUP.ATTENDING && !player.pos) return
        const converted = player.group === GROUP.ABSENT
        commitPlayers((prev) =>
          prev.map((p) =>
            p.id === current.id ? { ...p, group: GROUP.ATTENDING, pos: null } : p,
          ),
        )
        showToast(converted ? `${player.name} · 불참 → 참석` : `${player.name} · 벤치로`)
        return
      }

      // 4) 그 밖으로 끌어내면 벤치로 복귀 (상태는 그대로)
      if (player.pos) {
        commitPlayers((prev) => prev.map((p) => (p.id === current.id ? { ...p, pos: null } : p)))
        showToast(`${player.name} · 벤치로`)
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
  })

  // 키보드: Ctrl/⌘+Z 되돌리기
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        if (rosterOpen) return
        e.preventDefault()
        undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, rosterOpen])

  const startDrag = (e, player) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()

    const now = performance.now()
    const tap = lastTapRef.current
    // 작전판 위의 말을 두 번 탭하면 벤치로 복귀 (모바일 더블탭 / 데스크톱 더블클릭)
    if (player.pos && tap && tap.id === player.id && now - tap.t < DOUBLE_TAP_MS) {
      lastTapRef.current = null
      setDrag(null)
      commitPlayers((prev) => prev.map((p) => (p.id === player.id ? { ...p, pos: null } : p)))
      showToast(`${player.name} · 벤치로`)
      return
    }
    lastTapRef.current = { id: player.id, t: now }

    const next = {
      id: player.id,
      startX: e.clientX,
      startY: e.clientY,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
    }
    dragRef.current = next
    setDrag(next)
  }

  const clearPitch = () => {
    if (!playersRef.current.some((p) => p.pos)) {
      showToast('작전판이 이미 비어 있습니다')
      return
    }
    commitPlayers((prev) => prev.map((p) => (p.pos ? { ...p, pos: null } : p)))
    showToast('작전판을 비웠습니다')
  }

  const resetAll = () => {
    const ok = window.confirm('명단을 처음 상태로 되돌립니다. 추가한 말은 사라집니다. 계속할까요?')
    if (!ok) return
    commitPlayers(createInitialPlayers())
    showToast('초기 명단으로 되돌렸습니다')
  }

  const addPlayer = (rawName, isGuest) => {
    const name = String(rawName || '').trim().slice(0, MAX_NAME_LENGTH)
    if (!name) {
      showToast('이름을 입력해 주세요')
      return false
    }
    if (playersRef.current.some((p) => p.name === name)) {
      showToast(`'${name}' 은(는) 이미 명단에 있습니다`)
      return false
    }
    commitPlayers((prev) => [
      ...prev,
      { id: makeId(), name, group: GROUP.ATTENDING, guest: Boolean(isGuest), pos: null },
    ])
    showToast(`${name} 추가 · 참석 명단`)
    return true
  }

  const renamePlayer = (id, rawName) => {
    const name = String(rawName || '').trim().slice(0, MAX_NAME_LENGTH)
    if (!name) {
      showToast('이름을 입력해 주세요')
      return false
    }
    if (playersRef.current.some((p) => p.id !== id && p.name === name)) {
      showToast(`'${name}' 은(는) 이미 명단에 있습니다`)
      return false
    }
    commitPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)))
    showToast('이름을 바꿨습니다')
    return true
  }

  const deletePlayer = (player) => {
    const ok = window.confirm(`'${player.name}' 말을 명단에서 뺍니다. 계속할까요?`)
    if (!ok) return
    commitPlayers((prev) => prev.filter((p) => p.id !== player.id))
    showToast(`${player.name} 삭제`)
  }

  const capture = async () => {
    if (capturing) return
    setCapturing(true)
    try {
      await saveBoardImage(pitchRef.current, playersRef.current)
      showToast('이미지로 저장했습니다')
    } catch {
      showToast('이미지 저장에 실패했습니다')
    } finally {
      setCapturing(false)
    }
  }

  const totals = useMemo(() => countGroups(players), [players])
  const onPitchCount = totals.onPitch
  const countClass =
    onPitchCount === FIELD_TARGET ? 'count-exact' : onPitchCount > FIELD_TARGET ? 'count-over' : 'count-normal'

  const draggedPlayer = drag ? players.find((p) => p.id === drag.id) : null

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">⚽</span>
          <div className="brand-text">
            <h1>T-Board</h1>
            <span className="subtitle">T축구 작전판</span>
          </div>
        </div>

        <div className="status-strip">
          <span className={`field-counter ${countClass}`} title="작전판에 올라간 선수 수">
            <span className="counter-label">필드</span>
            <strong className="counter-num">{onPitchCount}</strong>
            <span className="counter-unit">/ {FIELD_TARGET}명</span>
          </span>
          <span className={`sync-badge sync-${syncStatus}`} data-sync={syncStatus}>
            {SYNC_LABEL[syncStatus]}
          </span>
        </div>

        <div className="actions">
          <button
            type="button"
            className="action-btn add"
            onClick={() => setRosterOpen(true)}
            title="선수 말 추가·이름 변경·삭제"
          >
            <span className="icon" aria-hidden="true">＋</span>
            <span className="btn-label">말 추가</span>
            <span className="btn-label-short">추가</span>
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={undo}
            disabled={undoDepth === 0}
            title="되돌리기 (Ctrl+Z)"
          >
            <span className="icon" aria-hidden="true">↶</span>
            <span className="btn-label">되돌리기</span>
            <span className="btn-label-short">되돌림</span>
          </button>
          <button type="button" className="action-btn" onClick={clearPitch} title="작전판만 비우기">
            <span className="icon" aria-hidden="true">⌫</span>
            <span className="btn-label">필드 비우기</span>
            <span className="btn-label-short">비우기</span>
          </button>
          <button
            type="button"
            className="action-btn"
            onClick={capture}
            disabled={capturing}
            title="현재 작전판을 이미지로 저장"
          >
            <span className="icon" aria-hidden="true">⤓</span>
            <span className="btn-label">이미지 저장</span>
            <span className="btn-label-short">저장</span>
          </button>
          <button type="button" className="action-btn danger" onClick={resetAll} title="명단 초기화">
            <span className="icon" aria-hidden="true">⟲</span>
            <span className="btn-label">초기화</span>
            <span className="btn-label-short">초기화</span>
          </button>
        </div>
      </header>

      <main className="pitch-area">
        <Pitch
          pitchRef={pitchRef}
          players={players}
          dragPlayerId={drag?.id}
          dragMoved={drag?.moved}
          dragGroup={draggedPlayer?.group}
          dropActive={Boolean(drag?.moved && hoverZone === 'pitch')}
          onPointerDown={startDrag}
        />
        <p className="pitch-caption">
          말을 끌어 배치 · 불참 선수는 끌어오면 참석 · 불참 영역에 놓으면 불참 · 작전판 말 두 번 탭하면 벤치 복귀
        </p>
      </main>

      <Bench
        zones={zoneRefs}
        players={players}
        totals={totals}
        dragging={drag}
        hoverZone={hoverZone}
        onPointerDown={startDrag}
      />

      {draggedPlayer && drag?.moved && (
        <Token player={draggedPlayer} floating style={{ left: drag.clientX, top: drag.clientY }} />
      )}

      {rosterOpen && (
        <RosterDialog
          players={players}
          onAdd={addPlayer}
          onRename={renamePlayer}
          onDelete={deletePlayer}
          onClose={() => setRosterOpen(false)}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
