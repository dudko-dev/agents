// TEST-ONLY entry (Svelte 4): mount / destroy the component with a config the page makes.
import Chat from './Chat4.svelte'

let app
window.mountChat = (config) => {
  app = new Chat({ target: document.getElementById('root'), props: { config } })
}
window.unmountChat = () => {
  app.$destroy()
  app = undefined
}
window.svelteMajor = 4
