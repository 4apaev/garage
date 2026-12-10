// @ts-check

/**
 * size + mtime tag, like nginx.
 * the file is never read to make it
 *
 * @param  {Stats} stat
 * @param  {boolean} [weak=true]
 * @return {string}
 */
export function tag(stat, weak = true) {
    const id = stat.size.toString(16)
        + '-'
        + Math.floor(stat.mtimeMs)
            .toString(16)

    return (weak ? 'W/' : '') + `"${ id }"`
}

/**
 * if-none-match wins over if-modified-since.
 * both only count for GET and HEAD
 *
 * @param  {Req} rq
 * @param  {string} etag
 * @param  {Date}   mtime
 * @return {boolean}
 */
export function fresh(rq, etag, mtime) {
    if (rq.method !== 'GET' && rq.method !== 'HEAD')
        return false

    const inm = rq.headers[ 'if-none-match' ]
    if (typeof inm == 'string') {
        return inm.trim() === '*'
            || inm.split(',').some(x => frmtWeak(x) === frmtWeak(etag))
    }

    const ims = Date.parse(String(rq.headers[ 'if-modified-since' ] ?? ''))
    return ims >= Math.floor(+mtime / 1000) * 1000   // http dates have no ms
}

/**
 * @param  {string} s
 * @return {string}
 */
export function frmtWeak(s) {
    return s.trim().replace(/^W\//, '')
}

/**
 * @typedef { import('garage').Req } Req
 * @typedef { import('garage').Next } Next
 * @typedef { import('node:fs').Stats } Stats
 */
