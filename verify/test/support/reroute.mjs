// Test support, loaded with --import in front of bin/cli.js (test/check.test.js): the public https name the test uses is
// carried to the local server of the test (PAZAIR_TEST_ORIGIN); any other address is refused, so a test never leaves
// the machine. The command line itself runs unchanged.
const from = 'https://tides.example-harbour.com', to = process.env.PAZAIR_TEST_ORIGIN, real = globalThis.fetch;
globalThis.fetch = (url, init) => (to && String(url).startsWith(`${from}/`)
  ? real(to + String(url).slice(from.length), init)
  : Promise.reject(new TypeError(`test: unexpected address ${url}`)));
