// misaki-js ships no types: the one function the worker uses (`kokoro-g2p.ts`).
declare module 'misaki-js' {
  export function createEnglishG2P(files: {
    json: (name: string) => Promise<unknown>
    binary: (name: string) => Promise<ArrayBuffer>
  }): (accent: 'us' | 'gb') => Promise<(text: string) => string>
}
