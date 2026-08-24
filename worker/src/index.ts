/**
 * Optional proxy for Rhythm.
 *
 * Point Settings → Proxy at this Worker's URL and the Anthropic key stays here
 * instead of in the browser. The Worker forwards the Messages API surface the
 * app uses and, if you wire up a transcription provider, exposes /transcribe
 * for audio that live speech recognition could not handle.
 *
 *   cd worker && npm install
 *   npx wrangler secret put ANTHROPIC_API_KEY
 *   npx wrangler deploy
 */

export interface Env {
  /** Required. `npx wrangler secret put ANTHROPIC_API_KEY` */
  ANTHROPIC_API_KEY: string
  /**
   * Optional comma-separated origin allowlist. Set this once the app is
   * deployed — without it the Worker answers any origin, which means anyone
   * who finds the URL can spend your credits.
   */
  ALLOWED_ORIGINS?: string
  /** Optional shared secret; the app sends it as the Authorization bearer. */
  SHARED_SECRET?: string
  /** Optional OpenAI-compatible transcription endpoint for /transcribe. */
  TRANSCRIBE_URL?: string
  TRANSCRIBE_API_KEY?: string
  TRANSCRIBE_MODEL?: string
}

const ANTHROPIC_BASE = 'https://api.anthropic.com'

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  const allowOrigin = allowed.length === 0 ? '*' : origin && allowed.includes(origin) ? origin : ''

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'content-type, authorization, anthropic-version, anthropic-beta, x-api-key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function json(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'content-type': 'application/json' },
  })
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin')
    const cors = corsHeaders(env, origin)
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    if (!cors['Access-Control-Allow-Origin']) {
      return json({ error: { message: 'Origin not allowed.' } }, 403, cors)
    }

    if (env.SHARED_SECRET) {
      const auth = request.headers.get('Authorization') ?? ''
      if (auth !== `Bearer ${env.SHARED_SECRET}`) {
        return json({ error: { message: 'Unauthorized.' } }, 401, cors)
      }
    }

    if (url.pathname === '/transcribe' && request.method === 'POST') {
      return transcribe(request, env, cors)
    }

    // Everything else is forwarded to the Messages API. The SDK in the app
    // calls /v1/messages against this Worker's base URL.
    if (!url.pathname.startsWith('/v1/')) {
      return json({ error: { message: 'Not found.' } }, 404, cors)
    }
    if (request.method !== 'POST') {
      return json({ error: { message: 'Method not allowed.' } }, 405, cors)
    }

    const upstream = await fetch(`${ANTHROPIC_BASE}${url.pathname}${url.search}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': request.headers.get('anthropic-version') ?? '2023-06-01',
        ...(request.headers.get('anthropic-beta')
          ? { 'anthropic-beta': request.headers.get('anthropic-beta')! }
          : {}),
      },
      body: await request.text(),
    })

    // Stream the response through unchanged so SDK error handling still works.
    const headers = new Headers(upstream.headers)
    for (const [k, v] of Object.entries(cors)) headers.set(k, v)
    headers.delete('content-encoding')
    return new Response(upstream.body, { status: upstream.status, headers })
  },
}

/**
 * Forwards recorded audio to an OpenAI-compatible transcription endpoint and
 * returns `{ text }`. Only used when live speech recognition is unavailable.
 */
async function transcribe(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!env.TRANSCRIBE_URL || !env.TRANSCRIBE_API_KEY) {
    return json(
      { error: { message: 'Transcription is not configured on this proxy. Set TRANSCRIBE_URL and TRANSCRIBE_API_KEY.' } },
      501,
      cors,
    )
  }

  const inbound = await request.formData()
  const audio = inbound.get('audio')
  if (!audio || typeof audio === 'string') {
    return json({ error: { message: 'Expected an "audio" file field.' } }, 400, cors)
  }

  const form = new FormData()
  form.append('file', audio, 'capture.webm')
  form.append('model', env.TRANSCRIBE_MODEL ?? 'whisper-1')

  const upstream = await fetch(env.TRANSCRIBE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.TRANSCRIBE_API_KEY}` },
    body: form,
  })

  if (!upstream.ok) {
    return json({ error: { message: `Transcription upstream failed: ${await upstream.text()}` } }, upstream.status, cors)
  }

  const data = (await upstream.json()) as { text?: string }
  return json({ text: data.text ?? '' }, 200, cors)
}
