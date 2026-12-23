// The saved chats and the agent's memory, from the side the app is on (`state/side.ts`). Each is
// made at the first ask and is the page's one.
import { IndexedDBStore, type ContextStore } from '@dudko.dev/agent-web'
import { ChatHistoryStore, type ChatRecordStore } from '@dudko.dev/agent-web-react'
import { STORAGE } from '../storage.ts'
import { portSide } from './side.ts'
import { openVersion } from './versions.ts'

/** The chats as the app uses them: the screen's four operations and the restore's two. */
export type AppChats = ChatRecordStore & Pick<ChatHistoryStore, 'put' | 'putMerged'>

let chats: AppChats | undefined
let sessions: ContextStore | undefined

export const getChats = (): AppChats =>
  (chats ??=
    portSide()?.chats ??
    new ChatHistoryStore({ dbName: STORAGE.chats, version: openVersion(STORAGE.chats) }))

/** The transcripts the agent goes on from. */
export const getSessions = (): ContextStore =>
  (sessions ??= portSide()?.sessions ?? new IndexedDBStore({ dbName: STORAGE.core }))
