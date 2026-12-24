declare module 'heic-decode' {
  interface HeicImageData {
    width: number
    height: number
    data: Uint8ClampedArray
  }

  interface DecodeOptions {
    buffer: Uint8Array | Buffer
  }

  function decode(options: DecodeOptions): Promise<HeicImageData>
  export default decode
}
