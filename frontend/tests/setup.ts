import '@testing-library/jest-dom/vitest'

// jsdom does not implement scrolling. Pages that bring a flagged field into
// view would otherwise throw from an animation frame after the test ends,
// an unhandled error that can mask a real failure. Tests that care spy on it.
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = (): void => {}
}
