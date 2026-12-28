import Garage, {
    type MWare,
    Req,
    Res,
    compose,
    use,
} from 'garage'

import * as garage              from 'garage/garage'
import Sync, { type Payload   } from 'garage/sync'
import { Fail, Is }             from 'garage/util'
import { MIME, STATUS } from 'garage/constants'
import { fromPath             } from 'garage/mime'
import composeSubpath           from 'garage/compose'
import useSubpath               from 'garage/use'
import logger, { dev, type LogRecord } from 'garage/mw/log'
import cors from 'garage/mw/cors'
import gzip from 'garage/mw/gzip'

const app: Garage = new Garage({ name: 'typed' })
const mw: MWare = (_rq: Req, rs: Res) => rs.send(200, 'ok')

app.get('/x', mw)

const listening: ReturnType<typeof Garage.create> = app.listen(0, () => {})
const started: Promise<typeof listening> = app.start(0)
const stopped: Promise<void> = app.stop(100)
const closed: Promise<void> = app.close(100)
const disposable: AsyncDisposable = app

const defaulted: Garage = new garage.default
const created: ReturnType<typeof Garage.create> = Garage.create()
const payload: Promise<Payload<{ ok: true }>> = Sync.get<{ ok: true }>('/').end()

const json: 'application/json' = MIME.json
const html: 'text/html' = MIME[ 'text/html' ]
const notFound: 'not found' = STATUS[ 404 ]

const composed: MWare = compose(mw)
const composedSubpath: MWare = composeSubpath(mw)
const used: MWare = use('GET', '/x', mw)
const usedSubpath: MWare = useSubpath('POST', mw)
const mime = fromPath('/tmp/file.json')
const fail: Fail = Fail.of(404)
const isFail: boolean = Fail.is(fail)
const isString: boolean = Is.s('x')

import createWss, { createFrameParser, encodeFrame, OP, type Wss } from 'garage/mw/ws'
import { is } from 'garage/mime'
import { A, O } from 'garage/util'

const wss: Wss<{ id: string }> = createWss({ maxPayload: 1024, authenticate: () => ({ id: 'x' }) })
const upgraded: Promise<void> = wss.handleUpgrade(null as never, null as never)
wss.each((meta, soc) => meta.id && wss.send(soc, encodeFrame('hi', { opcode: OP.text })))
createFrameParser(f => f.payload, { maxPayload: 8, onOversize: () => {} })

const route: MWare = async (rq, rs) => {
    const tags: string | string[] = rq.query.tag
    await rs.file(new URL('file:///tmp/x.txt'))
    return rs.json(200, { tags, json: is('json', rq.type) })
}

const bag = O.o
bag.anything = 1
const nums: A<number> = A.of(1, 2, 3)
const prodComposed: MWare = composeSubpath(mw, [ route ])
const timed: Sync = Sync.post('/x', new FormData).timeout(100)

const noTag: MWare = (rq, rs) => rs.file('/tmp/x', { etag: false, weak: false })

const logged: MWare = logger({ id: false, format: dev, sink: (line: string, rec: LogRecord) => rec.status > 399 && line })
const rid: string | undefined = (null as unknown as Req).id
app.use(logger(), logged)

const open: MWare = cors({ origin: [ 'https://a.com' ], credentials: true, maxAge: 600 })
const fn: MWare = cors({ origin: (o, rq) => o.endsWith('.a.com') && rq.method === 'GET' })
const varied: Res = (null as unknown as Res).vary('Origin', 'Accept-Encoding')

const jar: Record<string, string> = (null as unknown as Req).cookies
const baked: Res = (null as unknown as Res).cookie('sid', 'x', { maxAge: 60, sameSite: 'Strict', secure: true }).cookie('old', null)

const zipped: MWare = gzip({ threshold: 2048, filter: rq => rq.path !== '/secret' })
const off: Res['encode'] = null
