import {useEffect, useRef, useState} from 'react'
import {AIService, type PublicAIConfig} from '../../bindings/nethack/client'
import {getErrorMessage} from '../utils'

type TranslationJob = {content: string; language: string; manual: boolean}

export function useAutoTranslation(options: {
  config: PublicAIConfig
  autoTranslate: boolean
  targetLanguage: string
  translatableContent: string
  terminalDimensions: {columns: number; rows: number}
  initialTranslation: string
  initialTranslationSource: string
  onCacheStats: (entries: number) => void
  onNotice: (message: string) => void
  onOpenSettings: () => void
}) {
  const [translation, setTranslation] = useState(options.initialTranslation)
  const [translationSource, setTranslationSource] = useState(options.initialTranslationSource)
  const [translationMeta, setTranslationMeta] = useState('示例译文')
  const [translating, setTranslating] = useState(false)
  const translationInFlightRef = useRef(false)
  const pendingTranslationRef = useRef<TranslationJob | null>(null)
  const lastTranslationKeyRef = useRef('')
  const autoTranslationPausedRef = useRef(false)
  const autoTranslateTimerRef = useRef<number | undefined>(undefined)

  const requestTranslation = async (content: string, language: string, manual: boolean) => {
    const key = `${options.config.baseURL}\u0000${options.config.model}\u0000${language}\u0000${options.terminalDimensions.columns}x${options.terminalDimensions.rows}\u0000${content}`
    if (!manual && key === lastTranslationKeyRef.current) return
    if (translationInFlightRef.current) {
      pendingTranslationRef.current = {content, language, manual}
      setTranslationMeta('画面已更新 · 等待当前翻译完成')
      return
    }

    translationInFlightRef.current = true
    setTranslating(true)
    let job: TranslationJob | null = {content, language, manual}
    try {
      while (job) {
        const currentJob = job
        pendingTranslationRef.current = null
        setTranslationMeta(currentJob.manual ? '正在翻译…' : '画面稳定 · 自动翻译中…')
        try {
          const response = await AIService.Translate({content: currentJob.content, targetLanguage: currentJob.language})
          if (!pendingTranslationRef.current) {
            setTranslation(response.content)
            setTranslationSource(currentJob.content)
            lastTranslationKeyRef.current = `${options.config.baseURL}\u0000${options.config.model}\u0000${currentJob.language}\u0000${options.terminalDimensions.columns}x${options.terminalDimensions.rows}\u0000${currentJob.content}`
            setTranslationMeta(response.cached ? `自动对齐 · 缓存命中 · ${response.model}` : `自动对齐 · ${response.model} · ${response.usage.totalTokens} tokens`)
            const stats = await AIService.GetCacheStats()
            options.onCacheStats(stats.entries)
            if (currentJob.manual) options.onNotice(response.cached ? '已从缓存读取，未调用 API' : '翻译完成并已写入缓存')
          }
        } catch (error) {
          autoTranslationPausedRef.current = false
          setTranslationMeta(`自动翻译失败 · ${getErrorMessage(error)} · 画面变化后重试`)
          if (currentJob.manual) {
            options.onNotice(getErrorMessage(error))
            if (!options.config.hasAPIKey) options.onOpenSettings()
          }
          pendingTranslationRef.current = null
        }
        job = pendingTranslationRef.current
      }
    } finally {
      translationInFlightRef.current = false
      setTranslating(false)
    }
  }

  const translate = async () => {
    autoTranslationPausedRef.current = false
    await requestTranslation(options.translatableContent, options.targetLanguage, true)
  }

  useEffect(() => {
    window.clearTimeout(autoTranslateTimerRef.current)
    if (!options.autoTranslate || !options.config.hasAPIKey || autoTranslationPausedRef.current || !options.translatableContent.trim()) return
    if (options.translatableContent !== translationSource) setTranslationMeta('文字变化 · 等待稳定后自动翻译')
    autoTranslateTimerRef.current = window.setTimeout(() => {
      void requestTranslation(options.translatableContent, options.targetLanguage, false)
    }, 450)
    return () => window.clearTimeout(autoTranslateTimerRef.current)
    // 与原单文件 effect 的依赖列表保持一致。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.autoTranslate, options.config.hasAPIKey, options.config.baseURL, options.config.model, options.translatableContent, options.targetLanguage, options.terminalDimensions.columns, options.terminalDimensions.rows])

  useEffect(() => {
    autoTranslationPausedRef.current = false
  }, [options.autoTranslate, options.targetLanguage, options.config.baseURL, options.config.model])

  /** 保存配置后调用：解除暂停并清除防重 key，允许立即重新翻译。 */
  const resetAutoTranslation = () => {
    autoTranslationPausedRef.current = false
    lastTranslationKeyRef.current = ''
  }

  /** 清空缓存后调用：只清除防重 key，保持当前自动翻译暂停状态。 */
  const resetTranslationKey = () => {
    lastTranslationKeyRef.current = ''
  }

  return {
    translation, setTranslation,
    translationSource, setTranslationSource,
    translationMeta, setTranslationMeta,
    translating,
    translate,
    requestTranslation,
    resetAutoTranslation,
    resetTranslationKey,
  }
}
