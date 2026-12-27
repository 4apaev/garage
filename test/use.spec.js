import { describe, it } from 'node:test'
import { deepEqual, equal, rejects, throws } from 'node:assert/strict'

import use from '../src/use.js'
import compose from '../src/compose.js'

describe('use', () => {
    it('matches methods and paths, then decodes params', async () => {
        const rs = {}
        const mw = use('get', '/items/:id', (rq, res) => {
            res.id = rq.params.id
        })

        await mw(request('/items/a%20b'), rs, fail)

        equal(rs.id, 'a b')
    })

    it('passes to next when a method or path validator misses', async () => {
        const calls = []
        const mw = use('POST', '/items/:id', () => {
            calls.push('hit')
        })

        await mw(request('/items/1', 'GET'), {}, () => {
            calls.push('method miss')
        })
        await mw(request('/other', 'POST'), {}, () => {
            calls.push('path miss')
        })

        deepEqual(calls, [ 'method miss', 'path miss' ])
    })

    it('matches any provided method and any provided path', async () => {
        const calls = []
        const mw = use('GET', 'POST', '/a', '/b', rq => {
            calls.push(`${ rq.method } ${ rq.path }`)
        })

        await mw(request('/a'), {}, fail)
        await mw(request('/b', 'POST'), {}, fail)

        deepEqual(calls, [ 'GET /a', 'POST /b' ])
    })

    it('composes multiple handlers for a route', async () => {
        const calls = []
        const mw = use('/x',
            async (rq, rs, next) => {
                calls.push('a in')
                await next()
                calls.push('a out')
            },
            (rq, rs) => {
                calls.push('b')
                rs.done = true
            },
        )
        const rs = {}

        await mw(request('/x'), rs, fail)

        deepEqual(calls, [ 'a in', 'b', 'a out' ])
        equal(rs.done, true)
    })

    it('rejects invalid middleware definitions', () => {
        throws(() => use('/x'), /missing handler/)
        throws(() => use('/x', 1, () => {}), /invalid argument type/)
    })

    it('throws on a bad pattern at registration, not per request', () => {
        throws(() => use('/{', () => {}), TypeError)
    })

    it('first match wins when it does not call next', async () => {
        const calls = []
        const chain = compose(
            use('/x', () => calls.push('first')),
            use('/x', () => calls.push('second')),
        )

        await chain(request('/x'), {}, fail)

        deepEqual(calls, [ 'first' ])
    })

    it('falls through in registration order when next is called', async () => {
        const calls = []
        const chain = compose(
            use('/x', (rq, rs, next) => (calls.push('first'), next())),
            use('/x', () => calls.push('second')),
        )

        await chain(request('/x'), {}, fail)

        deepEqual(calls, [ 'first', 'second' ])
    })
})

describe('use negative patterns', () => {
    it('runs the handler only when no negative pattern matches', async () => {
        const calls = []
        const mw = use('!/account', () => { calls.push('hit') })

        await mw(request('/home'), {}, fail)
        await mw(request('/account'), {}, () => calls.push('next'))

        deepEqual(calls, [ 'hit', 'next' ])
    })

    it('excludes wildcard paths', async () => {
        const calls = []
        const mw = use('!/static/*', () => { calls.push('hit') })

        await mw(request('/static/a.css'), {}, () => calls.push('next'))
        await mw(request('/static'), {}, fail)

        deepEqual(calls, [ 'next', 'hit' ])
    })

    it('combines negative patterns with positive patterns and params', async () => {
        const rs = {}
        const mw = use('/api/:id', '!/api/secret', (rq, res) => {
            res.id = rq.params.id
        })

        await mw(request('/api/42'), rs, fail)
        equal(rs.id, '42')

        await mw(request('/api/secret'), rs, () => rs.id = 'next')
        equal(rs.id, 'next')
    })

    it('checks negatives before decoding params', async () => {
        // /p/%E0%A4%A would raise 400 on the positive pattern alone
        const mw = use('/p/:id', '!/p/*', () => {})

        await mw(request('/p/%E0%A4%A'), {}, () => {})
    })
})

function request(path, method = 'GET') {
    return {
        method,
        params: Object.create(null),
        path,
        url   : path,
    }
}

function fail() {
    throw new Error('next should not be called')
}

describe('use params', () => {
    it('skips optional params that did not match', async () => {
        const rq = request('/a')
        await use('/a{/:id}?', () => {})(rq, {}, fail)

        equal('id' in rq.params, false)
    })

    it('raises 400 on a malformed escape', async () => {
        const mw = use('/p/:id', () => {})
        await rejects(async () => mw(request('/p/%E0%A4%A'), {}, fail), { code: 400 })
    })
})
