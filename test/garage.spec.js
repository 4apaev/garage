import Fs from 'node:fs/promises'
import Os from 'node:os'
import Http from 'node:http'
import Path from 'node:path'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { describe, it } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import {
    ok,
    equal,
    throws,
    deepEqual,
} from 'node:assert/strict'

import {
    Req,
    Res,
    Garage,
} from '../src/index.js'
import { Fail } from '../src/util.js'
import { MIME } from '../src/constants.js'
import { start, stop } from './server.js'

describe('garage', () => {
    it('creates a node http server with garage request and response classes', () => {
        const server = Garage.create(() => {})

        ok(server instanceof Http.Server)
        equal(server[ Symbol.asyncDispose ] instanceof Function, true)
        server.close()
    })

    it('extends node request and response classes', () => {
        ok(Req.prototype instanceof Http.IncomingMessage)
        ok(Res.prototype instanceof Http.ServerResponse)
        equal(typeof Res.prototype.json, 'function')
    })

    it('constructs garage apps with options and helper factories', () => {
        const app = Garage.of({ name: 'shop', port: 0 })

        ok(app instanceof Garage)
        equal(app.options.name, 'shop')
        equal(app.options.port, 0)

        const server = app.init()

        ok(server instanceof Http.Server)
        equal(app.server, server)
        server.close()
    })

    it('listens on the configured port and reports options', async () => {
        const app = Garage.of({ name: 'shop', port: 0 })
        const table = console.table
        let reported

        console.table = x => { reported = x }

        try {
            app.listen()
            await once(app.server, 'listening')
        }
        finally {
            console.table = table
        }

        try {
            ok(app.server.listening)
            ok(app.server.address().port > 0)
            equal(reported, app.options)
        }
        finally {
            await stop(app)
        }
    })

    it('listens on the configured port and reports options', async t => {
        const app = Garage.of({ name: 'shop', port: 0 })

        t.mock.method(console, 'table')

        app.listen()
        await once(app.server, 'listening')

        try {
            equal(console.table.mock.callCount(), 1)

            const [ call ] = console.table.mock.calls

            equal(call.this, console)
            equal(call.arguments.length, 1)

            const [ argv ] = call.arguments

            equal(argv.port, 0)
            equal(argv.name, 'shop')
            deepEqual(argv, app.options)
        }
        finally {
            t.mock.reset()
            await stop(app)
        }
    })

    it('starts through the start alias and stops through stop', async () => {
        const app = Garage.of({ name: 'shop', port: 0 })
        const table = console.table

        console.table = () => {}

        try {
            equal(app.start(0), app.server)
            await once(app.server, 'listening')
            ok(app.server.listening)

            await app.stop()
            equal(app.server.listening, false)
        }
        finally {
            console.table = table
        }
    })

    it('closes through close and Symbol.asyncDispose', async () => {
        const app = Garage.of({ name: 'shop', port: 0 })
        const table = console.table

        console.table = () => {}

        try {
            app.start(0)
            await once(app.server, 'listening')

            await app.close()
            equal(app.server.listening, false)

            app.start(0)
            await once(app.server, 'listening')

            await app[ Symbol.asyncDispose ]()
            equal(app.server.listening, false)
        }
        finally {
            console.table = table
        }
    })

    it('resolves close before listen and on a second close', async () => {
        const app = Garage.of({ name: 'shop', port: 0 })

        await app.close()

        const table = console.table

        console.table = () => {}

        try {
            app.start(0)
            await once(app.server, 'listening')

            await app.close()
            await app.stop()
            equal(app.server.listening, false)
        }
        finally {
            console.table = table
        }
    })

    it('routes by method and url pattern', async () => {
        const app = new Garage
        app.get('/items/:id', (rq, rs) => rs.json(200, { id: rq.params.id }))

        const url = await start(app)
        try {
            const res = await fetch(url + '/items/a%20b')

            equal(res.status, 200)
            deepEqual(await res.json(), { id: 'a b' })
        }
        finally {
            await stop(app)
        }
    })

    it('skips middleware for negative patterns', async () => {
        const app = new Garage
        app.use('!/health', (rq, rs, next) => {
            rs.set('x-marked', '1')
            return next()
        })
        app.use((rq, rs) => rs.send(200, 'ok'))

        const url = await start(app)
        try {
            const marked = await fetch(url + '/home')
            const plain  = await fetch(url + '/health')

            equal(marked.headers.get('x-marked'), '1')
            equal(plain.headers.get('x-marked'), null)
            equal(await plain.text(), 'ok')
        }
        finally {
            await stop(app)
        }
    })

    it('freezes garage middleware after initialization', async () => {
        const app = new Garage

        app.get('/first', (rq, rs, next) => next())
        app.get('/second', (rq, rs) => rs.send(201, 'second'))
        app.use((rq, rs) => rs.send(404, 'not found'))

        const url = await start(app)
        try {
            throws(() => app.get('/late', () => {}), /garage already initialized/)

            const first  = await fetch(url + '/first')
            const second = await fetch(url + '/second')

            equal(first.status, 404)
            equal(await first.text(), 'not found')
            equal(second.status, 201)
            equal(await second.text(), 'second')
        }
        finally {
            await stop(app)
        }
    })

    it('handles errors through the default onerror hook', async () => {
        const app = new Garage
        let event

        app.get('/missing', () => Fail.raise(404, 'missing'))
        app.on('error', (e, rq, rs) => {
            event = { e, rq, rs }
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/missing')

            equal(res.status, 404)
            equal(res.headers.get('content-type'), MIME.txt)
            equal(await res.text(), 'missing')

            equal(event.e.code, 404)
            equal(event.e.message, 'missing')

            ok(event.rq instanceof Req)
            ok(event.rs instanceof Res)
        }
        finally {
            await stop(app)
        }
    })

    it('passes request failures to onerror', async () => {
        const app = new Garage
        const root = new Error('boom')
        let seen

        app.use(() => { throw root })
        app.onerror = (e, rq, rs, ctx) => {
            seen = { e, rq, rs, ctx }
            return rs.send(200, 'handled')
        }

        const url = await start(app)
        try {
            const res = await fetch(url + '/boom')

            equal(await res.text(), 'handled')
            equal(seen.e.code, 500)
            equal(seen.e.message, 'boom')
            equal(seen.e.cause, root)
            ok(seen.rq instanceof Req)
            ok(seen.rs instanceof Res)
            equal(seen.ctx, app)
        }
        finally {
            await stop(app)
        }
    })

    it('routes through verb helpers', async () => {
        const app = new Garage
        const seen = []
        const record = (rq, rs) => {
            seen.push([ rq.method, rq.params.id ])
            rs.send(200, rq.params.id)
        }

        app.put('/items/:id', record)
        app.post('/items/:id', record)
        app.patch('/items/:id', record)
        app.del('/items/:id', record)

        const url = await start(app)
        try {
            for (const [ method, id ] of [[ 'PUT', 'a' ], [ 'POST', 'b' ], [ 'PATCH', 'c' ], [ 'DELETE', 'd' ]])
                await (await fetch(url + '/items/' + id, { method })).text()

            deepEqual(seen, [
                [ 'PUT', 'a' ],
                [ 'POST', 'b' ],
                [ 'PATCH', 'c' ],
                [ 'DELETE', 'd' ],
            ])
        }
        finally {
            await stop(app)
        }
    })

    it('parses request urls, query, headers, and json bodies', async () => {
        const app = new Garage
        const body = JSON.stringify({ ok: true })

        app.post('/hello', async (rq, rs) => {
            await rq.reader()
            rs.json(200, {
                body : rq.body,
                path : rq.path,
                query: rq.query,
                size : rq.size,
                type : rq.get('Content-Type'),
                has  : rq.has('Content-Type'),
            })
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/hello?x=1&y=two', {
                method : 'POST',
                headers: { 'content-type': MIME.json },
                body,
            })

            deepEqual(await res.json(), {
                body : { ok: true },
                path : '/hello',
                query: { x: '1', y: 'two' },
                size : body.length,
                type : MIME.json,
                has  : true,
            })
        }
        finally {
            await stop(app)
        }
    })

    it('answers 400 on malformed json', async () => {
        const app = new Garage
        let cause

        app.on('error', e => cause = e.cause)
        app.post('/echo', async (rq, rs) => {
            await rq.reader()
            rs.json(200, rq.body)
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/echo', {
                method : 'POST',
                headers: { 'content-type': MIME.json },
                body   : '{',
            })
            equal(res.status, 400)
            equal(await res.text(), 'invalid json')
            ok(cause instanceof SyntaxError)
        }
        finally {
            await stop(app)
        }
    })

    it('reads empty json, text, and binary request bodies', async () => {
        const app = new Garage

        app.post('/echo', async (rq, rs) => {
            await rq.reader()
            Buffer.isBuffer(rq.body)
                ? rs.send(200, rq.body)
                : rs.json(200, { body: rq.body })
        })

        const url = await start(app)
        try {
            const json = await fetch(url + '/echo', {
                method : 'POST',
                headers: { 'content-type': MIME.json },
            })
            equal((await json.json()).body, void 0)

            const text = await fetch(url + '/echo', {
                method : 'POST',
                headers: { 'content-type': `${ MIME.txt }; charset=utf-8` },
                body   : 'hello',
            })
            equal((await text.json()).body, 'hello')

            const bin = await fetch(url + '/echo', {
                method : 'POST',
                headers: { 'content-type': MIME.bin },
                body   : Buffer.from([ 1, 2, 3 ]),
            })
            deepEqual(Buffer.from(await bin.arrayBuffer()), Buffer.from([ 1, 2, 3 ]))
        }
        finally {
            await stop(app)
        }
    })

    it('sends json, text, buffers, empty responses, and files', async () => {
        const app = new Garage
        const dir = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'garage-'))
        const file = Path.join(dir, 'note.txt')

        await Fs.writeFile(file, 'file body')

        app.get('/json', (rq, rs) => rs.json(202, { ok: true }))
        app.get('/text', (rq, rs) => rs.send(203, 'plain'))
        app.get('/buffer', (rq, rs) => rs.send(200, Buffer.from('bytes')))
        app.get('/empty', (rq, rs) => rs.send(204))
        app.get('/file', (rq, rs) => rs.file(file))

        const url = await start(app)
        try {
            const json = await fetch(url + '/json')
            equal(json.status, 202)
            equal(json.headers.get('content-type'), MIME.json)
            equal(json.headers.get('content-length'), '11')
            equal(await json.text(), '{"ok":true}')

            const text = await fetch(url + '/text')
            equal(text.status, 203)
            equal(text.headers.get('content-type'), MIME.txt)
            equal(await text.text(), 'plain')

            const buffer = await fetch(url + '/buffer')
            equal(buffer.headers.get('content-type'), MIME.bin)
            equal(await buffer.text(), 'bytes')

            const empty = await fetch(url + '/empty')
            equal(empty.status, 204)
            equal(await empty.text(), '')

            const filed = await fetch(url + '/file')
            equal(filed.headers.get('content-type'), MIME.txt)
            equal(filed.headers.get('content-length'), '9')
            equal(await filed.text(), 'file body')
        }
        finally {
            await Fs.rm(dir, { force: true, recursive: true })
            await stop(app)
        }
    })

    it('sends plain objects as json and preserves explicit response types', async () => {
        const app = new Garage

        app.get('/object', (rq, rs) => rs.send(200, { ok: true }))
        app.get('/html', (rq, rs) => {
            rs.type = 'html'
            rs.send(200, '<p>hi</p>')
        })

        const url = await start(app)
        try {
            const object = await fetch(url + '/object')
            equal(object.headers.get('content-type'), MIME.json)
            equal(await object.text(), '{"ok":true}')

            const html = await fetch(url + '/html')
            equal(html.headers.get('content-type'), MIME.html)
            equal(await html.text(), '<p>hi</p>')
        }
        finally {
            await stop(app)
        }
    })

    it('sets, appends, and removes response headers', async () => {
        const app = new Garage

        app.get('/headers', (rq, rs) => {
            rs.set('x-one', '1')
            rs.set({ 'x-two': '2' })
            rs.append('x-one', '3')

            const before = { has: rs.has('x-one'), get: rs.get('x-one') }
            rs.rm('x-one')
            const after = { has: rs.has('x-one'), get: rs.get('x-one') }

            rs.json(200, { before, after })
        })

        const url = await start(app)
        try {
            const res  = await fetch(url + '/headers')
            const body = await res.json()

            deepEqual(body.before, { has: true, get: [ '1', '3' ]})
            deepEqual(body.after, { has: false, get: '' })
            equal(res.headers.get('x-one'), null)
            equal(res.headers.get('x-two'), '2')
        }
        finally {
            await stop(app)
        }
    })

    it('turns missing files into 404 responses', async () => {
        const app = new Garage
        const error = console.error
        let captured

        console.error = () => {}

        app.get('/missing-file', async (rq, rs) => {
            await rs.file('/definitely/not/here.txt')
            captured = rs.error
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/missing-file')

            equal(res.status, 404)
            equal(await res.text(), '')
            equal(captured.code, 404)
        }
        finally {
            console.error = error
            await stop(app)
        }
    })
})

describe('garage fixes', () => {
    it('maps non-http error codes to 500 instead of crashing', async () => {
        const app = new Garage
        app.get('/db', () => { throw Object.assign(new Error('db'), { code: 19 }) })
        app.get('/abort', () => { throw new DOMException('gone', 'AbortError') })

        const url = await start(app)
        try {
            equal((await fetch(url + '/db')).status, 500)
            equal((await fetch(url + '/abort')).status, 500)
        }
        finally {
            await stop(app)
        }
    })

    it('accepts a full content-type on the response', async () => {
        const app = new Garage
        app.get('/html', (rq, rs) => {
            rs.type = `${ MIME.html }; charset=utf-8`
            return rs.send(200, '<p>hi</p>')
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/html')
            equal(res.status, 200)
            equal(res.headers.get('content-type'), `${ MIME.html }; charset=utf-8`)
        }
        finally {
            await stop(app)
        }
    })

    it('answers 404 for a directory instead of hanging', async () => {
        const app = new Garage
        const dir = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'garage-'))
        app.get('/dir', (rq, rs) => rs.file(dir))

        const url = await start(app)
        try {
            const res = await fetch(url + '/dir', { signal: AbortSignal.timeout(2000) })
            equal(res.status, 404)
        }
        finally {
            await Fs.rm(dir, { force: true, recursive: true })
            await stop(app)
        }
    })

    it('sends no content-length with 204', async () => {
        const app = new Garage
        app.get('/empty', (rq, rs) => rs.send(204, 'ignored'))
        app.get('/none', (rq, rs) => rs.send(200))

        const url = await start(app)
        try {
            const res = await fetch(url + '/empty')
            equal(res.status, 204)
            equal(res.headers.get('content-length'), null)

            const none = await fetch(url + '/none')
            equal(none.headers.get('content-length'), '0')
        }
        finally {
            await stop(app)
        }
    })
})

describe('error after headers', () => {
    it('cuts the socket when a handler throws after headers are sent', async () => {
        const app = new Garage
        let seen

        app.on('error', e => { seen = e })
        app.get('/late', (rq, rs) => {
            rs.writeHead(200)
            rs.write('x')
            throw new Error('late')
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/late', { signal: AbortSignal.timeout(2000) })
            equal(res.status, 200)

            const e = await res.text().then(() => null, e => e)
            ok(e, 'body must fail, the response is not complete')
            equal(e.name === 'TimeoutError', false, 'body must fail fast, not time out')
            equal(seen.message, 'late')
        }
        finally {
            await stop(app)
        }
    })

    it('does nothing when the response already ended', async () => {
        const app = new Garage

        app.get('/done', (rq, rs) => {
            rs.end('ok')
            throw new Error('after end')
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/done')
            equal(res.status, 200)
            equal(await res.text(), 'ok')
        }
        finally {
            await stop(app)
        }
    })
})

describe('error details', () => {
    it('hides 5xx details from the client', async () => {
        const app = new Garage
        let seen

        app.on('error', e => { seen = e })
        app.get('/fs', () => { throw new Error('ENOENT: open /home/me/secret.txt') })
        app.get('/gw', () => Fail.raise(502, 'upstream db at 10.0.0.7 is down'))
        app.get('/odd', () => Fail.raise(599, 'odd'))

        const url = await start(app)
        try {
            const fs = await fetch(url + '/fs')
            equal(fs.status, 500)
            equal(await fs.text(), 'internal server error')
            equal(seen.message, 'ENOENT: open /home/me/secret.txt')

            const gw = await fetch(url + '/gw')
            equal(gw.status, 502)
            equal(await gw.text(), 'bad gateway')
            equal(seen.message, 'upstream db at 10.0.0.7 is down')

            equal(await (await fetch(url + '/odd')).text(), '599')
        }
        finally {
            await stop(app)
        }
    })

    it('keeps 4xx messages, they are meant for the client', async () => {
        const app = new Garage
        app.get('/bad', () => Fail.raise(400, 'name is required'))

        const url = await start(app)
        try {
            const res = await fetch(url + '/bad')
            equal(res.status, 400)
            equal(await res.text(), 'name is required')
        }
        finally {
            await stop(app)
        }
    })

    it('emits error even when onerror is replaced', async () => {
        const app = new Garage
        let event

        app.on('error', e => event = e)
        app.onerror = (e, rq, rs) => rs.send(200, 'handled')
        app.get('/bad', () => Fail.raise(404, 'missing'))

        const url = await start(app)
        try {
            equal(await (await fetch(url + '/bad')).text(), 'handled')
            equal(event.code, 404)
        }
        finally {
            await stop(app)
        }
    })

    it('destroys the response when headers are sent, hook not called', async () => {
        const app = new Garage
        let event, hooked, rsRef

        app.on('error', e => event = e)
        app.onerror = (e, rq, rs) => rs.send(500, 'late', hooked = true)
        app.get('/half', (rq, rs) => {
            rsRef = rs
            rs.writeHead(200)
            rs.write('part')
            throw new Error('too late')
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/half', { signal: AbortSignal.timeout(2000) })
            await res.text().then(() => ok(false, 'body should not finish'), ok)
            equal(event.message, 'too late')
            equal(hooked, undefined)
            equal(rsRef.destroyed, true)
        }
        finally {
            await stop(app)
        }
    })

    it('falls back to the default reply when the hook does not answer', async () => {
        const app = new Garage

        app.onerror = () => {}

        app.get('/missing', () => Fail.raise(404, 'missing'))
        app.get('/boom', () => { throw new Error('secret path') })

        const url = await start(app)
        try {
            const msg = await fetch(url + '/missing')
            equal(msg.status, 404)
            equal(await msg.text(), 'missing')

            const boom = await fetch(url + '/boom')
            equal(boom.status, 500)
            equal(await boom.text(), 'internal server error')
        }
        finally {
            await stop(app)
        }
    })

    it('sets error.expose for the hook: 4xx yes, 5xx no', async () => {
        const app = new Garage
        const seen = {}
        app.onerror = (e, rq, rs) => rs.send(e.code, e.message, seen[ e.code ] = e.expose)

        app.get('/bad' , () => Fail.raise(404, 'missing'))
        app.get('/fail', () => Fail.raise(501, 'epic fail'))
        app.get('/boom', () => { throw new Error('hidden') })

        const url = await start(app)
        try {
            await (await fetch(url + '/bad')).text()
            await (await fetch(url + '/boom')).text()
            await (await fetch(url + '/fail')).text()

            deepEqual(seen, { 404: true, 500: false, 501: false })
        }
        finally {
            await stop(app)
        }
    })

    it('calls onerror from options with this, e, rq, rs and app', async () => {
        let seen, event

        const app = new Garage({
            onerror(e, rq, rs, app) {
                seen = { self: this, e, rq, rs, app }
                return rs.json(e.code, { error: e.message, expose: e.expose })
            },
        })

        app.on('error', e => { event = e })
        app.get('/bad', () => Fail.raise(404, 'missing'))

        const url = await start(app)
        try {
            const res = await fetch(url + '/bad')
            equal(res.status, 404)
            deepEqual(await res.json(), { error: 'missing', expose: true })

            equal(seen.self, app)       // bound in the constructor
            equal(seen.app, app)        // fourth argument
            equal(seen.e, event)        // same Fail the 'error' event got
            equal(seen.e.expose, true)
            ok(seen.rq instanceof Req)
            ok(seen.rs instanceof Res)
        }
        finally {
            await stop(app)
        }
    })
})

describe('bad url', () => {
    // fetch can not send a broken url, so use a raw request
    const get = (url, path) => new Promise((ok, no) => {
        const { port } = new URL(url)
        Http.request({ port, path }, rs => {
            let body = ''
            rs.on('data', x => body += x)
            rs.on('end', () => ok({ status: rs.statusCode, body }))
        }).on('error', no).end()
    })

    it('keeps a leading // in the path, the client can not pick a host', async () => {
        const app = new Garage
        let seen

        app.get('/secret', (rq, rs) => rs.send(200, 'secret'))
        app.use((rq, rs) => {
            seen = { path: rq.path, host: rq.URL.host, a: rq.query.a }
            return rs.send(404, 'nope')
        })

        const url = await start(app)
        try {
            deepEqual(await get(url, '//x/secret?a=1'), { status: 404, body: 'nope' })
            deepEqual(seen, { path: '//x/secret', host: '', a: '1' })

            // absolute form is legal (rfc 9112), its path is used
            deepEqual(await get(url, 'http://evil/secret'), { status: 200, body: 'secret' })
            deepEqual(await get(url, '/a/../secret'), { status: 200, body: 'secret' })
        }
        finally {
            await stop(app)
        }
    })

    it('answers 400 when the url can not be parsed', async () => {
        const app = new Garage
        let seen

        app.on('error', e => { seen = e })
        app.get('/x', (rq, rs) => rs.send(200, 'x'))

        const url = await start(app)
        try {
            deepEqual(await get(url, 'http://[::1'), { status: 400, body: 'invalid url' })
            equal(seen.code, 400)
            equal(seen.cause.code, 'ERR_INVALID_URL')

            deepEqual(await get(url, '/x'), { status: 200, body: 'x' })
        }
        finally {
            await stop(app)
        }
    })
})

describe('HEAD', () => {
    it('answers HEAD on GET routes, same headers, no body', async () => {
        const app = new Garage
        app.get('/x', (rq, rs) => rs.send(200, 'hello'))
        app.post('/p', (rq, rs) => rs.send(200, 'post'))

        const url = await start(app)
        try {
            const get  = await fetch(url + '/x')
            const head = await fetch(url + '/x', { method: 'HEAD' })

            equal(head.status, 200)
            equal(head.headers.get('content-length'), get.headers.get('content-length'))
            equal(head.headers.get('content-type'), get.headers.get('content-type'))
            equal(await head.text(), '')

            // only GET brings HEAD with it
            equal((await fetch(url + '/p', { method: 'HEAD' })).status, 404)
        }
        finally {
            await stop(app)
        }
    })

    it('does not read the file for HEAD', async () => {
        const dir  = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'garage-'))
        const file = Path.join(dir, 'a.txt')
        await Fs.writeFile(file, 'hello')

        // spy on FileHandle.createReadStream
        const fh    = await Fs.open(file)
        const proto = Object.getPrototypeOf(fh)
        const orig  = proto.createReadStream
        let reads   = 0
        await fh.close()
        proto.createReadStream = function () { reads++; return orig.apply(this, arguments) }

        const app = new Garage
        app.get('/f', (rq, rs) => rs.file(file))

        const url = await start(app)
        try {
            const head = await fetch(url + '/f', { method: 'HEAD' })
            equal(head.status, 200)
            equal(head.headers.get('content-length'), '5')
            ok(head.headers.get('etag'))
            equal(reads, 0)

            equal(await (await fetch(url + '/f')).text(), 'hello')
            equal(reads, 1)
        }
        finally {
            proto.createReadStream = orig
            await Fs.rm(dir, { force: true, recursive: true })
            await stop(app)
        }
    })

    it('does not drain a stream body for HEAD', async () => {
        const app = new Garage
        let reads = 0, stream

        app.get('/s', (rq, rs) => {
            stream = new Readable({ read() { reads++; this.push('x'); this.push(null) } })
            return rs.send(200, stream)
        })

        const url = await start(app)
        try {
            const head = await fetch(url + '/s', { method: 'HEAD' })
            equal(head.status, 200)
            equal(await head.text(), '')
            equal(reads, 0)
            equal(stream.destroyed, true)

            equal(await (await fetch(url + '/s')).text(), 'x')
        }
        finally {
            await stop(app)
        }
    })

    it('lets an explicit HEAD route win when it comes first', async () => {
        const app = new Garage
        app.use('HEAD', '/x', (rq, rs) => {
            rs.set('x-head', '1')
            return rs.send(204)
        })
        app.get('/x', (rq, rs) => rs.send(200, 'hello'))

        const url = await start(app)
        try {
            const head = await fetch(url + '/x', { method: 'HEAD' })
            equal(head.status, 204)
            equal(head.headers.get('x-head'), '1')
        }
        finally {
            await stop(app)
        }
    })
})

describe('garage 404', () => {
    it('answers 404 when no route handles the request', async () => {
        const app = new Garage
        app.get('/x', (rq, rs) => rs.send(200, 'x'))

        const url = await start(app)
        try {
            const res = await fetch(url + '/nothing', { signal: AbortSignal.timeout(2000) })
            equal(res.status, 404)
            equal(await res.text(), 'not found')
            equal((await fetch(url + '/x')).status, 200)
        }
        finally {
            await stop(app)
        }
    })

    it('does not touch a response that is still streaming', async () => {
        const app = new Garage
        app.get('/slow', (rq, rs) => {
            const body = new Readable({ read() {} })
            rs.send(200, body)
            setTimeout(() => body.push(null), 20, body.push('late'))
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/slow')
            equal(res.status, 200)
            equal(await res.text(), 'late')
        }
        finally {
            await stop(app)
        }
    })

    it('lets onerror shape the 404', async () => {
        const app = new Garage({ onerror: (e, rq, rs) => rs.json(e.code, { error: e.message }) })

        const url = await start(app)
        try {
            const res = await fetch(url + '/nope')
            equal(res.status, 404)
            deepEqual(await res.json(), { error: 'not found' })
        }
        finally {
            await stop(app)
        }
    })
})

describe('req reader limit', () => {
    async function post(url, body, headers) {
        const res = await fetch(url, { method: 'POST', body, headers })
        return [ res.status, await res.text() ]
    }

    it('answers 413 above the limit, by content-length or by counted bytes', async () => {
        const app = new Garage
        app.post('/small', async (rq, rs) => (await rq.reader(8), rs.send(200, rq.body)))
        app.post('/default', async (rq, rs) => (await rq.reader(), rs.send(200, 'ok')))

        const url = await start(app)
        try {
            deepEqual(await post(url + '/small', 'tiny', { 'content-type': MIME.txt }), [ 200, 'tiny' ])
            deepEqual(await post(url + '/small', 'x'.repeat(9)), [ 413, 'payload too large' ])

            // no content-length: the bytes are counted while reading
            const chunked = new ReadableStream({
                start(c) {
                    c.enqueue(new Uint8Array(16))
                    c.close()
                },
            })

            const res = await fetch(url + '/small', { method: 'POST', body: chunked, duplex: 'half' })
            equal(res.status, 413)

            equal((await post(url + '/default', Buffer.alloc((1 << 20) + 1)))[ 0 ], 413)
        }
        finally {
            await stop(app)
        }
    })

    it('takes the default from Req.limit', async t => {
        t.after(() => { Req.limit = 1 << 20 })
        Req.limit = 4

        const app = new Garage
        app.post('/x', async (rq, rs) => (await rq.reader(), rs.send(200, 'ok')))

        const url = await start(app)
        try {
            deepEqual(await post(url + '/x', 'abcd'), [ 200, 'ok' ])
            deepEqual(await post(url + '/x', 'abcde'), [ 413, 'payload too large' ])
        }
        finally {
            await stop(app)
        }
    })
})

describe('res streams', () => {
    it('destroys the response when the source stream fails', async () => {
        const app = new Garage
        let rsRef
        app.get('/broken', (rq, rs) => {
            rsRef = rs
            const body = new Readable({ read() {} })
            body.push('part')
            setTimeout(() => body.destroy(new Error('disk gone')), 20)
            return rs.send(200, body)
        })

        const url = await start(app)
        try {
            const res = await fetch(url + '/broken', { signal: AbortSignal.timeout(2000) })
            await res.text().then(() => ok(false, 'body should not finish'), e => ok(e))
            await sleep(10)                     // the server side catch runs a tick later
            equal(rsRef.error.message, 'disk gone')
        }
        finally {
            await stop(app)
        }
    })

    it('destroys the source when the client goes away', async () => {
        const app = new Garage
        let src
        app.get('/endless', (rq, rs) => {
            src = new Readable({ read() { this.push('x'.repeat(1024)) } })
            return rs.send(200, src)
        })

        const url = await start(app)
        try {
            const ac  = new AbortController
            const res = await fetch(url + '/endless', { signal: ac.signal })
            await res.body.getReader().read()
            ac.abort()

            await new Promise(ok => src.destroyed ? ok() : src.on('close', ok))
            equal(src.destroyed, true)
        }
        finally {
            await stop(app)
        }
    })
})
