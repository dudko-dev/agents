// The support Worker's own Durable Object: one exact counter per key (counter.ts). Thin: the logic
// is counter.ts', which the tests run over node:sqlite.
import { DurableObject } from 'cloudflare:workers'
import {
  expire,
  releaseCount,
  seeOnce,
  takeCount,
  type ICounterStorage,
  type ITake,
} from './counter.ts'

export class CounterDO extends DurableObject {
  take(key: string, cap: number, ends: number): Promise<ITake> {
    return takeCount(this.storage(), key, cap, ends, Date.now())
  }

  once(key: string, ends: number): Promise<boolean> {
    return seeOnce(this.storage(), key, ends, Date.now())
  }

  release(key: string): Promise<void> {
    return releaseCount(this.storage(), key, Date.now())
  }

  async alarm(): Promise<void> {
    await expire(this.storage(), Date.now())
  }

  private storage(): ICounterStorage {
    const st = this.ctx.storage
    return {
      sql: st.sql as unknown as ICounterStorage['sql'],
      setAlarm: (at) => st.setAlarm(at),
      deleteAll: () => st.deleteAll(),
    }
  }
}
