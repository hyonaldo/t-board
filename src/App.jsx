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
import {
  activeGoalkeeperId,
  applyPlayersToRecord,
  breakPair,
  describeRemoteChange,
  diffPatch,
  emptyMatch,
  formPair,
  isGoalkeeperPos,
  isMatchEmpty,
  isValidDateKey,
  migrateLegacy,
  normalizeMatch,
  normalizeRoster,
  attendanceOrder,
  badgeMap as buildBadgeMap,
  recordedIds as buildRecordedIds,
  playersFromMatch,
  reorderAttendance,
  todayKey,
} from './record'
import Bench from './Bench'
import MatchStrip from './MatchStrip'
import Pitch from './Pitch'
import RecordPanel from './RecordPanel'
import RosterDialog from './RosterDialog'
import RosterImportDialog from './RosterImportDialog'
import ShareDialog from './ShareDialog'
import StatsDialog from './StatsDialog'
import Token, { PairToken } from './Token'
import { buildImportPlan } from './rosterImport'
import {
  PENDING_QUEUE_KEY,
  REMOTE_HOLD_MS,
  parsePending,
  retryDelay,
  serializePending,
} from './sync'

const SYNC_LABEL = {
  connecting: '연결 중...',
  synced: '실시간 동기화',
  saving: '저장 중...',
  error: '동기화 오류 · 재시도 중',
  quota: '저장 횟수 초과(1일 1천회) · 오전 9시에 리셋돼요',
  pending: '저장 대기 · 눌러서 재시도',
}

const API_BASE = SYNC_API_URL.replace(/\/state$/, '')
const V2_CACHE_KEY = 't-board-v2-cache'
const DOUBLE_TAP_MS = 380
// 교체 페어 말을 꾹 누르고 있으면 분리 선택창이 열린다 (모바일 롱프레스·PC 길게 누르기)
const LONG_PRESS_MS = 450

function makeId() {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

// 4xx(요청 형식 오류)는 재시도해도 같은 결과이므로 영구 실패로 표시한다.
// 409·404는 호출부에서 따로 처리하고, 429/408은 잠시 뒤 재시도한다.
function httpError(status) {
  const err = new Error(`HTTP ${status}`)
  err.status = status
  err.permanent = status >= 400 && status < 500 && status !== 408 && status !== 429
  return err
}

// 앱을 닫거나 새로고침해도 미전송 변경을 잃지 않도록 대기 큐를 브라우저에 보관한다(#19).
function loadPendingQueue() {
  try {
    return parsePending(localStorage.getItem(PENDING_QUEUE_KEY))
  } catch {
    return []
  }
}

function savePendingQueue(queue) {
  try {
    if (!queue.length) {
      localStorage.removeItem(PENDING_QUEUE_KEY)
      return
    }
    localStorage.setItem(PENDING_QUEUE_KEY, serializePending(queue))
  } catch {
    // 저장 실패(사생활 보호 모드)해도 화면 동작은 계속된다
  }
}

// 참석 영역 안에서 손을 놓은 자리의 말과 앞/뒤 판정 (순서 이동용)
function dropTargetAt(clientX, clientY) {
  if (typeof document === 'undefined') return null
  const tokenEl = document.elementFromPoint(clientX, clientY)?.closest?.('.token')
  if (!tokenEl || !tokenEl.closest('[data-zone="attending"]')) return null
  const id = tokenEl.getAttribute('data-player-id')
  if (!id) return null
  const rect = tokenEl.getBoundingClientRect()
  const middleY = rect.top + rect.height / 2
  const middleX = rect.left + rect.width / 2
  const sameRow = Math.abs(clientY - middleY) <= 7
  const after = sameRow ? clientX > middleX : clientY > middleY
  return { id, after }
}

// 작전판에서 손을 놓은 자리 근처에 있는 말 (교체 페어로 포개 붙일 대상).
// 말 중심에서 반지름의 62% 안쪽에 놓여야 '포개 놓은' 것으로 본다.
// 이미 교체 페어인 말은 subId 가 같이 돌아오므로 3명째로 판단할 수 있다.
function pitchTokenAt(clientX, clientY, excludeIds = []) {
  if (typeof document === 'undefined') return null
  let best = null
  for (const el of document.querySelectorAll('.pitch .token')) {
    const id = el.getAttribute('data-player-id')
    const subId = el.getAttribute('data-pair-sub')
    if (!id) continue
    if (excludeIds.includes(id) || (subId && excludeIds.includes(subId))) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const dist = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2))
    const limit = Math.max(16, Math.min(r.width, r.height) * 0.62)
    if (dist <= limit && (!best || dist < best.dist)) {
      best = { id, subId: subId || null, dist, rect: r }
    }
  }
  return best
}

function loadLocalState() {  const today = todayKey()
  try {
    const raw = localStorage.getItem(V2_CACHE_KEY)
    if (raw) {
      const cache = JSON.parse(raw)
      const roster = normalizeRoster(cache.roster)
      const matches = {}
      for (const [date, m] of Object.entries(cache.matches || {})) {
        if (isValidDateKey(date)) matches[date] = normalizeMatch(m, date)
      }
      if (roster.length) {
        const hasTodayCache = Boolean(matches[today])
        const match = matches[today] || emptyMatch(today)
        return { roster, match, matches, quarter: 0, hasTodayCache }
      }
    }
  } catch {
    // 캐시 손상 시 기존 상태로 마이그레이션
  }
  const { roster, match } = migrateLegacy(loadPlayers(), today)
  return { roster, match, matches: { [today]: match }, quarter: 0, hasTodayCache: false }
}

export default function App() {
  const [initial] = useState(loadLocalState)
  const [roster, setRoster] = useState(initial.roster)
  const [match, setMatch] = useState(initial.match)
  const [quarter, setQuarter] = useState(initial.quarter)
  const [players, setPlayers] = useState(() =>
    playersFromMatch(initial.roster, initial.match, initial.quarter),
  )
  const [drag, setDrag] = useState(null)
  const [hoverZone, setHoverZone] = useState(null)
  const [syncStatus, setSyncStatus] = useState('connecting')
  const [undoDepth, setUndoDepth] = useState(0)
  const [toast, setToast] = useState(null)
  const [rosterOpen, setRosterOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [statsOpen, setStatsOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [landedId, setLandedId] = useState(null)
  // 교체 페어로 붙을 대상 말 (끝어오는 중 하이라이트 + 안내)
  const [pairTargetId, setPairTargetId] = useState(null)
  // 교체 페어 분리 선택창 (롱프레스)
  const [pairMenu, setPairMenu] = useState(null)
  // 도착 순서 편집 모드(#27): 편집 모드에서만 벤치 안 드래그로 순서 변경, 완료 시 서버 저장
  const [orderEdit, setOrderEdit] = useState(false)
  const [orderDraft, setOrderDraft] = useState(null)
  // 앱 내 확인 모달 (모바일/웹뷰에서 window.confirm 이 차단되는 문제 대응)
  const [confirmDialog, setConfirmDialog] = useState(null)

  const pitchRef = useRef(null)
  const zoneRefs = {
    attending: useRef(null),
    absent: useRef(null),
  }
  const dragRef = useRef(null)
  const dragApiRef = useRef(null)
  const playersRef = useRef(players)
  const rosterRef = useRef(roster)
  const matchRef = useRef(match)
  const quarterRef = useRef(quarter)
  const matchesCacheRef = useRef(initial.matches)
  const undoRef = useRef([])
  const lastSyncedAtRef = useRef(0)
  const rosterVersionRef = useRef(0)
  const matchVersionRef = useRef(0)
  const v2AvailableRef = useRef(null) // null=미확인, true/false
  const queueRef = useRef([])
  const processingRef = useRef(false)
  const retryTimerRef = useRef(0)
  const toastTimerRef = useRef(0)
  const landedTimerRef = useRef(0)
  const menuRef = useRef(null)
  const lastTapRef = useRef(null)
  const pressTimerRef = useRef(0)
  const pairTargetRef = useRef(null)
  const pairMenuRef = useRef(null)
  const orderEditRef = useRef(false)
  const orderDraftRef = useRef(null)
  const recordedIdsRef = useRef(new Set())
  // 로컬 편집 세대 번호: 폴링 응답이 내 편집보다 오래된 것인지 판단한다(#16·#17).
  const localSeqRef = useRef(0)
  // 마지막 로컬 편집 뒤 잠시(REMOTE_HOLD_MS)는 원격 변경 반영을 미룬다.
  const editUntilRef = useRef(0)
  // 미룬 원격 변경(편집이 멈추면 반영)
  const pendingRemoteRef = useRef(null)
  const conflictToastAtRef = useRef(0)

  playersRef.current = players
  rosterRef.current = roster
  matchRef.current = match
  quarterRef.current = quarter
  orderEditRef.current = orderEdit
  orderDraftRef.current = orderDraft

  const showToast = useCallback((message, ms = 1800) => {
    setToast(message)
    window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(null), ms)
  }, [])

  const markLanded = useCallback((id, pattern = 12) => {
    setLandedId(id)
    window.clearTimeout(landedTimerRef.current)
    landedTimerRef.current = window.setTimeout(() => setLandedId(null), 650)
    if (navigator.vibrate) navigator.vibrate(pattern)
  }, [])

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

  // 교체 페어 분리 선택창: 바깥을 누르거나 Esc 로 닫기
  useEffect(() => {
    if (!pairMenu) return
    const onDown = (e) => {
      if (!pairMenuRef.current?.contains(e.target)) setPairMenu(null)
    }
    const onKey = (e) => {
      if (e.key === 'Escape') setPairMenu(null)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [pairMenu])

  // 로컬 캐시 (v2 + 기존 키 병행)
  useEffect(() => {
    savePlayers(players)
  }, [players])
  useEffect(() => {
    if (isMatchEmpty(match)) {
      delete matchesCacheRef.current[match.date]
    } else {
      matchesCacheRef.current[match.date] = match
    }
    try {
      localStorage.setItem(
        V2_CACHE_KEY,
        JSON.stringify({ roster, matches: matchesCacheRef.current }),
      )
    } catch {
      // ignore
    }
  }, [roster, match])

  const snapshot = useCallback(
    () => ({
      roster: rosterRef.current,
      match: matchRef.current,
      quarter: quarterRef.current,
      players: playersRef.current,
    }),
    [],
  )

  const applyState = useCallback((next) => {
    rosterRef.current = next.roster
    matchRef.current = next.match
    quarterRef.current = next.quarter
    playersRef.current = next.players
    setRoster(next.roster)
    setMatch(next.match)
    setQuarter(next.quarter)
    setPlayers(next.players)
  }, [])

  // ---- 동기화 큐: 패치/증감 연산 + 명단 + 레거시 /state 병행 저장 ----
  const processQueue = useCallback(async () => {
    if (processingRef.current) return
    processingRef.current = true
    let dropped = 0
    try {
      while (queueRef.current.length) {
        const mut = queueRef.current[0]
        setSyncStatus('saving')
        try {
          if (!mut.matchDone && (mut.patch || mut.ops?.length) && v2AvailableRef.current !== false) {
            const res = await fetch(`${API_BASE}/v2/match/${mut.date}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              // patch가 null이면 아예 빼고 보낸다 (Worker가 null patch를 400으로 거부했음)
              body: JSON.stringify({
                mutationId: mut.id,
                // 내가 마지막으로 본 버전을 같이 보낸다. 서버가 더 새 버전이면
                // 병합했다는 표시(conflicted)를 돌려줘 다른 기기 변경을 알 수 있다(#17·#20).
                baseVersion: matchVersionRef.current,
                ...(mut.patch ? { patch: mut.patch } : {}),
                ...(mut.ops?.length ? { ops: mut.ops } : {}),
              }),
            })
            if (res.status === 404) {
              v2AvailableRef.current = false // 구 Worker: 레거시만 사용
            } else {
              if (!res.ok) throw httpError(res.status)
              const data = await res.json()
              v2AvailableRef.current = true
              if (mut.date === matchRef.current.date) {
                if (typeof data.version === 'number') {
                  matchVersionRef.current = Math.max(matchVersionRef.current, data.version)
                }
                if (data.conflicted && Date.now() > (conflictToastAtRef.current || 0)) {
                  conflictToastAtRef.current = Date.now() + 4000
                  showToast('다른 기기 변경과 병합했어요', 2400)
                }
                // 뒤에 쌓인 로컬 변경이 없을 때만 서버 병합 결과를 받아들인다
                if (queueRef.current.length === 1 && data.match && !dragRef.current) {
                  const serverMatch = normalizeMatch(data.match, mut.date)
                  if (JSON.stringify(serverMatch) !== JSON.stringify(matchRef.current)) {
                    applyState({
                      roster: rosterRef.current,
                      match: serverMatch,
                      quarter: quarterRef.current,
                      players: playersFromMatch(rosterRef.current, serverMatch, quarterRef.current),
                    })
                  }
                }
              }
            }
          }
          mut.matchDone = true

          if (!mut.rosterDone && mut.roster && v2AvailableRef.current !== false) {
            let res = await fetch(`${API_BASE}/v2/roster`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ roster: mut.roster, baseVersion: rosterVersionRef.current }),
            })
            if (res.status === 404) {
              v2AvailableRef.current = false
            } else if (res.status === 409) {
              const conflict = await res.json()
              rosterVersionRef.current = conflict.version || 0
              // 다른 기기 변경 위에 로컬 명단을 다시 얹어 한 번 재시도
              res = await fetch(`${API_BASE}/v2/roster`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ roster: mut.roster, baseVersion: rosterVersionRef.current }),
              })
              if (!res.ok) throw httpError(res.status)
              const data = await res.json()
              rosterVersionRef.current = data.version || rosterVersionRef.current
            } else {
              if (!res.ok) throw httpError(res.status)
              const data = await res.json()
              rosterVersionRef.current = Math.max(rosterVersionRef.current, data.version || 0)
            }
            mut.rosterDone = true
          }
          mut.rosterDone = true

          if (!mut.legacyDone) {
            const res = await fetch(SYNC_API_URL, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ players: mut.players }),
            })
            if (!res.ok) throw httpError(res.status)
            const data = await res.json()
            if (typeof data.updatedAt === 'number') {
              lastSyncedAtRef.current = Math.max(lastSyncedAtRef.current, data.updatedAt)
            }
          }
          mut.legacyDone = true
          queueRef.current.shift()
          savePendingQueue(queueRef.current)
        } catch (err) {
          // 서버가 요청 자체를 거부한 경우(400 등)는 다시 보내도 실패한다.
          // 이 변경만 건너뛰고 뒤에 쌓인 변경은 계속 저장해 동기화가 멈추지 않게 한다.
          if (err && err.permanent) {
            console.warn('동기화에서 건너뛴 변경:', err.message)
            queueRef.current.shift()
            savePendingQueue(queueRef.current)
            showToast('저장하지 못한 변경이 있어요', 2400)
            dropped += 1
            continue
          }
          // 5xx/네트워크 오류·429 한도 초과: 횟수 제한 없이 백오프로 계속 재시도한다(#19).
          // 대기 중인 변경은 브라우저에도 보관해 새로고침 뒤에 다시 보낸다.
          mut.retries = (mut.retries || 0) + 1
          savePendingQueue(queueRef.current)
          setSyncStatus(err && err.status === 429 ? 'quota' : 'error')
          window.clearTimeout(retryTimerRef.current)
          retryTimerRef.current = window.setTimeout(() => void processQueue(), retryDelay(mut.retries))
          return
        }
      }
      if (dropped) setSyncStatus('error')
      else setSyncStatus(v2AvailableRef.current === false ? 'synced' : 'synced')
    } finally {
      processingRef.current = false
    }
  }, [applyState, showToast])

  useEffect(() => {
    const onOnline = () => {
      for (const mut of queueRef.current) mut.retries = 0
      void processQueue()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [processQueue])

  const enqueue = useCallback(
    (mut) => {
      queueRef.current.push({ id: makeId(), retries: 0, ...mut })
      savePendingQueue(queueRef.current)
      void processQueue()
    },
    [processQueue],
  )

  // 상태 변경 공통 경로: 되돌리기 스냅샷 + 화면 반영 + 동기화 큐
  const commitApp = useCallback(
    (next, { undo = true, ops = null, patchOverride } = {}) => {
      const prev = snapshot()
      localSeqRef.current += 1
      editUntilRef.current = Date.now() + REMOTE_HOLD_MS
      if (undo) {
        undoRef.current.push(prev)
        if (undoRef.current.length > 40) undoRef.current.shift()
        setUndoDepth(undoRef.current.length)
      }
      applyState(next)
      const sameDate = prev.match.date === next.match.date
      const patch =
        patchOverride !== undefined
          ? patchOverride
          : diffPatch(sameDate ? prev.match : emptyMatch(next.match.date), next.match)
      const rosterChanged = JSON.stringify(prev.roster) !== JSON.stringify(next.roster)
      enqueue({
        date: next.match.date,
        patch: ops ? null : patch || null,
        ops: ops || undefined,
        roster: rosterChanged ? next.roster : null,
        players: next.players,
      })
    },
    [applyState, enqueue, snapshot],
  )

  const commitPlayers = useCallback(
    (updater, { undo = true, keeper } = {}) => {
      const prevPlayers = playersRef.current
      const nextPlayers = typeof updater === 'function' ? updater(prevPlayers) : updater
      if (!Array.isArray(nextPlayers) || nextPlayers === prevPlayers) return
      const { roster: nextRoster, match: nextMatch } = applyPlayersToRecord(
        rosterRef.current,
        matchRef.current,
        nextPlayers,
        quarterRef.current,
        { keeper },
      )
      commitApp(
        { roster: nextRoster, match: nextMatch, quarter: quarterRef.current, players: nextPlayers },
        { undo },
      )
    },
    [commitApp],
  )

  const undo = useCallback(() => {
    const prev = undoRef.current.pop()
    setUndoDepth(undoRef.current.length)
    if (!prev) return
    commitApp(prev, { undo: false })
    showToast('되돌렸습니다')
  }, [commitApp, showToast])

  // 교체 페어에서 한 선수만 떼어 벤치로 보낸다 (롱프레스 분리 선택창).
  // 남은 선수는 그 자리 그대로, 자동 출전은 다시 1Q.
  const detachPair = useCallback(
    (benchId) => {
      if (!pairMenu) return
      const { baseId, subId } = pairMenu
      setPairMenu(null)
      const nameOf = (id) => rosterRef.current.find((r) => r.id === id)?.name || id
      const nextMatch = breakPair(matchRef.current, quarterRef.current, benchId)
      if (!nextMatch) return
      commitApp({
        roster: rosterRef.current,
        match: nextMatch,
        quarter: quarterRef.current,
        players: playersFromMatch(rosterRef.current, nextMatch, quarterRef.current),
      })
      showToast(
        `✓ ${nameOf(baseId)}/${nameOf(subId)} · 교체 페어 해제 (${nameOf(benchId)} 벤치)`,
        2400,
      )
      markLanded(benchId, [10, 30, 10])
    },
    [commitApp, markLanded, pairMenu, showToast],
  )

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

  // ---- 초기 로드 + 폴링 ----
  const adoptServer = useCallback(
    (nextRoster, nextMatch) => {
      applyState({
        roster: nextRoster,
        match: nextMatch,
        quarter: quarterRef.current,
        players: playersFromMatch(nextRoster, nextMatch, quarterRef.current),
      })
      undoRef.current = []
      setUndoDepth(0)
    },
    [applyState],
  )

  const initSync = useCallback(async () => {
    const today = todayKey()
    try {
      const [rosterRes, matchRes] = await Promise.all([
        fetch(`${API_BASE}/v2/roster`, { cache: 'no-store' }),
        fetch(`${API_BASE}/v2/match/${today}`, { cache: 'no-store' }),
      ])
      if (rosterRes.status === 404 || matchRes.status === 404) {
        v2AvailableRef.current = false
        throw new Error('v2 unavailable')
      }
      if (!rosterRes.ok || !matchRes.ok) throw new Error('v2 load failed')
      v2AvailableRef.current = true
      const rosterData = await rosterRes.json()
      const matchData = await matchRes.json()
      rosterVersionRef.current = rosterData.version || 0
      matchVersionRef.current = matchData.version || 0

      // 새로고침 전에 보내지 못한 변경이 있으면 서버 상태로 화면을 덮지 않는다.
      // 화면(로컬 캐시)이 최신이고, 큐는 곧바로 재전송된다(#19).
      if (queueRef.current.length) {
        setSyncStatus('pending')
        return
      }

      if (rosterData.roster && matchData.match) {
        adoptServer(normalizeRoster(rosterData.roster), normalizeMatch(matchData.match, today))
        setSyncStatus('synced')
        return
      }
      // 마이그레이션: 기존 /state players에서 명단+오늘 경기 생성
      const legacyRes = await fetch(SYNC_API_URL, { cache: 'no-store' })
      const legacy = legacyRes.ok ? await legacyRes.json() : { players: null }
      const migrated = Array.isArray(legacy.players) && legacy.players.length
        ? migrateLegacy(legacy.players, today)
        : { roster: rosterRef.current, match: matchRef.current }
      const nextRoster = rosterData.roster ? normalizeRoster(rosterData.roster) : migrated.roster
      const nextMatch = matchData.match ? normalizeMatch(matchData.match, today) : migrated.match
      if (!rosterData.roster) {
        const res = await fetch(`${API_BASE}/v2/roster`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roster: nextRoster, baseVersion: 0 }),
        })
        if (res.ok) rosterVersionRef.current = (await res.json()).version || 1
      }
      if (!matchData.match) {
        const res = await fetch(`${API_BASE}/v2/match/${today}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ match: nextMatch, baseVersion: 0 }),
        })
        if (res.ok) matchVersionRef.current = (await res.json()).version || 1
      }
      adoptServer(nextRoster, nextMatch)
      setSyncStatus('synced')
    } catch {
      // 구 Worker거나 오프라인: 레거시 상태로 동작하고 폴링에서 재시도
      try {
        const res = await fetch(SYNC_API_URL, { cache: 'no-store' })
        if (res.ok) {
          const data = await res.json()
          if (Array.isArray(data.players) && data.players.length) {
            lastSyncedAtRef.current = data.updatedAt || 0
            const normalized = normalizeToHalfCourt(normalizePlayers(data.players))
            if (v2AvailableRef.current === false) {
              const { roster: r, match: m } = migrateLegacy(normalized.players, today)
              adoptServer(r, m)
            }
          }
          setSyncStatus(v2AvailableRef.current === false ? 'synced' : 'error')
          return
        }
      } catch {
        // 아래 오류 표시로
      }
      setSyncStatus('error')
    }
  }, [adoptServer])

  // 미뤄둔 원격 변경을 지금 반영한다(편집이 멈췄거나 화면을 옮길 때).
  const flushPendingRemote = useCallback(() => {
    const pending = pendingRemoteRef.current
    if (!pending) return
    pendingRemoteRef.current = null
    rosterVersionRef.current = Math.max(rosterVersionRef.current, pending.rosterVersion || 0)
    matchVersionRef.current = Math.max(matchVersionRef.current, pending.matchVersion || 0)
    adoptServer(pending.roster, pending.match)
    showToast(`다른 기기 변경 반영${pending.summary ? ` · ${pending.summary}` : ''}`, 2600)
  }, [adoptServer, showToast])

  const pullState = useCallback(async () => {
    if (document.hidden || dragRef.current || queueRef.current.length || processingRef.current) return
    if (v2AvailableRef.current === null) {
      await initSync()
      return
    }
    // 요청을 보낸 시점의 로컬 편집 세대. 응답이 오는 사이 내가 편집했으면
    // 이 응답은 내 편집보다 오래된 것이므로 화면에 반영하지 않는다(#16).
    const seqAtStart = localSeqRef.current
    try {
      if (v2AvailableRef.current) {
        const date = matchRef.current.date
        const [rosterRes, matchRes] = await Promise.all([
          fetch(`${API_BASE}/v2/roster`, { cache: 'no-store' }),
          fetch(`${API_BASE}/v2/match/${date}`, { cache: 'no-store' }),
        ])
        if (!rosterRes.ok || !matchRes.ok) throw new Error('poll failed')
        const rosterData = await rosterRes.json()
        const matchData = await matchRes.json()
        if (localSeqRef.current !== seqAtStart) return
        if (dragRef.current || queueRef.current.length || processingRef.current) return
        let nextRoster = rosterRef.current
        let nextMatch = matchRef.current
        let rosterVersion = rosterVersionRef.current
        let matchVersion = matchVersionRef.current
        if (rosterData.roster && (rosterData.version || 0) > rosterVersion) {
          rosterVersion = rosterData.version
          nextRoster = normalizeRoster(rosterData.roster)
        }
        if (matchData.match && (matchData.version || 0) > matchVersion) {
          matchVersion = matchData.version
          nextMatch = normalizeMatch(matchData.match, date)
        }
        const gameChanged = matchVersion > matchVersionRef.current
        const rosterChanged = rosterVersion > rosterVersionRef.current
        if (gameChanged || rosterChanged) {
          const summary = gameChanged ? describeRemoteChange(matchRef.current, nextMatch) : '명단'
          if (Date.now() < editUntilRef.current && gameChanged) {
            // 내가 편집 중인 동안에는 반영을 미루고 알림만 남긴다(#17).
            pendingRemoteRef.current = {
              roster: nextRoster,
              match: nextMatch,
              rosterVersion,
              matchVersion,
              summary,
            }
            showToast(`다른 기기에서 ${summary || '변경'} · 편집 멈추면 반영`, 2600)
            return
          }
          rosterVersionRef.current = rosterVersion
          matchVersionRef.current = matchVersion
          adoptServer(nextRoster, nextMatch)
          showToast(`다른 기기에서 ${summary || '변경'} 반영`, 2600)
        }
      } else {
        const res = await fetch(SYNC_API_URL, { cache: 'no-store' })
        if (!res.ok) throw new Error('poll failed')
        const data = await res.json()
        if (localSeqRef.current !== seqAtStart) return
        if (
          Array.isArray(data.players) &&
          data.players.length &&
          typeof data.updatedAt === 'number' &&
          data.updatedAt > lastSyncedAtRef.current
        ) {
          lastSyncedAtRef.current = data.updatedAt
          const normalized = normalizeToHalfCourt(normalizePlayers(data.players)).players
          const { roster: r, match: m } = applyPlayersToRecord(
            rosterRef.current,
            matchRef.current,
            normalized,
            quarterRef.current,
          )
          adoptServer(r, m)
        }
      }
      if (!queueRef.current.length) setSyncStatus('synced')
    } catch {
      if (!queueRef.current.length) setSyncStatus('error')
    }
  }, [adoptServer, initSync, showToast])

  useEffect(() => {
    // 지난번에 보내지 못한 변경을 이어서 보낸다(#19).
    const pending = loadPendingQueue()
    if (pending.length) {
      queueRef.current = pending
      setSyncStatus('pending')
    }
    void (async () => {
      await initSync()
      if (queueRef.current.length) void processQueue()
    })()
    const timer = window.setInterval(() => void pullState(), POLL_INTERVAL_MS)
    // 편집이 멈추면 미뤄둔 다른 기기 변경을 반영한다(#17).
    const flushTimer = window.setInterval(() => {
      if (!pendingRemoteRef.current) return
      if (Date.now() < editUntilRef.current) return
      if (dragRef.current || queueRef.current.length || processingRef.current) return
      flushPendingRemote()
    }, 700)
    const onVisible = () => {
      if (!document.hidden) void pullState()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      window.clearInterval(flushTimer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [initSync, pullState, flushPendingRemote, processQueue])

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

  dragApiRef.current = { commitPlayers, showToast, markLanded, zoneAt }

  // 드래그 중 전역 포인터 이동/종료 처리
  // 리스너는 처음 한 번만 붙인다. 예전에는 렌더마다(포인터가 움직일 때마다) 리스너를
  // 떼었다 붙여서 빠르게 연속 배치하면 pointerup 을 놓쳐 말이 제자리로 돌아갔다(#16).
  useEffect(() => {
    const api = () => dragApiRef.current
    const commitPlayers = (...args) => api().commitPlayers(...args)
    const showToast = (...args) => api().showToast(...args)
    const markLanded = (...args) => api().markLanded(...args)
    const zoneAt = (...args) => api().zoneAt(...args)

    // 교체 페어로 붙을 대상 표시 (드래그 중에만)
    const updatePairTarget = (clientX, clientY, draggedId) => {
      const dragged = playersRef.current.find((p) => p.id === draggedId)
      const found = dragged && !dragged.pairWith
        ? pitchTokenAt(clientX, clientY, [draggedId])
        : null
      const nextId = found ? found.id : null
      if (pairTargetRef.current !== nextId) {
        pairTargetRef.current = nextId
        setPairTargetId(nextId)
      }
      return found
    }

    const onMove = (e) => {
      const current = dragRef.current
      if (!current) return
      const dx = e.clientX - current.startX
      const dy = e.clientY - current.startY

      // 캐러셀(가로로 넘치는 명단)에서 시작한 손짓 판정:
      //  - 확실히 가로로 끌 때만 스크롤이다. 천천히 잡고 끌어도 1:1로 따라와야 한다.
      //  - 세로 성분이 조금이라도 있으면 말 드래그를 우선한다. 실제 손가락은
      //    위로 끌 때도 대각선으로 움직여서, 예전 판정(가로 우세면 스크롤)에서는
      //    경기장으로 넣으려다 캐러셀만 돌아가는 일이 잦았다.
      // 네이티브 스크롤에 맡기면 브라우저가 먼저 가져가 pointercancel 로 끊기므로,
      // 말은 touch-action: none 으로 두고 스크롤도 여기서 scrollLeft 를 직접 움직인다.
      if (current.mode === 'pending' && current.isCarousel) {
        const verticalFirst = Math.abs(dy) > 7 && Math.abs(dy) >= Math.abs(dx) * 0.55
        const horizontalClear = Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.8
        if (horizontalClear && !verticalFirst) {
          const next = {
            ...current,
            mode: 'scroll',
            clientX: e.clientX,
            clientY: e.clientY,
            lastX: e.clientX,
            lastT: performance.now(),
            velX: 0,
          }
          dragRef.current = next
          setDrag(next)
          if (current.gridEl) current.gridEl.scrollLeft = current.startScrollLeft - dx
          return
        }
        if (!verticalFirst && Math.hypot(dx, dy) <= 14) {
          const next = { ...current, clientX: e.clientX, clientY: e.clientY }
          dragRef.current = next
          setDrag(next)
          return
        }
        const next = { ...current, mode: 'drag', moved: true, clientX: e.clientX, clientY: e.clientY }
        dragRef.current = next
        setDrag(next)
        setHoverZone(zoneAt(e.clientX, e.clientY))
        updatePairTarget(e.clientX, e.clientY, current.id)
        return
      }

      if (current.mode === 'scroll') {
        if (current.gridEl) current.gridEl.scrollLeft = current.startScrollLeft - dx
        const now = performance.now()
        const dt = Math.max(1, now - (current.lastT || now))
        const velX = (e.clientX - (current.lastX ?? e.clientX)) / dt
        const next = { ...current, clientX: e.clientX, clientY: e.clientY, lastX: e.clientX, lastT: now, velX }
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
      if (moved) {
        window.clearTimeout(pressTimerRef.current)
        updatePairTarget(e.clientX, e.clientY, current.id)
      }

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
      window.clearTimeout(pressTimerRef.current)
      dragRef.current = null
      pairTargetRef.current = null
      setDrag(null)
      setHoverZone(null)
      setPairTargetId(null)
    }

    // 브라우저가 스크롤을 가져가거나 제스처가 취소되면 드롭으로 처리하지 않는다
    const onCancel = () => finish()

    const onUp = (e) => {
      const current = dragRef.current
      if (!current || (e.pointerId != null && current.pointerId != null && e.pointerId !== current.pointerId)) return
      finish()
      // 캐러셀 스크롤은 놓은 뒤에도 관성으로 조금 더 흐르게 (네이티브 느낌 유지)
      if (current?.mode === 'scroll' && current.gridEl && Math.abs(current.velX || 0) > 0.25) {
        const grid = current.gridEl
        let vel = current.velX
        const step = () => {
          grid.scrollLeft -= vel * 16
          vel *= 0.94
          if (Math.abs(vel) > 0.03) requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      }
      if (!current || current.mode !== 'drag' || !current.moved) {
        // 이동 이벤트를 놓쳤어도 실제로 좌표가 움직였으면 드롭으로 본다(빠른 연속 배치).
        const movedFar = current && Math.hypot(e.clientX - current.startX, e.clientY - current.startY) > 6
        if (!current || current.mode !== 'drag' || !current.moved) {
          if (!movedFar) return
          current.mode = 'drag'
          current.moved = true
        }
      }

      // 실제로 움직인 드래그 뒤에는 더블탭 판정을 초기화한다
      lastTapRef.current = null

      const player = playersRef.current.find((p) => p.id === current.id)
      if (!player) return
      const zone = zoneAt(e.clientX, e.clientY)
      const nameOf = (id) => rosterRef.current.find((r) => r.id === id)?.name || id
      // 교체 페어에 속한 말은 두 명이 함께 움직인다
      const pairIds = player.pairWith ? [player.id, player.pairWith] : [player.id]
      const pairNames = pairIds.map(nameOf).join('/')

      // 1) 작전판에 놓기 — 불참 선수는 자동으로 참석으로 바뀐다
      if (zone === 'pitch') {
        const rect = pitchRef.current.getBoundingClientRect()
        const pos = {
          x: clampPitchX(((e.clientX - rect.left) / rect.width) * 100),
          y: screenYToPosY(((e.clientY - rect.top) / rect.height) * 100),
        }
        // 골 박스(골 에어리어) 안에 놓으면 골키퍼 자리(#38).
        // 골키퍼 자리에서는 교체 페어로 붙이지 않고, 놓은 선수를 그 쿼터 골키퍼로 지정한다.
        // (골키퍼 자리에 이미 한 명이 있어도 방금 놓은 선수가 골키퍼가 된다)
        const inGkBox = isGoalkeeperPos(pos)
        // 1-a) 이미 있는 말 위에 포개 놓으면 교체 페어 (한 자리에 2명, 각 0.5Q)
        const target = inGkBox || player.pairWith ? null : pitchTokenAt(e.clientX, e.clientY, [current.id])
        if (target) {
          // 이미 2명이 짝인 자리에는 3명째를 받지 않는다 (원래 자리로 돌려보냄)
          if (target.subId) {
            showToast(`⚠ ${nameOf(target.id)}/${nameOf(target.subId)} 자리는 교체 페어 2명이에요`, 2400)
            markLanded(current.id, 6)
            return
          }
          const nextMatch = formPair(matchRef.current, quarterRef.current, target.id, current.id)
          if (nextMatch) {
            commitApp({
              roster: rosterRef.current,
              match: nextMatch,
              quarter: quarterRef.current,
              players: playersFromMatch(rosterRef.current, nextMatch, quarterRef.current),
            })
            const converted = player.group === GROUP.ABSENT
            showToast(
              `✓ ${nameOf(target.id)}/${player.name} · 교체 페어${converted ? ' (불참 → 참석)' : ''} · 0.5Q씩`,
              2600,
            )
            markLanded(current.id, [12, 30, 12])
            return
          }
        }

        const converted = player.group === GROUP.ABSENT
        // 교체 페어 말은 두 명 다 같은 자리로 옮긴다 (짧은 드래그 = 페어 통째로 이동)
        commitPlayers(
          (prev) =>
            prev.map((p) =>
              pairIds.includes(p.id)
                ? { ...p, pos, group: GROUP.ATTENDING }
                : p,
            ),
          { keeper: inGkBox && !player.pairWith ? player.id : undefined },
        )
        if (player.pairWith) {
          showToast(`✓ ${pairNames} · 교체 페어 이동`)
        } else if (inGkBox) {
          showToast(`⚠ ${player.name} · GK 자리 · 출전 0`, 2200)
        } else {
          showToast(converted ? `✓ ${player.name} · 불참 → 참석 · 필드 배치` : `✓ ${player.name} · 필드 배치`)
        }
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
        // 오늘 기록(출전·골·어시)이 남은 선수를 불참으로 보내면 경고 (기록은 지우지 않는다)
        const recorded = pairIds.filter((id) => recordedIdsRef.current.has(id))
        commitPlayers((prev) =>
          prev.map((p) =>
            pairIds.includes(p.id) ? { ...p, group: GROUP.ABSENT, pos: null } : p,
          ),
        )
        if (recorded.length) {
          showToast(`⚠️ ${recorded.map(nameOf).join('/')} · 불참 (오늘 기록이 남아 있어요)`, 2800)
        } else {
          showToast(pairIds.length > 1 ? `✓ ${pairNames} · 불참 명단에 넣음` : `✓ ${player.name} · 불참 명단에 넣음`)
        }
        markLanded(current.id, [10, 40, 10])
        return
      }

      // 3) 참석 영역에 놓기 — 불참 선수는 참석으로 바뀌고, 필드 선수는 벤치로 돌아온다.
      //    이미 참석 명단에 있는 선수를 다른 말 위에 놓으면 도착 순서를 옮긴다.
      if (zone === 'attending') {
        // 교체 페어 말을 참석 명단으로 내리면 페어가 풀리고 두 명 다 벤치로
        if (player.pairWith) {
          commitPlayers((prev) =>
            prev.map((p) =>
              pairIds.includes(p.id) ? { ...p, group: GROUP.ATTENDING, pos: null } : p,
            ),
          )
          showToast(`✓ ${pairNames} · 참석 명단으로 복귀 (페어 해제)`)
          markLanded(current.id, 12)
          return
        }
        if (player.group === GROUP.ATTENDING && !player.pos) {
          // 도착 순서 변경은 '순서' 편집 모드에서만 가능(#27). 평소 모드에서는 순서 변경 불가.
          if (orderEditRef.current) {
            const target = dropTargetAt(e.clientX, e.clientY)
            if (target && target.id !== current.id) {
              const baseOrder = orderDraftRef.current || attendanceOrder(matchRef.current)
              if (baseOrder.includes(current.id) && baseOrder.includes(target.id)) {
                const nextOrder = baseOrder.filter((id) => id !== current.id)
                let idx = nextOrder.indexOf(target.id)
                if (idx >= 0) {
                  if (target.after) idx += 1
                  nextOrder.splice(idx, 0, current.id)
                  orderDraftRef.current = nextOrder
                  setOrderDraft(nextOrder)
                  showToast(`✓ ${player.name} · 도착 순서 ${target.after ? '뒤로' : '앞으로'} 이동`)
                  markLanded(current.id, 10)
                  return
                }
              }
            }
          }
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
        commitPlayers((prev) =>
          prev.map((p) => (pairIds.includes(p.id) ? { ...p, pos: null } : p)),
        )
        showToast(player.pairWith ? `✓ ${pairNames} · 벤치로 복귀 (페어 해제)` : `✓ ${player.name} · 벤치로 복귀`)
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
  }, [])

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

    // 말 위에서 시작한 손짓은 앱이 판정한다(가로=캐러셀 스크롤, 세로=말 드래그).
    // 브라우저 네이티브 스크롤이 먼저 가져가지 않게 기본 동작을 막는다.
    e.preventDefault()
    window.clearTimeout(pressTimerRef.current)

    const now = performance.now()
    const tap = lastTapRef.current
    // 작전판 위의 말을 두 번 탭하면 벤치로 복귀 (모바일 더블탭 / 데스크톱 더블클릭)
    // 교체 페어 말이면 나중에 붙인 교체 선수(sub)만 벤치로 나가고 기준 선수는 1Q 로 남는다.
    if (player.pos && tap && tap.id === player.id && now - tap.t < DOUBLE_TAP_MS) {
      lastTapRef.current = null
      setDrag(null)
      if (player.pairWith) {
        const benchId = player.pairRole === 'sub' ? player.id : player.pairWith
        const nextMatch = breakPair(matchRef.current, quarterRef.current, benchId)
        if (nextMatch) {
          commitApp({
            roster: rosterRef.current,
            match: nextMatch,
            quarter: quarterRef.current,
            players: playersFromMatch(rosterRef.current, nextMatch, quarterRef.current),
          })
          const nameOf = (id) => rosterRef.current.find((r) => r.id === id)?.name || id
          showToast(`✓ ${nameOf(player.id)}/${nameOf(player.pairWith)} · 교체 페어 해제 (${nameOf(benchId)} 벤치)`, 2400)
          markLanded(benchId, [10, 30, 10])
          return
        }
      }
      commitPlayers((prev) => prev.map((p) => (p.id === player.id ? { ...p, pos: null } : p)))
      showToast(`✓ ${player.name} · 벤치로 복귀`)
      markLanded(player.id, 10)
      return
    }
    lastTapRef.current = { id: player.id, t: now }

    const next = {
      id: player.id,
      pointerId: e.pointerId,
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

    // 교체 페어 말을 꾮 누르고 있으면(움직이지 않으면) 분리 선택창을 연다.
    // 두 선수 중 누구를 벤치로 보낼지 그 자리에서 고를 수 있다.
    if (player.pos && player.pairWith) {
      const baseId = player.pairRole === 'sub' ? player.pairWith : player.id
      const subId = player.pairRole === 'sub' ? player.id : player.pairWith
      pressTimerRef.current = window.setTimeout(() => {
        const cur = dragRef.current
        if (!cur || cur.moved || cur.mode === 'scroll' || cur.mode === 'pending') return
        lastTapRef.current = null
        dragRef.current = null
        setDrag(null)
        setHoverZone(null)
        setPairMenu({ baseId, subId, x: cur.clientX, y: cur.clientY })
        markLanded(baseId, [14, 30, 14])
      }, LONG_PRESS_MS)
    }
  }

  const switchQuarter = (nextQuarter) => {
    if (nextQuarter === quarterRef.current) return
    if (pendingRemoteRef.current) flushPendingRemote()
    applyState({
      roster: rosterRef.current,
      match: matchRef.current,
      quarter: nextQuarter,
      players: playersFromMatch(rosterRef.current, matchRef.current, nextQuarter),
    })
  }

  const switchDate = async (date) => {
    if (!isValidDateKey(date) || date === matchRef.current.date) return
    if (orderEditRef.current) {
      setOrderEdit(false)
      setOrderDraft(null)
    }
    if (pendingRemoteRef.current) flushPendingRemote()
    let nextMatch = matchesCacheRef.current[date] || null
    if (v2AvailableRef.current) {
      try {
        const res = await fetch(`${API_BASE}/v2/match/${date}`, { cache: 'no-store' })
        if (!res.ok) throw new Error('load failed')
        const data = await res.json()
        matchVersionRef.current = data.version || 0
        nextMatch = data.match ? normalizeMatch(data.match, date) : emptyMatch(date)
      } catch {
        showToast('그 날짜 기록을 불러오지 못했습니다')
        return
      }
    }
    if (!nextMatch) nextMatch = emptyMatch(date)
    undoRef.current = []
    setUndoDepth(0)
    applyState({
      roster: rosterRef.current,
      match: nextMatch,
      quarter: 0,
      players: playersFromMatch(rosterRef.current, nextMatch, 0),
    })
    showToast(`${date} 경기로 바꿨습니다`)
  }

  const changeOpponent = (opponent) => {
    const nextMatch = { ...matchRef.current, opponent }
    commitApp({
      roster: rosterRef.current,
      match: nextMatch,
      quarter: quarterRef.current,
      players: playersRef.current,
    })
  }

  const changeStat = (id, field, delta) => {
    const q = quarterRef.current
    const cur = matchRef.current.quarters[q].stats[id]?.[field] || 0
    if (delta < 0 && cur <= 0) {
      showToast('이미 0이에요')
      return
    }
    const nextMatch = normalizeMatch(matchRef.current, matchRef.current.date)
    const stats = { ...(nextMatch.quarters[q].stats[id] || { g: 0, a: 0 }) }
    stats[field] = Math.max(0, Math.min(99, cur + delta))
    if (stats.g || stats.a) nextMatch.quarters[q].stats[id] = stats
    else delete nextMatch.quarters[q].stats[id]
    commitApp(
      { roster: rosterRef.current, match: nextMatch, quarter: q, players: playersRef.current },
      { ops: [{ type: 'stat', quarter: q, playerId: id, field, delta }] },
    )
  }

  const changeOpponentScore = (delta) => {
    const q = quarterRef.current
    const cur = matchRef.current.quarters[q].opponentScore || 0
    if (delta < 0 && cur <= 0) {
      showToast('이미 0이에요')
      return
    }
    const nextMatch = normalizeMatch(matchRef.current, matchRef.current.date)
    nextMatch.quarters[q].opponentScore = Math.max(0, Math.min(99, cur + delta))
    commitApp(
      { roster: rosterRef.current, match: nextMatch, quarter: q, players: playersRef.current },
      { ops: [{ type: 'opponentScore', quarter: q, delta }] },
    )
  }

  // 출전 숫자 탭: 자동 → 교체 0.5 → 0 → 1 → 자동 순환
  const cyclePlay = (id) => {
    const q = quarterRef.current
    const nextMatch = normalizeMatch(matchRef.current, matchRef.current.date)
    const override = nextMatch.quarters[q].playOverride
    const name = rosterRef.current.find((r) => r.id === id)?.name || id
    if (override[id] == null) override[id] = 0.5
    else if (override[id] === 0.5) override[id] = 0
    else if (override[id] === 0) override[id] = 1
    else delete override[id]
    commitApp({
      roster: rosterRef.current,
      match: nextMatch,
      quarter: q,
      players: playersRef.current,
    })
    showToast(
      override[id] == null
        ? `${name} · ${q + 1}Q 출전 자동`
        : `${name} · ${q + 1}Q 출전 ${override[id]}${override[id] === 0.5 ? ' (교체)' : ''}`,
    )
  }

  const copyPrevQuarter = () => {
    const q = quarterRef.current
    if (q === 0) {
      showToast('1쿼터는 이전 쿼터가 없어요')
      return
    }
    const prevPositions = matchRef.current.quarters[q - 1].positions
    if (!Object.keys(prevPositions).length) {
      showToast('이전 쿼터 배치가 없어요. 현재 배치는 그대로 둡니다')
      return
    }
    const nextMatch = normalizeMatch(matchRef.current, matchRef.current.date)
    nextMatch.quarters[q].positions = Object.fromEntries(
      Object.entries(prevPositions)
        .filter(([id]) => nextMatch.attendance[id] != null)
        .map(([id, pos]) => [id, { ...pos }]),
    )
    // 교체 페어도 같이 복사한다 (두 선수가 다 참석·배치일 때만)
    nextMatch.quarters[q].pairs = (matchRef.current.quarters[q - 1].pairs || []).filter(
      ([base, sub]) => nextMatch.attendance[base] != null && nextMatch.attendance[sub] != null,
    )
    nextMatch.quarters[q] = normalizeMatch(nextMatch, nextMatch.date).quarters[q]
    commitApp({
      roster: rosterRef.current,
      match: nextMatch,
      quarter: q,
      players: playersFromMatch(rosterRef.current, nextMatch, q),
    })
    showToast(`${q}쿼터 배치를 ${q + 1}쿼터로 복사했습니다`)
  }

  const clearPitch = () => {
    if (!playersRef.current.some((p) => p.pos)) {
      showToast('작전판이 이미 비어 있습니다')
      return
    }
    commitPlayers((prev) => prev.map((p) => (p.pos ? { ...p, pos: null } : p)))
    showToast(`${quarterRef.current + 1}쿼터 작전판을 비웠습니다`)
  }

  const resetMatch = () => {
    setConfirmDialog({
      title: '이 경기 초기화',
      message: `${matchRef.current.date} 경기의 출석·배치·점수·골/어시 기록을 모두 지웁니다. 되돌리기로 복구할 수 있어요. 계속할까요?`,
      confirmLabel: '초기화',
      danger: true,
      onConfirm: () => {
        const nextMatch = emptyMatch(matchRef.current.date)
        commitApp({
          roster: rosterRef.current,
          match: nextMatch,
          quarter: 0,
          players: playersFromMatch(rosterRef.current, nextMatch, 0),
        })
        showToast('이 경기를 초기화했습니다')
      },
    })
  }

  const resetAll = () => {
    setConfirmDialog({
      title: '명단 초기화',
      message: '명단을 처음 상태로 되돌립니다. 추가한 말은 숨김 처리됩니다. 계속할까요?',
      confirmLabel: '초기화',
      danger: true,
      onConfirm: () => {
        commitPlayers(createInitialPlayers())
        showToast('초기 명단으로 되돌렸습니다')
      },
    })
  }

  const addPlayer = (rawName, isGuest) => {
    const names = String(rawName || '')
      .split(',')
      .map((s) => s.trim().slice(0, MAX_NAME_LENGTH))
      .filter(Boolean)
    if (!names.length) {
      showToast('이름을 입력해 주세요')
      return false
    }
    const existing = new Set(rosterRef.current.map((r) => r.name))
    const fresh = [...new Set(names)].filter((n) => !existing.has(n))
    if (!fresh.length) {
      showToast('이미 명단에 있는 이름이에요')
      return false
    }
    commitPlayers((prev) => [
      ...prev,
      ...fresh.map((name) => ({
        id: makeId(),
        name,
        group: GROUP.ATTENDING,
        guest: Boolean(isGuest),
        pos: null,
      })),
    ])
    const skipped = names.length - fresh.length
    showToast(
      `${fresh.join(', ')} 추가 · 참석 명단${skipped ? ` (중복 ${skipped}명 제외)` : ''}`,
    )
    return true
  }

  const renamePlayer = (id, rawName) => {
    const name = String(rawName || '').trim().slice(0, MAX_NAME_LENGTH)
    if (!name) {
      showToast('이름을 입력해 주세요')
      return false
    }
    if (rosterRef.current.some((r) => r.id !== id && r.name === name)) {
      showToast(`'${name}' 은(는) 이미 명단에 있습니다`)
      return false
    }
    commitPlayers((prev) => prev.map((p) => (p.id === id ? { ...p, name } : p)))
    showToast('이름을 바꿨습니다')
    return true
  }

  // 선수 관리 창에서 참석↔불참 칩 클릭 전환
  const togglePlayerGroup = (player) => {
    const nextGroup = player.group === GROUP.ABSENT ? GROUP.ATTENDING : GROUP.ABSENT
    commitPlayers((prev) =>
      prev.map((p) => (p.id === player.id ? { ...p, group: nextGroup, pos: null } : p)),
    )
    showToast(`${player.name} · ${nextGroup === GROUP.ATTENDING ? '참석' : '불참'}`)
  }

  // 삭제 = 숨김(은퇴). 과거 경기 통계의 이름은 그대로 남는다.
  const deletePlayer = (player) => {
    setConfirmDialog({
      title: '선수 숨김',
      message: `'${player.name}' 말을 명단에서 숨깁니다. 과거 기록은 남고, 선수 관리에서 복원할 수 있어요. 계속할까요?`,
      confirmLabel: '숨기기',
      danger: true,
      onConfirm: () => {
        commitPlayers((prev) => prev.filter((p) => p.id !== player.id))
        showToast(`${player.name} 숨김 처리`)
      },
    })
  }

  const restorePlayer = (hidden) => {
    commitPlayers((prev) => [
      ...prev,
      { id: hidden.id, name: hidden.name, guest: hidden.guest, group: GROUP.ABSENT, pos: null },
    ])
    showToast(`${hidden.name} 복원 · 불참 명단`)
  }

  const loadYearMatches = useCallback(async (year) => {
    if (v2AvailableRef.current) {
      const res = await fetch(`${API_BASE}/v2/matches?year=${year}`, { cache: 'no-store' })
      if (!res.ok) throw new Error('load failed')
      const data = await res.json()
      const list = (data.matches || [])
        .map((entry) => normalizeMatch(entry.match || entry, (entry.match || entry).date))
        .filter((m) => !isMatchEmpty(m))
      // 현재 경기는 로컬 최신본으로 덮는다 (편집 전 빈 경기는 목록에 넣지 않는다)
      const cur = matchRef.current
      if (cur.date.startsWith(`${year}-`)) {
        const idx = list.findIndex((m) => m.date === cur.date)
        if (isMatchEmpty(cur)) {
          if (idx >= 0) list.splice(idx, 1)
        } else if (idx >= 0) {
          list[idx] = cur
        } else {
          list.push(cur)
        }
      }
      return list
    }
    return Object.values(matchesCacheRef.current).filter(
      (m) => m.date.startsWith(`${year}-`) && !isMatchEmpty(m),
    )
  }, [])

  const totals = useMemo(() => countGroups(players), [players])
  // 필드 자리 수: 교체 페어 2명이 붙어 있어도 1자리로 센다.
  // (단독 10자리 + 페어 1자리 = 11자리 → 선수가 12명이어도 '필드 11 / 11')
  const onPitchCount = useMemo(
    () => players.filter((p) => p.pos && p.pairRole !== 'sub').length,
    [players],
  )
  const countClass =
    onPitchCount === FIELD_TARGET ? 'count-exact' : onPitchCount > FIELD_TARGET ? 'count-over' : 'count-normal'
  const badgeMap = useMemo(() => buildBadgeMap(match), [match])
  const gkId = useMemo(() => activeGoalkeeperId(match, quarter), [match, quarter])
  // 불참 말의 '!' 경고: 오늘 기록(출전·골·어시)이 남은 선수
  const recordedIds = useMemo(() => buildRecordedIds(match), [match])
  recordedIdsRef.current = recordedIds
  // 도착 순서 편집 모드 토글(#27): 켜면 드래프트 편집, 다시 누르면 서버 저장
  const toggleOrderEdit = useCallback(() => {
    if (!orderEditRef.current) {
      const initialOrder = attendanceOrder(matchRef.current)
      orderDraftRef.current = initialOrder
      setOrderDraft(initialOrder)
      setOrderEdit(true)
      showToast('순서 편집 모드 · 말을 끌어 순서를 바꾼 뒤 완료를 누르세요', 2400)
      return
    }
    const draft = orderDraftRef.current
    const currentOrder = attendanceOrder(matchRef.current)
    orderEditRef.current = false
    orderDraftRef.current = null
    setOrderEdit(false)
    setOrderDraft(null)
    if (draft && draft.length && JSON.stringify(draft) !== JSON.stringify(currentOrder)) {
      const nextMatch = normalizeMatch(matchRef.current, matchRef.current.date)
      nextMatch.attendance = {}
      draft.forEach((id, i) => {
        nextMatch.attendance[id] = i + 1
      })
      commitApp({
        roster: rosterRef.current,
        match: nextMatch,
        quarter: quarterRef.current,
        players: playersRef.current,
      })
      showToast('✓ 도착 순서를 저장했습니다')
    } else {
      showToast('도착 순서 편집을 마쳤습니다')
    }
  }, [commitApp, showToast])

  // 참석 명단 정렬·순번 및 필드 말 표시용 출석(도착) 순서 (선수별 고정)
  const attendOrder = useMemo(() => {
    const order = orderEdit && orderDraft ? orderDraft : attendanceOrder(match)
    const map = {}
    order.forEach((id, index) => {
      map[id] = index + 1
    })
    return map
  }, [match, orderEdit, orderDraft])
  const hiddenPlayers = useMemo(() => roster.filter((r) => r.hidden), [roster])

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
            <span className="counter-unit">/ {FIELD_TARGET}<span className="counter-suffix">명</span></span>
          </span>
          <button
            type="button"
            className={`sync-badge sync-${syncStatus}`}
            data-sync={syncStatus}
            onClick={() => {
              if (syncStatus !== 'error' && syncStatus !== 'pending' && syncStatus !== 'quota') return
              window.clearTimeout(retryTimerRef.current)
              for (const mut of queueRef.current) mut.retries = 0
              setSyncStatus('saving')
              void processQueue()
            }}
            title={
              syncStatus === 'quota'
                ? '1일 저장 횟수(1천회)를 초과했어요. 오전 9시에 리셋돼요. 눌러서 다시 시도'
                : syncStatus === 'error' || syncStatus === 'pending'
                  ? '눌러서 지금 다시 저장'
                  : '동기화 상태'
            }
          >
            {SYNC_LABEL[syncStatus]}
          </button>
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
            <span className="btn-label btn-label-import">명단 업로드</span>
            <span className="btn-label-short btn-label-import-short">명단</span>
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
                  onClick={() => { setMenuOpen(false); setShareOpen(true) }}
                >
                  ⤓ 이미지 저장 · 공유
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); copyPrevQuarter() }}
                  disabled={quarter === 0}
                >
                  ⧉ 이전 쿼터 복사
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); clearPitch() }}
                >
                  ⌫ 필드 비우기 ({quarter + 1}Q)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { setMenuOpen(false); setStatsOpen(true) }}
                >
                  ▦ 시즌 통계
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() => { setMenuOpen(false); resetMatch() }}
                >
                  ⟲ 이 경기 초기화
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
        <MatchStrip
          match={match}
          quarter={quarter}
          onQuarter={switchQuarter}
          onDate={switchDate}
          onOpponent={changeOpponent}
        />
        <Pitch
          pitchRef={pitchRef}
          players={players}
          dragPlayerId={drag?.id}
          dragMoved={drag?.moved}
          dragGroup={draggedPlayer?.group}
          dropActive={Boolean(drag?.moved && hoverZone === 'pitch')}
          dropPoint={dropPoint}
          landedId={landedId}
          pairTargetId={pairTargetId}
          onPointerDown={startDrag}
          badgeMap={badgeMap}
          gkId={gkId}
          gkZoneHighlight={Boolean(drag?.moved && hoverZone === 'pitch')}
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
        badgeMap={badgeMap}
        attendOrder={attendOrder}
        recordedIds={recordedIds}
        orderEdit={orderEdit}
        onToggleOrderEdit={toggleOrderEdit}
        loading={syncStatus === 'connecting' && !initial.hasTodayCache}
      >
        <RecordPanel
          match={match}
          roster={roster}
          quarter={quarter}
          onStat={changeStat}
          onOpponentScore={changeOpponentScore}
          onPlayCycle={cyclePlay}
          onOpenStats={() => setStatsOpen(true)}
        />
      </Bench>

      {draggedPlayer && drag?.moved && drag.mode === 'drag' && (
        draggedPlayer.pairWith ? (
          <PairToken
            base={draggedPlayer}
            sub={players.find((p) => p.id === draggedPlayer.pairWith) || draggedPlayer}
            floating
            baseEnergy={Math.max(0, 4 - Number(badgeMap[draggedPlayer.id] || 0))}
            subEnergy={Math.max(0, 4 - Number(badgeMap[draggedPlayer.pairWith] || 0))}
            style={{ left: drag.clientX, top: drag.clientY }}
          />
        ) : (
          <Token
            player={draggedPlayer}
            floating
            badge={badgeMap[draggedPlayer.id]}
            style={{ left: drag.clientX, top: drag.clientY }}
          />
        )
      )}

      {pairMenu && (
        <div
          className="pair-menu"
          ref={pairMenuRef}
          role="menu"
          aria-label="교체 페어 분리"
          style={{ left: pairMenu.x, top: pairMenu.y - 12 }}
        >
          <span className="pair-menu-title">교체 페어 분리</span>
          {[pairMenu.baseId, pairMenu.subId].map((id) => (
            <button
              key={id}
              type="button"
              role="menuitem"
              data-detach={id}
              onClick={() => detachPair(id)}
            >
              {roster.find((r) => r.id === id)?.name || id}
              <span>벤치로</span>
            </button>
          ))}
        </div>
      )}

      {rosterOpen && (
        <RosterDialog
          players={players}
          hiddenPlayers={hiddenPlayers}
          onAdd={addPlayer}
          onRename={renamePlayer}
          onToggleGroup={togglePlayerGroup}
          onDelete={deletePlayer}
          onRestore={restorePlayer}
          onClose={() => setRosterOpen(false)}
        />
      )}

      {importOpen && (
        <RosterImportDialog onApply={applyRosterImport} onClose={() => setImportOpen(false)} />
      )}

      {shareOpen && (
        <ShareDialog
          match={match}
          roster={roster}
          quarter={quarter}
          pitchRef={pitchRef}
          players={players}
          onClose={() => setShareOpen(false)}
          showToast={showToast}
        />
      )}

      {statsOpen && (
        <StatsDialog
          roster={roster}
          currentDate={match.date}
          loadYear={loadYearMatches}
          onOpenMatch={(date) => {
            setStatsOpen(false)
            void switchDate(date)
          }}
          onClose={() => setStatsOpen(false)}
          showToast={showToast}
        />
      )}

      {confirmDialog && (
        <div
          className="modal-backdrop confirm-backdrop"
          onPointerDown={(e) => e.target === e.currentTarget && setConfirmDialog(null)}
        >
          <div className="modal confirm-modal" role="alertdialog" aria-modal="true" aria-label={confirmDialog.title}>
            <header className="modal-head">
              <h2>{confirmDialog.title}</h2>
              <button
                type="button"
                className="modal-close"
                onClick={() => setConfirmDialog(null)}
                aria-label="닫기"
              >
                ✕
              </button>
            </header>
            <p className="confirm-message">{confirmDialog.message}</p>
            <div className="confirm-actions">
              <button type="button" className="mini-btn" onClick={() => setConfirmDialog(null)}>
                취소
              </button>
              <button
                type="button"
                className={`mini-btn ${confirmDialog.danger ? 'danger' : 'primary'}`}
                onClick={() => {
                  const fn = confirmDialog.onConfirm
                  setConfirmDialog(null)
                  fn?.()
                }}
              >
                {confirmDialog.confirmLabel || '확인'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
