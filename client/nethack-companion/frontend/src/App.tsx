import {useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent} from 'react'
import {AIService, GameService, type AIConfig, type GameCandidate, type GameConfig, type GameDiscovery, type GameStatus, type PublicAIConfig} from '../bindings/nethack/client'
import {ActivityBar} from './components/ActivityBar'
import {CacheConfirmModal} from './components/CacheConfirmModal'
import {ControlsModal} from './components/ControlsModal'
import {Explorer} from './components/Explorer'
import {GameSettingsModal} from './components/GameSettingsModal'
import {HistoryModal} from './components/HistoryModal'
import {MarkdownMessage} from './components/MarkdownMessage'
import {SettingsModal} from './components/SettingsModal'
import {SourceCodePanel} from './components/SourceCodePanel'
import {StatusBar} from './components/StatusBar'
import {TopBar} from './components/TopBar'
import {defaultConfig, defaultGameConfig, defaultGameDiscovery, defaultGameStatus, LANGUAGES, MAP_WIDTH} from './constants'
import {DEMO_GAME, DEMO_TRANSLATION} from './demo'
import {useAutoTranslation} from './hooks/useAutoTranslation'
import {useGameTerminal} from './hooks/useGameTerminal'
import {dismissKey, qtArrowDirection, qtCommandMacro} from './native/keyboard'
import {emptyNativeGame} from './native/model'
import {NativeGameSurface} from './native/NativeGameSurface'
import {nativeSnapshot, nativeTranslationText} from './native/status'
import {alignTranslationToGrid, terminalScreen} from './terminal/alignment'
import type {ConversationMessage, NativeGameModel} from './types'
import {getErrorMessage, uid} from './utils'

function App() {
  const [activeEditor, setActiveEditor] = useState<'game' | 'source'>('game')
  const [gameContent, setGameContent] = useState(DEMO_GAME)
  const [nativeGame, setNativeGame] = useState<NativeGameModel>(emptyNativeGame)
  const [messages, setMessages] = useState<ConversationMessage[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('nethack-conversation') || '[]')
    } catch {
      return []
    }
  })
  const [question, setQuestion] = useState('')
  const [config, setConfig] = useState<PublicAIConfig>(defaultConfig)
  const [draft, setDraft] = useState<AIConfig>({...defaultConfig, apiKey: ''})
  const [gameConfig, setGameConfig] = useState<GameConfig>(defaultGameConfig)
  const [gameDraft, setGameDraft] = useState<GameConfig>(defaultGameConfig)
  const [gameDiscovery, setGameDiscovery] = useState<GameDiscovery>(defaultGameDiscovery)
  const [gameStatus, setGameStatus] = useState<GameStatus>(defaultGameStatus)
  const [targetLanguage, setTargetLanguage] = useState(defaultConfig.targetLanguage)
  const [autoTranslate, setAutoTranslate] = useState(() => localStorage.getItem('nethack-auto-translate') !== 'false')
  const [terminalDimensions, setTerminalDimensions] = useState({columns: MAP_WIDTH, rows: 24})
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [controlsOpen, setControlsOpen] = useState(false)
  const [gameSettingsOpen, setGameSettingsOpen] = useState(false)
  const [gameHistoryOpen, setGameHistoryOpen] = useState(false)
  const [cacheConfirmOpen, setCacheConfirmOpen] = useState(false)
  const [busy, setBusy] = useState<'chat' | 'translate' | 'test' | 'save' | 'cache' | ''>('')
  const [gameBusy, setGameBusy] = useState<'start' | 'stop' | 'save' | 'choose' | 'detect' | 'import' | ''>('')
  const [cacheEntries, setCacheEntries] = useState(0)
  const [notice, setNotice] = useState('')

  const terminalHostRef = useRef<HTMLDivElement>(null)
  const translatedTerminalHostRef = useRef<HTMLDivElement>(null)
  const nativeHostRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const translationPanelRef = useRef<HTMLElement>(null)
  const gameStatusRef = useRef(gameStatus)
  const chatListRef = useRef<HTMLDivElement>(null)
  const nativeDirectionRef = useRef('')

  const {terminalRef, translatedTerminalRef, fitAddonRef} = useGameTerminal({
    hostRef: terminalHostRef,
    translatedHostRef: translatedTerminalHostRef,
    gameStatusRef,
    onGameContent: setGameContent,
    onDimensions: setTerminalDimensions,
    onNativeGame: setNativeGame,
    onGameHistoryOpen: setGameHistoryOpen,
    onStatus: setGameStatus,
    onNotice: setNotice,
  })

  const contextSummary = useMemo(() => gameContent.trim().slice(-12000), [gameContent])
  const translatableContent = useMemo(() => nativeGame.active ? nativeTranslationText(nativeGame) : gameContent, [nativeGame, gameContent])
  const {translation, setTranslation, translationSource, setTranslationSource, translationMeta, setTranslationMeta, translating, translate, resetAutoTranslation, resetTranslationKey} = useAutoTranslation({
    config,
    autoTranslate,
    targetLanguage,
    translatableContent,
    terminalDimensions,
    initialTranslation: DEMO_TRANSLATION,
    initialTranslationSource: DEMO_GAME,
    onCacheStats: setCacheEntries,
    onNotice: setNotice,
    onOpenSettings: () => setSettingsOpen(true),
  })
  const translatedNativeGrid = useMemo(() => {
    const visibleTranslation = translatableContent === translationSource ? translation : translatableContent
    return alignTranslationToGrid(translatableContent, visibleTranslation, MAP_WIDTH, Math.max(3, translatableContent.split('\n').length))
  }, [translatableContent, translation, translationSource])

  useEffect(() => {
    gameStatusRef.current = gameStatus
  }, [gameStatus])

  useEffect(() => {
    Promise.all([AIService.GetConfig(), AIService.GetCacheStats()])
      .then(([loadedConfig, stats]) => {
        setConfig(loadedConfig)
        setDraft({...loadedConfig, apiKey: ''})
        setTargetLanguage(loadedConfig.targetLanguage)
        setCacheEntries(stats.entries)
      })
      .catch(() => {
        // Vite browser preview has no native Wails bridge.
      })

    Promise.all([GameService.GetGameConfig(), GameService.GetGameStatus(), GameService.DiscoverExecutables()])
      .then(([loadedGameConfig, loadedStatus, discovery]) => {
        setGameConfig(loadedGameConfig)
        setGameDraft(loadedGameConfig)
        setGameStatus(loadedStatus)
        setGameDiscovery(discovery)
      })
      .catch(() => {
        // Keep the demo terminal visible in browser preview.
      })
  }, [])

  useEffect(() => {
    if (!gameSettingsOpen) return
    GameService.DiscoverExecutables()
      .then(setGameDiscovery)
      .catch(() => undefined)
  }, [gameSettingsOpen])

  useEffect(() => {
    const terminal = translatedTerminalRef.current
    if (!terminal) return
    const sourceMatches = gameContent === translationSource
    const visibleTranslation = sourceMatches ? translation : gameContent
    const lines = alignTranslationToGrid(gameContent, visibleTranslation, terminalDimensions.columns, terminalDimensions.rows)
    const output = lines.map((line, row) => `\x1b[${row + 1};1H${line}`).join('')
    terminal.write(`\x1b[2J\x1b[H${output}`)
  }, [gameContent, translation, translationSource, terminalDimensions])

  useEffect(() => {
    if (!nativeGame.active) return
    setTerminalDimensions({columns: MAP_WIDTH, rows: 24})
    setGameContent(nativeSnapshot(nativeGame))
  }, [nativeGame])

  useEffect(() => {
    if (nativeGame.active) nativeHostRef.current?.focus()
  }, [nativeGame.active])

  useEffect(() => {
    localStorage.setItem('nethack-conversation', JSON.stringify(messages.slice(-80)))
    chatListRef.current?.scrollTo({top: chatListRef.current.scrollHeight, behavior: 'smooth'})
  }, [messages])

  useEffect(() => {
    localStorage.setItem('nethack-auto-translate', String(autoTranslate))
  }, [autoTranslate])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3200)
    return () => window.clearTimeout(timer)
  }, [notice])

  const loadDemo = () => {
    const terminal = terminalRef.current
    if (!terminal || gameStatus.running) return
    setNativeGame(emptyNativeGame)
    terminal.reset()
    terminal.write(DEMO_GAME.replace(/\n/g, '\r\n'), () => setGameContent(terminalScreen(terminal)))
    setTranslation(DEMO_TRANSLATION)
    setTranslationSource(DEMO_GAME)
    setTranslationMeta('示例译文')
  }

  const startGame = async (launchConfig: GameConfig = gameDraft) => {
    if (gameBusy || gameStatus.running) return
    if (!launchConfig.executable && !gameConfig.executable) {
      setGameSettingsOpen(true)
      setNotice('请先选择 NetHack 可执行程序')
      return
    }
    setGameBusy('start')
    const terminal = terminalRef.current
    try {
      setNativeGame(emptyNativeGame)
      terminal?.reset()
      terminal?.write('\x1b[38;5;108m[客户端] 正在启动 NetHack…\x1b[0m\r\n')
      fitAddonRef.current?.fit()
      const status = await GameService.StartGame(launchConfig, terminal?.cols || MAP_WIDTH, terminal?.rows || 25)
      setGameStatus(status)
      setGameConfig(launchConfig)
      setGameDraft(launchConfig)
      terminal?.focus()
      setNotice(`NetHack 已启动 · PID ${status.pid}`)
    } catch (error) {
      terminal?.write(`\r\n\x1b[31m[客户端] ${getErrorMessage(error)}\x1b[0m\r\n`)
      setNotice(getErrorMessage(error))
      setGameSettingsOpen(true)
    } finally {
      setGameBusy('')
    }
  }

  const sendNativeInput = (value: string) => {
    if (!gameStatusRef.current.running || !value) return
    GameService.SendInput(value).catch(error => setNotice(getErrorMessage(error)))
  }

  const sendNativePointer = (x: number, y: number) => {
    if (!gameStatusRef.current.running || nativeGame.input?.kind !== 'position') return
    GameService.SendInput(`\x1f${x},${y},1\n`).catch(error => setNotice(getErrorMessage(error)))
  }

  const sendControl = (value: string) => {
    if (!gameStatusRef.current.running) {
      setNotice('请先启动游戏')
      return
    }
    GameService.SendInput(value)
      .then(() => nativeHostRef.current?.focus())
      .catch(error => setNotice(getErrorMessage(error)))
  }

  const handleNativeKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!nativeGame.active || !gameStatus.running) return
    let value = ''
    const choiceInput = nativeGame.input?.kind === 'choice' ? nativeGame.input : null
    if (choiceInput) {
      const lowerKey = event.key.toLowerCase()
      if (!choiceInput.choices) {
        if (event.key === 'Escape') value = '\x1b'
        else if (event.key === 'Enter') value = '\n'
        else if (event.key === 'Backspace') value = '\b'
        else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
        event.preventDefault()
        event.stopPropagation()
        if (value) sendNativeInput(value)
        return
      }
      const directChoice = event.key.length === 1 && (choiceInput.choices.includes(event.key) || choiceInput.choices.includes(lowerKey))
      const numericChoice = choiceInput.choices.includes('#') && (event.key === '#' || event.key === 'Backspace' || /^[0-9]$/.test(event.key))
      if (event.key === 'Enter' && choiceInput.defaultKey) value = '\n'
      else if (event.key === ' ' && choiceInput.defaultKey) value = ' '
      else if (event.key === 'Escape') value = '\x1b'
      else if (numericChoice && event.key === 'Backspace') value = '\b'
      else if (directChoice || numericChoice) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (nativeGame.input?.kind === 'line') {
      if (event.key === 'Enter') value = '\n'
      else if (event.key === 'Escape') value = '\x1b'
      else if (event.key === 'Backspace') value = '\b'
      else if (event.key === 'Delete' || (event.ctrlKey && event.key.toLowerCase() === 'u')) value = '\x7f'
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (nativeGame.input?.kind === 'more') {
      value = dismissKey(event.key)
      if (!value && nativeGame.input.defaultKey && event.key.length === 1 && event.key.codePointAt(0) === nativeGame.input.defaultKey) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if ((nativeGame.input?.kind === 'text' || nativeGame.input?.kind === 'key') && nativeGame.textLines.length) {
      value = dismissKey(event.key)
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (nativeGame.input?.kind === 'menu') {
      if (event.key === 'Escape') value = '\x1b'
      else if (event.key === 'Enter' || event.key === ' ') value = event.key === 'Enter' ? '\n' : ' '
      else if (event.key === 'Backspace') value = '\b'
      else if (event.key === 'Delete') value = '\x7f'
      else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
      event.preventDefault()
      event.stopPropagation()
      if (value) sendNativeInput(value)
      return
    }
    if (event.key.startsWith('Arrow')) {
      if (!event.repeat) nativeDirectionRef.current = qtArrowDirection(event.key, nativeDirectionRef.current, nativeGame.directionKeys)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    value = qtCommandMacro(event.key, nativeGame.numberPad)
    if (!value && event.ctrlKey && event.key.length === 1) value = String.fromCharCode(event.key.toUpperCase().charCodeAt(0) & 31)
    if (!value && event.key === 'Escape') value = '\x1b'
    else if (!value && event.key === 'Backspace') value = '\b'
    else if (!value && !event.metaKey && !event.altKey && event.key.length === 1) value = event.key
    if (!value) return
    event.preventDefault()
    event.stopPropagation()
    sendNativeInput(value)
  }

  const handleNativeKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!event.key.startsWith('Arrow')) return
    const value = nativeDirectionRef.current
    nativeDirectionRef.current = ''
    if (!value) return
    event.preventDefault()
    event.stopPropagation()
    if (!nativeGame.active || !gameStatus.running || !['key', 'position'].includes(nativeGame.input?.kind || '') || nativeGame.textLines.length) return
    sendNativeInput(value)
  }

  const stopGame = async () => {
    if (!gameStatus.running || gameBusy) return
    if (!window.confirm('强制停止可能丢失尚未保存的游戏进度。建议先在 NetHack 中正常保存并退出。仍要停止吗？')) return
    setGameBusy('stop')
    try {
      await GameService.StopGame()
      const status = await GameService.GetGameStatus()
      gameStatusRef.current = status
      setGameStatus(status)
      setNativeGame(emptyNativeGame)
      setNotice('NetHack 已停止，可以重新启动')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const chooseExecutable = async () => {
    if (gameBusy) return
    setGameBusy('choose')
    try {
      const selected = await GameService.ChooseExecutable()
      if (selected) setGameDraft(current => ({...current, executable: selected}))
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const detectExecutable = async () => {
    if (gameBusy) return
    setGameBusy('detect')
    try {
      const discovery = await GameService.DiscoverExecutables()
      setGameDiscovery(discovery)
      const detected = discovery.candidates?.[0]
      if (!detected) throw new Error(discovery.message)
      setGameDraft(current => ({...current, executable: detected.path, workingDirectory: detected.workingDirectory}))
      setNotice('已找到 NetHack 可执行程序')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const selectCandidate = (candidate: GameCandidate) => {
    setGameDraft(current => ({
      ...current,
      executable: candidate.path,
      workingDirectory: candidate.workingDirectory,
    }))
  }

  const importGame = async () => {
    if (gameBusy) return
    setGameBusy('import')
    try {
      const imported = await GameService.ImportGame()
      if (!imported.executable) return
      setGameConfig(imported)
      setGameDraft(imported)
      const discovery = await GameService.DiscoverExecutables()
      setGameDiscovery(discovery)
      setNotice('NetHack 已完整保存到客户端，之后会优先自动使用')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setGameBusy('')
    }
  }

  const saveGameConfig = async () => {
    if (gameBusy) return undefined
    setGameBusy('save')
    try {
      const saved = await GameService.SaveGameConfig(gameDraft)
      setGameConfig(saved)
      setGameDraft(saved)
      setGameSettingsOpen(false)
      setNotice('游戏启动设置已保存')
      return saved
    } catch (error) {
      setNotice(getErrorMessage(error))
      return undefined
    } finally {
      setGameBusy('')
    }
  }

  const sendQuestion = async () => {
    const text = question.trim()
    if (!text || busy) return

    const userMessage: ConversationMessage = {id: uid(), role: 'user', content: text, createdAt: Date.now()}
    const history = messages.slice(-12).map(({role, content}) => ({role, content}))
    setMessages(current => [...current, userMessage])
    setQuestion('')
    setBusy('chat')
    try {
      const response = await AIService.Chat({question: text, gameContext: contextSummary, history})
      setMessages(current => [...current, {
        id: uid(),
        role: 'assistant',
        content: response.content,
        createdAt: Date.now(),
        model: response.model,
        tokens: response.usage.totalTokens,
      }])
    } catch (error) {
      setMessages(current => [...current, {
        id: uid(),
        role: 'assistant',
        content: `请求失败：${getErrorMessage(error)}`,
        createdAt: Date.now(),
      }])
      if (!config.hasAPIKey) setSettingsOpen(true)
    } finally {
      setBusy('')
    }
  }

  const saveConfig = async () => {
    if (busy) return
    setBusy('save')
    try {
      const saved = await AIService.SaveConfig(draft)
      setConfig(saved)
      setDraft({...saved, apiKey: ''})
      setTargetLanguage(saved.targetLanguage)
      resetAutoTranslation()
      setSettingsOpen(false)
      setNotice('AI 设置已保存')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const testConnection = async () => {
    if (busy) return
    setBusy('test')
    try {
      const result = await AIService.TestConnection(draft)
      setNotice(result)
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const requestClearCache = () => {
    if (busy || translating) return
    if (cacheEntries === 0) {
      setNotice('翻译缓存目前为空')
      return
    }
    setCacheConfirmOpen(true)
  }

  const clearCache = async () => {
    if (busy || translating || cacheEntries === 0) return
    setCacheConfirmOpen(false)
    setBusy('cache')
    setNotice('正在清除翻译缓存…')
    try {
      await AIService.ClearTranslationCache()
      setCacheEntries(0)
      resetTranslationKey()
      setNotice('翻译缓存已清空')
    } catch (error) {
      setNotice(getErrorMessage(error))
    } finally {
      setBusy('')
    }
  }

  const resetConversation = () => {
    setMessages([])
    setNotice('对话记录已清空')
  }

  const openGameEditor = () => {
    setActiveEditor('game')
    window.requestAnimationFrame(() => nativeHostRef.current?.focus())
  }

  const openTranslation = () => {
    openGameEditor()
    window.requestAnimationFrame(() => translationPanelRef.current?.scrollIntoView({block: 'nearest'}))
  }

  const focusComposer = () => composerRef.current?.focus()

  return (
    <div className="app-shell">
      <TopBar
        gameStatus={gameStatus}
        activeEditor={activeEditor}
        config={config}
        onOpenControls={() => setControlsOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <div className="workbench">
        <ActivityBar
          hasHistory={nativeGame.messages.length > 0}
          onFocusGame={() => nativeHostRef.current?.focus()}
          onFocusComposer={focusComposer}
          onOpenHistory={() => setGameHistoryOpen(true)}
          onOpenControls={() => setControlsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        <Explorer
          activeEditor={activeEditor}
          gameStatus={gameStatus}
          translating={translating}
          messagesCount={messages.length}
          onOpenGame={openGameEditor}
          onOpenSource={() => setActiveEditor('source')}
          onOpenTranslation={openTranslation}
          onFocusComposer={focusComposer}
          onOpenGameSettings={() => setGameSettingsOpen(true)}
        />

        <main className="workspace">
          <section className={`panel original-panel${activeEditor === 'source' ? ' workspace-panel-hidden' : ''}`} aria-hidden={activeEditor === 'source'}>
            <div className="panel-header">
              <div className="panel-title"><span className="tab-file-icon nh-file">@</span><div><strong>game.nh</strong><small>src / session / {gameStatus.message}</small></div></div>
              <div className="panel-tools game-tools">
                <span className={gameStatus.running ? 'live-dot' : 'idle-dot'}>{gameStatus.running ? `PID ${gameStatus.pid}` : '未运行'}</span>
                {nativeGame.active && <button onClick={() => setGameHistoryOpen(true)} disabled={nativeGame.messages.length === 0} title="查看完整消息历史">日志</button>}
                <button onClick={() => setGameSettingsOpen(true)} disabled={gameStatus.running} title="运行配置">配置</button>
                {!gameStatus.running && <button className="demo-button" onClick={loadDemo} title="打开示例内容">示例</button>}
                {gameStatus.running
                  ? <button className="danger-button" onClick={stopGame} disabled={gameBusy !== ''}>{gameBusy === 'stop' ? '停止中…' : '停止'}</button>
                  : <button className="accent-button" onClick={() => void startGame()} disabled={gameBusy !== ''}>{gameBusy === 'start' ? '启动中…' : '▷ 运行'}</button>}
              </div>
            </div>
            <div className="game-stage" ref={nativeHostRef} tabIndex={0} onKeyDown={handleNativeKey} onKeyUp={handleNativeKeyUp} onBlur={() => { nativeDirectionRef.current = '' }} onWheel={event => { if (nativeGame.active) event.preventDefault() }}>
              <div ref={terminalHostRef} className={`game-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 游戏终端" />
              {nativeGame.active && <NativeGameSurface model={nativeGame} onInput={sendNativeInput} onPointer={sendNativePointer} />}
            </div>
          </section>

          <section ref={translationPanelRef} className={`panel translation-panel${activeEditor === 'source' ? ' workspace-panel-hidden' : ''}`} aria-hidden={activeEditor === 'source'}>
            <div className="panel-header">
              <div className="panel-title"><span className="tab-file-icon md-file">M↓</span><div><strong>translation.md</strong><small>{translationMeta} · cache {cacheEntries}</small></div></div>
              <div className="panel-tools translation-tools">
                <label className={`auto-toggle ${autoTranslate ? 'enabled' : ''}`} title="画面稳定 0.45 秒后自动翻译"><input type="checkbox" checked={autoTranslate} onChange={event => setAutoTranslate(event.target.checked)} /><i /><span>自动</span></label>
                <select value={targetLanguage} onChange={event => setTargetLanguage(event.target.value)} aria-label="目的语言">
                  {LANGUAGES.map(language => <option key={language}>{language}</option>)}
                </select>
                <button className="clear-cache-button" onClick={requestClearCache} disabled={cacheEntries === 0 || translating || busy !== ''} title="清除全部翻译缓存">{busy === 'cache' ? '清理中…' : '清缓存'}</button>
                <button className="accent-button" onClick={translate} disabled={translating}>{translating ? '翻译中…' : '立即翻译'}</button>
              </div>
            </div>
            <div className="game-stage translation-stage">
              <div ref={translatedTerminalHostRef} className={`game-terminal translated-terminal ${nativeGame.active ? 'terminal-hidden' : ''}`} aria-label="NetHack 对齐翻译终端" />
              {nativeGame.active && <NativeGameSurface model={nativeGame} translatedGrid={translatedNativeGrid} onInput={sendNativeInput} onPointer={sendNativePointer} />}
            </div>
          </section>

          <section className="panel chat-panel">
            <div className="panel-header">
              <div className="panel-title chat-title"><span className="copilot-mark">✦</span><div><strong>COPILOT</strong><small>assistant.chat · current context</small></div></div>
              <button className="icon-button" onClick={resetConversation} disabled={messages.length === 0} title="新建会话">＋</button>
            </div>
            <div className="message-list" ref={chatListRef}>
              {messages.length === 0 ? (
                <div className="empty-chat">
                  <span className="empty-rune">✦</span><strong>询问当前上下文</strong>
                  <p>助手会读取当前终端内容，并标记有风险的操作。</p>
                  <div className="suggestions">{['这张卷轴能安全鉴定吗？', '分析当前角色状态', '下一步最稳妥的行动'].map(item => <button key={item} onClick={() => setQuestion(item)}>{item}</button>)}</div>
                </div>
              ) : messages.map(message => (
                <article key={message.id} className={`message ${message.role}`}>
                  <div className="message-avatar">{message.role === 'user' ? '我' : '@'}</div>
                  <div className="message-body">
                    <div className="message-meta"><strong>{message.role === 'user' ? '玩家' : '攻略助手'}</strong><span>{new Date(message.createdAt).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}</span></div>
                    {message.role === 'assistant'
                      ? <MarkdownMessage content={message.content} />
                      : <div className="message-content">{message.content}</div>}
                    {message.model && <small>{message.model}{message.tokens ? ` · ${message.tokens} tokens` : ''}</small>}
                  </div>
                </article>
              ))}
              {busy === 'chat' && <div className="thinking"><i /><i /><i /><span>正在分析当前局面</span></div>}
            </div>
            <div className="composer-wrap">
              <div className="composer">
                <textarea ref={composerRef} value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendQuestion() }
                }} placeholder="在当前上下文中提问…" aria-label="攻略问题输入框" />
                <div className="composer-footer"><span>Enter 发送 · Shift+Enter 换行</span><button onClick={sendQuestion} disabled={!question.trim() || busy !== ''}>↑</button></div>
              </div>
            </div>
          </section>

          {activeEditor === 'source' && <SourceCodePanel />}
        </main>
      </div>

      <StatusBar gameStatus={gameStatus} activeEditor={activeEditor} hasAPIKey={config.hasAPIKey} />

      {controlsOpen && <ControlsModal onClose={() => setControlsOpen(false)} gameStatus={gameStatus} onSendControl={sendControl} directionKeys={nativeGame.directionKeys} />}

      {settingsOpen && (
        <SettingsModal
          onClose={() => setSettingsOpen(false)}
          draft={draft}
          setDraft={setDraft}
          config={config}
          busy={busy}
          translating={translating}
          cacheEntries={cacheEntries}
          onTest={testConnection}
          onSave={saveConfig}
          onClearCache={requestClearCache}
        />
      )}

      {gameSettingsOpen && (
        <GameSettingsModal
          onClose={() => setGameSettingsOpen(false)}
          gameDraft={gameDraft}
          setGameDraft={setGameDraft}
          gameBusy={gameBusy}
          gameDiscovery={gameDiscovery}
          onChoose={chooseExecutable}
          onDetect={detectExecutable}
          onImport={importGame}
          onSave={saveGameConfig}
          onStart={startGame}
          onSelectCandidate={selectCandidate}
        />
      )}

      {cacheConfirmOpen && <CacheConfirmModal onClose={() => setCacheConfirmOpen(false)} cacheEntries={cacheEntries} onConfirm={clearCache} />}

      {gameHistoryOpen && <HistoryModal onClose={() => setGameHistoryOpen(false)} messages={nativeGame.messages} />}

      {notice && <div className="notice" role="status">{notice}</div>}
    </div>
  )
}

export default App
