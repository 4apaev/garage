// @ts-check

/**
 * @param  { ...(MWare | MWare[]) } middleware
 * @return { MWare }
 */
export default function compose(...middleware) {
    const mware = middleware.flat()
    /**
     * @param { Req } rq
     * @param { Res } rs
     * @param { Next } next
     */
    return async function (rq, rs, next) {
        let dispatch = () => next?.()
        for (let i = mware.length - 1; i >= 0; i--) {
            const mw   = mware[ i ]
            const rest = dispatch
            dispatch = async () => mw.call(this, rq, rs, rest)
        }
        return dispatch()
    }
}

/**
 * @typedef { import('garage').Next } Next
 * @typedef { import('garage').MWare } MWare
 * @typedef { import('garage').Req } Req
 * @typedef { import('garage').Res } Res
 */
