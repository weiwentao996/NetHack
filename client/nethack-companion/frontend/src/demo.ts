import {MAP_HEIGHT} from './constants'

const DEMO_MAP = Array.from({length: MAP_HEIGHT}, (_, row) => ({
  7: '                     --------',
  8: '                     |......|',
  9: '                     |..@f..+',
  10: '                     |......|',
  11: '                     ----.---',
  12: '                         #',
  13: '                        ###',
}[row] || ''))

export const DEMO_GAME = [
  'You see here a scroll labeled READ ME.',
  ...DEMO_MAP,
  'Wei the Evoker          St:10 Dx:13 Co:12 In:18 Wi:9 Ch:10',
  'Dlvl:2  $:21  HP:12(12) Pw:8(8) AC:8  Xp:1  T:184',
].join('\n')

export const DEMO_TRANSLATION = [
  '你看到这里有一张标签为“READ ME”的卷轴。',
  ...DEMO_MAP,
  'Wei，唤魔师             力:10 敏:13 体:12 智:18 感:9 魅:10',
  '地牢层:2  金币:21  生命:12(12) 法力:8(8) 护甲:8  经验:1  回合:184',
].join('\n')

export const SESSION_CONTROLLER_SOURCE = `import {EventEmitter} from 'node:events'
import type {Logger} from './logging'
import type {SessionStore} from './session_store'

export type SessionState = 'starting' | 'ready' | 'stopping' | 'closed'

export interface SessionSnapshot {
  id: string
  processId: number
  state: SessionState
  connectedAt: number
  lastActivityAt: number
}

interface RuntimeSession {
  processId: number
  state: SessionState
  connectedAt: number
  lastActivityAt: number
}

export class SessionController extends EventEmitter {
  private readonly sessions = new Map<string, RuntimeSession>()

  public constructor(
    private readonly store: SessionStore,
    private readonly logger: Logger,
  ) {
    super()
  }

  public async attach(sessionId: string): Promise<SessionSnapshot> {
    const persisted = await this.store.load(sessionId)
    if (!persisted) {
      throw new Error('Unknown session: ' + sessionId)
    }

    const now = Date.now()
    const session: RuntimeSession = {
      processId: persisted.processId,
      state: 'ready',
      connectedAt: now,
      lastActivityAt: now,
    }

    this.sessions.set(sessionId, session)
    this.logger.info('session attached', {sessionId, pid: session.processId})
    this.emit('session:ready', sessionId)
    return this.snapshot(sessionId, session)
  }

  public receive(sessionId: string, payload: Uint8Array): void {
    const session = this.sessions.get(sessionId)
    if (!session || session.state !== 'ready') return

    session.lastActivityAt = Date.now()
    this.emit('session:data', sessionId, payload)
  }

  public list(): SessionSnapshot[] {
    return [...this.sessions.entries()].map(([id, session]) =>
      this.snapshot(id, session),
    )
  }

  private snapshot(id: string, session: RuntimeSession): SessionSnapshot {
    return {id, ...session}
  }
}`

export const TYPESCRIPT_TOKEN_PATTERN = /(\/\/.*$)|(`[^`]*`|'[^']*'|"[^"]*")|\b(import|from|export|type|interface|class|private|readonly|async|await|return|if|else|const|let|new|throw|extends|implements|public|void|boolean|string|number)\b|\b([A-Z][A-Za-z0-9_]*)\b|\b(\d+)\b/g
