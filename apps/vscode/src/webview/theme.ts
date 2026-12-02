// The chat in VS Code's own look, whatever the theme (light, dark, high contrast): the element's
// tokens come from the editor's variables (`media/webview.css`, on the element), and these few
// rules - adopted into the chat's shadow root, after the chat's own - quiet what a token cannot:
// an answer is plain text on the panel (no slab of colour behind a long reply), the person's
// message a quiet tint instead of the button colour, code in the editor's code-block colour.
// `:host` in front: they win over the chat's own rules whatever order the sheets were adopted in.
export const VSCODE_CHAT_CSS = `
:host .awr-msg--assistant .awr-msg__bubble {
  background: transparent;
  padding-left: 0;
  padding-right: 0;
  border-radius: 0;
}
:host .awr-msg--user .awr-msg__bubble {
  background: var(--vscode-textBlockQuote-background, var(--vscode-input-background));
  color: var(--vscode-foreground);
  border: 1px solid var(--vscode-textBlockQuote-border, var(--vscode-widget-border, transparent));
}
:host .awr-md pre,
:host .awr-md code {
  background: var(--vscode-textCodeBlock-background);
  font-family: var(--vscode-editor-font-family);
}
:host .awr-md pre code {
  background: transparent;
}
:host .awr-md a {
  color: var(--vscode-textLink-foreground);
}
:host .awr-md a:hover {
  color: var(--vscode-textLink-activeForeground);
}
`

/** Adopt the rules into the chat's (open) shadow root, once; a light-DOM chat gets a <style>. */
export const applyVscodeTheme = (chat: HTMLElement): void => {
  const root = chat.shadowRoot
  if (root && 'adoptedStyleSheets' in root) {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(VSCODE_CHAT_CSS)
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]
    return
  }
  const style = document.createElement('style')
  style.textContent = VSCODE_CHAT_CSS.replaceAll(':host ', 'dd-agent-chat ')
  document.head.append(style)
}
