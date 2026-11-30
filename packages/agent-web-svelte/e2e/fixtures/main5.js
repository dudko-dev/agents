// TEST-ONLY entry (Svelte 5): mount / unmount the component with a config the page makes.
import { mount, unmount } from 'svelte'
import Chat from './Chat5.svelte'

let app
window.mountChat = (config) => {
  app = mount(Chat, { target: document.getElementById('root'), props: { config } })
}
window.unmountChat = () => {
  unmount(app)
  app = undefined
}
window.svelteMajor = 5
