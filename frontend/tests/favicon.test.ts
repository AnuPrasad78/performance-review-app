import shell from '../index.html?raw'

const iconAssets = import.meta.glob('../src/assets/*.png')

describe('app shell', () => {
  it('is titled MyPerformance Hub', () => {
    expect(/<title>([^<]*)<\/title>/.exec(shell)?.[1]).toBe('MyPerformance Hub')
  })

  it('links the Emids mark as its favicon, which ships in the build', () => {
    const href = /<link rel="icon" type="image\/png" href="([^"]+)"/.exec(shell)?.[1]
    expect(href).toBe('/src/assets/emids-favicon.png')
    expect(Object.keys(iconAssets)).toContain('../src/assets/emids-favicon.png')
  })
})
