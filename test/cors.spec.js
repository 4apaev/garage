import { describe, it } from 'node:test'
import { equal, throws } from 'node:assert/strict'

import { Garage } from '../src/index.js'
import { Fail } from '../src/util.js'
import cors from '../src/mw/cors.js'
import { start, stop } from './server.js'

const A = 'https://a.com'
const B = 'https://b.com'

// app with cors first and two routes
async function setup(opt) {
    const app = new Garage
    app.use(cors(opt))
    app.get('/x', (rq, rs) => rs.send(200, 'x'))
    app.get('/bad', () => Fail.raise(400, 'name is required'))
    app.get('/vary', (rq, rs) => rs.vary('Accept-Encoding').send(200, 'v'))
    return { app, url: await start(app) }
}

function preflight(url, origin, h = {}) {
    return fetch(url, {
        method : 'OPTIONS',
        headers: { origin, 'access-control-request-method': 'PUT', ...h },
    })
}

describe('rs.vary', () => {
    it('adds to the list, no duplicates, any case, * wins', async () => {
        const app = new Garage

        app.get('/v', (rq, rs) => rs
            .vary('Origin')
            .vary('origin', 'Accept-Encoding')
            .send(200, rs.get('vary')))

        app.get('/star', (rq, rs) => rs.vary('Origin').vary('*').vary('Accept').send(200, rs.get('vary')))

        const url = await start(app)
        try {
            equal(await (await fetch(url + '/v')).text(), 'Origin, Accept-Encoding')
            equal(await (await fetch(url + '/star')).text(), '*')
        }
        finally {
            await stop(app)
        }
    })
})

describe('cors', () => {
    it('needs an origin', () => {
        throws(() => cors(), { code: 500, message: /origin is required/ })
        throws(() => cors({ origin: 42 }), { code: 500 })
    })

    it('sets allow-origin for an allowed origin, nothing for others', async () => {
        const { app, url } = await setup({ origin: A, expose: [ 'x-total', 'x-page' ]})
        try {
            const ok = await fetch(url + '/x', { headers: { origin: A }})

            equal(ok.headers.get('access-control-allow-origin'), A)
            equal(ok.headers.get('access-control-expose-headers'), 'x-total,x-page')
            equal(ok.headers.get('vary'), 'Origin')

            const no = await fetch(url + '/x', { headers: { origin: B }})

            equal(no.status, 200)
            equal(no.headers.get('access-control-allow-origin'), null)
            equal(no.headers.get('access-control-expose-headers'), null)
            equal(no.headers.get('vary'), 'Origin')

            // not a cors request: no cors headers, but still vary
            const none = await fetch(url + '/x')

            equal(none.headers.get('access-control-allow-origin'), null)
            equal(none.headers.get('vary'), 'Origin')
        }
        finally {
            await stop(app)
        }
    })

    it('accepts an array, a RegExp and a function', async () => {
        const opts = [
            { origin: [ A, 'https://c.com' ]},
            { origin: /^https:\/\/a\.com$/g }, // g: lastIndex must not stick
            { origin: (o, rq) => o === A && rq.method === 'GET' },
        ]

        for (const opt of opts) {
            const { app, url } = await setup(opt)
            try {
                // A twice in a row: a sticky lastIndex fails the second one
                for (const [ from, want ] of [[ A, A ], [ A, A ], [ B, null ], [ A, A ]])
                    equal((await fetch(url + '/x', { headers: { origin: from }})).headers.get('access-control-allow-origin'), want)
            }
            finally {
                await stop(app)
            }
        }
    })

    it('* sends *, no vary', async () => {
        const { app, url } = await setup({ origin: '*' })
        try {
            const res = await fetch(url + '/x', { headers: { origin: B }})
            equal(res.headers.get('access-control-allow-origin'), '*')
            equal(res.headers.get('vary'), null)
        }
        finally {
            await stop(app)
        }
    })

    it('credentials echo the origin, never *', async () => {
        const { app, url } = await setup({ origin: '*', credentials: true })
        try {
            const res = await fetch(url + '/x', { headers: { origin: B }})
            equal(res.headers.get('access-control-allow-origin'), B)
            equal(res.headers.get('access-control-allow-credentials'), 'true')
            equal(res.headers.get('vary'), 'Origin')
        }
        finally {
            await stop(app)
        }
    })

    it('answers a preflight with 204, the routes never see it', async () => {
        const { app, url } = await setup({ origin: A, methods: [ 'GET', 'PUT' ], maxAge: 600 })
        try {
            const res = await preflight(url + '/x', A, { 'access-control-request-headers': 'content-type,x-token' })
            equal(res.status, 204)
            equal(res.headers.get('access-control-allow-origin'), A)
            equal(res.headers.get('access-control-allow-methods'), 'GET,PUT')
            equal(res.headers.get('access-control-allow-headers'), 'content-type,x-token')
            equal(res.headers.get('access-control-max-age'), '600')
            equal(res.headers.get('vary'), 'Origin, Access-Control-Request-Headers')

            // a route that does not exist: still 204, not 404
            equal((await preflight(url + '/nothing', A)).status, 204)
        }
        finally {
            await stop(app)
        }
    })

    it('a fixed headers list does not echo, no vary on it', async () => {
        const { app, url } = await setup({ origin: A, headers: 'content-type' })
        try {
            const res = await preflight(url + '/x', A, { 'access-control-request-headers': 'x-evil' })
            equal(res.headers.get('access-control-allow-headers'), 'content-type')
            equal(res.headers.get('vary'), 'Origin')
            equal(res.headers.get('access-control-max-age'), null)
        }
        finally {
            await stop(app)
        }
    })

    it('a preflight from a bad origin gets 204 with no allow headers', async () => {
        const { app, url } = await setup({ origin: A })
        try {
            const res = await preflight(url + '/x', B)
            equal(res.status, 204)
            equal(res.headers.get('access-control-allow-origin'), null)
            equal(res.headers.get('access-control-allow-methods'), null)
        }
        finally {
            await stop(app)
        }
    })

    it('a plain OPTIONS is not a preflight, it goes to the routes', async () => {
        const { app, url } = await setup({ origin: A })
        try {
            equal((await fetch(url + '/x', { method: 'OPTIONS', headers: { origin: A }})).status, 404)
            equal((await fetch(url + '/x', { method: 'OPTIONS' })).status, 404)
        }
        finally {
            await stop(app)
        }
    })

    it('errors and 404 keep the cors headers', async () => {
        const { app, url } = await setup({ origin: A })
        try {
            const bad = await fetch(url + '/bad', { headers: { origin: A }})
            equal(bad.status, 400)
            equal(await bad.text(), 'name is required')
            equal(bad.headers.get('access-control-allow-origin'), A)

            const missing = await fetch(url + '/nothing', { headers: { origin: A }})
            equal(missing.status, 404)
            equal(missing.headers.get('access-control-allow-origin'), A)
        }
        finally {
            await stop(app)
        }
    })

    it('keeps vary from a route', async () => {
        const { app, url } = await setup({ origin: A })
        try {
            equal((await fetch(url + '/vary', { headers: { origin: A }})).headers.get('vary'), 'Origin, Accept-Encoding')
        }
        finally {
            await stop(app)
        }
    })
})
