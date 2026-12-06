import { ChatThread, ThreadLiveRegions } from './ChatThread'
import { Composer } from './Composer'
import { AnswerSettings, AttachmentSettings, DeviceOnlySetting, ThreadToolbar } from './SettingsDrawer'
import { SourceList, SourcePanel } from './SourcePanel'
import { SessionReceipts } from './Receipts'
import { useAskFlow, type QueryPanelProps } from './useAskFlow'

export { QUESTION_INPUT_ID } from './Composer'

export function QueryPanel({ keyConfig, onFailureAction }: QueryPanelProps) {
  const f = useAskFlow(keyConfig)
  return (
    <div className="text-left">
      <ThreadLiveRegions f={f} />
      <DeviceOnlySetting f={f} />
      <AnswerSettings f={f} />
      <ThreadToolbar f={f} />
      <AttachmentSettings f={f} />
      <Composer f={f} />
      <ChatThread f={f} onFailureAction={onFailureAction} />
      <SourceList f={f} />
      <SourcePanel f={f} />
      <SessionReceipts />
    </div>
  )
}
