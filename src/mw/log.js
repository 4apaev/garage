import { randomUUID } from 'node:crypto'
import { styleText  } from 'node:util'

const ID = /^[\w.-]{1,64}$/ // client text: no spaces, no newlines, short

/**
 * one record per request, written when the response closes
 * @param  { LogOptions } [opt]
 * @return { MWare }
 */
export default function logger({
    id     = 'x-request-id',
    format = process.stdout.isTTY ? dev : logfmt,
    sink   = console.log,
} = {}) {

    return function log(rq, rs, next) {

        const time  = new Date
        const start = performance.now()

        if (id) {
            const v = rq.get(id)
            rq.id = ID.test(v) ? v : randomUUID()
            rs.set(id, rq.id)
        }

        // close comes after finish, or alone when the client left early
        rs.once('close', () => {
            const rec = record(rq, rs, time, start)
            try {
                sink(format(rec), rec)
            }
            catch (e) { // a broken sink must not crash the server
                process.emitWarning(e)
            }
        })
        return next()
    }
}

/**
 * @param  { Req    } rq
 * @param  { Res    } rs
 * @param  { Date   } time  - when the request came in
 * @param  { number } start - performance.now() at the same moment
 * @return { LogRecord }
 */
function record(rq, rs, time, start) {
    const aborted = !rs.writableFinished
    const status = rs.status
    const level = status >= 500
        ? 'error'
        : status >= 400 || aborted
            ? 'warn'
            : 'info'

    const e = rs.error
    const error = e && {
        code   : e.code,
        message: e.message,
        stack  : level === 'error'
            ? e.cause?.stack ?? e.stack
            : void 0,
    }

    return {
        time  : time.toISOString(),
        id    : rq.id,
        method: rq.method,
        level,
        status,
        path  : path(rq),
        size  : rs.size, // content-length, 0 when unknown (streams)
        ms    : Math.round((performance.now() - start) * 10) / 10,
        aborted,
        error,
    }
}

// rq.path throws on a url the client sent broken
function path(rq) {
    try {
        return rq.path
    }
    catch {
        return rq.url
    }
}

const COLOR = { info: 'green', warn: 'yellow', error: 'red' }

/**
 * short colored line for a terminal
 * @param  { LogRecord } rec
 * @return { string }
 */
export function dev(rec) {
    const color = COLOR[ rec.level ]
    const row = [
        styleText(color, String(rec.status)),
        rec.method,
        rec.path,
        styleText('gray', `${ rec.ms }ms`),
    ]
    rec.aborted && row.push(styleText('yellow', 'aborted'))
    rec.error   && row.push(styleText(color, rec.error.message))
    return row.join(' ')
}

/**
 * key=value pairs, one line. nested keys get a dot: error.code=500
 * @param  { object } r
 * @param  { string } [pre] - key prefix for nested objects
 * @return { string }
 */
export function logfmt(r, pre = '') {
    return Object.entries(r)
        .filter(([ , v ]) => v != null)
        .map(([ k, v ]) => typeof v == 'object'
            ? logfmt(v, pre + k + '.')
            : pre + k + '=' + quote(String(v)))
        .join(' ')
}

// printable ascii without space, quote, = and \ stays bare, the rest is quoted and escaped
const quote = s => /^[!#-<>-[\]-~]+$/.test(s) ? s : JSON.stringify(s)

/**
 * @typedef { import('garage').MWare } MWare
 * @typedef { import('garage').Req } Req
 * @typedef { import('garage').Res } Res
 * @typedef { import('garage/mw/log').LogOptions } LogOptions
 * @typedef { import('garage/mw/log').LogRecord } LogRecord
 */
