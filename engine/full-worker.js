// Stockfish.js asks for a sibling .wasm file when its worker has no URL
// fragment. Supply the already assembled module, even on an offline launch.
(() => {
  const moduleURL = new URL(self.name);
  if (moduleURL.protocol !== 'blob:' || moduleURL.origin !== self.location.origin) {
    throw new Error('Expected a local Stockfish module');
  }
  const wasm = new URL('./full-worker.wasm', self.location.href).href;
  const load = self.fetch.bind(self);
  self.fetch = (input, init) => {
    if (input !== wasm) return load(input, init);
    self.fetch = load;
    return load(moduleURL.href, init);
  };
  importScripts('./stockfish-19-single.js');
})();
