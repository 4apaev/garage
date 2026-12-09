import { O, Is, Fail, each } from './util.js'

import * as Mim from './mime.js'

export default class Sync {

    static base = 'http://localhost'
    static head = new Headers

    ttl = 0
    name = 'Sync'
    aborter = new AbortController

    constructor(method, url, data) {
        this.head   = new Headers(new.target.head)
        this.url    = /^https?:/i.test(url ??= '/')
            ? new URL(url)
            : new URL(url, new.target.base)

        this.method = (method || 'get').toUpperCase()
        data && this.send(data)
    }

    get params()  { return O.of(this.url.searchParams) }
    get signal()  { return this.aborter.signal }

    type(x) { return x ? this.set('content-type', Mim.get(x, x)) : this.get('content-type') }
    size(x) { return x ? this.set('content-length', x) : 0 | this.get('content-length') }

    has(k) { return this.head.has(k)       }
    get(k) { return this.head.get(k) ?? '' }
    append(k, v) { return this.head.append(k, v) }
    set(k, v) {
        if (Is.x(k))
            return each(k, this.set, this)
        this.head.set(k, v)
        return this
    }

    query(k, v) {
        if (k == null) return this
        if (Is.x(k)) return each(k, this.query, this)
        Is.a(v)
            ? v.forEach(x => this.url.searchParams.append(k, x))
            : this.url.searchParams.has(k)
                ? this.url.searchParams.append(k, v)
                : this.url.searchParams.set(k, v)
        return this
    }

    json(x) {
        return this.type('json', this.body = JSON.stringify(x))
    }

    send(x) {
        if (x == null)                         return this
        if (/^(GET|HEAD)$/i.test(this.method)) return this.query(Is.s(x) ? new URLSearchParams(x) : x)
        if (isBody(x))                         return (this.body = x, this) // fetch knows these
        if (Is.x(x))                           return this.json(x)
        this.body = String(x)
        return this
    }

    abort(cause)   { return this.aborter.abort(cause), this }
    timeout(ms)    { return this.ttl = ms, this }

    // await reuses the last request, end() always sends a new one
    then(ok, nope) { return (this.pending ?? this.end()).then(ok, nope) }

    end(ok, nope)  {
        if (this.signal.aborted)                // once aborted, сignal stays aborted forever
            this.aborter = new AbortController  // so create new aborter to reset

        const signal = this.ttl
            ? AbortSignal.any([ this.signal, AbortSignal.timeout(this.ttl) ])
            : this.signal

        this.pending = fetch(this.url, {
            signal,
            body   : this.body,
            method : this.method,
            headers: this.head,
            duplex : Is(ReadableStream, this.body) ? 'half' : void 0,
        }).then(this.parse, e => Fail.deny(codeOf(e), e?.message, e))

        return this.pending.then(ok, nope)
    }

    parse = async rs => {
        const pay = {
            rs,
            ok    : rs.ok,
            code  : rs.status,
            status: rs.status,
            head  : new Headers(rs.headers),
        }
        try {
            const txt = await rs.text()        // empty json body (204, head) is not an error
            pay.body = txt && Mim.is('json', pay.head)
                ? JSON.parse(txt)
                : txt
        }
        catch (e) {
            pay.error = new Fail(pay.code = 502, e.message, e) // upstream sent bad data
        }
        this.payload = pay
        return pay.ok && !pay.error
            ? pay
            : Promise.reject(pay)
    }

    static get(u, x)  { return new this('get', u, x) }
    static put(u, x)  { return new this('put', u, x) }
    static post(u, x) { return new this('post', u, x) }
    static del(u, x)  { return new this('delete', u, x) }
}

const BODY = [ ArrayBuffer, Blob, FormData, URLSearchParams, ReadableStream ]

function isBody(x) {
    return ArrayBuffer.isView(x) || BODY.some(C => x instanceof C)
}

// abort and timeout have dom codes 20 and 23, not http ones
function codeOf(e) {
    if (e?.name === 'TimeoutError') return 504
    if (e?.name === 'AbortError')   return 499
    return [ e?.status, e?.code ].find(Is.N) ?? 502
}
