# mf-node-ssr-chunk-retry-bug-repro

One webpack remote exposes an async chunk. A loopback HTTP server truncates the first response for that chunk and serves the full file on later requests. The first `loadRemote()` fails. On the pinned release, the retry returns the same error and the server records only one GET.

## GitHub Actions

Open the Actions tab and select the latest **Reproduce SSR chunk retry** run. The job summary shows the HTTP requests and both load results. A successful workflow means it observed the known bug.

## Run locally or in a Codespace

Use Node.js 22.13.1.

```sh
npm ci --ignore-scripts
npm run repro
```

The script exits with a failed assertion when the retry skips the second GET.
