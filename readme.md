garage
================

[![CI](https://github.com/4apaev/garage/actions/workflows/ci.yml/badge.svg)](https://github.com/4apaev/garage/actions/workflows/ci.yml)

a small http server, router, and middleware toolkit.

```js
import Garage from 'garage'

const app = Garage.of({
    name: 'garage',
    port: 3000,
})

app.get('/hello/:world', (rq, rs) =>
    rs.json(200, {
        hello: rq.params.world }))

app.use(
    'PUT',
    'POST',
    '/api/:route',
    (rq, rs, next) => next().then(() => console.log(rs.status, rq.method, rq.url)),
    (rq, rs, next) => rq.reader().then(next),
    (rq, rs) => rs.json(200, {[ rq.params.route ]: rq.body }),
)

app.use((rq, rs) => rs.send(404, 'not found'))
app.listen()

```

## api

- `await app.start(port)` rejects if the port is busy. `await app.stop(ms)` waits for open connections, then cuts them after `ms` (5000). `app.close(ms)` is the same. call `wss.close()` first, so websocket clients get a close frame
- `Garage.create(listener)` creates a node http server using garage request/response classes
- `Garage` composes middleware and route handlers
- `Req` extends `http.IncomingMessage`
- `rq.path` is what the router matches: decide on it (auth, access), never on the raw `rq.url`
- `Res` extends `http.ServerResponse`
- `compose(...middleware)` composes [koa](https://github.com/koajs) style middleware
- `use(...methods, ...paths, ...middlewares)` builds route middleware with multiple `URLPattern`, http methods and multiple handlers
- `logger({ id, format, sink })` from `garage/mw/log`: one record per request. put it first. skip paths by route order, filter by result in `sink`
- `cors({ origin, methods, headers, expose, credentials, maxAge })` from `garage/mw/cors`: `origin` is required. put it before the routes
- `rq.cookies` and `rs.cookie(name, value, opt)`: safe defaults (HttpOnly, SameSite=Lax, Path=/), `null` deletes. `secure` is on only when garage serves https, behind a tls proxy pass `secure: true`
- `gzip({ threshold, filter })` from `garage/mw/gzip`: br or gzip for `send`, `json` and `rs.file`. a built `x.br` / `x.gz` next to `x` is sent as is. raw `rs.write` is not compressed. `rs.encode = null` turns it off for one response (secrets next to echoed input: BREACH)
