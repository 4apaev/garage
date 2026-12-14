// ts-check
import Fs                     from 'node:fs'
import Zlib                   from 'node:zlib'
import { promisify          } from 'node:util'
import { Readable, pipeline } from 'node:stream'

import { Is, Rx, echo } from '../util.js'

const {
    BROTLI_PARAM_QUALITY: QUALITY,
    BROTLI_PARAM_SIZE_HINT: HINT,
} = Zlib.constants

const BR  = 4   // brotli 11 is far too slow per request, 4 is gzip speed
const EXT = {
    br  : '.br',
    gzip: '.gz',
}

// text-like only, images, video, fonts, zip are compressed already.
const TEXT = Rx`^
    (
        text\/            ## text-like only
        (?!event-stream)  ## no sse, would get stuck
        |image\/svg       ## svg is text
        |model\/gltf      ## gltf is json, glb + meshopt packs well
        |application\/    ## text-like
        (
             wasm
            |javascript
            |ecmascript
            |([\w.-]+\+)?
            (
                json|xml
            )
        )
        \b
    )
/i`

export default gzip

/**
 * br / gzip for send, json and rs.file. raw rs.write() is not touched
 * @param  {GzipOptions} [opt]
 * @return {MWare}
 */
export function gzip({ threshold = 1024, filter = echo.ok } = {}) {
    return function compress(rq, rs, next) {
        rs.vary('Accept-Encoding') // even when this one goes out plain

        // HEAD: no body, do not pack it for nothing
        const accept = rq.method === 'HEAD'
            ? []
            : pick(rq.get('accept-encoding'))

        if (accept.length && filter(rq, rs))
            rs.encode = (body, _, file) => encode(rs, body, file, { accept, threshold })

        return next()
    }
}

/**
 * accept-encoding -> what we can send, best first. q=0 means never
 * @param  {string} [header]
 * @return {Encoding[]}
 */
export function pick(header = '') {
    const q = {}
    for (const part of header.toLowerCase().split(',')) {
        const [ name, ...params ] = part.split(';').map(s => s.trim())
        const w = params.find(p => p.startsWith('q='))
        name && (q[ name ] = w ? Number(w.slice(2)) : 1)
    }
    const w = {
        br  : q.br   ?? q[ '*' ] ?? 0,
        gzip: q.gzip ?? q[ '*' ] ?? 0,
    }

    const order = /** @type { Encoding[] } */ (w.gzip > w.br
        ? [ 'gzip', 'br' ]
        : [ 'br', 'gzip' ])
    return order.filter(e => w[ e ] > 0) // NaN (q=abc) is out too
}

/**
 * @param  {Res} rs
 * @param  {Body} body
 * @param  {File} [file]
 * @param  {{ accept: Encoding[], threshold: number }} opt
 * @return {Promise<Body>}
 */
async function encode(rs, body, file, { accept, threshold }) {
    if (!compressible(rs))
        return body

    const sib = file && await sibling(file, accept)
    if (sib) {
        Is(Readable, body) && body.destroy()
        encoded(rs, sib.enc)
        rs.size = sib.size
        return Fs.createReadStream(sib.path)
    }

    const stream = Is(Readable, body)
    const size = stream
        ? rs.size
        : Buffer.byteLength(body)

    // too small to win. a stream with unknown size is compressed
    if ((size || !stream) && size < threshold)
        return body

    const [ enc ] = accept
    encoded(rs, enc)

    if (stream) {
        rs.rm('content-length') // unknown after compression, goes chunked
        return pipeline(body, zipper(enc), echo.nil) // an error destroys both, the caller sees it
    }

    const buf = await squeeze(enc, Buffer.from(body))
    rs.size = buf.length
    return buf
}

/**
 * one etag for two byte forms is a lie
 * for a strong etag: make it weak
 *
 * @param  {Res} rs
 * @param  {Encoding[]} accept
 */
function encoded(rs, enc) {
    rs.set('content-encoding', enc)
    const et = rs.get('etag')
    et && !et.startsWith('W/')
       && rs.set('etag', 'W/' + et)
}

/**
 * precompressed copy: if path.ext.br (or .gz)
 * sits next to path.ext and is not older, send that file as is.
 * packed once at build time, not on each request
 *
 * @param  {File} file
 * @param  {Encoding[]} accept
 */
async function sibling({ path, stat }, accept) {
    for (const enc of accept) {
        const p = path + EXT[ enc ]
        const s = await Fs.promises.stat(p).catch(() => null)
        if (s?.isFile() && s.mtimeMs >= stat.mtimeMs) // an older sibling is stale
            return { enc, path: p, size: s.size }
    }
}

/**
 * can this response be packed:
 * text-like, not packed yet, no-transform not set
 *
 * @param { Res } rs
 */
export function compressible(rs) {
    return !rs.has('content-encoding')
        && !/\bno-transform\b/i.test(rs.get('cache-control'))
        && TEXT.test(rs.type)
}

/**
 * @param  {Encoding} enc
 * @param  {Buffer} buf
 * @return {Promise<Buffer>}
 */
function squeeze(enc, buf) {
    return enc === 'br'
        ? promisify(Zlib.brotliCompress)(buf, { params: { [ QUALITY ]: BR, [ HINT ]: buf.length }})
        : promisify(Zlib.gzip)(buf)
}

/**
 * @param {Encoding} enc
 */
function zipper(enc) {
    return enc === 'br'
        ? Zlib.createBrotliCompress({ params: { [ QUALITY ]: BR }})
        : Zlib.createGzip()
}

/**
 * @typedef { import('garage').Res                 } Res
 * @typedef { import('garage').MWare               } MWare
 * @typedef { import('garage/mw/gzip').GzipOptions } GzipOptions
 * @typedef { Buffer | string | Readable           } Body
 * @typedef { 'br' | 'gzip'                        } Encoding
 * @typedef {{ path: string, stat: import('node:fs').Stats }} File
 */
