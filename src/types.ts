export type LightState = 'busy' | 'approval' | 'idle' | 'offline'

export interface ThreadInfo {
  id: string
  title: string
  approvalMode: string
  updatedAtMs: number
  cwd: string
}

export interface StatusPayload {
  state: LightState
  label: string
  detail: string
  updatedAt: string
  source: string
  thread: ThreadInfo | null
  targetCwd: string
  lastEvent: string
  approvalPending: boolean
  approvalHint: string | null
  staleSeconds: number
}

export interface StatusEnvelope {
  ok: boolean
  payload?: StatusPayload
  error?: string
}
