// E2E 用的假图床：本地回环 HTTP 服务，按路径模拟不同结果。与 fake-scp 同一模式——
// 真实代码路径打到真实服务上，只有服务端是假的。
// CORS 头是给页面 fetch 的替身用的：真实上传走 Node 的 http 模块，不受 CORS 约束。
import http from 'node:http'
import type { AddressInfo } from 'node:net'

export type ImageHostServer = {
  url: (path?: string) => string
  close: () => Promise<void>
}

// POST /ok          → 200，兰空风格的 data.links.url
// POST /plain       → 200，{ url }
// POST /no-address  → 200，返回里没有可识别的图片地址
// POST /unauthorized → 401
// POST /auth-then-ok → 第一次 401，之后 200（覆盖「回车重试」）
// POST /flaky       → 第一次直接断开连接（网络失败），之后 200
export async function startFakeImageHost(): Promise<ImageHostServer> {
  const flakySeen = new Set<string>()
  const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader('Access-Control-Allow-Headers', '*')
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
    if (req.method === 'OPTIONS') {
      res.writeHead(204)
      res.end()
      return
    }
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const json = (payload: object, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(payload))
      }
      switch (req.url) {
        case '/ok':
          json({ code: 200, data: { links: { url: 'https://img.example.com/i/abc.png' } } })
          return
        case '/plain':
          json({ url: '/i/plain.png' })
          return
        case '/no-address':
          json({ code: 200, message: '上传成功' })
          return
        case '/unauthorized':
          json({ message: 'Unauthorized' }, 401)
          return
        case '/auth-then-ok': {
          const authorized = flakySeen.has('auth')
          flakySeen.add('auth')
          if (!authorized) {
            json({ message: 'Unauthorized' }, 401)
            return
          }
          json({ data: { links: { url: 'https://img.example.com/i/after-retry.png' } } })
          return
        }
        case '/flaky': {
          // 同一个浏览器会话里第一次断开连接，之后正常响应，覆盖「网络失败 → 回车重试」。
          const seen = flakySeen.has('seen')
          flakySeen.add('seen')
          if (!seen) {
            res.destroy()
            return
          }
          json({ data: { url: 'https://img.example.com/i/retry-ok.png' } })
          return
        }
        default:
          json({ message: 'not found' }, 404)
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: (path = '/ok') => `http://127.0.0.1:${port}${path}`,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())))
  }
}
