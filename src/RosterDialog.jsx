import { useEffect, useMemo, useRef, useState } from 'react'
import { GROUP, MAX_NAME_LENGTH, isGuestPlayer, sortByName } from './board'

// 선수 말 추가·이름 변경·삭제
export default function RosterDialog({
  players,
  hiddenPlayers = [],
  onAdd,
  onRename,
  onToggleGroup,
  onDelete,
  onRestore,
  onClose,
}) {
  const [name, setName] = useState('')
  const [guest, setGuest] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editName, setEditName] = useState('')
  const inputRef = useRef(null)
  const editRef = useRef(null)

  const list = useMemo(() => sortByName(players), [players])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    inputRef.current?.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const submitAdd = (e) => {
    e.preventDefault()
    if (onAdd(name, guest)) {
      setName('')
      inputRef.current?.focus()
    }
  }

  const startEdit = (p) => {
    setEditingId(p.id)
    setEditName(p.name)
    window.setTimeout(() => editRef.current?.select(), 40)
  }

  const submitEdit = (e) => {
    e.preventDefault()
    if (onRename(editingId, editName)) setEditingId(null)
  }

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="선수 관리">
        <header className="modal-head">
          <h2>선수 관리</h2>
          <button type="button" className="modal-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>

        <form className="add-row" onSubmit={submitAdd}>
          <input
            ref={inputRef}
            type="text"
            className="name-input"
            placeholder="이름 (쉼표로 여러 명 가능)"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="추가할 선수 이름"
          />
          <label className={`guest-check ${guest ? 'on' : ''}`}>
            <input type="checkbox" checked={guest} onChange={(e) => setGuest(e.target.checked)} />
            용병
          </label>
          <button type="submit" className="add-btn">
            추가
          </button>
        </form>
        <p className="modal-note">
          새 말은 <strong>참석</strong> 명단에 들어갑니다. 쉼표로 여러 명을 한 번에 넣을 수 있고, 이름은 {MAX_NAME_LENGTH}자까지예요. 삭제는 숨김 처리라 과거 통계 이름은 남아요.
        </p>

        <div className="roster-head">
          <span>현재 명단</span>
          <span className="roster-count">
            {list.length}명 · 참석 {players.filter((p) => p.group === GROUP.ATTENDING).length} · 불참{' '}
            {players.filter((p) => p.group === GROUP.ABSENT).length}
          </span>
        </div>

        <ul className="roster-list">
          {list.map((p) => (
            <li key={p.id} className={editingId === p.id ? 'editing' : ''}>
              {editingId === p.id ? (
                <form className="edit-row" onSubmit={submitEdit}>
                  <input
                    ref={editRef}
                    type="text"
                    className="name-input"
                    value={editName}
                    maxLength={MAX_NAME_LENGTH}
                    onChange={(e) => setEditName(e.target.value)}
                    aria-label={`${p.name} 새 이름`}
                  />
                  <button type="submit" className="mini-btn primary">
                    저장
                  </button>
                  <button type="button" className="mini-btn" onClick={() => setEditingId(null)}>
                    취소
                  </button>
                </form>
              ) : (
                <>
                  <span className={`roster-dot ${p.group === GROUP.ABSENT ? 'absent' : isGuestPlayer(p) ? 'guest' : 'attending'}`} />
                  <span className="roster-name">{p.name}</span>
                  {isGuestPlayer(p) && <span className="chip chip-guest">용병</span>}
                  <button
                    type="button"
                    className={`chip chip-toggle ${p.group === GROUP.ABSENT ? 'chip-absent' : 'chip-attending'}`}
                    onClick={() => onToggleGroup?.(p)}
                    title="클릭하여 참석/불참 전환"
                    aria-label={`${p.name} ${p.group === GROUP.ABSENT ? '불참 — 클릭해 참석으로 변경' : '참석 — 클릭해 불참으로 변경'}`}
                  >
                    {p.group === GROUP.ABSENT ? '불참' : p.pos ? '필드' : '참석'}
                  </button>
                  <button type="button" className="mini-btn" onClick={() => startEdit(p)}>
                    이름
                  </button>
                  <button type="button" className="mini-btn danger" onClick={() => onDelete(p)}>
                    삭제
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>

        {hiddenPlayers.length > 0 && (
          <>
            <div className="roster-head">
              <span>숨긴 선수</span>
              <span className="roster-count">{hiddenPlayers.length}명 · 과거 통계는 유지돼요</span>
            </div>
            <ul className="roster-list hidden-list">
              {sortByName(hiddenPlayers).map((p) => (
                <li key={p.id}>
                  <span className="roster-dot absent" />
                  <span className="roster-name">{p.name}</span>
                  {isGuestPlayer(p) && <span className="chip chip-guest">용병</span>}
                  <button type="button" className="mini-btn" onClick={() => onRestore?.(p)}>
                    복원
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
