import nginxTemplate from '../../nginx/default.conf.template?raw'

function apiLocationBlock(): string {
  const match = /location \/api\/ \{([\s\S]*?)\n\s*\}\r?\n/.exec(nginxTemplate)
  if (match?.[1] === undefined) throw new Error('no `location /api/` block in the nginx template')
  return match[1]
}

describe('nginx /api proxy', () => {
  it('forwards requests as keep-alive, so large API responses arrive whole', () => {
    // prod's ingress truncates responses past ~64 KB when the request says
    // "Connection: close" (nginx's default), which broke large roster previews.
    const block = apiLocationBlock()
    expect(block).toMatch(/proxy_http_version 1\.1;/)
    expect(block).toMatch(/proxy_set_header Connection "";/)
  })
})
