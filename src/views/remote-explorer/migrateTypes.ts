import type { RemoteMigrationFile } from '../../types'

/** 迁移文件清单项，与远程访问返回的清单结构一致 */
export type MigrateFile = RemoteMigrationFile

export interface MigrateGroup {
  key: string
  name: string
  size: number
  childCount?: number
  entryPath?: string
  files: MigrateFile[]
}

export interface FailedGroup {
  key: string
  name: string
  size: number
}

export interface MigrateProgress {
  done: number
  total: number
  bytesDone: number
  bytesTotal: number
  folder: string
}

export interface MigrateResult {
  migrated: number
  failed: MigrateFile[]
  elapsedMs: number
}

export interface MigrateControl {
  trigger: () => void
  disabled: boolean
  migrating: boolean
}
