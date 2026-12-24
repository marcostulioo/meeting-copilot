// Types of the first-run setup, shared with the renderer (no Node imports here).

/** One entry of src/shared/models.json. */
export interface ModelFile {
  /** File name in the models folder. */
  file: string
  url: string
  /** Exact size, so a truncated file never counts as installed. */
  bytes: number
  /** SHA-256 of the file, hex: a download that doesn't match is thrown away. */
  sha256: string
}

export interface ModelStatus extends ModelFile {
  installed: boolean
}

export interface SetupStatus {
  whisperServer: {
    installed: boolean
    /** Where it was found, or the path it was looked for at when it wasn't. */
    path: string
  }
  /** The models the app needs, each installed or not. */
  models: ModelStatus[]
  /** Whether everything needed to transcribe is in place. */
  ready: boolean
}

/** How far the download of the missing models has got, over all of them. */
export interface DownloadProgress {
  /** The file being downloaded. */
  file: string
  /** Its position among the missing models, from 0. */
  fileIndex: number
  fileCount: number
  /** Bytes received so far, over all the missing models. */
  received: number
  /** Bytes of all the missing models together. */
  total: number
}
