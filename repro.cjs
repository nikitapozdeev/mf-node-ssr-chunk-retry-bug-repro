const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { UniversalFederationPlugin } = require('@module-federation/node');
const { init } = require('@module-federation/runtime');
const webpack = require('webpack');

async function main() {
  const fixture = fs.mkdtempSync(path.join(__dirname, '.repro-'));
  const output = path.join(fixture, 'dist');
  const files = new Map();
  const chunkRequests = [];

  const server = http.createServer((req, res) => {
    const file = files.get(req.url);
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    
    if (req.url !== '/remoteEntry.js') {
      chunkRequests.push(req.url);
      console.log(`GET ${req.url} (#${chunkRequests.length})`);
      if (chunkRequests.length === 1) {
        // Send a valid header but close the response before the chunk is complete.
        res.writeHead(200, { 'Content-Length': file.length, Connection: 'close' });
        res.end(file.subarray(0, 16));
        return;
      }
    }

    res.end(file);
  });

  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    fs.writeFileSync(path.join(fixture, 'entry.cjs'), 'module.exports = {};\n');
    fs.writeFileSync(path.join(fixture, 'value.cjs'), 'module.exports = "loaded";\n');

    const compiler = webpack({
      context: fixture,
      mode: 'development',
      devtool: false,
      target: 'node',
      entry: './entry.cjs',
      output: { path: output, publicPath: origin + '/', chunkFilename: '[name].js' },
      plugins: [new UniversalFederationPlugin({
        name: 'remote',
        isServer: true,
        filename: 'remoteEntry.js',
        library: { type: 'commonjs-module', name: 'remote' },
        exposes: { './value': './value.cjs' },
      })],
    });

    try {
      const stats = await new Promise((resolve, reject) => {
        compiler.run((error, stats) => error ? reject(error) : resolve(stats));
      });
      assert(!stats.hasErrors(), stats.toString({ all: false, errors: true }));
    } finally {
      await new Promise((resolve, reject) => compiler.close(error => error ? reject(error) : resolve()));
    }

    for (const file of fs.readdirSync(output)) {
      files.set('/' + file, fs.readFileSync(path.join(output, file)));
    }
    fs.rmSync(output, { recursive: true }); // Force the remote to load the chunk over HTTP.

    const host = init({ name: 'host', remotes: [{ name: 'remote', entry: origin + '/remoteEntry.js' }] });
    await assert.rejects(host.loadRemote('remote/value'), error => {
      console.log('First load:', error.code ?? error.message);
      return error.code === 'ECONNRESET';
    });

    assert.equal(chunkRequests.length, 1, 'The first load should hit the HTTP server once');

    let value;
    try {
      value = await host.loadRemote('remote/value');
      console.log('Retry:', value);
    } catch (error) {
      console.log('Retry:', error.code ?? error.message);
    }

    console.log('Total chunk requests:', chunkRequests.length);
    assert.equal(chunkRequests.length, 2, 'The retry should issue a new GET for the chunk');
    assert.equal(chunkRequests[1], chunkRequests[0], 'The retry should request the same URL');
    assert.equal(value, 'loaded');
    assert.equal(await host.loadRemote('remote/value'), 'loaded');
    assert.equal(chunkRequests.length, 2, 'A successfully loaded chunk should stay cached');
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(fixture, { recursive: true, force: true });
  }
}

const watchdog = setTimeout(() => {
  console.error('Reproduction timed out');
  process.exit(1);
}, 15_000);

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => clearTimeout(watchdog));
