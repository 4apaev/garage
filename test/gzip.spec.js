import Fs   from 'node:fs/promises'
import Os   from 'node:os'
import Path from 'node:path'
import Http from 'node:http'
import Zlib from 'node:zlib'

import { Readable                    } from 'node:stream'
import { equal, deepEqual, ok        } from 'node:assert/strict'
import { describe, it, before, after } from 'node:test'

import { Garage                   } from '../src/index.js'
import { start, stop              } from './server.js'
import { MIME                     } from '../src/constants.js'
import { gzip, pick, compressible } from '../src/mw/gzip.js'

const BIG  = JSON.stringify({
    list: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `item ${ i }` })),
})

const TINY = '{"ok":true}'

// just enough Res for compressible()
const fake = (type, h = {}) => ({ type, has: k => k in h, get: k => h[ k ] })

// fetch unpacks bodies by itself, so a raw request to see the bytes
function get(url, path, headers = {}, method = 'GET') {
    return new Promise((ok, no) => Http
        .request({ port: new URL(url).port, path, method, headers }, rs => {
            const chunks = []
            rs.on('data', c => chunks.push(c))
            rs.on('end', () => ok({ status: rs.statusCode, headers: rs.headers, body: Buffer.concat(chunks) }))
        })
        .on('error', no)
        .end())
}

const unpack = (enc, buf) => enc === 'br'
    ? Zlib.brotliDecompressSync(buf).toString()
    : enc === 'gzip' ? Zlib.gunzipSync(buf).toString() : buf.toString()

describe('gzip pick', () => {
    it('reads q values, br wins a tie, q=0 means never', () => {
        deepEqual(pick('gzip, deflate, br, zstd'), [ 'br', 'gzip' ])
        deepEqual(pick('gzip'), [ 'gzip' ])
        deepEqual(pick('br;q=0.5, gzip'), [ 'gzip', 'br' ])
        deepEqual(pick('br;q=0, gzip;q=0'), [])
        deepEqual(pick('*'), [ 'br', 'gzip' ])
        deepEqual(pick('*;q=0.1, gzip;q=0'), [ 'br' ])
        deepEqual(pick('identity'), [])
        deepEqual(pick('GZIP ; Q=1'), [ 'gzip' ])
        deepEqual(pick('br;q=abc'), [])
        deepEqual(pick(''), [])
        deepEqual(pick(), [])
    })

    it('knows what is worth compressing', () => {
        for (const t of [ `${ MIME.html }; charset=utf-8`, MIME.css, MIME.json, MIME.js,
            MIME.svg, MIME.wasm, MIME.glb, MIME.gltf, MIME.jsonld, MIME.xml ])
            ok(compressible(fake(t)), t)

        for (const t of [ MIME.png, MIME.webp, MIME.mp4, MIME.zip, MIME.woff2,
            MIME.sse, MIME.bin, '' ])
            ok(!compressible(fake(t)), t)

        ok(!compressible(fake()))
        ok(!compressible(fake(MIME.css, { 'content-encoding': 'gzip' })), 'packed already')
        ok(!compressible(fake(MIME.css, { 'cache-control': 'public, No-Transform' })), 'no-transform')
        ok(compressible(fake(MIME.css, { 'cache-control': 'max-age=60' })))
    })
})

describe('gzip', () => {
    let app, url

    before(async () => {
        app = new Garage
        app.use(gzip({ filter: rq => rq.path !== '/secret' }))
            .get('/big'   , (rq, rs) => rs.send(200, BIG))
            .get('/tiny'  , (rq, rs) => rs.send(200, TINY))
            .get('/json'  , (rq, rs) => rs.json(200, JSON.parse(BIG)))
            .get('/stream', (rq, rs) => (rs.type = 'txt', rs.send(200, Readable.from([ BIG.slice(0, 2000), BIG.slice(2000) ]))))
            .get('/png'   , (rq, rs) => (rs.type = 'png', rs.send(200, Buffer.alloc(5000))))
            .get('/sse'   , (rq, rs) => (rs.type = 'sse', rs.send(200, BIG)))
            .get('/raw'   , (rq, rs) => rs.set('cache-control', 'no-transform').send(200, BIG))
            .get('/done'  , (rq, rs) => rs.set('content-encoding', 'gzip').send(200, Zlib.gzipSync(BIG)))
            .get('/off'   , (rq, rs) => (rs.encode = null, rs.send(200, BIG)))
            .get('/secret', (rq, rs) => rs.send(200, BIG))
            .get('/num', (rq, rs) => rs.send(200, 42))

        url = await start(app)
    })

    after(() => stop(app))

    it('br when offered, gzip else, exact content-length, vary', async () => {
        for (const [ accept, enc ] of [[ 'gzip, br', 'br' ], [ 'gzip', 'gzip' ], [ 'br;q=0.1, gzip', 'gzip' ]]) {
            const res = await get(url, '/big', { 'accept-encoding': accept })
            equal(res.headers[ 'content-encoding' ], enc, accept)
            equal(res.headers.vary, 'Accept-Encoding')
            equal(Number(res.headers[ 'content-length' ]), res.body.length)
            ok(res.body.length < BIG.length / 3)
            equal(unpack(enc, res.body), BIG)
        }
        const json = await get(url, '/json', { 'accept-encoding': 'br' })
        deepEqual(JSON.parse(unpack('br', json.body)), JSON.parse(BIG))
    })

    it('plain when not offered, still vary', async () => {
        for (const accept of [ undefined, 'identity', 'br;q=0, gzip;q=0', 'deflate' ]) {
            const res = await get(url, '/big', accept ? { 'accept-encoding': accept } : {})
            equal(res.headers[ 'content-encoding' ], undefined, accept)
            equal(res.headers.vary, 'Accept-Encoding')
            equal(res.body.toString(), BIG)
        }
    })

    it('plain under the threshold', async () => {
        const res = await get(url, '/tiny', { 'accept-encoding': 'gzip, br' })
        equal(res.headers[ 'content-encoding' ], undefined)
        equal(res.headers.vary, 'Accept-Encoding')
        equal(res.body.toString(), TINY)
    })

    it('a stream goes chunked, no content-length', async () => {
        const res = await get(url, '/stream', { 'accept-encoding': 'gzip' })
        equal(res.headers[ 'content-encoding' ], 'gzip')
        equal(res.headers[ 'content-length' ], undefined)
        equal(res.headers[ 'transfer-encoding' ], 'chunked')
        equal(unpack('gzip', res.body), BIG)
    })

    it('skips images, sse, no-transform, an existing encoding, opt-outs', async () => {
        const h = { 'accept-encoding': 'gzip, br' }

        equal((await get(url, '/png', h)).headers[ 'content-encoding' ], undefined)
        equal((await get(url, '/sse', h)).headers[ 'content-encoding' ], undefined)
        equal((await get(url, '/raw', h)).headers[ 'content-encoding' ], undefined)
        equal((await get(url, '/off', h)).headers[ 'content-encoding' ], undefined)
        equal((await get(url, '/secret', h)).headers[ 'content-encoding' ], undefined)

        const done = await get(url, '/done', h)
        equal(done.headers[ 'content-encoding' ], 'gzip')
        equal(unpack('gzip', done.body), BIG) // not packed twice
    })

    it('HEAD gets no encoding and no body', async () => {
        const res = await get(url, '/big', { 'accept-encoding': 'gzip' }, 'HEAD')
        equal(res.status, 200)
        equal(res.headers[ 'content-encoding' ], undefined)
        equal(res.body.length, 0)
    })

    it('a number body goes out as text, no crash', async () => {
        const res = await get(url, '/num')
        equal(res.body.toString(), '42')
        equal(res.headers[ 'content-type' ], MIME.txt)
    })
})

describe('gzip with rs.file', () => {
    let app, url, dir
    const js = 'export const x = ' + JSON.stringify(BIG) + '\n'

    before(async () => {
        dir = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'garage-gz-'))

        await Fs.writeFile(Path.join(dir, 'fly.js'), js)

        // built siblings, made after the source
        await Fs.writeFile(Path.join(dir, 'app.js'), js)
        await Fs.writeFile(Path.join(dir, 'app.js.br'), Zlib.brotliCompressSync(js))
        await Fs.writeFile(Path.join(dir, 'app.js.gz'), Zlib.gzipSync(js))

        // a stale sibling: older than its source
        await Fs.writeFile(Path.join(dir, 'old.js'), js)
        await Fs.writeFile(Path.join(dir, 'old.js.br'), 'stale')
        const past = new Date(Date.now() - 60_000)
        await Fs.utimes(Path.join(dir, 'old.js.br'), past, past)

        app = new Garage
        app.use(gzip())
        app.get('/strong/:f', (rq, rs) => rs.file(Path.join(dir, rq.params.f), { weak: false }))
        app.get('/:f', (rq, rs) => rs.file(Path.join(dir, rq.params.f)))
        url = await start(app)
    })

    after(async () => {
        await stop(app)
        await Fs.rm(dir, { force: true, recursive: true })
    })

    it('compresses a file on the fly when there is no sibling', async () => {
        const res = await get(url, '/fly.js', { 'accept-encoding': 'gzip' })
        equal(res.headers[ 'content-encoding' ], 'gzip')
        equal(res.headers[ 'content-length' ], undefined)
        ok(res.headers.etag.startsWith('W/'))
        equal(unpack('gzip', res.body), js)
    })

    it('sends a built sibling as is', async () => {
        const br = await get(url, '/app.js', { 'accept-encoding': 'gzip, br' })
        equal(br.headers[ 'content-encoding' ], 'br')
        deepEqual(br.body, await Fs.readFile(Path.join(dir, 'app.js.br')))
        equal(Number(br.headers[ 'content-length' ]), br.body.length)
        equal(br.headers[ 'content-type' ], MIME.js)

        const gz = await get(url, '/app.js', { 'accept-encoding': 'gzip' })
        equal(gz.headers[ 'content-encoding' ], 'gzip')
        deepEqual(gz.body, await Fs.readFile(Path.join(dir, 'app.js.gz')))

        const plain = await get(url, '/app.js')
        equal(plain.headers[ 'content-encoding' ], undefined)
        equal(plain.body.toString(), js)
    })

    it('HEAD: the hook does not run, plain headers', async () => {
        const res = await get(url, '/app.js', { 'accept-encoding': 'br' }, 'HEAD')
        equal(res.headers[ 'content-encoding' ], undefined)
        equal(Number(res.headers[ 'content-length' ]), js.length)
        equal(res.body.length, 0)
    })

    it('ignores a stale sibling', async () => {
        const res = await get(url, '/old.js', { 'accept-encoding': 'br' })
        equal(res.headers[ 'content-encoding' ], 'br')
        equal(unpack('br', res.body), js)
    })

    it('a strong etag turns weak, 304 still works', async () => {
        const res = await get(url, '/strong/fly.js', { 'accept-encoding': 'gzip' })
        ok(res.headers.etag.startsWith('W/"'))

        const again = await get(url, '/strong/fly.js', { 'accept-encoding': 'gzip', 'if-none-match': res.headers.etag })
        equal(again.status, 304)
    })
})
