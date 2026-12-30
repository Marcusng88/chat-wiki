'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useUIStore } from '@/store/useUIStore'
import { useConfirm } from '@/lib/hooks/useConfirm'
import { account, browserMode, signOut } from '@/lib/session'
import LeftPanel from './LeftPanel'
import ChatPanel from './ChatPanel'
import Cloud, {Workspace} from '../browser/Cloud'
import ThemeToggle from './ThemeToggle'
import ConfirmDialog from './ConfirmDialog'
import { Menu, Eye, LogOut } from './Icons'

// ── Resizer ──────────────────────────────────────────────────────────────────

function Resizer() {
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const saved = parseInt(localStorage.getItem('cw:left-w') || '', 10)
    if (!isNaN(saved)) document.documentElement.style.setProperty('--left-w', saved + 'px')
  }, [])

  function onDown(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault()
    setDragging(true)
    document.body.classList.add('resizing')
    const shellInner = document.querySelector('.shell-inner') as HTMLElement
    if (!shellInner) return
    const rect = shellInner.getBoundingClientRect()

    function move(ev: MouseEvent | TouchEvent) {
      const clientX =
        'clientX' in ev ? ev.clientX : (ev as TouchEvent).touches[0]?.clientX ?? 0
      const x = clientX - rect.left
      const min = 280
      const max = Math.max(min + 1, rect.width - 320 - 8)
      const w = Math.min(max, Math.max(min, x))
      document.documentElement.style.setProperty('--left-w', w + 'px')
    }
    function up() {
      setDragging(false)
      document.body.classList.remove('resizing')
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      window.removeEventListener('touchmove', move)
      window.removeEventListener('touchend', up)
      const w = getComputedStyle(document.documentElement).getPropertyValue('--left-w').trim()
      const px = parseInt(w, 10)
      if (!isNaN(px)) localStorage.setItem('cw:left-w', String(px))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
    window.addEventListener('touchmove', move, { passive: false })
    window.addEventListener('touchend', up)
  }

  function onDoubleClick() {
    document.documentElement.style.setProperty('--left-w', '520px')
    localStorage.setItem('cw:left-w', '520')
  }

  return (
    <div
      className={`resizer${dragging ? ' dragging' : ''}`}
      onMouseDown={onDown}
      onTouchStart={onDown}
      onDoubleClick={onDoubleClick}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sources panel — double-click to reset"
      title="Drag to resize · double-click to reset"
    />
  )
}

// ── AppHeader ─────────────────────────────────────────────────────────────────

function AppHeader() {
  const { setMobileDrawerOpen } = useUIStore()
  const [menuOpen, setMenuOpen] = useState(false)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const [signOutError, setSignOutError] = useState(false)
  const requestConfirm = useConfirm()

  useEffect(() => {
    let mounted = true
    account()
      .then((user) => { if (mounted) setUserEmail(user?.email ?? null) })
      .catch(() => { if (mounted) setUserEmail(null) })
    return () => { mounted = false }
  }, [])

  useEffect(() => {
    if (!menuOpen) return
    function close(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  const handleSignOut = useCallback(async () => {
    setMenuOpen(false)
    const ok = await requestConfirm(browserMode ? {
      title: 'Reset this cloud workspace?',
      message: 'Remove your documents, chat and review decisions. Restore the two sample files. Model downloads stay cached.',
      confirmText: 'Reset library',
      danger: true,
    } : {
      title: 'Sign out?',
      message: `You'll need to sign back in to see your library. Your files and chats stay safe.`,
      confirmText: 'Sign out',
      cancelText: 'Stay',
    })
    if (!ok) return
    setSignOutError(false)
    try {
      await signOut()
      if (!browserMode) window.location.replace('/sign-in')
    } catch {
      setSignOutError(true)
      setMenuOpen(true)
    }
  }, [requestConfirm])

  return (
    <header className="app-header">
      <button
        className="icon-btn hamburger"
        onClick={() => setMobileDrawerOpen(true)}
        aria-label="Open sources"
      >
        <Menu />
      </button>

      <div className="brand-block">
        <div className="brand">
          <span className="dot" />
          <span className="name">
            CHAT<em>·</em>WIKI
          </span>
        </div>
        <div className="tagline">ask anything — answers come from the files you&apos;ve added.</div>
      </div>

      <div className="spacer" />

      <div className="header-actions">
        {browserMode && <Cloud />}
        <ThemeToggle />

        {browserMode ? <button className="ghost-btn" onClick={handleSignOut} title="Restore sample documents">Reset</button> :
        <div className="account-wrap" ref={menuRef}>
          <button
            className={`account-btn${menuOpen ? ' open' : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
            aria-label="Account"
            title="Account"
          >
            <span className="avatar">{userEmail ? userEmail.slice(0, 2).toUpperCase() : '??'}</span>
          </button>

          {menuOpen && (
            <div className="account-menu" onClick={(e) => e.stopPropagation()}>
              <div className="account-info">
                <div className="account-name">{userEmail?.split('@')[0] ?? 'You'}</div>
                <div className="account-email">{userEmail ?? ''}</div>
              </div>
              {signOutError && <div className="msg-error" role="alert">Could not sign out. Try again.</div>}
              <div className="row-menu-sep" />
              <button className="account-item">
                <Eye />
                <span>Account settings</span>
              </button>
              <button
                className="account-item danger"
                onClick={handleSignOut}
              >
                <LogOut />
                <span>Sign out</span>
              </button>
            </div>
          )}
        </div>}
      </div>
    </header>
  )
}

// ── TwoPanelShell ─────────────────────────────────────────────────────────────

export default function TwoPanelShell() {
  return browserMode ? <Workspace><Content /></Workspace> : <Content />
}

function Content() {
  const { isMobileDrawerOpen, setMobileDrawerOpen, leftCollapsed, setLeftCollapsed } =
    useUIStore()

  // Restore collapse state from localStorage on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem('cw:left-collapsed')
      if (saved === '1') setLeftCollapsed(true)
    } catch {}
  }, [setLeftCollapsed])

  // Persist collapse state
  useEffect(() => {
    try {
      localStorage.setItem('cw:left-collapsed', leftCollapsed ? '1' : '0')
    } catch {}
  }, [leftCollapsed])

  return (
    <>
      <AppHeader />

      <div className="shell">
        <div className={`shell-inner${leftCollapsed ? ' left-collapsed' : ''}`}>
          <aside
            data-testid="left-panel"
            className={`panel left-panel${isMobileDrawerOpen ? ' open' : ''}${leftCollapsed ? ' collapsed' : ''}`}
          >
            <LeftPanel />
          </aside>

          <Resizer />

          <main
            data-testid="main-panel"
            className="panel chat-panel"
          >
            <ChatPanel />
          </main>
        </div>
      </div>

      {isMobileDrawerOpen && (
        <div
          className="mobile-backdrop"
          onClick={() => setMobileDrawerOpen(false)}
        />
      )}

      <ConfirmDialog />
    </>
  )
}
