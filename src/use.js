// @ts-check
import { METHODS } from 'node:http'
import { URLPattern } from 'node:url'

import { Is, Fail } from './util.js'
import compose from './compose.js'

export default use
export function use() {
    /** @type { Validator[] } */ const validators = []
    /** @type { Set<string> } */ const methods = new Set
    /** @type { Set<string> } */ const pttrs = new Set
    /** @type { Set<string> } */ const neg = new Set
    /** @type { Set<MWare>  } */ const mware = new Set

    for (const a of arguments) {
        if (Is.f(a)) {
            mware.add(a)
            continue
        }
        Is.s(a) || Fail.raise(500, 'failed to create middleware. invalid argument type', a, use)

        a.startsWith('!')
            ? neg.add(a.slice(1))
            : METHODS.includes(a.toUpperCase())
                ? methods.add(a.toUpperCase())
                : pttrs.add(a)
    }

    mware.size || Fail.raise(500, 'failed to create middleware. missing handler', 'handler', use)

    const fx = mware.size > 1
        ? compose([ ...mware ])
        : [ ...mware ][ 0 ]

    methods.size && validators.push(createMethodValidator(methods))

    if (pttrs.size || neg.size)
        validators.push(createPathValidator(compile(pttrs), compile(neg)))

    return wrapWithValidators(fx, validators)
}

/**
 * @param  { MWare      } mware
 * @param  { Validator[]} validators
 * @return { MWare      }
 */
function wrapWithValidators(mware, validators) {
    return function callNextMiddleware(rq, rs, next) {
        return validators.every(fx => fx(rq))
            ? mware.call(this, rq, rs, next)
            : next()
    }
}

/**
 * negative patterns are pre-filters: an excluded path never decodes params
 * @param  { URLPattern[] } pttrs
 * @param  { URLPattern[] } negative
 * @return { Validator    }
 */
function createPathValidator(pttrs, negative) {
    return rq => {
        const pathname = rq.path ?? rq.url

        if (negative.some(up => up.exec({ pathname }))) return false

        return pttrs.length
            ? pttrs.some(up => {
                const match = up.exec({ pathname })

                if (match) {
                    for (const [ k, v ] of Object.entries(match.pathname.groups))
                        Is(v) && (rq.params[ k ] = decode(v))
                    return true
                }
                return false
            })
            : true
    }
}

/**
 * @param  { string } v
 */
function decode(v) {
    try {
        return decodeURIComponent(v)
    }
    catch (e) {
        throw Fail.of(400, 'malformed url param', e, decode)
    }
}

/**
 * @param  { Set<string> } methods
 * @return { Validator   }
 */
function createMethodValidator(methods) {
    // HEAD is GET without a body, node drops the body by itself
    methods.has('GET') && methods.add('HEAD')
    return rq => methods.has(rq.method)
}

/**
 * compiled once at registration, never per request
 * @param  { Set<string>  } pttrs
 * @return { URLPattern[] }
 */
function compile(pttrs) {
    return Array.from(pttrs, p => new URLPattern({ pathname: p }))
}

/**
 * @typedef { import('garage').Req } Req
 * @typedef { import('garage').Res } Res
 * @typedef { import('garage').Next } Next
 * @typedef { import('garage').Validator } Validator
 * @typedef { import('garage').MWare } MWare
 */
