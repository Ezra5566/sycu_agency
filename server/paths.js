/* Filesystem locations. Kept free of database imports so every module can use
   the same values under both drivers. */

import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const ROOT = path.join(here, '..')
export const VAR_DIR = process.env.SYCU_VAR_DIR || path.join(ROOT, 'var')
export const DOCUMENT_DIR = path.join(VAR_DIR, 'documents')
export const DB_FILE = process.env.SYCU_DB_PATH || path.join(VAR_DIR, 'sycuagent.db')
