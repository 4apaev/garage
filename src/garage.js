import Http from 'node:http'
import { EventEmitter, once } from 'node:events'

import { MIME } from './mime.js'
import { STATUS } from './constants.js'
import { Fail } from './util.js'

import compose  from './compose.js'
import use      from './use.js'

import Req      from './req.js'
import Res      from './res.js'

export default class Garage extends EventEmitter {
    #sockets = new Set
    #stopped = Promise.resolve()

    /** @type {import('garage').MWare} */
    middleware = void 0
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

    onerror = (e, rq, rs, app) => {
        app.listenerCount('error')
            && app.emit('error', e, rq, rs)

        if (rs.headersSent)                             // too late for an error status:
            return rs.writableEnded || rs.destroy()     // cut the socket, or the client waits forever

        // fail codes can be any int, the status line can not
        rs.status = e.code >= 400 && e.code < 600 ? e.code : 500
        rs.type = MIME.txt

        return rs.end(rs.status < 500 // 5xx is our fault: details go to the 'error' event,
            ? e.message               // not to the client
            : STATUS[ rs.status ] ?? String(rs.status))
    }

    onconnect = soc => {
        this.#sockets.add(soc)
        soc.once('close', () => this.#sockets.delete(soc))
    }

    request = async (rq, rs) => {
        try {
            let r = await this.middleware(rq, rs)

            rs.headersSent      // chain ended
            || rs.writableEnded // nobody answered
            || 'body' in rs
            || Fail.raise(404)
            return r
        }
        catch (e) { // for the logger, stays when onerror is replaced
            return this.onerror(
                rs.error = Fail.is(e)
                    ? e
                    : Fail.from(e),
                rq, rs, this)
        }
    }

    init() {
        this.middleware = compose(this.mware).bind(this)
        return this.server ??= Garage.create(this.request).on('connection', this.onconnect)
    }

    listen(port = this.options.port, cb) {
        this.server ??= this.init()
        this.server.listen(port, cb)
        return this.server
    }

    async start(port = this.options.port) {
        const server = this.listen(port)
        await once(server, 'listening') // rejects when the port is busy
        return server
    }

    // wait for open connections, after `ms` cuts what is left, websockets too
    stop(ms = 5000) {
        if (!this.server?.listening)
            return this.#stopped

        return this.#stopped = new Promise(ok => {
            const cut = setTimeout(() => {
                this.#sockets.forEach(soc => soc.destroy())
            }, ms)

            this.server.close(() => {
                clearTimeout(cut)
                ok()
            })
        })
    }

    // same as stop(): takes ms and returns a promise, not a callback
    close(ms) { return this.stop(ms) }

    async [ Symbol.asyncDispose ]() {
        await this.stop()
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
