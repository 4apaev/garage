import Http from 'node:http'

import { setTimeout               as sleep } from 'node:timers/promises'
import { stripVTControlCharacters as strip } from 'node:util'

import { describe,     it } from 'node:test'
import { equal, ok, match } from 'node:assert/strict'

import { Garage      } from '../src/index.js'
import { Fail        } from '../src/util.js'
import { start, stop } from './server.js'

import logger, { dev, logfmt } from '../src/mw/log.js'

const RX_UUID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/

// app with the logger first, records land in recs
function setup(opt = {}) {
    const recs = []
    const app  = new Garage
    app.use(logger({
        format: JSON.stringify,
        sink  : (line, rec) => recs.push({ line, rec }),
        ...opt,
    }))
    return { app, recs }
}

// the sink runs on close, which can come a tick after the client has the response
async function settle(recs, n = 1) {
    for (let i = 0; i < 50 && recs.length < n; i++)
        await sleep(5)
    return recs
}

describe('logger', () => {
    it('writes one record per request', async () => {
        const { app, recs } = setup()
        app.get('/x', (rq, rs) => rs.send(200, 'hello'))

        const url = await start(app)
        try {
            equal(await (await fetch(url + '/x?a=1')).text(), 'hello')
            await settle(recs)

            equal(recs.length, 1)
            const { line, rec } = recs[ 0 ]

            equal(line, JSON.stringify(rec))
            equal(rec.level    , 'info')
            equal(rec.method   , 'GET')
            equal(rec.path     , '/x')
            equal(rec.status   , 200)
            equal(rec.size     , 5)
            equal(rec.aborted  , false)
            equal(rec.error    , undefined)
            equal(typeof rec.ms, 'number')
            ok(!Number.isNaN(Date.parse(rec.time)))
        }
        finally {
            await stop(app)
        }
    })

    it('makes a request id, sets it on rq and on the response', async () => {
        const { app, recs } = setup()
        let seen
        app.get('/x', (rq, rs) => rs.send(200, seen = rq.id))

        const url = await start(app)
        try {
            const res = await fetch(url + '/x')
            match(seen, RX_UUID)
            equal(res.headers.get('x-request-id'), seen)
            equal((await settle(recs))[ 0 ].rec.id, seen)
        }
        finally {
            await stop(app)
        }
    })

    it('keeps a clean incoming id, replaces a dirty one', async () => {
        const { app, recs } = setup()
        app.get('/x', (rq, rs) => rs.send(200, rq.id))

        const url = await start(app)
        try {
            const keep = await fetch(url + '/x', { headers: { 'x-request-id': 'abc-123.x_y' }})
            equal(await keep.text(), 'abc-123.x_y')

            for (const bad of [ 'a b', 'x'.repeat(65), '<script>' ]) {
                const res = await fetch(url + '/x', { headers: { 'x-request-id': bad }})
                match(await res.text(), RX_UUID)
            }
            equal((await settle(recs, 4)).length, 4)
        }
        finally {
            await stop(app)
        }
    })

    it('uses another header, or none with id: false', async () => {
        const a = setup({ id: 'x-trace' })
        a.app.get('/x', (rq, rs) => rs.send(200, rq.id))

        const b = setup({ id: false })
        b.app.get('/x', (rq, rs) => rs.send(200, String(rq.id)))

        const ua = await start(a.app)
        const ub = await start(b.app)
        try {
            const ra = await fetch(ua + '/x', { headers: { 'x-trace': 't1' }})
            equal(await ra.text(), 't1')
            equal(ra.headers.get('x-trace'), 't1')

            const rb = await fetch(ub + '/x')
            equal(await rb.text(), 'undefined')
            equal(rb.headers.get('x-request-id'), null)
            equal((await settle(b.recs))[ 0 ].rec.id, undefined)
        }
        finally {
            await stop(a.app)
            await stop(b.app)
        }
    })

    it('logs the real 5xx reason, the client gets the status text', async () => {
        const { app, recs } = setup()
        app.get('/boom', () => { throw new Error('db at 10.0.0.7 is down') })

        const url = await start(app)
        try {
            const res = await fetch(url + '/boom')
            equal(await res.text(), 'internal server error')

            const { rec } = (await settle(recs))[ 0 ]
            equal(rec.level, 'error')
            equal(rec.status, 500)
            equal(rec.error.code, 500)
            equal(rec.error.message, 'db at 10.0.0.7 is down')
            match(rec.error.stack, /db at 10\.0\.0\.7 is down/)
        }
        finally {
            await stop(app)
        }
    })

    it('logs 4xx as warn, with no stack', async () => {
        const { app, recs } = setup()
        app.get('/bad', () => Fail.raise(400, 'name is required'))

        const url = await start(app)
        try {
            await fetch(url + '/bad')
            await fetch(url + '/nothing-here')

            const [ bad, missing ] = (await settle(recs, 2)).map(x => x.rec)
            equal(bad.level, 'warn')
            equal(bad.error.message, 'name is required')
            equal(bad.error.stack, undefined)

            equal(missing.status, 404)
            equal(missing.error.code, 404)
        }
        finally {
            await stop(app)
        }
    })

    it('keeps the error when onerror is replaced', async () => {
        const { app, recs } = setup()
        app.onerror = (e, rq, rs) => rs.json(500, { oops: true })
        app.get('/boom', () => { throw new Error('hidden') })

        const url = await start(app)
        try {
            await fetch(url + '/boom')
            equal((await settle(recs))[ 0 ].rec.error.message, 'hidden')
        }
        finally {
            await stop(app)
        }
    })

    it('marks a request the client left early', async () => {
        const { app, recs } = setup()
        app.get('/slow', async (rq, rs) => {
            await sleep(150)
            return rs.send(200, 'late')
        })

        const url = await start(app)
        try {
            const ac = new AbortController
            const req = fetch(url + '/slow', { signal: ac.signal }).catch(e => e)
            await sleep(30)
            ac.abort()
            const aborted = Date.now()
            await req

            await sleep(200)
            equal(recs.length, 1)
            equal(recs[ 0 ].rec.aborted, true)
            equal(recs[ 0 ].rec.level, 'warn')
            ok(Date.parse(recs[ 0 ].rec.time) < aborted, 'time is the start, not the close')
        }
        finally {
            await stop(app)
        }
    })

    it('logs the raw url when the url is broken, no crash', async () => {
        const { app, recs } = setup()
        app.get('/x', (rq, rs) => rs.send(200, 'x'))

        const url = await start(app)
        try {
            const status = await new Promise((ok, no) => Http
                .request({ port: new URL(url).port, path: 'http://[::1' }, rs => ok(rs.resume().statusCode))
                .on('error', no)
                .end())

            equal(status, 400)
            const { rec } = (await settle(recs))[ 0 ]
            equal(rec.path, 'http://[::1')
            equal(rec.status, 400)
        }
        finally {
            await stop(app)
        }
    })

    it('a sink that throws does not crash the server', async () => {
        const app = new Garage
        app.use(logger({ sink() { throw new Error('disk full') } }))
        app.get('/x', (rq, rs) => rs.send(200, 'x'))

        const warned = new Promise(ok => process.once('warning', ok))
        const url = await start(app)
        try {
            equal(await (await fetch(url + '/x')).text(), 'x')
            equal((await warned).message, 'disk full')
            equal(await (await fetch(url + '/x')).text(), 'x')
        }
        finally {
            await stop(app)
        }
    })
})

describe('logger formats', () => {
    const rec = {
        time   : '2026-12-13T00:00:00.000Z',
        level  : 'error',
        method : 'GET',
        path   : '/x',
        status : 500,
        size   : 0,
        ms     : 3.2,
        aborted: false,
        error  : { code: 500, message: 'boom' },
    }

    it('dev: status, method, path, ms, then aborted and the error', () => {
        equal(strip(dev(rec)), '500 GET /x 3.2ms boom')
        equal(strip(dev({ ...rec, level: 'warn', status: 200, error: void 0, aborted: true })), '200 GET /x 3.2ms aborted')
    })

    it('logfmt: key=value, nested keys with a dot, no empty fields', () => {
        equal(logfmt({ ...rec, id: void 0 }),
            'time=2026-12-13T00:00:00.000Z level=error method=GET path=/x status=500'
            + ' size=0 ms=3.2 aborted=false error.code=500 error.message=boom')
    })

    it('logfmt: quotes only what needs it, one record is one line', () => {
        const line = logfmt({ a: 'not found', b: '', c: 'x=1', d: 'say "hi"', e: 'one\ntwo\tthree', f: '\x1b[31m', g: '/ü' })
        equal(line, String.raw`a="not found" b="" c="x=1" d="say \"hi\"" e="one\ntwo\tthree" f="\u001b[31m" g="/ü"`)
        equal(line.includes('\n'), false)
    })

    it('logfmt is the default when stdout is not a tty', async () => {
        const lines = []
        const app = new Garage
        app.use(logger({ sink: line => lines.push(line) }))
        app.get('/x', (rq, rs) => rs.send(200, 'x'))

        const url = await start(app)
        try {
            await fetch(url + '/x')
            await settle(lines)
            match(lines[ 0 ], /^time=\S+ id=\S+ method=GET level=info status=200 path=\/x size=1 ms=[\d.]+ aborted=false$/)
        }
        finally {
            await stop(app)
        }
    })
})
