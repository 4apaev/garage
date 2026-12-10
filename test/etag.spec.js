import Fs   from 'node:fs/promises'
import Os   from 'node:os'
import Path from 'node:path'

import { describe, it, before, after } from 'node:test'
import { equal, ok } from 'node:assert/strict'

import Garage from '../src/index.js'
import { tag, fresh } from '../src/cache.js'
import { start, stop } from './server.js'

describe('rs.file etag', () => {
    let app, url, dir, file

    before(async () => {
        dir  = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'garage-'))
        file = Path.join(dir, 'a.txt')
        await Fs.writeFile(file, 'hello')

        app = new Garage
        app.use('/a', (rq, rs) => rs.file(file))
        app.use('/off', (rq, rs) => rs.file(file, { etag: false }))
        app.use('/strong', (rq, rs) => rs.file(file, { weak: false }))
        url = await start(app)
    })

    after(async () => {
        await stop(app)
        await Fs.rm(dir, { force: true, recursive: true })
    })

    const get = (path, headers, method = 'GET') => fetch(url + path, { method, headers })

    it('sends etag and last-modified by default', async () => {
        const res = await get('/a')
        const st  = await Fs.stat(file)

        equal(res.status, 200)
        equal(res.headers.get('etag'), tag(st))
        equal(res.headers.get('last-modified'), st.mtime.toUTCString())
        equal(await res.text(), 'hello')
    })

    it('answers 304 with no body when the tag matches', async () => {
        const { headers } = await get('/a')
        const res = await get('/a', { 'if-none-match': headers.get('etag') })

        equal(res.status, 304)
        equal(await res.text(), '')
        equal(res.headers.get('etag'), headers.get('etag'))
    })

    it('matches in a list, with *, and weak against strong', async () => {
        const t = (await get('/a')).headers.get('etag')

        equal((await get('/a', { 'if-none-match': `"x", ${ t }` })).status, 304)
        equal((await get('/a', { 'if-none-match': '*' })).status, 304)
        equal((await get('/a', { 'if-none-match': t.replace('W/', '') })).status, 304)
        equal((await get('/a', { 'if-none-match': '"other"' })).status, 200)
    })

    it('uses if-modified-since only without if-none-match', async () => {
        const lm = (await get('/a')).headers.get('last-modified')
        const old = new Date(0).toUTCString()

        equal((await get('/a', { 'if-modified-since': lm })).status, 304)
        equal((await get('/a', { 'if-modified-since': old })).status, 200)
        equal((await get('/a', { 'if-modified-since': lm, 'if-none-match': '"other"' })).status, 200)
    })

    it('changes the tag when the file changes', async () => {
        const before = (await get('/a')).headers.get('etag')
        await Fs.writeFile(file, 'hello world')
        const res = await get('/a', { 'if-none-match': before })

        equal(res.status, 200)
        ok(res.headers.get('etag') !== before)
        equal(await res.text(), 'hello world')
    })

    it('turns off with etag: false', async () => {
        const res = await get('/off', { 'if-none-match': '*' })
        equal(res.status, 200)
        equal(res.headers.get('etag'), null)
        equal(res.headers.get('last-modified'), null)
    })

    it('sends a strong tag with weak: false', async () => {
        const res = await get('/strong')
        equal(res.headers.get('etag').startsWith('"'), true)
    })
})

describe('cache', () => {
    it('only gives fresh for GET and HEAD', () => {
        const mtime = new Date
        const rq = method => ({ method, headers: { 'if-none-match': '*' }})

        equal(fresh(rq('HEAD'), '"a"', mtime), true)
        equal(fresh(rq('POST'), '"a"', mtime), false)
        equal(fresh({ method: 'GET', headers: {}}, '"a"', mtime), false)
    })

    it('makes weak and strong tags from size and mtime', () => {
        const st = { size: 255, mtimeMs: 4096.7 }
        equal(tag(st), 'W/"ff-1000"')
        equal(tag(st, false), '"ff-1000"')
    })
})
