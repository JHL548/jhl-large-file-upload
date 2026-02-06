/// <reference types="vite/client" />

declare module '*.worker?worker' {
  const workerConstructor: {
    new (): Worker
  }
  export default workerConstructor
}

declare module 'spark-md5' {
  export default class SparkMD5 {
    constructor()
    static hash(str: string, raw?: boolean): string
    static hashBinary(content: string, raw?: boolean): string
    static ArrayBuffer: {
      new (): {
        append(chunk: ArrayBuffer | ArrayBufferView): void
        end(raw?: boolean): string
        reset(): void
      }
      hash(arr: ArrayBuffer | ArrayBufferView, raw?: boolean): string
    }
    append(str: string | ArrayBuffer | ArrayBufferView): SparkMD5
    end(raw?: boolean): string
    reset(): void
  }
}
