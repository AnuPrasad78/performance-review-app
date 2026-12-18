import template from '../nginx/default.conf.template?raw'

/** Every Content-Security-Policy the web server sends, in file order: the
    server-level header and the SPA fallback's copy, which replaces it for
    the app shell (nginx's add_header does not inherit into a location that
    sets its own). */
function policies(): string[] {
  return [...template.matchAll(/add_header Content-Security-Policy "([^"]+)"/g)].map(
    (match) => match[1] ?? '',
  )
}

function directive(policy: string, name: string): string[] {
  const entry = policy
    .split(';')
    .map((part) => part.trim().split(/\s+/))
    .find(([directiveName]) => directiveName === name)
  return entry?.slice(1) ?? []
}

describe('nginx Content-Security-Policy', () => {
  it('is sent identically at the server level and on the app shell', () => {
    const found = policies()
    expect(found).toHaveLength(2)
    expect(found[0]).toBe(found[1])
  })

  it('lets the document preview frame a fetched PDF and show a fetched image', () => {
    // The preview renders the downloaded bytes from a blob: object URL.
    for (const policy of policies()) {
      expect(directive(policy, 'frame-src')).toContain('blob:')
      expect(directive(policy, 'img-src')).toContain('blob:')
    }
  })

  it('keeps plugins and third-party framing shut', () => {
    for (const policy of policies()) {
      expect(directive(policy, 'object-src')).toEqual(["'none'"])
      expect(directive(policy, 'frame-ancestors')).toEqual(["'none'"])
      expect(directive(policy, 'frame-src')).toEqual(['blob:'])
    }
  })
})
