import { HostSettingsCard } from '@dudko.dev/agent-web-react'
import { selfEntries, type McpPrefill } from '../../agent/self-settings.ts'
import { useI18n } from '../../i18n/react.tsx'

/** What Settings is told of the assistant changing settings. */
export interface SelfCardProps {
  enabled: boolean
  off: readonly string[]
  onEnabled: (on: boolean) => void
  onOff: (names: string[]) => void
  /** An address the assistant offered to add: the "Add a server" form opens with it. */
  prefill: McpPrefill | undefined
  onPrefillUsed: () => void
}

/**
 * The built-in card of Settings → MCP servers, before the person's servers: "App settings" - the
 * assistant's tools for changing the app, each "ask every time" or "off". Not a server: it has no
 * address, is never removed, and counts toward no limit.
 */
export const SelfSettingsCard = ({ self }: { self: SelfCardProps }) => {
  const { t, labels } = useI18n()
  return (
    <div className="awr-theme">
      <HostSettingsCard
        className="card"
        entries={selfEntries(t)}
        enabled={self.enabled}
        onEnabledChange={self.onEnabled}
        off={self.off}
        onOffChange={(name, off) => {
          const rest = self.off.filter((n) => n !== name)
          self.onOff(off ? [...rest, name] : rest)
        }}
        labels={labels}
      />
    </div>
  )
}
