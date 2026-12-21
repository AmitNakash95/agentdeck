import { createHash } from 'node:crypto'

/** Kept apart from ToolFinder so scripts bundled without Vite (`npm run test:team`) can use it without the token savers' `?raw` imports. */
export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
