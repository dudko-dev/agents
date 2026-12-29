import type { IUsage } from '@dudko.dev/agent-web'
import { useLabels, type AgentLabelsOverride } from '../labels.js'
import { formatTokens } from '@dudko.dev/agent-web-ui'

export interface UsageBadgeProps {
  usage: IUsage
  /** Only in ↑ out ↓ (the rest stays in the tooltip) — for tight headers. */
  compact?: boolean
  /**
   * Calls that are not tokens - to the media models and to the decision model - when there were
   * any (default true).
   */
  showCalls?: boolean
  labels?: AgentLabelsOverride
  className?: string
}

/**
 * A compact token-usage readout: in ↑ out ↓, plus thinking (🧠) and cache-hit
 * tokens when the provider reported any, and the media / decision calls when the run made
 * some. The full breakdown is on hover.
 */
export const UsageBadge = ({
  usage,
  compact = false,
  showCalls = true,
  labels,
  className,
}: UsageBadgeProps) => {
  const L = useLabels(labels)
  const media = showCalls ? (usage.mediaCalls ?? 0) : 0
  const decisions = showCalls ? (usage.decisionCalls ?? 0) : 0
  if (usage.totalTokens === 0 && media === 0 && decisions === 0) return null
  // The label is given the calls AND what they made: a failed call is a call, not a picture.
  const mediaText = media
    ? L.usageMedia(media, {
        imagesGenerated: usage.imagesGenerated ?? 0,
        speechCharacters: usage.speechCharacters ?? 0,
        transcriptionSeconds: usage.transcriptionSeconds ?? 0,
      })
    : ''
  const reasoning = usage.reasoningTokens ?? 0
  const cached = usage.cachedInputTokens ?? 0
  const title = [
    `${usage.inputTokens} in + ${usage.outputTokens} out = ${usage.totalTokens} tokens`,
    reasoning ? `${reasoning} thinking` : '',
    cached ? `${cached} input tokens from the prompt cache` : '',
    mediaText,
    decisions ? L.usageDecisions(decisions) : '',
  ]
    .filter(Boolean)
    .join(' · ')
  // The parts after the tokens, each one whole: a header without room for all of them leaves out
  // the last ones (styles.css), never half a word. The full line is in the tooltip.
  const rest = compact
    ? []
    : [
        reasoning > 0 && `${formatTokens(reasoning)} think`,
        cached > 0 && `${formatTokens(cached)} cached`,
        mediaText,
        decisions > 0 && L.usageDecisions(decisions),
      ].filter((part): part is string => Boolean(part))
  return (
    <span className={['awr-usage', className].filter(Boolean).join(' ')} title={title}>
      <span className="awr-usage__tokens">
        {formatTokens(usage.inputTokens)}↑ {formatTokens(usage.outputTokens)}↓
      </span>
      {rest.length > 0 && (
        <span className="awr-usage__rest">
          {rest.map((part, i) => (
            <span key={i} className="awr-usage__part">{` · ${part}`}</span>
          ))}
        </span>
      )}
    </span>
  )
}
