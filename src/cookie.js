import { O, Fail } from './util.js'

const NAME = /^[!#$%&'*+\-.^_`|~\w]+$/   // rfc 6265 token
const SAFE = /^[^\x00-\x1f\x7f;]*$/      // eslint-disable-line no-control-regex
const SAME = { strict: 'Strict', lax: 'Lax', none: 'None' }
const MAX  = 4096                         // browsers drop a bigger name + value, silently

/**
 * cookie header -> object. client text: never throws
 * @param  { string } [header]
 * @return { Record<string, string> }
 */
export function parse(header = '') {
    const jar = O.o // no prototype, a cookie named __proto__ is just a key

    for (const part of header.split(';')) {
        const i = part.indexOf('=')
        const k = part.slice(0, i).trim()

        // first one wins: the browser sends the more specific path first
        if (i < 0 || !k || k in jar)
            continue

        let v = part.slice(i + 1).trim()
        if (v.length > 1 && v[ 0 ] === '"' && v.at(-1) === '"')
            v = v.slice(1, -1)

        jar[ k ] = decode(v)
    }
    return jar
}

/**
 * one set-cookie value. value null deletes the cookie. our bugs throw 500
 * @param  { string } name
 * @param  { string | number | null } value
 * @param  { CookieOptions } [opt]
 * @return { string }
 */
export function serialize(name, value, opt = {}) {
    const {
        path     = '/',
        domain,
        maxAge,
        expires,
        secure,
        httpOnly = true,
        sameSite = 'Lax',
        partitioned,
    } = opt

    const no  = msg => Fail.raise(500, `cookie ${ name }: ${ msg }`, opt, serialize)
    const del = value == null
    const val = del ? '' : encodeURIComponent(value)
    const ss  = sameSite && SAME[ String(sameSite).toLowerCase() ]

    NAME.test(name)                           || no('bad name')
    name.length + val.length <= MAX           || no(`name + value over ${ MAX } bytes`)
    SAFE.test(path ?? '')                     || no('bad path')
    SAFE.test(domain ?? '')                   || no('bad domain')
    maxAge == null || Number.isFinite(maxAge) || no('maxAge is not a number')
    !sameSite || ss                           || no(`bad sameSite ${ sameSite }`)
    ss !== 'None' || secure                   || no('sameSite None needs secure')
    !partitioned || secure                    || no('partitioned needs secure')

    if (name.startsWith('__Secure-') || name.startsWith('__Host-'))
        secure || no('this prefix needs secure')
    if (name.startsWith('__Host-'))
        path === '/' && !domain || no('__Host- needs path / and no domain')

    const out = [ `${ name }=${ val }` ]
    del && out.push('Max-Age=0')
    del || maxAge == null || out.push(`Max-Age=${ Math.floor(maxAge) }`)
    del || !expires || out.push(`Expires=${ expires.toUTCString() }`)
    domain      && out.push(`Domain=${ domain }`)
    path        && out.push(`Path=${ path }`)
    secure      && out.push('Secure')
    httpOnly    && out.push('HttpOnly')
    ss          && out.push(`SameSite=${ ss }`)
    partitioned && out.push('Partitioned')
    return out.join('; ')
}

function decode(v) {
    try {
        return decodeURIComponent(v)
    }
    catch {
        return v // bad encoding from the client: keep it raw
    }
}

/**
 * @typedef { import('garage').CookieOptions } CookieOptions
 */
