declare module 'garage' {
    import { EventEmitter } from 'node:events'
    import {
        IncomingMessage,
        Server,
        ServerResponse,
    } from 'node:http'
    import { Readable } from 'node:stream'
    import type { Stats } from 'node:fs'
    import { Fail } from 'garage/util'

    export type Next      = () => Promise<unknown>
    export type MWare     = (rq: Req, rs: Res, next?: Next) => Promise<unknown> | unknown
    export type Validator = (rq: Req) => boolean

    export interface CookieOptions {
        path?       : string                  // default /
        domain?     : string
        maxAge?     : number                  // seconds
        expires?    : Date
        secure?     : boolean                 // default: on when garage itself speaks https
        httpOnly?   : boolean                 // default true
        sameSite?   : 'Strict' | 'Lax' | 'None' | 'strict' | 'lax' | 'none' | false // default Lax
        partitioned?: boolean
    }

    export interface GarageOptions {
        cwd? : string
        pid? : number
        port?: string | number
        name?: string
        onerror?: (this: Garage, e: Fail, rq: Req, rs: Res, app: Garage) => unknown
    }

    export class Garage extends EventEmitter {
        middleware?: MWare
        mware: MWare[]
        options: GarageOptions
        server?: Server

        constructor(opt?: GarageOptions)
        use(...args: Array<string | MWare>): this
        onerror(e: Fail, rq: Req, rs: Res, app: Garage): unknown
        request(rq: Req, rs: Res): Promise<unknown>
        init(): Server
        listen(port?: string | number, cb?: () => void): Server
        start(port?: string | number): Promise<Server>
        stop(ms?: number): Promise<void> // ms to wait for open connections before cutting them, 5000
        close(ms?: number): Promise<void> // same as stop()
        [Symbol.asyncDispose](): Promise<void>
        get(...args: Array<string | MWare>): this
        put(...args: Array<string | MWare>): this
        post(...args: Array<string | MWare>): this
        del(...args: Array<string | MWare>): this
        patch(...args: Array<string | MWare>): this

        static of(opt?: GarageOptions): Garage
        static create(listener?: (rq: Req, rs: Res) => unknown): Server
    }

    export default Garage

    export class Req extends IncomingMessage {
        static limit: number // max body bytes for reader() - default 1mb, Infinity turns it off

        body?: unknown
        id?: string // set by the logger, from x-request-id or a new uuid
        params: Record<string, string>

        get URL(): URL
        get path(): string
        get query(): Record<string, string | string[]>
        get cookies(): Record<string, string> // parsed once, never throws
        get type(): string
        get size(): number

        has(k: string): boolean
        get(k: string): string
        reader(limit?: number): Promise<void> // throws 413 above limit, 400 on bad json
    }

    export class Res extends ServerResponse {
        body?: unknown
        // a mw may set it (gzip): runs once, right before the body goes out. not for HEAD, 204, 304, no body
        encode: null | ((body: Buffer | string | Readable, rs: Res, file?: { path: string, stat: Stats }) => unknown)
        error?: Error

        get rq(): Req
        get status(): number
        set status(x: number)
        get size(): number
        set size(x: number)
        get type(): string | number | string[] | undefined
        set type(x: string)

        has(k: string): boolean
        get(k: string): string | number | string[]
        rm(k: string): void
        set(k: string | Record<string, string | number | readonly string[]>, v?: string | number | readonly string[]): this
        append(k: string | Record<string, string | number | readonly string[]>, v?: string | number | readonly string[]): this
        vary(...names: string[]): this // adds to the vary header, no duplicates
        cookie(name: string, value: string | number | null, opt?: CookieOptions): this // null deletes
        json(code: number, data: unknown): this
        send(code: number, data?: unknown): this
        file(path: string | URL, opt?: { etag?: boolean, weak?: boolean }): Promise<this>
        resolve(data?: unknown | Buffer | Readable): this
    }

    export { default as use } from 'garage/use'

    export {
        default as compose,
    } from 'garage/compose'
}

declare module 'garage/garage' {
    export {
        Garage,
        Req,
        Res,
        default,
    } from 'garage'
    export type {
        GarageOptions,
    } from 'garage'
}

declare module 'garage/compose' {
    import type { MWare } from 'garage'

    export default function compose(...middleware: Array<MWare | MWare[]>): MWare
}

declare module 'garage/use' {
    import type { MWare } from 'garage'

    export type Method =
        | 'GET'
        | 'COPY'
        | 'PUT'
        | 'PATCH'
        | 'UPDATE'
        | 'POST'
        | 'MERGE'
        | 'DELETE'
        | 'MOVE'
        | 'HEAD'
        | 'OPTIONS'
        | 'TRACE'
        | 'SEARCH'
        | 'BIND'
        | 'UNBIND'
        | 'LINK'
        | 'UNLINK'

    export type MethodName = Method | Uppercase<Method>
    export type Pattern = string
    export type Filter = MethodName | Pattern
    export type UseArg = Filter | MWare
    export type ArgsWithHandler<T extends readonly UseArg[]> =
        T extends readonly [ infer Head, ...infer Tail ]
            ? Head extends MWare
                ? T
                : Head extends Filter
                    ? readonly [ Head, ...ArgsWithHandler<Extract<Tail, readonly UseArg[]>> ]
                    : never
            : never

    export function use(...f: MWare[]): MWare
    export function use(method: MethodName, ...f: MWare[]): MWare
    export function use(method: MethodName, pattern: string, ...f: MWare[]): MWare
    export function use(pattern: string, ...f: MWare[]): MWare

    export default function use<const T extends readonly UseArg[]>(
        ...args: T & ArgsWithHandler<T>
    ): MWare
}

declare module 'garage/mime' {
    import type { Mime } from 'garage/constants'

    export type THead =
        | { get(k: string): string | null | undefined }
        | { 'content-type'?: string | null | undefined }

    export const MIME: Mime

    export function get(s: string): string | undefined
    export function get(s: string, fallback: string): string

    export function fromHead(ctx?: THead | null): string | undefined
    export function fromHead(ctx: THead | null | undefined, fallback: string): string

    export function fromPath(s: string | URL): string | undefined
    export function fromPath(s: string | URL, fallback: string): string

    export function extname(file: string | URL): string
    export function is(expected: string, actual?: string | THead | null): boolean
}

declare module 'garage/mw/ws' {
    import type { IncomingMessage as Req } from 'node:http'
    import type { Duplex as Soc } from 'node:stream'

    /*
        the fixed rfc 6455 handshake guid,
        identical on every websocket server
    */
    export const MAGIC: '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

    /*
        frame opcodes: 0x0-0x7 data, 0x8-0xf control
    */
    export const OP: {/*
    ┌────────────┬──────────────┬──────────────────────────────────────────────────────────────┐
    │ */ cont /* │ */ : 0x0, /* │ continuation of a fragmented message - never fragmented here │
    │ */ text /* │ */ : 0x1, /* │ utf8 payload    - everything sent through send()             │
    │ */ bin  /* │ */ : 0x2, /* │ binary payload  - unused here                                │
    │ */ close/* │ */ : 0x8, /* │ close handshake - 2 byte status code + optional reason       │
    │ */ ping /* │ */ : 0x9, /* │ keepalive probe - receiver must answer with a pong           │
    │ */ pong /* │ */ : 0xA, /* │ the answer, payload echoed back ┌────────────────────────────┘
    └────────────┴──────────────┴─────────────────────────────────┘
    */}


    /*
        base64(sha1(key + MAGIC))
        the Sec-WebSocket-Accept value for a client key
    */
    export function acceptKey(key: string): string

    /** http head text: trims, ends lines with crlf, adds the empty line */
    export function frmt(s: string | { raw: readonly string[] }, ...a: any[]): string

    export interface FrameOptions {
        opcode?: number // one of OP.* - default OP.text
        mask?: boolean // true = act as a client: set the MASK bit, XOR the payload
    }

    // one complete wire frame, FIN always set (no fragmentation)
    export function encodeFrame(payload: Buffer | string, opt?: FrameOptions): Buffer

    // a parsed frame - payload already unmasked
    export interface Frame {
        fin    : boolean
        size   : number // total bytes this frame took on the wire - header + key + payload
        opcode : number
        masked : boolean
        payload: Buffer
    }

    export interface Connection<Meta = unknown> {
        meta: Meta
        alive: boolean
        closed: boolean
    }

    export type Connections<Meta = unknown> = Map<Soc, Connection<Meta>>

    export interface FrameParser {
        /** feed a tcp chunk; onFrame fires once per completed frame */
        push(chunk: Buffer): void
    }

    export interface FrameParserOptions {
        maxPayload?: number // max declared payload in bytes - default Infinity
        onOversize?(): unknown // called once a frame claims more than maxPayload; the buffer is dropped
    }

    export function createFrameParser(onFrame: (frame: Frame) => unknown, opt?: FrameParserOptions): FrameParser

    export interface WssOptions<Meta = unknown> { /*

        returns per-connection metadata,
        or throws/rejects to send
        a plain 401 before the 101 */
        authenticate?(rq: Req): Meta | Promise<Meta>
        ping?: number // keepalive interval in ms - default 30000
        maxPayload?: number // max inbound frame payload in bytes, bigger closes with 1009 - default 1mb
    }

    export interface Wss<Meta = unknown> {
        handleUpgrade(rq: Req, soc: Soc): Promise<void> // wire to `server.on('upgrade')` - answers 101 or a plain http refusal
        send(soc: Soc, frame: Buffer): void // guarded raw write of an already-encoded frame, live sockets only
        each(fn: (meta: Meta, soc: Soc) => void): void // iterate live connections with their authenticate() metadata
        stats(): { sockets: number }
        close(): void // close-frame every socket (1001), stop the heartbeat
    }

    export default function createWss<Meta = unknown>(opt?: WssOptions<Meta>): Wss<Meta>
}

declare module 'garage/mw/cors' {
    import type { MWare, Req } from 'garage'

    export type Origin =
        | string                                  // one origin, or '*'
        | readonly string[]
        | RegExp
        | ((origin: string, rq: Req) => boolean)

    export interface CorsOptions {
        origin      : Origin                      // required
        methods?    : string | readonly string[]  // default GET,HEAD,PUT,PATCH,POST,DELETE
        headers?    : string | readonly string[]  // default: echo access-control-request-headers
        expose?     : string | readonly string[]
        credentials?: boolean                     // origin is echoed, never '*'
        maxAge?     : number                      // seconds the browser keeps the preflight
    }

    export default function cors(opt: CorsOptions): MWare
}

declare module 'garage/mw/gzip' {
    import type { MWare, Req, Res } from 'garage'

    export interface GzipOptions {
        threshold?: number                         // bytes, smaller bodies go plain. default 1024
        filter?   : (rq: Req, rs: Res) => boolean  // false = no compression for this request
    }

    export function gzip(opt?: GzipOptions): MWare
    export default gzip
    export function pick(acceptEncoding?: string): Array<'br' | 'gzip'> // best first, q=0 means never
    export function compressible(rs: Res): boolean // text-like, not packed yet, no no-transform
}

declare module 'garage/mw/log' {
    import type { MWare } from 'garage'

    export interface LogRecord {
        time   : string                      // iso date, when the request came in
        id?    : string                      // request id, when the id option is on
        level  : 'info' | 'warn' | 'error'   // by status, aborted is warn
        method : string
        path   : string                      // rq.path, or the raw url when it is broken
        status : number
        size   : number                      // content-length, 0 when unknown
        ms     : number
        aborted: boolean                     // the client left before the response finished
        error? : { code: number, message: string, stack?: string } // stack only on 5xx
    }

    export interface LogOptions {
        id?    : string | false                             // header name, default x-request-id
        format?: (rec: LogRecord) => string                 // default dev on a tty, else logfmt
        sink?  : (line: string, rec: LogRecord) => unknown  // default console.log
    }

    export function dev(rec: LogRecord): string
    export function logfmt(rec: object, pre?: string): string
    export default function logger(opt?: LogOptions): MWare
}

declare module 'garage/sync' {
    import { Fail } from 'garage/util'

    export type Prmtv = string | number | boolean
    export type Query = | URLSearchParams
                        | Iterable<[ string, Prmtv | readonly Prmtv[]]>
                        |     Record<string, Prmtv | readonly Prmtv[]>

    export interface Payload<T = unknown> {
        rs    : Response
        ok    : boolean
        code  : number
        status: number
        error?: Fail
        head  : Headers
        body? : T
    }

    export default class Sync<T = unknown> implements PromiseLike<Payload<T>> {
        static base: string
        static head: Headers

        name    : 'Sync'
        url     : URL
        head    : Headers
        aborter : AbortController
        method  : string
        ttl     : number // timeout in ms, 0 = none
        body?   : BodyInit // fetch takes binary, form and stream bodies as is
        payload?: Payload<T>
        pending?: Promise<Payload<T>> // the last end(), reused by await

        constructor(method?: string, url?: string | URL, data?: unknown)

        get params(): Record<PropertyKey, string>
        get signal(): AbortSignal

        type(): string
        type(x: string): this

        size(): number
        size(x: string | number): this

        has(k: string): boolean
        get(k: string): string
        append(k: string, v: string): void

        set(k: HeadersInit, v?: never): this
        set(k: string, v: string): this

        query(k?: null): this
        query(k: Query): this
        query(k: string, v: Prmtv | readonly Prmtv[]): this

        json(x: unknown): this
        send(x?: unknown): this
        abort(cause?: unknown): this
        timeout(ms: number): this // rejects with 504 when it runs out

        then<TRok = Payload<T>, TRno = never>(
            ok?:   ((x: Payload<T>) => TRok | PromiseLike<TRok>) | null,
            nope?: ((e: unknown)    => TRno | PromiseLike<TRno>) | null,
        ): Promise<TRok | TRno>

        end<TRok = Payload<T>, TRno = never>(
            ok?:   ((x: Payload<T>) => TRok | PromiseLike<TRok>) | null,
            nope?: ((e: unknown)    => TRno | PromiseLike<TRno>) | null,
        ): Promise<TRok | TRno>

        parse(rs: Response): Promise<Payload<T>>

        static get<T  = unknown>(u?: string | URL, x?: unknown): Sync<T>
        static put<T  = unknown>(u?: string | URL, x?: unknown): Sync<T>
        static post<T = unknown>(u?: string | URL, x?: unknown): Sync<T>
        static del<T  = unknown>(u?: string | URL, x?: unknown): Sync<T>
    }
}

declare module 'garage/util' {
    export type Ctor<T = unknown> = abstract new (...a: any[]) => T
    export type Tuple<K = unknown, V = unknown> = [ K, V ]
    export type FQuery<T = unknown> = (this: unknown, x: T, i: number) => unknown

    export type AQuery<T = unknown> =
        | FQuery<T>
        | { has(x: T): boolean }
        | { includes(x: T): boolean }
        | RegExp
        | Partial<T>
        | T

    export function echo<T>(x: T): T

    export namespace echo {
        export function nil(): void
        export function ok(): true
        export function no(): false
    }

    export function concat<T>(...a: Array<T | readonly T[]>): T[]
    export function concat(...a: unknown[]): unknown[]

    export function each<K, V, C = undefined>(
        x: Iterable<Tuple<K, V>>,
        fx: (this: C, k: K, v: V, i: number) => unknown,
        ctx?: C,
    ): C

    export function each<T extends object, C = undefined>(
        x: T,
        fx: (this: C, k: keyof T, v: T[keyof T], i: number) => unknown,
        ctx?: C,
    ): C

    export class A<T = unknown> extends Array<T> {
        constructor(...items: T[])

        head: T | undefined
        tail: T | undefined
        size: number

        has(x: T): boolean
        each<C = this>(
            fx: (this: C, value: T, index: number, array: this) => unknown,
            ctx?: C,
        ): C
        where(query: AQuery<T>, ctx?: unknown, sym?: symbol): A<T>
        rm(query: AQuery<T>, ctx?: unknown, sym?: symbol): A<T>

        static of<T>(...items: T[]): A<T>
        static uniq<T>(a: Iterable<T>): A<T>
        static fill<T = number>(n: number, fx?: (i: number) => T): A<T>
        static prop<K extends PropertyKey>(k: K): <T extends Record<K, unknown>>(x: T) => T[K]

        static pre<T>(query: AQuery<T>, any?: symbol): FQuery<T>

        static where<T>(
            it: ArrayLike<T>,
            query: AQuery<T>,
            ctx?: unknown,
            sym?: symbol
        ): A<T>

        static where<T>(
            sym: symbol,
            it: ArrayLike<T>,
            query: AQuery<T>,
            ctx?: unknown
        ): A<T>

        static rm<T>(it: T[], query: AQuery<T>, ctx?: unknown, sym?: symbol): A<T>
        static rm<T>(sym: symbol, it: T[], query: AQuery<T>, ctx?: unknown): A<T>
    }

    export function random(): number
    export function random(max: number): number
    export function random(min: number, max: number): number

    export function Is(x: unknown): boolean
    export function Is<T>(y: Ctor<T>, x: unknown): x is T
    export function Is(x: unknown, ...y: Array<Ctor | Function>): boolean

    export namespace Is {
        export function t(x: unknown): string
        export function n(x: unknown): x is number
        export function N(x: unknown): x is number
        export function a(x: unknown): x is unknown[]
        export function B(x: unknown): x is Buffer
        export function p(x: unknown): x is PromiseLike<unknown>
        export function u<T>(x: T)   : x is NonNullable<T>
        export function x(x: unknown): x is object | Function
        export function b(x: unknown): x is boolean
        export function s(x: unknown): x is string
        export function S(x: unknown): x is symbol
        export function f(x: unknown): x is Function
        export function o(x: unknown): x is object
        export function O(x: unknown): boolean
        export function i(x: unknown): x is Iterable<unknown>
        export function I<T>(y: Ctor<T>, x: unknown): x is T
        export function F<T>(y: Ctor<T>, x: unknown): x is T
        export function T(y: string, x: unknown): boolean
        export function any(x: unknown, ...y: Array<Ctor | Function>): boolean

        export const not: {
            (x: unknown): boolean
            <T>(y: Ctor<T>, x: unknown): x is T
            (x: unknown, ...y: Array<Ctor | Function>): boolean

            t(x: unknown): boolean
            n(x: unknown): boolean
            N(x: unknown): boolean
            a(x: unknown): boolean
            B(x: unknown): boolean
            p(x: unknown): boolean
            u(x: unknown): boolean
            x(x: unknown): boolean
            b(x: unknown): boolean
            s(x: unknown): boolean
            S(x: unknown): boolean
            f(x: unknown): boolean
            o(x: unknown): boolean
            i(x: unknown): boolean

            I<T>(y: Ctor<T>, x: unknown): boolean
            F<T>(y: Ctor<T>, x: unknown): boolean

            T(y: string, x: unknown): boolean
            any(x: unknown, ...y: Array<Ctor | Function>): boolean
        }
    }

    export type Fx = (...a: unknown[]) => unknown

    export class Fail extends Error {
        name: string
        code: number

        constructor()
        constructor(msg: string, cause?: unknown, start?: Fx)
        constructor(code: number, msg?: string, cause?: unknown, start?: Fx)

        static is(x: unknown): x is Fail
        static from(e: unknown, code?: number): Fail

        static of(): Fail
        static of(msg: string, cause?: unknown, start?: Fx): Fail
        static of(code: number, msg?: string, cause?: unknown, start?: Fx): Fail

        static deny(): Promise<never>
        static deny(msg: string, cause?: unknown, start?: Fx): Promise<never>
        static deny(code: number, msg?: string, cause?: unknown, start?: Fx): Promise<never>

        static raise(): never
        static raise(msg: string, cause?: unknown, start?: Fx): never
        static raise(code: number, msg?: string, cause?: unknown, start?: Fx): never

        static ok(x: unknown): true
        static ok(x: unknown, msg?: string, cause?: unknown, start?: Fx): true
        static ok(x: unknown, code: number, msg?: string, cause?: unknown, start?: Fx): true

        static no(x: unknown): false
        static no(x: unknown, msg?: string, cause?: unknown, start?: Fx): false
        static no(x: unknown, code: number, msg?: string, cause?: unknown, start?: Fx): false
    }

    export class O extends Object {
        static readonly o: Record<PropertyKey, any>

        static define: typeof Object.defineProperty
        static defines: typeof Object.defineProperties
        static descriptor: typeof Object.getOwnPropertyDescriptor
        static descriptors: typeof Object.getOwnPropertyDescriptors
        static symbols: typeof Object.getOwnPropertySymbols
        static names: typeof Object.getOwnPropertyNames
        static from: typeof Object.fromEntries
        static own: typeof Object.hasOwn

        static tuple<K = string, V = unknown>(x: Iterable<Tuple<K, V>> | Record<string, V>): Iterable<Tuple<K, V>>

        static of<V = unknown>(x: Iterable<Tuple<PropertyKey, V>>): Record<PropertyKey, V>
        static ƒ<T extends object = Record<PropertyKey, unknown>>(...a: object[]): T
        static use<T extends object, S extends object>(target: T, source: S): T & S
        static use<T extends object>(...argv: unknown[]): T

        static alias<T extends object>(
            src: T,
            alias: string | PropertyKey | PropertyKey[],
            ...trg: object[]
        ): T | object
    }

    /** deep: sets null prototype on plain objects, or on all objects when `any` */
    export function nil<T>(x: T, any?: boolean): T

    /** `dig(o, 'a.b.c', fallback)`, fallback when any key is null or undefined */
    export function dig<T = any>(ctx: unknown, path: string, flbck?: T): T

    export function raw(s: { raw: readonly string[] }, a?: any[], fn?: (x: any) => string): string
    export function raw(s: string, a?: any[], fn?: (x: any) => string): string

    export function Rx(s: { raw: readonly string[] }, ...a: any[]): RegExp
    export function Rx(s: string, ...a: any[]): RegExp

    export type TRx = typeof Rx
    export type TRw = typeof raw
}

declare module 'garage/constants' {
    export type Method =     | 'ACL'
        | 'BASELINE-CONTROL' | 'OPTIONS'
        | 'BIND'             | 'ORDERPATCH'
        | 'CHECKIN'          | 'PATCH'
        | 'CHECKOUT'         | 'POST'
        | 'CONNECT'          | 'PRI'
        | 'COPY'             | 'PROPFIND'
        | 'DELETE'           | 'PROPPATCH'
        | 'GET'              | 'PUT'
        | 'HEAD'             | 'REBIND'
        | 'LABEL'            | 'REPORT'
        | 'LINK'             | 'SEARCH'
        | 'LOCK'             | 'TRACE'
        | 'MERGE'            | 'UNBIND'
        | 'MKACTIVITY'       | 'UNCHECKOUT'
        | 'MKCALENDAR'       | 'UNLINK'
        | 'MKCOL'            | 'UNLOCK'
        | 'MKREDIRECTREF'    | 'UPDATE'
        | 'MKWORKSPACE'      | 'UPDATEREDIRECTREF'
        | 'MOVE'             | 'VERSION-CONTROL'

    export interface MethodList {
        readonly length: number
        readonly [key: number]: Method
        readonly has: (method: string) => boolean
    }

    export type HeaderValue = string | HeaderBag

    export interface HeaderBag {
        readonly [key: string]: HeaderValue
    }

    export interface Header extends HeaderBag {
        readonly PATH: ':path'
        readonly METHOD: ':method'
        readonly STATUS: ':status'
        readonly SCHEME: ':scheme'
        readonly PROTOCOL: ':protocol'
        readonly AUTHORITY: ':authority'

        readonly UPGRADE: {
            readonly UPGRADE: 'upgrade'
            readonly INSECURE: { readonly REQUESTS: 'upgrade-insecure-requests' }
        }
        readonly upgrade: 'upgrade'

        readonly accept: 'accept'
        readonly ACCEPT: {
            readonly ACCEPT: 'accept'
            readonly ENCODING: 'accept-encoding'
            readonly LANGUAGE: 'accept-language'
            readonly RANGES: 'accept-ranges'
            readonly CHARSET: 'accept-charset'
        }

        readonly ACCESS: {
            readonly CONTROL: {
                readonly ALLOW: {
                    readonly ORIGIN: 'access-control-allow-origin'
                    readonly HEADERS: 'access-control-allow-headers'
                    readonly METHODS: 'access-control-allow-methods'
                    readonly CREDENTIALS: 'access-control-allow-credentials'
                }
                readonly REQUEST: {
                    readonly METHOD: 'access-control-request-method'
                    readonly HEADERS: 'access-control-request-headers'
                }
                readonly EXPOSE: { readonly HEADERS: 'access-control-expose-headers' }
                readonly MAX: { readonly AGE: 'access-control-max-age' }
            }
        }

        readonly CONTENT: {
            readonly MD5: 'content-md5'
            readonly TYPE: 'content-type'
            readonly RANGE: 'content-range'
            readonly LENGTH: 'content-length'
            readonly ENCODING: 'content-encoding'
            readonly LANGUAGE: 'content-language'
            readonly LOCATION: 'content-location'
            readonly DISPOSITION: 'content-disposition'
            readonly SECURITY: { readonly POLICY: 'content-security-policy' }
        }

        readonly PROXY: {
            readonly AUTHENTICATE: 'proxy-authenticate'
            readonly AUTHORIZATION: 'proxy-authorization'
            readonly CONNECTION: 'proxy-connection'
        }

        readonly IF: {
            readonly UNMODIFIED: { readonly SINCE: 'if-unmodified-since' }
            readonly MODIFIED: { readonly SINCE: 'if-modified-since' }
            readonly NONE: { readonly MATCH: 'if-none-match' }
            readonly RANGE: 'if-range'
            readonly MATCH: 'if-match'
        }

        readonly X: {
            readonly CONTENT_TYPE_OPTIONS: 'x-content-type-options'
            readonly FRAME_OPTIONS: 'x-frame-options'
            readonly XSS_PROTECTION: 'x-xss-protection'
            readonly FORWARDED_FOR: 'x-forwarded-for'
        }

        readonly CACHE: { readonly CONTROL: 'cache-control' }
        readonly ALT: { readonly SVC: 'alt-svc' }
        readonly KEEP: { readonly ALIVE: 'keep-alive' }
        readonly LAST: { readonly MODIFIED: 'last-modified' }
        readonly MAX: { readonly FORWARDS: 'max-forwards' }
        readonly RETRY: { readonly AFTER: 'retry-after' }
        readonly SET: { readonly COOKIE: 'set-cookie' }
        readonly USER: { readonly AGENT: 'user-agent' }
        readonly TRANSFER: { readonly ENCODING: 'transfer-encoding' }
        readonly STRICT: { readonly TRANSPORT: { readonly SECURITY: 'strict-transport-security' }}
        readonly TIMING: { readonly ALLOW: { readonly ORIGIN: 'timing-allow-origin' }}

        readonly AGE: 'age'
        readonly ALLOW: 'allow'
        readonly AUTHORIZATION: 'authorization'
        readonly CONNECTION: 'connection'
        readonly COOKIE: 'cookie'
        readonly DATE: 'date'
        readonly DNT: 'dnt'
        readonly EARLY_DATA: 'early-data'
        readonly ETAG: 'etag'
        readonly EXPECT: 'expect'
        readonly EXPECT_CT: 'expect-ct'
        readonly EXPIRES: 'expires'
        readonly FORWARDED: 'forwarded'
        readonly FROM: 'from'
        readonly HOST: 'host'
        readonly HTTP2_SETTINGS: 'http2-settings'
        readonly LINK: 'link'
        readonly LOCATION: 'location'
        readonly ORIGIN: 'origin'
        readonly PREFER: 'prefer'
        readonly PRIORITY: 'priority'
        readonly PURPOSE: 'purpose'
        readonly RANGE: 'range'
        readonly REFERER: 'referer'
        readonly REFRESH: 'refresh'
        readonly SERVER: 'server'
        readonly TE: 'te'
        readonly TK: 'tk'
        readonly TRAILER: 'trailer'
        readonly VARY: 'vary'
        readonly VIA: 'via'
        readonly WARNING: 'warning'
        readonly WWW_AUTHENTICATE: 'www-authenticate'
    }

    export type StatusCode =
        | 100 | 101 | 102 | 103
        | 200 | 201 | 202 | 203 | 204 | 205 | 206 | 207 | 208 | 226
        | 300 | 301 | 302 | 303 | 304 | 305 | 307 | 308
        | 400 | 401 | 402 | 403 | 404 | 405 | 406 | 407 | 408 | 409
        | 410 | 411 | 412 | 413 | 414 | 415 | 416 | 417 | 418 | 421
        | 422 | 423 | 424 | 425 | 426 | 428 | 429 | 431 | 451
        | 500 | 501 | 502 | 503 | 504 | 505 | 506 | 507 | 508 | 509 | 510 | 511

    export type ErrorStatusCode =
        | 400 | 401 | 402 | 403 | 404 | 405 | 406 | 407 | 408 | 409
        | 410 | 411 | 412 | 413 | 414 | 415 | 416 | 417 | 418 | 421
        | 422 | 423 | 424 | 425 | 426 | 428 | 429 | 431 | 451
        | 500 | 501 | 502 | 503 | 504 | 505 | 506 | 507 | 508 | 509 | 510 | 511

    export type StatusErr = Pick<Status, ErrorStatusCode>

    export interface Status {
        readonly [key: number]: string
        readonly 100: 'continue'
        readonly 101: 'switching protocols'
        readonly 102: 'processing'
        readonly 103: 'early hints'
        readonly 200: 'ok'
        readonly 201: 'created'
        readonly 202: 'accepted'
        readonly 203: 'non authoritative information'
        readonly 204: 'no content'
        readonly 205: 'reset content'
        readonly 206: 'partial content'
        readonly 207: 'multi status'
        readonly 208: 'already reported'
        readonly 226: 'im used'
        readonly 300: 'multiple choices'
        readonly 301: 'moved permanently'
        readonly 302: 'found'
        readonly 303: 'see other'
        readonly 304: 'not modified'
        readonly 305: 'use proxy'
        readonly 307: 'temporary redirect'
        readonly 308: 'permanent redirect'
        readonly 400: 'bad request'
        readonly 401: 'unauthorized'
        readonly 402: 'payment required'
        readonly 403: 'forbidden'
        readonly 404: 'not found'
        readonly 405: 'method not allowed'
        readonly 406: 'not acceptable'
        readonly 407: 'proxy authentication required'
        readonly 408: 'request timeout'
        readonly 409: 'conflict'
        readonly 410: 'gone'
        readonly 411: 'length required'
        readonly 412: 'precondition failed'
        readonly 413: 'payload too large'
        readonly 414: 'uri too long'
        readonly 415: 'unsupported media type'
        readonly 416: 'range not satisfiable'
        readonly 417: 'expectation failed'
        readonly 418: 'teapot'
        readonly 421: 'misdirected request'
        readonly 422: 'unprocessable entity'
        readonly 423: 'locked'
        readonly 424: 'failed dependency'
        readonly 425: 'too early'
        readonly 426: 'upgrade required'
        readonly 428: 'precondition required'
        readonly 429: 'too many requests'
        readonly 431: 'request header fields too large'
        readonly 451: 'unavailable for legal reasons'
        readonly 500: 'internal server error'
        readonly 501: 'not implemented'
        readonly 502: 'bad gateway'
        readonly 503: 'service unavailable'
        readonly 504: 'gateway timeout'
        readonly 505: 'http version not supported'
        readonly 506: 'variant also negotiates'
        readonly 507: 'insufficient storage'
        readonly 508: 'loop detected'
        readonly 509: 'bandwidth limit exceeded'
        readonly 510: 'not extended'
        readonly 511: 'network authentication required'
    }

    export type Mime = Record<string, string> & {
        readonly 'application/x-font-bdf': 'application/x-font-bdf'
        readonly 'application/x-font-otf': 'application/x-font-otf'
        readonly 'application/x-font-pcf': 'application/x-font-pcf'
        readonly 'application/x-font-snf': 'application/x-font-snf'
        readonly 'application/x-font-ttf': 'application/x-font-ttf'
        readonly 'application/font-woff' : 'application/font-woff'
        readonly 'application/font-woff2': 'application/font-woff2'

        readonly 'image/jpeg'     : 'image/jpeg'
        readonly 'image/gif'      : 'image/gif'
        readonly 'image/png'      : 'image/png'
        readonly 'image/svg+xml'  : 'image/svg+xml'
        readonly 'image/webp'     : 'image/webp'
        readonly 'image/x-icon'   : 'image/x-icon'

        readonly 'text/plain'       : 'text/plain'
        readonly 'text/html'        : 'text/html'
        readonly 'text/xml'         : 'text/xml'
        readonly 'text/css'         : 'text/css'
        readonly 'text/csv'         : 'text/csv'
        readonly 'text/x-markdown'  : 'text/x-markdown'
        readonly 'text/event-stream': 'text/event-stream'

        readonly 'application/zip'         : 'application/zip'
        readonly 'application/octet-stream': 'application/octet-stream'

        readonly 'application/json'      : 'application/json'
        readonly 'application/ld+json'   : 'application/ld+json'
        readonly 'application/javascript': 'application/javascript'
        readonly 'application/wasm'      : 'application/wasm'
        readonly 'model/gltf-binary'     : 'model/gltf-binary'
        readonly 'model/gltf+json'       : 'model/gltf+json'
        readonly 'video/mp4'             : 'video/mp4'


        readonly 'application/x-www-form-urlencoded': 'application/x-www-form-urlencoded'
        readonly 'multipart/form-data'              : 'multipart/form-data'

        readonly multipart: 'multipart/form-data'
        readonly form     : 'multipart/form-data'

        readonly url   : 'application/x-www-form-urlencoded'
        readonly query : 'application/x-www-form-urlencoded'

        readonly zip   : 'application/zip'
        readonly tar   : 'application/zip'

        readonly js    : 'application/javascript'
        readonly mjs   : 'application/javascript'
        readonly wasm  : 'application/wasm'
        readonly glb   : 'model/gltf-binary'
        readonly gltf  : 'model/gltf+json'
        readonly json  : 'application/json'
        readonly map   : 'application/json'
        readonly jsonld: 'application/ld+json'

        readonly dmg   : 'application/octet-stream'
        readonly img   : 'application/octet-stream'
        readonly iso   : 'application/octet-stream'
        readonly bin   : 'application/octet-stream'
        readonly buffer: 'application/octet-stream'

        readonly bdf   : 'application/x-font-bdf'
        readonly otf   : 'application/x-font-otf'
        readonly pcf   : 'application/x-font-pcf'
        readonly snf   : 'application/x-font-snf'
        readonly ttc   : 'application/x-font-ttf'
        readonly ttf   : 'application/x-font-ttf'
        readonly woff  : 'application/font-woff'
        readonly woff2 : 'application/font-woff2'

        readonly jpeg  : 'image/jpeg'
        readonly jpg   : 'image/jpeg'
        readonly gif   : 'image/gif'
        readonly png   : 'image/png'
        readonly svg   : 'image/svg+xml'
        readonly svgz  : 'image/svg+xml'
        readonly webp  : 'image/webp'
        readonly ico   : 'image/x-icon'

        readonly txt   : 'text/plain'
        readonly text  : 'text/plain'
        readonly html  : 'text/html'
        readonly xml   : 'text/xml'
        readonly css   : 'text/css'
        readonly csv   : 'text/csv'
        readonly md    : 'text/x-markdown'
        readonly sse   : 'text/event-stream'

        readonly mp4   : 'video/mp4'
    }

    export const METHOD: MethodList
    export const HEADER: Header
    export const STATUS: Status
    export const STATUS_ERR: StatusErr
    export const MIME: Mime
}
