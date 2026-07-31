import type {Dispatch, SetStateAction} from 'react'
import type {AIConfig, PublicAIConfig} from '../../bindings/nethack/client'
import {LANGUAGES} from '../constants'
import {Modal} from './Modal'

export function SettingsModal({onClose, draft, setDraft, config, busy, translating, cacheEntries, onTest, onSave, onClearCache}: {
  onClose: () => void
  draft: AIConfig
  setDraft: Dispatch<SetStateAction<AIConfig>>
  config: PublicAIConfig
  busy: string
  translating: boolean
  cacheEntries: number
  onTest: () => void
  onSave: () => void
  onClearCache: () => void
}) {
  return (
    <Modal
      onClose={onClose}
      ariaLabel="AI 设置"
      title="AI 平台设置"
      subtitle="当前接入 DeepSeek，接口层可继续扩展其他平台"
      footer={
        <>
          <button className="ghost-button" onClick={onTest} disabled={busy !== ''}>{busy === 'test' ? '测试中…' : '测试连接'}</button>
          <button className="accent-button" onClick={onSave} disabled={busy !== ''}>{busy === 'save' ? '保存中…' : '保存设置'}</button>
        </>
      }
    >
      <div className="settings-grid">
        <label><span>平台</span><select value={draft.provider} onChange={event => setDraft({...draft, provider: event.target.value})}><option value="deepseek">DeepSeek</option></select></label>
        <label><span>模型</span><input value={draft.model} onChange={event => setDraft({...draft, model: event.target.value})} placeholder="deepseek-chat" /></label>
        <label className="wide"><span>API 地址</span><input value={draft.baseURL} onChange={event => setDraft({...draft, baseURL: event.target.value})} placeholder="https://api.deepseek.com" /></label>
        <label className="wide"><span>API Key</span><input type="password" value={draft.apiKey || ''} onChange={event => setDraft({...draft, apiKey: event.target.value})} placeholder={config.hasAPIKey ? '已保存；留空则保持不变' : 'sk-…'} /></label>
        <label><span>默认翻译语言</span><select value={draft.targetLanguage} onChange={event => setDraft({...draft, targetLanguage: event.target.value})}>{LANGUAGES.map(language => <option key={language}>{language}</option>)}</select></label>
        <div className="cache-card"><span>翻译缓存</span><strong>{cacheEntries} 条</strong><button onClick={onClearCache} disabled={cacheEntries === 0 || translating || busy !== ''}>{busy === 'cache' ? '清理中…' : '清空'}</button></div>
      </div>
      <p className="security-note">API Key 仅保存在本机用户配置目录，文件权限限制为当前用户可读写；也可通过 DEEPSEEK_API_KEY 环境变量提供。</p>
    </Modal>
  )
}
