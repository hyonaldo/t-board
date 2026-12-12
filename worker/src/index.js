// T-Board 작전판 실시간 상태 동기화용 Cloudflare Worker (KV 기반)
const STATE_KEY = 'board:default'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  })
}

export default {
  async fetch(request, env) {
    // CORS 프리플라이트 처리
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(request.url)
    if (url.pathname !== '/state') {
      return jsonResponse({ error: 'Not Found' }, 404)
    }

    // 최신 작전판 상태 조회
    if (request.method === 'GET') {
      const raw = await env.T_BOARD_KV.get(STATE_KEY)
      if (!raw) {
        return jsonResponse({ players: null, updatedAt: 0 })
      }
      return new Response(raw, {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': 'application/json; charset=utf-8',
        },
      })
    }

    // 작전판 상태 저장
    if (request.method === 'PUT') {
      let body
      try {
        body = await request.json()
      } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400)
      }

      if (!body || !Array.isArray(body.players)) {
        return jsonResponse({ error: 'players array required' }, 400)
      }

      const payload = {
        players: body.players,
        updatedAt: Date.now(),
      }
      await env.T_BOARD_KV.put(STATE_KEY, JSON.stringify(payload))
      return jsonResponse({ ok: true, updatedAt: payload.updatedAt })
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405)
  },
}
