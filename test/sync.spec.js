import { describe, it } from 'node:test'
import * as assrt       from 'node:assert/strict'

import Sync from '../src/sync.js'

describe('sync', () => {
    it('builds urls, headers, query params, and request bodies', () => {

        const rq = Sync.get('/items?tag=old', { q: 'tea', tag: [ 'a', 'b' ]})
            .query('page', 2)
            .query(new URLSearchParams('sort=asc'))

        const post = Sync.post('http://example.test/api', { ok: true })

        assrt.equal(rq.method, 'GET')
        assrt.equal(rq.url.href, 'http://localhost/items?tag=old&q=tea&tag=a&tag=b&page=2&sort=asc')
        assrt.deepEqual(rq.params, {
            __proto__: null,
            page     : '2',
            q        : 'tea',
            sort     : 'asc',
            tag      : 'b',
        })

        assrt.equal(post.method, 'POST')
        assrt.equal(post.body, '{"ok":true}')
        assrt.equal(post.type(), 'application/json')
        assrt.equal(post.size(11), post)
        assrt.equal(post.size(), 11)

        post.append('x-many', 'a')
        post.append('x-many', 'b')

        assrt.equal(post.set({ 'x-one': '1' }), post)
        assrt.equal(post.set(new Headers({ 'x-two': '2' })), post)
        assrt.equal(post.has('x-one'), true)
        assrt.equal(post.get('x-one'), '1')
        assrt.equal(post.get('x-two'), '2')
        assrt.equal(post.get('x-many'), 'a, b')
    })

    it('passes fetch options and parses json and text responses', async t => {
        const calls = []
        const responses = [
            new Response(JSON.stringify({ ok: true }), {
                headers: { 'content-type': 'application/json' },
                status : 201,
            }),
            new Response('plain', {
                headers: { 'content-type': 'text/plain' },
                status : 200,
            }),
        ]

        t.mock.method(globalThis, 'fetch', async (url, opt) => {
            calls.push({ opt, url })
            return responses.shift()
        })

        const json = await Sync.post('/items', { ok: true })
            .set('x-one', '1')
            .end()
        const text = await Sync.get('/plain').abort('old signal').end()

        assrt.equal(String(calls[ 0 ].url), 'http://localhost/items')
        assrt.equal(calls[ 0 ].opt.method, 'POST')
        assrt.equal(calls[ 0 ].opt.body, '{"ok":true}')
        assrt.equal(calls[ 0 ].opt.headers.get('x-one'), '1')
        assrt.ok(calls[ 0 ].opt.signal instanceof AbortSignal)

        assrt.equal(calls[ 1 ].opt.signal.aborted, false)
        assrt.equal(json.status, 201)
        assrt.deepEqual(json.body, { ok: true })
        assrt.equal(text.status, 200)
        assrt.equal(text.body, 'plain')
    })

    it('rejects failed and malformed responses as payloads', async () => {
        const nope = new Sync('get', '/nope')
        const bad = new Sync('get', '/bad')

        await assrt.rejects(
            () => nope.parse(new Response('missing', {
                headers: { 'content-type': 'text/plain' },
                status : 404,
            })),
            pay => {
                assrt.equal(pay, nope.payload)
                assrt.equal(pay.status, 404)
                assrt.equal(pay.body, 'missing')
                return true
            },
        )

        await assrt.rejects(
            () => bad.parse(new Response('{', {
                headers: { 'content-type': 'application/json' },
                status : 200,
            })),
            pay => {
                assrt.equal(pay, bad.payload)
                assrt.equal(pay.status, 200)
                assrt.equal(pay.code, 502)
                assrt.equal(pay.error.code, 502)
                return true
            },
        )
    })

    it('covers the remaining request builder branches', () => {
        const µ = void 0

        const empty = new Sync('', µ, µ)
        const head = new Sync('head', '/head', { q: 'x' })
        const put = Sync.put('/body', 'plain')
        const del = Sync.del('/gone')

        assrt.equal(empty.method, 'GET')
        assrt.equal(empty.url.href, 'http://localhost/')
        assrt.equal(empty.send(), empty)
        assrt.equal(empty.query(), empty)
        assrt.equal(empty.type('wat'), empty)
        assrt.equal(empty.type(), 'wat')

        assrt.equal(head.method, 'HEAD')
        assrt.equal(head.url.href, 'http://localhost/head?q=x')
        assrt.equal(head.body, µ)

        assrt.equal(put.method, 'PUT')
        assrt.equal(put.body, 'plain')
        assrt.equal(put.type(), '')

        assrt.equal(del.method, 'DELETE')
        assrt.equal(del.body, µ)
    })

    it('uses callbacks, thenables, and default fetch rejection handling', async t => {
        t.mock.method(console, 'error', () => {})   // must stay silent
        t.mock.method(globalThis, 'fetch', async url => {
            if (String(url).endsWith('/fail')) {
                const e = new Error('fail')
                e.code = 503
                throw e
            }
            return new Response('ok', {
                headers: { 'content-type': 'text/plain' },
            })
        })

        const ended = await Sync.get('/ok').end(pay => pay.body.toUpperCase())
        const thened = await Sync.get('/ok').then(pay => pay.status)

        await assrt.rejects(
            () => Sync.get('/fail').end(),
            e => {
                assrt.equal(e.code, 503)
                assrt.equal(e.message, 'fail')
                assrt.equal(console.error.mock.callCount(), 0)
                return true
            },
        )

        assrt.equal(ended, 'OK')
        assrt.equal(thened, 200)
    })
})

describe('sync fixes', () => {
    const ok = () => new Response('ok', { headers: { 'content-type': 'text/plain' }})

    it('await reuses one request, end() sends a new one', async t => {
        t.mock.method(globalThis, 'fetch', async () => ok())
        const s = Sync.get('/once')

        await s
        await s
        assrt.equal(fetch.mock.callCount(), 1)

        await s.end()
        assrt.equal(fetch.mock.callCount(), 2)
    })

    it('rejects the same way with and without callbacks', async t => {
        t.mock.method(globalThis, 'fetch', async () => new Response('no', { status: 404 }))

        const plain = await Sync.get('/x').end().catch(e => e)
        const withOk = await Sync.get('/x').end(x => x).catch(e => e)

        assrt.equal(plain.status, 404)
        assrt.equal(withOk.status, 404)
        assrt.equal(withOk.body, 'no')
    })

    it('passes binary, form and stream bodies to fetch as is', async t => {
        const bodies = []
        t.mock.method(globalThis, 'fetch', async (u, opt) => (bodies.push(opt), ok()))

        const form = new FormData
        const buf = Buffer.from('raw')
        const blob = new Blob([ 'b' ])
        const qs = new URLSearchParams('a=1')
        const stream = new ReadableStream({ start(c) { c.close() } })

        for (const x of [ form, buf, blob, qs, stream ])
            await Sync.post('/up', x).end()

        assrt.deepEqual(bodies.map(o => o.body), [ form, buf, blob, qs, stream ])
        assrt.equal(bodies.at(-1).duplex, 'half')
        assrt.equal(bodies[ 0 ].duplex, undefined)
    })

    it('reads a query string on GET', () => {
        assrt.equal(Sync.get('/q', 'a=1&b=2').url.search, '?a=1&b=2')
    })

    it('maps timeout and abort to http codes', async t => {
        t.mock.method(globalThis, 'fetch', (u, { signal }) => new Promise((_, no) =>
            signal.addEventListener('abort', () => no(signal.reason))))

        await assrt.rejects(Sync.get('/slow').timeout(10).end(), { code: 504 })

        const s = Sync.get('/slow')
        const pr = s.end()
        s.abort()
        await assrt.rejects(pr, { code: 499 })
    })

    it('maps a network failure to 502', async t => {
        t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('fetch failed') })
        await assrt.rejects(Sync.get('/down').end(), { code: 502, message: 'fetch failed' })
    })

    it('treats an empty json body as no body', async t => {
        t.mock.method(globalThis, 'fetch', async () =>
            new Response(null, { status: 204, headers: { 'content-type': 'application/json' }}))

        const pay = await Sync.del('/x').end()
        assrt.equal(pay.status, 204)
        assrt.equal(pay.body, '')
    })

    it('takes default headers from the subclass', () => {
        class Api extends Sync {
            static head = new Headers({ 'x-api': '1' })
        }
        assrt.equal(Api.get('/').get('x-api'), '1')
        assrt.equal(Sync.get('/').get('x-api'), '')
    })
})
