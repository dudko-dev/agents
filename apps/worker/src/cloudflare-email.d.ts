// workerd's built-in module for Email Routing's `send_email` binding (the part of it this Worker
// uses). It exists on Cloudflare only: src/contact.ts imports it when a message is sent.
declare module 'cloudflare:email' {
  export class EmailMessage {
    constructor(from: string, to: string, raw: string | ReadableStream)
    readonly from: string
    readonly to: string
  }
}
