/**
 * The microphone page. A side panel cannot show Chrome's permission prompt, so getUserMedia there
 * fails until the extension's origin holds the permission: this tab asks for it once (on the
 * person's click), stops the stream at once and records nothing. The panel opens it from
 * Settings → Browser → Microphone, and from a voice mode that was refused the microphone.
 */
const button = document.getElementById('mic-allow') as HTMLButtonElement
const state = document.getElementById('mic-state') as HTMLParagraphElement

const show = (text: string) => {
  state.textContent = text
}

const ask = async (): Promise<void> => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    for (const track of stream.getTracks()) track.stop()
    show('The microphone is allowed. You can close this tab and go back to the side panel.')
    button.hidden = true
  } catch (error) {
    const name = (error as { name?: string }).name
    show(
      name === 'NotAllowedError'
        ? 'Chrome blocked the microphone. Allow it for this extension (the icon at the right of the address bar, or chrome://settings/content/microphone) and press the button again.'
        : name === 'NotFoundError'
          ? 'No microphone was found on this computer.'
          : 'The microphone could not be opened.',
    )
  }
}

button.addEventListener('click', () => void ask())
