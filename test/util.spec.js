import { describe, it } from 'node:test'
import * as assrt       from 'node:assert/strict'

import {
    STATUS,
    STATUS_ERR,
} from '../src/constants.js'
import {
    A,
    Is,
    O,
    Rx,
    Fail,
    concat,
    echo,
    each,
    random,
    raw,
} from '../src/util.js'

describe('util', () => {

    describe('echo', () => {
        it('returns inputs and exposes tiny constant helpers', () => {
            const x = { ok: true }

            assrt.equal(echo(x), x)
            assrt.equal(echo.nil(), undefined)
            assrt.equal(echo.ok(), true)
            assrt.equal(echo.no(), false)
        })
    })

    describe('concat', () => {
        it('flattens one array level like Array#concat', () => {
            assrt.deepEqual(concat(1, [ 2, 3 ], [[ 4 ]]), [ 1, 2, 3, [ 4 ]])
        })
    })

    describe('each', () => {
        it('each: iterates objects and maps with context and indexes', () => {
            const ctx = { rows: []}
            function push(k, v, i) {
                this.rows.push([ k, v, i ])
            }
            assrt.equal(each({ a: 1, b: 2 }, push, ctx), ctx)
            assrt.equal(each(new Map([[ 'c', 3 ]]), push, ctx), ctx)
            assrt.equal(each(new URLSearchParams(`e=2.71&p=3.14`), push, ctx), ctx)
            assrt.deepEqual(ctx.rows, [
                [ 'a', 1, 0 ],
                [ 'b', 2, 1 ],
                [ 'c', 3, 0 ],
                [ 'e', '2.71', 0 ],
                [ 'p', '3.14', 1 ]])
        })
    })

    describe('A', () => {
        it('adds head, tail, size, has, and each helpers', () => {
            const a = A.of('x', 'y', 'z')
            const ctx = { rows: []}

            assrt.ok(a instanceof A)
            assrt.equal(a.head, 'x')
            assrt.equal(a.tail, 'z')
            assrt.equal(a.size, 3)
            assrt.equal(a.has('y'), true)

            a.head = 'a'
            a.tail = 'c'
            a.size = 2
            a.tail = 'b'

            assrt.deepEqual(Array.from(a), [ 'a', 'b' ])
            assrt.equal(a.each(() => {}), a)
            assrt.equal(a.each(function (v, i) {
                this.rows.push([ v, i ])
            }, ctx), ctx)
            assrt.deepEqual(ctx.rows, [[ 'a', 0 ], [ 'b', 1 ]])
        })

        it('filters and removes by predicates, collections, regexps, and objects', () => {
            const any = Symbol.for('any')
            const rows = A.of(
                { kind: 'fruit', color: 'red' },
                { kind: 'fruit', color: 'yellow' },
                { kind: 'leaf', color: 'green' },
            )
            const nums = A.of(1, 2, 3, 4)

            assrt.deepEqual(A.uniq([ 1, 1, 2 ]), A.from([ 1, 2 ]))
            assrt.deepEqual(A.fill(3, i => i + 1), A.from([ 1, 2, 3 ]))
            assrt.equal(A.prop('id')({ id: 7 }), 7)

            assrt.deepEqual(A.where([ 1, 2, 1 ], 1), A.from([ 1, 1 ]))
            assrt.deepEqual(A.where([ 1, 2, 3 ], new Set([ 2, 3 ])), A.from([ 2, 3 ]))
            assrt.deepEqual(A.where([ 'a', 'b', 'c' ], 'cab'), A.from([ 'a', 'b', 'c' ]))
            assrt.deepEqual(A.where([ 'ant', 'bat', 'eel' ], /a/), A.from([ 'ant', 'bat' ]))
            assrt.deepEqual(A.where(rows, { kind: 'fruit' }), rows.slice(0, 2))
            assrt.deepEqual(A.where(any, rows, { kind: 'fruit', color: 'green' }), rows)

            assrt.deepEqual(nums.rm(x => x % 2 === 0), A.of(2, 4))
            assrt.deepEqual(Array.from(nums), [ 1, 3 ])
        })
    })

    describe('random', () => {
        it('uses Math.random through valueOf for floats and integer ranges', t => {
            // TODO use t.mock
            const valueOf = random.valueOf

            random.valueOf = () => 0.5
            try {
                assrt.equal(random(), 0.5)
                assrt.equal(random(10), 5)
                assrt.equal(random(10, 20), 15)
            }
            finally {
                random.valueOf = valueOf
            }
        })
    })

    describe('Is', () => {
        it('checks common predicates and their negation', () => {
            assrt.ok(Is(0))
            assrt.ok(Is(Array, []))
            assrt.ok(Is.a([]))
            assrt.ok(Is([], Array, Object))

            assrt.ok(Is.p(Promise.resolve()))
            assrt.ok(Is.p({ then() {} }))

            assrt.ok(Is.i(new Set))
            assrt.ok(Is.not.i(42))
            assrt.ok(Is.not.s(1))

            assrt.equal(Is(), false)
            assrt.equal(Is.not(), true)
        })

        it('checks the full predicate table directly', () => {
            assrt.equal(Is.t([]), 'Array')

            assrt.equal(Is.n(1.5), true)
            assrt.equal(Is.n(Infinity), false)

            assrt.equal(Is.N(1), true)
            assrt.equal(Is.N(1.5), false)

            assrt.equal(Is.a([]), true)
            assrt.equal(Is.I(Array, []), true)

            assrt.equal(Is.B(Buffer.from('x')), true)
            assrt.equal(Is.b(false), true)

            assrt.equal(Is.u(0), true)
            assrt.equal(Is.u(null), false)

            assrt.equal(Is.x({}), true)
            assrt.equal(Is.x(null), false)

            assrt.equal(Is.S(Symbol('x')), true)
            assrt.equal(Is.s(''), true)

            assrt.equal(Is.f(_ => {}), true)
            assrt.equal(Is.F(Date, new Date), true)

            assrt.equal(Is.o({}), true)
            assrt.equal(Is.o(null), false)

            assrt.equal(Is.T('Date', new Date), true)
            assrt.equal(Is.any(new Date, Date, Array), true)
            assrt.equal(Is.not.n(Number.NaN), true)
            assrt.equal(Is.not.a({}), true)
        })

        it('checks if instance is exact or inherited', () => {
            class D extends Date     {}
            class A extends Array    {}
            class F extends Function {}

            assrt.equal(1, +Is.I(Array, new A))
            assrt.equal(0, +Is.F(Array, new A))

            assrt.equal(1, +Is.I(Function, new F))
            assrt.equal(0, +Is.F(Function, new F))

            assrt.equal(1, +Is.I(Date, new D))
            assrt.equal(0, +Is.F(Date, new D))

            assrt.equal(0, +Is.not.I(Array, new A))
            assrt.equal(1, +Is.not.F(Array, new A))

            assrt.equal(0, +Is.not.I(Function, new F))
            assrt.equal(1, +Is.not.F(Function, new F))

            assrt.equal(0, +Is.not.I(Date, new D))
            assrt.equal(1, +Is.not.F(Date, new D))
        })
    })

    describe('Fail', () => {
        // node --test ./test/util.spec.js
        it('fail cause', async () => {
            const a = new Fail(400)
            const b = new Fail(409, a)
            const c = new Fail(418, b)
            const d = new Fail(451, c)

            assrt.equal(a.cause, 400, 'default cause fallback should be error\'s code')
            assrt.equal(b.cause, a)
            assrt.equal(c.cause, b)
            assrt.equal(d.cause, c)
            assrt.equal(a, c.cause.cause)
            assrt.equal(a, d.cause.cause.cause)
        })

        it('creates and raises coded failures', async () => {
            const cause = new Error('root')
            const e  = Fail.of(418, 'teapot', cause)

            assrt.equal(e.name, 'Fail')
            assrt.equal(e.code, 418)
            assrt.equal(e.message, 'teapot')
            assrt.equal(e.cause, cause)

            assrt.equal(1, +Fail.ok(1))
            assrt.equal(0, +Fail.no(0))

            assrt.throws(() => Fail.raise(400), { code: 400 })
            assrt.throws(() => Fail.ok(0, 401), { code: 401 })
            assrt.throws(() => Fail.no(1, 409), { code: 409 })
            await assrt.rejects(Fail.deny(500), { code: 500 })
        })
    })

    describe('O', () => {
        it('creates null-prototype objects and copies descriptors', () => {
            const src = {}
            const trg = {}

            O.define(src, 'hidden', { value: 1 })

            const made = O.ƒ(src)
            const params = O.of(new URLSearchParams('a=1&b=2'))

            assrt.equal(Object.getPrototypeOf(O.o), null)
            assrt.equal(Object.getPrototypeOf(made), null)
            assrt.deepEqual(O.descriptor(made, 'hidden'), {
                configurable: false,
                enumerable  : false,
                value       : 1,
                writable    : false,
            })
            assrt.deepEqual(params, { a: '1', b: '2', __proto__: null })

            assrt.equal(O.use(trg, 1, 1, 1, src), trg)
            assrt.deepEqual(O.descriptor(trg, 'hidden'), {
                configurable: true,
                enumerable  : true,
                value       : 1,
                writable    : true,
            })
        })

        it('aliases descriptors onto sources or targets', () => {
            const src = { value: 7 }
            const trg = {}

            assrt.equal(O.alias(src, 'value alias'), src)
            assrt.equal(src.alias, 7)

            assrt.equal(O.alias(src, 'value copy', trg), trg)
            assrt.equal(trg.copy, 7)

            assrt.throws(() => O.alias(src, 'missing nope'), { code: 500 })
        })
    })

})

describe('util fixes', () => {
    it('Fail keeps an error with its own cause as the direct cause', () => {
        const inner = new Error('inner', { cause: 'root' })

        assrt.equal(Fail.of(500, 'outer', inner).cause, inner)
    })

    it('Fail.from takes only integer codes and keeps the message', () => {
        const fs = Object.assign(new Error('no such file'), { code: 'ENOENT' })
        const db = Object.assign(new Error('busy'), { status: 503 })

        assrt.equal(Fail.from(fs).code, 500)
        assrt.equal(Fail.from(fs).message, 'no such file')
        assrt.equal(Fail.from(db).code, 503)
        assrt.equal(Fail.from('boom').message, 'boom')
    })

    it('A.of matches Array.of', () => {
        assrt.deepEqual(Array.from(A.of(3)), [ 3 ])
        assrt.equal(A.of(3) instanceof A, true)
    })

    it('A.where accepts a null query', () => {
        assrt.deepEqual(Array.from(A.where([ null, 1, null ], null)), [ null, null ])
    })

    it('random covers the whole negative range', t => {
        t.mock.method(random, 'valueOf', () => 0.01)
        assrt.equal(random(-5, -1), -5)
    })
})

describe('raw', () => {
    const tag = (s, ...a) => raw(s, a)

    it('takes a string with values or a value list', () => {
        assrt.equal(raw('ab'), 'ab')
        assrt.equal(raw('ab', 'c'), 'abc')
        assrt.equal(raw('ab', [ 'c', 'd' ]), 'abcd')
    })

    it('works behind a tag, with any number of holes', () => {
        assrt.equal(tag`ab`, 'ab')
        assrt.equal(tag`a${ 1 }`, 'a1', 'A1')
        assrt.equal(tag`a${ 1 }b${ 2 }c`, 'a1b2c', 'A1B2C')
        assrt.equal(tag`a${ 1 }b${ [ 2,'c', 3 ] }`, 'a1b2 c 3', 'A1B 2 C 3')
        assrt.equal(tag`a\nb`, 'a\\nb')
    })

    it('joins array holes with a space, or maps with fn', () => {
        assrt.equal(tag`a${ [ 1, 2 ] }b`, 'a1 2b')
        assrt.equal(raw({ raw: [ 'a', 'b' ]}, [ 1 ], x => x * 10), 'a10b')
    })
})

describe('Rx', () => {
    it('cuts flags before spaces turn to \\s', () => {
        assrt.deepEqual(Rx`abc /gi`, /abc/gi)
        assrt.deepEqual(Rx`
            abc
            /gi
        `, /abc/gi)
    })

    it('turns a space into \\s and drops comments', () => {
        assrt.deepEqual(Rx`
            a + # sketchy comment
            b
        `, /a\s+\s#\ssketchy\scommentb/)

        assrt.deepEqual(Rx`
            a +   ## safe spaces
            b
        `, /a\s+b/)

        assrt.deepEqual(Rx`
            a +   ### safe spaces
            b
        `, /a\s+b/)
    })

    it('joins lines with no space, so a + on a new line is a quantifier', () => {
        assrt.deepEqual(Rx`
            a
             +   ## sketchy spaces
        `, /a+/)
    })

    it('composes regex, string and array holes', () => {
        assrt.deepEqual(Rx`(${ [ /a/, '|', /b/ ] })`, /(a|b)/)
        assrt.deepEqual(Rx`^${ /\d+/ }-${ 'x' }$`, /^\d+-x$/)
        assrt.deepEqual(Rx`^${ /\d+/ }-${ 42 }$`, /^\d+-42$/)
    })

    it('throws on bad flags', () => {
        assrt.throws(() => Rx`a /uv`, SyntaxError)
    })
})
