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
import RosterImportDialog from './RosterImportDialog'
import Token from './Token'
import { saveBoardImage } from './capture'
import { buildImportPlan } from './rosterImport'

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
  const [importOpen, setImportOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [landedId, setLandedId] = useState(null)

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
  const landedTimerRef = useRef(0)
  const menuRef = useRef(null)
  const lastTapRef = useRef(null)
  const writeChainRef = useRef(Promise.resolve())
  const retryTimerRef = useRef(0)
  const retryCountRef = useRef(0)
  const pushStateRef = useRef(null)
  const unsavedRef = useRef(false)

  playersRef.current = players

  const showToast = useCallback((message, ms = 1800) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), ms)
  }, [])

  // 드롭 성공을 눈으로 확인할 수 있게 착지한 말을 잠깐 튀게 한다
  const markLanded = useCallback((id, pattern = 12) => {
    setLandedId(id)
    window.clearTimeout(landedTimerRef.current)
    landedTimerRef.current = window.setTimeout(() => setLandedId(null), 650)
    if (navigator.vibrate) navigator.vibrate(pattern)
  }, [])

  // 더보기 메뉴 바깥 클릭 / Esc 로 닫기
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e) => {
      if (!menuRef.current?.contains(e.target)) setMenuOpen(false)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // 로컬 캐시 저장
  useEffect(() => {
    savePlayers(players)
  }, [players])

  // 저장 실패 후 재시도 (최신 상태 기준, 최대 5회)
  const scheduleRetry = useCallback(() => {
    if (retryCountRef.current >= 5) return
    window.clearTimeout(retryTimerRef.current)
    retryTimerRef.current = window.setTimeout(() => {
      if (!unsavedRef.current) return
      retryCountRef.current += 1
      void pushStateRef.current?.(playersRef.current)
    }, 2500)
  }, [])

  // 네트워크가 돌아오면 바로 다시 저장한다
  useEffect(() => {
    const onOnline = () => {
      if (!unsavedRef.current) return
      retryCountRef.current = 0
      void pushStateRef.current?.(playersRef.current)
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [])

  // 서버(Cloudflare KV)에 상태 저장
  // 빠르게 여러 번 바뀌어도 마지막 상태가 최종으로 남도록 전송을 순서대로 처리한다.
  // 한 번 실패했다고 조용히 끝내지 않고, 잠시 뒤 최신 상태로 다시 보낸다.
  const pushState = useCallback(
    (nextPlayers) => {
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
          unsavedRef.current = false
          retryCountRef.current = 0
          window.clearTimeout(retryTimerRef.current)
          setSyncStatus('synced')
        } catch {
          unsavedRef.current = true
          setSyncStatus('error')
          scheduleRetry()
        } finally {
          savingCountRef.current = Math.max(0, savingCountRef.current - 1)
        }
      })
      return writeChainRef.current
    },
    [scheduleRetry],
  )
  pushStateRef.current = pushState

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

  // 밴드 투표(캡처 OCR / 붙여넣기) 결과를 곷바로 명단에 적용한다.
  // 미리보기 없이 반영하고, 잘못되면 기존 되돌리기(Undo)로 원복한다.
  const applyRosterImport = useCallback(
    (parsed, source = '캡처') => {
      const { next, stats } = buildImportPlan(playersRef.current, parsed)
      const changed = stats.attending + stats.absent + stats.added
      const prefix = source === '붙여넣기' ? '📋 ' : '📷 '
      const counts = `참석 ${parsed.attending.length} · 불참 ${parsed.absent.length}`
      if (!changed) {
        showToast(`${prefix}명단이 이미 최신입니다 · ${counts}`, 2200)
        return true
      }
      commitPlayers(next)
      const added = stats.added ? ` · 새 회원 ${stats.added}` : ''
      showToast(`${prefix}${counts} 반영${added}`, 2600)
      return true
    },
    [commitPlayers, showToast],
  )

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
        if (savingCountRef.current === 0 && !unsavedRef.current) {
          setSyncStatus('synced')
        }
      } catch {
        if (active && savingCountRef.current === 0 && !unsavedRef.current) {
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
    // 명단 영역은 위아래로 넉넉히 잡아, 경계 근처에 놓아도 정확히 넣은 것으로 인지되게 한다.
    // 두 영역이 겹치는 구간에서는 중심이 더 가까운 쪽을 고른다.
    let best = null
    let bestDist = Infinity
    for (const key of ['attending', 'absent']) {
      const el = zoneRefs[key].current
      if (!el) continue
      const r = el.getBoundingClientRect()
      const padY = 20
      if (
        clientX >= r.left - 8 &&
        clientX <= r.right + 8 &&
        clientY >= r.top - padY &&
        clientY <= r.bottom + padY
      ) {
        const dist = Math.abs(clientY - (r.top + r.bottom) / 2)
        if (dist < bestDist) {
          bestDist = dist
          best = key
        }
      }
    }
    return best
  }, [])

  // 드래그 중 전역 포인터 이동/종료 처리
  useEffect(() => {
    if (!drag) return

    const onMove = (e) => {
      const current = dragRef.current
      if (!current) return
      const dx = e.clientX - current.startX
      const dy = e.clientY - current.startY

      // 캐러셀(가로로 넘치는 명단)에서 시작한 손짓 판정:
      //  - 가로로 끌면 스크롤이다. 천천히 잡고 끌어도 1:1로 따라와야 한다.
      //  - 세로로 끌면 말을 빼내는 드래그다.
      // 터치는 CSS touch-action: pan-x 가 네이티브 스크롤을 맡고,
      // 마우스는 여기서 scrollLeft 를 직접 1:1로 움직인다.
      if (current.mode === 'pending' && current.isCarousel) {
        if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
          if (current.pointerType === 'mouse') {
            const next = { ...current, mode: 'scroll', clientX: e.clientX, clientY: e.clientY }
            dragRef.current = next
            setDrag(next)
            if (current.gridEl) current.gridEl.scrollLeft = current.startScrollLeft - dx
          } else {
            // 네이티브 가로 스크롤이 이어받는다. 말 드래그는 여기서 취소.
            dragRef.current = null
            setDrag(null)
            setHoverZone(null)
          }
          return
        }
        if (Math.abs(dy) <= 8 && Math.hypot(dx, dy) <= 14) {
          const next = { ...current, clientX: e.clientX, clientY: e.clientY }
          dragRef.current = next
          setDrag(next)
          return
        }
        const next = { ...current, mode: 'drag', moved: true, clientX: e.clientX, clientY: e.clientY }
        dragRef.current = next
        setDrag(next)
        setHoverZone(zoneAt(e.clientX, e.clientY))
        return
      }

      if (current.mode === 'scroll') {
        if (current.gridEl) current.gridEl.scrollLeft = current.startScrollLeft - dx
        const next = { ...current, clientX: e.clientX, clientY: e.clientY }
        dragRef.current = next
        setDrag(next)
        return
      }

      const moved = current.moved || Math.hypot(dx, dy) > 6
      const next = {
        ...current,
        mode: moved ? 'drag' : current.mode,
        clientX: e.clientX,
        clientY: e.clientY,
        moved,
      }
      dragRef.current = next
      setDrag(next)
      const zone = moved ? zoneAt(e.clientX, e.clientY) : null
      setHoverZone(zone)

      // 명단 캐러셀 가장자리에 말을 들고 가면 그쪽으로 살살 스크롤해 넣을 자리를 보여준다
      if (moved && (zone === 'attending' || zone === 'absent')) {
        const grid = zoneRefs[zone].current?.querySelector('.token-grid')
        if (grid && grid.scrollWidth > grid.clientWidth + 4) {
          const r = grid.getBoundingClientRect()
          if (e.clientX < r.left + 36) grid.scrollLeft -= 10
          else if (e.clientX > r.right - 36) grid.scrollLeft += 10
        }
      }
    }

    const finish = () => {
      dragRef.current = null
      setDrag(null)
      setHoverZone(null)
    }

    // 브라우저가 스크롤을 가져가거나 제스처가 취소되면 드롭으로 처리하지 않는다
    const onCancel = () => finish()

    const onUp = (e) => {
      const current = dragRef.current
      finish()
      if (!current || current.mode !== 'drag' || !current.moved) return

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
        showToast(converted ? `✓ ${player.name} · 불참 → 참석 · 필드 배치` : `✓ ${player.name} · 필드 배치`)
        markLanded(current.id, 14)
        return
      }

      // 2) 불참 영역에 놓기 — 참석/필드 선수는 불참으로 바뀐다
      if (zone === 'absent') {
        if (player.group === GROUP.ABSENT && !player.pos) {
          showToast(`${player.name} · 이미 불참 명단`)
          markLanded(current.id, 6)
          return
        }
        commitPlayers((prev) =>
          prev.map((p) =>
            p.id === current.id ? { ...p, group: GROUP.ABSENT, pos: null } : p,
          ),
        )
        showToast(`✓ ${player.name} · 불참 명단에 넣음`)
        markLanded(current.id, [10, 40, 10])
        return
      }

      // 3) 참석 영역에 놓기 — 불참 선수는 참석으로 바뀌고, 필드 선수는 벤치로 돌아온다
      if (zone === 'attending') {
        if (player.group === GROUP.ATTENDING && !player.pos) {
          showToast(`${player.name} · 이미 참석 명단`)
          markLanded(current.id, 6)
          return
        }
        const converted = player.group === GROUP.ABSENT
        commitPlayers((prev) =>
          prev.map((p) =>
            p.id === current.id ? { ...p, group: GROUP.ATTENDING, pos: null } : p,
          ),
        )
        showToast(converted ? `✓ ${player.name} · 불참 → 참석 명단에 넣음` : `✓ ${player.name} · 참석 명단으로 복귀`)
        markLanded(current.id, 12)
        return
      }

      // 4) 그 밖으로 끌어내면 벤치로 복귀 (상태는 그대로)
      if (player.pos) {
        commitPlayers((prev) => prev.map((p) => (p.id === current.id ? { ...p, pos: null } : p)))
        showToast(`✓ ${player.name} · 벤치로 복귀`)
        markLanded(current.id, 10)
        return
      }

      // 놓을 곳이 아닌 곳에 놓으면 원래 자리로 돌아갔다는 것을 알려준다
      showToast(`${player.name} · 원래 자리로 돌아감`)
      markLanded(current.id, 6)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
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

  const startDrag = (e, player, source = 'bench') => {
    if (e.pointerType === 'mouse' && e.button !== 0) return

    const gridEl = source === 'bench' ? e.currentTarget?.closest('.token-grid') : null
    const isCarousel = Boolean(gridEl && gridEl.scrollWidth > gridEl.clientWidth + 4)

    // 캐러셀 안의 말은 가로 스크롤을 막지 않는다. 세로로 끌 때만 말 드래그가 된다.
    // 작전판 말과 (캐러셀이 아닌) 명단 말은 바로 드래그한다.
    if (!isCarousel || e.pointerType === 'mouse') e.preventDefault()

    const now = performance.now()
    const tap = lastTapRef.current
    // 작전판 위의 말을 두 번 탭하면 벤치로 복귀 (모바일 더블탭 / 데스크톱 더블클릭)
    if (player.pos && tap && tap.id === player.id && now - tap.t < DOUBLE_TAP_MS) {
      lastTapRef.current = null
      setDrag(null)
      commitPlayers((prev) => prev.map((p) => (p.id === player.id ? { ...p, pos: null } : p)))
      showToast(`✓ ${player.name} · 벤치로 복귀`)
      markLanded(player.id, 10)
      return
    }
    lastTapRef.current = { id: player.id, t: now }

    const next = {
      id: player.id,
      source,
      pointerType: e.pointerType || 'mouse',
      isCarousel,
      gridEl,
      startScrollLeft: gridEl ? gridEl.scrollLeft : 0,
      mode: isCarousel ? 'pending' : 'drag',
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
  const dropPoint = (() => {
    if (!drag?.moved || hoverZone !== 'pitch' || !pitchRef.current) return null
    const r = pitchRef.current.getBoundingClientRect()
    return {
      x: Math.max(5, Math.min(95, ((drag.clientX - r.left) / r.width) * 100)),
      y: Math.max(6, Math.min(94, ((drag.clientY - r.top) / r.height) * 100)),
    }
  })()

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <img
            className="brand-mark"
            src="/logo-tfc-96.png"
            alt=""
            width="34"
            height="34"
            draggable="false"
          />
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
          {syncStatus !== 'synced' && (
            <span className={`sync-badge sync-${syncStatus}`} data-sync={syncStatus}>
              {SYNC_LABEL[syncStatus]}
            </span>
          )}
        </div>

        <div className="actions">
          <button
            type="button"
            className="action-btn import"
            onClick={() => setImportOpen(true)}
            title="밴드 투표 캡처로 참석·불참 명단 반영"
            data-testid="import-open"
          >
            <span className="icon" aria-hidden="true">📷</span>
            <span className="btn-label">명단 업로드</span>
            <span className="btn-label-short">명단</span>
          </button>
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
            aria-label="되돌리기"
          >
            <span className="icon" aria-hidden="true">↶</span>
            <span className="btn-label">되돌리기</span>
          </button>
          <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="action-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="더보기"
              title="더보기"
            >
              <span className="icon" aria-hidden="true">⋯</span>
            </button>
            {menuOpen && (
              <div className="menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); void capture() }}
                  disabled={capturing}
                >
                  ⤓ 이미지 저장
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); clearPitch() }}
                >
                  ⌫ 필드 비우기
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() => { setMenuOpen(false); resetAll() }}
                >
                  ⟲ 명단 초기화
                </button>
              </div>
            )}
          </div>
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
          dropPoint={dropPoint}
          landedId={landedId}
          onPointerDown={startDrag}
        />
      </main>

      <Bench
        zones={zoneRefs}
        players={players}
        totals={totals}
        dragging={drag}
        hoverZone={hoverZone}
        onPointerDown={startDrag}
        landedId={landedId}
      />

      {draggedPlayer && drag?.moved && drag.mode === 'drag' && (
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

      {importOpen && (
        <RosterImportDialog onApply={applyRosterImport} onClose={() => setImportOpen(false)} />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
