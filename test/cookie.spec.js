import { describe, it } from 'node:test'
import { equal, deepEqual, throws } from 'node:assert/strict'

import { Garage } from '../src/index.js'
import { parse, serialize } from '../src/cookie.js'
import { start, stop } from './server.js'

describe('cookie parse', () => {
    it('reads name=value pairs, trims, strips quotes', () => {
        deepEqual({ ...parse('a=1; b = two ;c="three"') }, { a: '1', b: 'two', c: 'three' })
        deepEqual({ ...parse('') }, {})
        deepEqual({ ...parse() }, {})
    })

    it('first one wins, empty and broken parts are skipped', () => {
        deepEqual({ ...parse('a=1; a=2; noeq; =x; ; b=') }, { a: '1', b: '' })
    })

    it('decodes, keeps a bad encoding raw, never throws', () => {
        deepEqual({ ...parse('a=h%C3%A9llo; b=%E0%A4%A; c=50%') }, { a: 'héllo', b: '%E0%A4%A', c: '50%' })
    })

    it('a cookie named __proto__ is just a key', () => {
        const jar = parse('__proto__=x; constructor=y')
        equal(Object.getPrototypeOf(jar), null)
        equal(jar.__proto__, 'x')
        equal(jar.constructor, 'y')
        equal({}.x, undefined)
    })
})

describe('cookie serialize', () => {
    it('safe defaults', () => {
        equal(serialize('sid', 'abc'), 'sid=abc; Path=/; HttpOnly; SameSite=Lax')
    })

    it('all options', () => {
        const expires = new Date('2027-01-01T00:00:00Z')
        equal(
            serialize('a', 'x y', { maxAge: 60.9, expires, domain: 'a.com', path: '/app', secure: true, sameSite: 'none', partitioned: true }),
            'a=x%20y; Max-Age=60; Expires=Fri, 01 Jan 2027 00:00:00 GMT; Domain=a.com; Path=/app; Secure; HttpOnly; SameSite=None; Partitioned')
        equal(serialize('a', 1, { httpOnly: false, sameSite: false, path: '' }), 'a=1')
    })

    it('null deletes: Max-Age=0, keeps path and domain', () => {
        equal(serialize('a', null, { path: '/app', domain: 'a.com', maxAge: 99 }), 'a=; Max-Age=0; Domain=a.com; Path=/app; HttpOnly; SameSite=Lax')
    })

    it('throws 500 on our own mistakes', () => {
        const bad = [
            [ 'a b', 'x' ],
            [ 'a;b', 'x' ],
            [ 'a=b', 'x' ],
            [ '', 'x' ],
            [ 'a', 'x'.repeat(4096) ],
            [ 'a', 'x', { path: '/; Domain=evil.com' }],
            [ 'a', 'x', { domain: 'a.com\r\nx: y' }],
            [ 'a', 'x', { maxAge: Infinity }],
            [ 'a', 'x', { sameSite: 'loose' }],
            [ 'a', 'x', { sameSite: 'None' }],
            [ 'a', 'x', { partitioned: true }],
            [ '__Secure-a', 'x' ],
            [ '__Host-a', 'x' ],
            [ '__Host-a', 'x', { secure: true, path: '/app' }],
            [ '__Host-a', 'x', { secure: true, domain: 'a.com' }],
        ]
        for (const args of bad)
            throws(() => serialize(...args), { code: 500 }, JSON.stringify(args))

        equal(serialize('__Host-a', 'x', { secure: true }), '__Host-a=x; Path=/; Secure; HttpOnly; SameSite=Lax')
    })
})

describe('rq.cookies and rs.cookie', () => {
    it('reads cookies, sets two cookies as two lines, deletes', async () => {
        const app = new Garage
        app.get('/x', (rq, rs) => rs
            .cookie('a', '1')
            .cookie('b', 'two', { maxAge: 60 })
            .cookie('old', null)
            .send(200, rq.cookies))

        const url = await start(app)
        try {
            const res = await fetch(url + '/x', { headers: { cookie: 'sid=abc; theme=dark' }})
            deepEqual(await res.json(), { sid: 'abc', theme: 'dark' })
            deepEqual(res.headers.getSetCookie(), [
                'a=1; Path=/; HttpOnly; SameSite=Lax',
                'b=two; Max-Age=60; Path=/; HttpOnly; SameSite=Lax',
                'old=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax',
            ])
        }
        finally {
            await stop(app)
        }
    })

    it('secure follows the socket, an option wins', async () => {
        const app = new Garage
        app.get('/plain', (rq, rs) => rs.cookie('a', '1').send(204))
        app.get('/tls', (rq, rs) => {
            rq.socket.encrypted = true // as on an https server
            rs.cookie('a', '1').cookie('b', '2', { secure: false })
            delete rq.socket.encrypted
            return rs.send(204)
        })
        app.get('/proxy', (rq, rs) => rs.cookie('a', '1', { secure: true }).send(204))

        const url = await start(app)
        try {
            deepEqual((await fetch(url + '/plain')).headers.getSetCookie(), [ 'a=1; Path=/; HttpOnly; SameSite=Lax' ])
            deepEqual((await fetch(url + '/tls')).headers.getSetCookie(), [
                'a=1; Path=/; Secure; HttpOnly; SameSite=Lax',
                'b=2; Path=/; HttpOnly; SameSite=Lax',
            ])
            deepEqual((await fetch(url + '/proxy')).headers.getSetCookie(), [ 'a=1; Path=/; Secure; HttpOnly; SameSite=Lax' ])
        }
        finally {
            await stop(app)
        }
    })

    it('a broken cookie header from the client is no error', async () => {
        const app = new Garage
        app.get('/x', (rq, rs) => rs.send(200, rq.cookies))

        const url = await start(app)
        try {
            const res = await fetch(url + '/x', { headers: { cookie: 'a=%ZZ; ;;=; b' }})
            equal(res.status, 200)
            deepEqual(await res.json(), { a: '%ZZ' })
        }
        finally {
            await stop(app)
        }
    })
})
