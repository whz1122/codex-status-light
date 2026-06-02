import { useEffect, useState, useTransition } from 'react'
import type { LightState, StatusEnvelope, StatusPayload } from './types'

declare global {
  interface Window {
    codexStatus: {
      getStatus: () => Promise<StatusEnvelope>
      subscribe: (listener: (status: StatusEnvelope) => void) => () => void
      closeWindow: () => Promise<void>
    }
  }
}

const signalStates: Array<{ state: Exclude<LightState, 'offline'>; label: string }> = [
  { state: 'idle', label: '红灯' },
  { state: 'approval', label: '黄灯' },
  { state: 'busy', label: '绿灯' },
]

const stateMeta: Record<
  StatusPayload['state'],
  { title: string; footer: string; className: string }
> = {
  busy: {
    title: '执行中',
    footer: 'Codex 正在处理当前任务',
    className: 'is-busy',
  },
  approval: {
    title: '待确认',
    footer: 'Codex 正在等待审批',
    className: 'is-approval',
  },
  idle: {
    title: '空闲中',
    footer: 'Codex 当前没有执行中的任务',
    className: 'is-idle',
  },
  offline: {
    title: '离线',
    footer: '暂时无法读取 Codex 状态',
    className: 'is-offline',
  },
}

const clockFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

function getWorkspaceLabel(cwd?: string) {
  if (!cwd) {
    return ''
  }

  const parts = cwd.replace(/\\/g, '/').split('/').filter(Boolean)
  return parts.slice(-2).join('/')
}

function buildStatusDetail(payload?: StatusPayload, error?: string) {
  if (!payload) {
    return error ?? '正在连接本地状态源'
  }

  const firstLine =
    payload.state === 'busy'
      ? payload.detail
      : payload.thread?.title?.trim() || payload.detail

  const secondLine =
    payload.state === 'approval'
      ? payload.approvalHint?.trim() || payload.detail
      : payload.state === 'busy'
        ? payload.thread?.title?.trim() || `事件 ${payload.lastEvent}`
        : getWorkspaceLabel(payload.thread?.cwd) || payload.detail

  return [firstLine, secondLine].filter(Boolean).slice(0, 2).join('\n')
}

function CodexGlyph() {
  return (
    <svg className="codex-glyph" viewBox="0 0 48 46" aria-hidden="true" focusable="false">
      <path d="M25.946 44.938c-.664.845-2.021.375-2.021-.698V33.937a2.26 2.26 0 0 0-2.262-2.262H10.287c-.92 0-1.456-1.04-.92-1.788l7.48-10.471c1.07-1.497 0-3.578-1.842-3.578H1.237c-.92 0-1.456-1.04-.92-1.788L10.013.474c.214-.297.556-.474.92-.474h28.894c.92 0 1.456 1.04.92 1.788l-7.48 10.471c-1.07 1.498 0 3.579 1.842 3.579h11.377c.943 0 1.473 1.088.89 1.83L25.947 44.94Z" />
      <path
        className="codex-glyph-cut"
        d="M14.534 8.912c3.34-1.267 7.048-1.9 11.12-1.9 3.69 0 6.983.6 9.875 1.8l-1.754 2.42c-2.094-.698-4.766-1.047-8.02-1.047-2.956 0-5.65.33-8.084.99l-3.137 4.426h9.487c1.493 0 2.593.333 3.3.998.706.666 1.059 1.643 1.059 2.933v3.725l6.829-9.545h4.7L27.4 31.775c-.487.66-1.088 1.131-1.803 1.415-.714.285-1.603.427-2.666.427h-8.589l3.173-4.454h7.553v-4.112H16.53c-1.438 0-2.521-.319-3.25-.955s-1.093-1.58-1.093-2.833c0-.907.285-1.8.856-2.676l1.49-2.179Z"
      />
    </svg>
  )
}

function App() {
  const [status, setStatus] = useState<StatusEnvelope>({
    ok: false,
    error: '正在连接本地监控器',
  })
  const [now, setNow] = useState(() => Date.now())
  const [, startTransition] = useTransition()

  useEffect(() => {
    let mounted = true

    window.codexStatus.getStatus().then((next) => {
      if (!mounted) {
        return
      }
      startTransition(() => {
        setStatus(next)
      })
    })

    const unsubscribe = window.codexStatus.subscribe((next) => {
      if (!mounted) {
        return
      }
      startTransition(() => {
        setStatus(next)
      })
    })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now())
    }, 1000)

    return () => {
      window.clearInterval(timer)
    }
  }, [])

  const payload = status.payload
  const meta = payload ? stateMeta[payload.state] : stateMeta.offline
  const activeState = payload?.state ?? 'offline'
  const detailText = buildStatusDetail(payload, status.error)
  const clockText = clockFormatter.format(now)

  return (
    <main className={`app-shell ${meta.className}`}>
      <section className="panel">
        <button
          className="close-button"
          type="button"
          aria-label="关闭"
          onClick={() => {
            void window.codexStatus.closeWindow()
          }}
        >
          ×
        </button>

        <header className="brand drag-handle">
          <div className="brand-mark" />
          <p className="brand-text">CODEX</p>
        </header>

        <div className="brand-divider drag-handle" />

        <section className="status-visual">
          <div className={`signal-stack ${activeState === 'offline' ? 'is-muted' : ''}`}>
            {signalStates.map((item) => (
              <div
                key={item.state}
                className={[
                  'signal-slot',
                  `signal-slot-${item.state}`,
                  activeState === item.state ? 'active' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                aria-label={item.label}
              >
                <CodexGlyph />
              </div>
            ))}
          </div>

          <p className="status-chip">{payload?.label ?? '连接中'}</p>
        </section>

        <footer className="status-footer">
          <p className="status-title">{payload ? meta.title : '连接中'}</p>
          <p className="status-detail">{detailText}</p>
          <p className="status-meta">{payload ? meta.footer : '等待 Codex 状态'}</p>
          <p className="status-clock">{clockText}</p>
        </footer>
      </section>
    </main>
  )
}

export default App
