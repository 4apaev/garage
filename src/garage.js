import Http from 'node:http'
import { EventEmitter } from 'node:events'

import { MIME } from './mime.js'
import { STATUS } from './constants.js'
import { Fail } from './util.js'

import compose  from './compose.js'
import use      from './use.js'

import Req      from './req.js'
import Res      from './res.js'

export default class Garage extends EventEmitter {
    /** @type {import('garage').MWare} */
    middleware

    mware = []
    options = {
        cwd : process.cwd(),
        pid : process.pid,
        port: process.env.APP_PORT,
        name: process.env.APP_NAME,
    }

    constructor(opt) {
        super()
        opt && Object.assign(this.options, opt)

        if (opt?.onerror)
            this.onerror = opt.onerror.bind(this)
    }

    use() {
        this.server && Fail.raise(500, 'garage already initialized')
        this.middleware = void 0
        this.mware.push(use.apply(this, arguments))
        return this
    }

    // the default hook only shapes the body, guards live in request()
    onerror = (e, rq, rs, app) => this.reply(e, rs)

    reply = (e, rs) => {
        // fail codes can be any int, the status line can not
        rs.status = e.code >= 400 && e.code < 600 ? e.code : 500
        rs.type = MIME.txt

        // 5xx is our fault: details go to the 'error' event, not to the client
        return rs.end(rs.status < 500
            ? e.message
            : STATUS[ rs.status ] ?? String(rs.status))
    }

    request = async (rq, rs) => {
        try {
            let r = await this.middleware(rq, rs)

            // chain ended and nobody answered
            rs.headersSent || rs.writableEnded || 'body' in rs || Fail.raise(404)
            return r
        }
        catch (e) { // for the logger, stays when onerror is replaced
            const err = rs.error = Fail.is(e) ? e : Fail.from(e)

            // guards run always, even when a custom onerror is set
            err.expose = err.code >= 400 && err.code < 500
            this.listenerCount('error')
                && this.emit('error', err, rq, rs)

            if (rs.headersSent)                             // too late for an error status:
                return rs.writableEnded || rs.destroy()     // cut the socket, or the client waits forever

            await this.onerror(err, rq, rs, this)

            // the hook did not answer: safe default
            return rs.headersSent || rs.writableEnded || 'body' in rs || this.reply(err, rs)
        }
    }

    init() {
        this.middleware = compose(this.mware).bind(this)
        this.server ??= Garage.create(this.request)
        return this.server
    }

    listen(port = this.options.port) {
        this.server ??= this.init()
        this.server.listen(port, () => {
            console.table(this.options)
        })
        return this.server
    }

    start(port) {
        return this.listen(port)
    }

    /*
    start(port) {
        this.server ??= this.init()
        return new Promise(ok =>
            this.server.listen(port, () =>
                ok(this.server)))
    }
     */

    close() {
        if (!this.server?.listening) return Promise.resolve()

        return new Promise((ok, fail) => {
            this.server.close(err => err ? fail(err) : ok())
            this.server.closeIdleConnections?.()
        })
    }

    stop() {
        return this.close()
    }

    async [ Symbol.asyncDispose ]() {
        await this.close()
    }

    get(...a)   { return this.use('GET'    , ...a) }
    put(...a)   { return this.use('PUT'    , ...a) }
    post(...a)  { return this.use('POST'   , ...a) }
    del(...a)   { return this.use('DELETE' , ...a) }
    patch(...a) { return this.use('PATCH'  , ...a) }

    static of() {
        return Reflect.construct(this, arguments)
    }

    static create(listener) {
        return Http.createServer({
            IncomingMessage: Req,
            ServerResponse : Res,
        }, listener)
    }
}

export { Req, Res, Garage }
