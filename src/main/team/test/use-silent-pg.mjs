// `node --import` this to give a process silent-pg.mjs as its `pg`: the server's own packages need not be installed.
import { register } from 'node:module'

const hooks = `let pg
export const initialize = (url) => (pg = url)
export const resolve = (name, context, next) => (name === 'pg' ? { url: pg, shortCircuit: true } : next(name, context))`

register(`data:text/javascript,${encodeURIComponent(hooks)}`, { data: new URL('./silent-pg.mjs', import.meta.url).href })
