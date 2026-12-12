import http from 'node:http';
import { buildApp, type AppRuntime } from '../apps/server/dist/index.js';

let runtimePromise: Promise<AppRuntime> | null = null;

function getRuntime(): Promise<AppRuntime> {
  if (!runtimePromise) {
    runtimePromise = buildApp({ nodeEnv: process.env.NODE_ENV || 'production' }).then(async (rt) => {
      await rt.app.ready();
      return rt;
    });
  }
  return runtimePromise;
}

const server = http.createServer((req, res) => {
  void getRuntime()
    .then((rt) => {
      rt.app.server.emit('request', req, res);
    })
    .catch((err) => {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: (err as Error).message }));
    });
});

server.on('upgrade', (req, socket, head) => {
  void getRuntime()
    .then((rt) => rt.handleUpgrade(req, socket, head))
    .catch(() => {
      socket.destroy();
    });
});

export default server;
