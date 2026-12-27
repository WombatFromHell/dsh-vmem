// Durable VMEM checkpoint sidecar. Ref payloads use VirtualContextStore's
// no-follow/atomic writes; the small JSON checkpoint needs the same trust
// boundary checks rather than a plain writeFileSync.

import {
  chmodSync,
  closeSync,
  constants as fsConstants,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { ensureSafeDirectoryChain } from '../src/vmem-core/store.js'

const NO_FOLLOW = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0

function isMissing(error) {
  return error && typeof error === 'object' && error.code === 'ENOENT'
}

export function checkpointPath(store) {
  return path.join(store.sessionDir, 'checkpoint.json')
}

export function readCheckpoint(store) {
  const target = checkpointPath(store)
  try {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing to read symlink or non-regular checkpoint "${target}".`)
    }
    const fd = openSync(target, fsConstants.O_RDONLY | NO_FOLLOW)
    try {
      return JSON.parse(readFileSync(fd, 'utf8'))
    } finally {
      closeSync(fd)
    }
  } catch (error) {
    if (isMissing(error)) return undefined
    throw error
  }
}

export function writeCheckpoint(store, checkpoint) {
  ensureSafeDirectoryChain(store.storageRoot, [store.sanitizedSessionId])
  const target = checkpointPath(store)
  try {
    const stat = lstatSync(target)
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing to overwrite symlink or non-regular checkpoint "${target}".`)
    }
  } catch (error) {
    if (!isMissing(error)) throw error
  }
  const temp = `${target}.tmp.${process.pid}.${randomBytes(8).toString('hex')}`
  let fd
  try {
    fd = openSync(
      temp,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NO_FOLLOW,
      0o600
    )
    writeFileSync(fd, JSON.stringify(checkpoint), 'utf8')
    closeSync(fd)
    fd = undefined
    chmodSync(temp, 0o600)
    renameSync(temp, target)
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        /* best-effort cleanup */
      }
    }
    try {
      unlinkSync(temp)
    } catch {
      /* temp may never have existed */
    }
    throw error
  }
}
