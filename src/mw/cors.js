import { Is, Fail } from '../util.js'

const METHODS = 'GET,HEAD,PUT,PATCH,POST,DELETE'

/**
 * cors headers + preflight answer. put it before the routes
 * @param  {CorsOptions} opt
 * @return {MWare}
 */
export default function cors({
    origin,
    methods = METHODS,
    headers,
    expose,
    credentials = false,
    maxAge,
} = /** @type {CorsOptions} */ ({})) {

    const allowed = match(origin)
    const star    = origin === '*' && !credentials // the only case where every answer is the same

    methods = String(methods)

    return function corsHeaders(rq, rs, next) {
        star || rs.vary('Origin')

        const from = rq.get('origin')
        const ok = from && allowed(from, rq)

        if (ok) {
            rs.set('access-control-allow-origin', star ? '*' : from)
            credentials && rs.set('access-control-allow-credentials', 'true')
        }

        // preflight: answer here, the routes never see it
        if (from && rq.method === 'OPTIONS' && rq.has('access-control-request-method')) {
            if (ok) {
                rs.set('access-control-allow-methods', methods)

                const want = headers ?? rq.get('access-control-request-headers')
                want && rs.set('access-control-allow-headers', String(want))
                headers ?? rs.vary('Access-Control-Request-Headers')

                maxAge == null || rs.set('access-control-max-age', String(maxAge))
            }
            return rs.send(204)
        }

        ok && expose && rs.set('access-control-expose-headers', String(expose))
        return next()
    }
}

/**
 * @param  {Origin} o
 * @return {(origin: string, rq: Req) => boolean}
 */
function match(o) {
    if (o === '*')     return () => true

    switch (Is.t(o)) {
        case 'String'  : return x => x === o
        case 'Array'   : return x => o.includes(x)
        case 'RegExp'  : return x => (o.lastIndex = 0, o.test(x)) // g or y flag: lastIndex sticks
        case 'Function': return o
        default: Fail.raise(500, 'cors: origin is required, a string, array, RegExp or function', o, match)
    }
}

/**
 * @typedef { import('garage').Req } Req
 * @typedef { import('garage').MWare } MWare
 * @typedef { import('garage/mw/cors').Origin } Origin
 * @typedef { import('garage/mw/cors').CorsOptions } CorsOptions
 */
