// ============================================================================
// Real-time classroom telemetry hub (plain WebSocket, `ws` package)
// ----------------------------------------------------------------------------
// Created with `noServer` so it can share an HTTP server with other modules:
// inside unisole-engine, Socket.IO owns /socket.io/* upgrades and this hub
// takes the rest (the engine passes a `shouldHandle` filter). Standalone it
// takes every upgrade, as before the merge.
// ============================================================================

const { WebSocketServer } = require('ws');

function createRealtime({ originPolicy } = {}) {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set();

  function broadcast(data) {
    const messageStr = JSON.stringify(data);
    for (const client of clients) {
      if (client.readyState === 1) client.send(messageStr); // OPEN
    }
  }

  wss.on('connection', (ws) => {
    clients.add(ws);
    console.log(`[SCHOOL][WEBSOCKET] Client connected. Total active streams: ${clients.size}`);

    ws.send(JSON.stringify({
      type: 'CONNECTION_ESTABLISHED',
      message: 'Connected to HAPS-AI Real-Time Telemetry Stream Bus',
      timestamp: new Date().toISOString()
    }));

    // Student telemetry over WebSocket is broadcast to all connected teacher screens.
    ws.on('message', (messageRaw) => {
      try {
        const msg = JSON.parse(messageRaw.toString());
        console.log(`[SCHOOL][WEBSOCKET INCOMING] Type: ${msg.type} from student ${msg.studentId || 'anon'}`);
        broadcast({ ...msg, broadcastTime: new Date().toISOString() });
      } catch (err) {
        console.error('[SCHOOL][WEBSOCKET MSG PARSE ERROR]', err.message);
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      console.log(`[SCHOOL][WEBSOCKET] Client disconnected. Remaining: ${clients.size}`);
    });
  });

  // Listen for HTTP upgrades on `server`. `shouldHandle(req)` returning false
  // leaves the upgrade to another listener (e.g. Socket.IO).
  function attach(server, { shouldHandle } = {}) {
    server.on('upgrade', (req, socket, head) => {
      if (typeof shouldHandle === 'function' && !shouldHandle(req)) return;
      // Browsers send Origin on WebSocket handshakes; apply the same rule as CORS.
      if (originPolicy && !originPolicy.isAllowed(req.headers.origin)) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  function close() {
    try { wss.clients.forEach(c => c.terminate()); } catch (e) { /* ignore */ }
    try { wss.close(); } catch (e) { /* ignore */ }
  }

  return { wss, broadcast, attach, close, activeCount: () => clients.size };
}

module.exports = { createRealtime };
