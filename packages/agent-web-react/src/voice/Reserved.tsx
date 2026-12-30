import { cx } from './shared.js'

/**
 * `text` in the room the longest of `all` takes, so that nothing beside it moves when the words
 * change. The others are drawn by the stylesheet (no text of theirs in the page).
 */
export const Reserved = ({
  text,
  all,
  className,
}: {
  text: string
  all: readonly string[]
  className: string
}) => (
  <span className={cx('awr-voicereserve', className)}>
    <span>{text}</span>
    {all.map((word) => (
      <span key={word} aria-hidden="true" data-word={word} />
    ))}
  </span>
)
