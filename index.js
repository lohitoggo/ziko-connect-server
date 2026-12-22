// Ziko Connect — Real-Time Dynamic WorldWave & WebRTC Relay Server
const http = require('http');
const WebSocket = require('ws');
const PORT = process.env.PORT || 8080;

// HTTP Health Check Endpoint to wake up Render Free Tier
const server = http.createServer((req, res) => {
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify({
    status: 'online',
    service: 'Ziko Connect Signaling Node',
    active_devices: activeClients.size
  }));
});

const wss = new WebSocket.Server({ server });
const activeClients = new Map(); // alias -> ws connection
const channelListeners = new Map(); // channel_id -> Set(ws)
const pendingOfflineMessages = new Map(); // target_id -> Array of pending offline messages

server.listen(PORT, () => {
  console.log(`[Ziko Connect Server] HTTP & WebSocket running on port ${PORT}`);
});

wss.on('connection', (ws) => {
  const registeredKeys = new Set();

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);

      switch (data.action) {
        case 'REGISTER':
        case 'REGISTER_DEVICE':
          const registerValue = String(data.ziko_number || data.id || data.uuid || '').trim().toUpperCase();
          if (registerValue) {
            const rawId = registerValue;
            const compactKey = rawId.replace(/[-@ ]/g, ''); // ZICYBER108

            const parts = rawId.split('-');

            activeClients.set(rawId, ws);
            activeClients.set(compactKey, ws);
            registeredKeys.add(rawId);
            registeredKeys.add(compactKey);

            if (parts.length >= 3) {
              const codename = parts[1]; // CYBER
              const pin = parts[2];      // 108
              const combo = `${codename}${pin}`; // CYBER108

              if (codename) { activeClients.set(codename, ws); registeredKeys.add(codename); }
              if (pin) { activeClients.set(pin, ws); registeredKeys.add(pin); }
              if (combo) { activeClients.set(combo, ws); registeredKeys.add(combo); }
            }

            // Flush pending offline messages for this device
            const keysToFlush = [rawId, compactKey, ...Array.from(registeredKeys)];
            for (const key of keysToFlush) {
              if (pendingOfflineMessages.has(key)) {
                const pendingList = pendingOfflineMessages.get(key);
                console.log(`[OFFLINE FLUSH] Delivering ${pendingList.length} pending messages to ${key}`);
                pendingList.forEach((msg) => {
                  ws.send(JSON.stringify(msg));
                });
                pendingOfflineMessages.delete(key);
              }
            }
          }
          console.log(`[REGISTERED] Device online: ${Array.from(registeredKeys).join(', ')}`);
          break;

        case 'E2EE_CHAT_MESSAGE':
          const rawTargetMsg = String(data.target_id || data.recipient_uuid || '').trim().toUpperCase();
          const compactTargetMsg = rawTargetMsg.replace(/[-@ ]/g, '');
          let targetWsMsg = activeClients.get(rawTargetMsg) || activeClients.get(compactTargetMsg);

          if (targetWsMsg && targetWsMsg.readyState === WebSocket.OPEN) {
            targetWsMsg.send(JSON.stringify(data));
          } else {
            // Queue in RAM for when target comes online
            if (!pendingOfflineMessages.has(rawTargetMsg)) {
              pendingOfflineMessages.set(rawTargetMsg, []);
            }
            pendingOfflineMessages.get(rawTargetMsg).push(data);
            console.log(`[OFFLINE QUEUE] Stored pending message for offline target: ${rawTargetMsg}`);
            ws.send(JSON.stringify({ action: 'TARGET_OFFLINE', target_id: rawTargetMsg, queued: true }));
          }
          break;

        case 'CALL_SIGNAL':
        case 'WEBRTC_CALL_SIGNAL':
          const rawTarget = String(data.target_id || data.recipient_uuid || '').trim().toUpperCase();
          const compactTarget = rawTarget.replace(/[-@ ]/g, '');

          let targetWs = activeClients.get(rawTarget) || activeClients.get(compactTarget);

          if (!targetWs && rawTarget.includes('-')) {
            const tParts = rawTarget.split('-');
            if (tParts.length >= 2) {
              targetWs = activeClients.get(tParts[1]) || activeClients.get(tParts[tParts.length - 1]);
            }
          }

          console.log(`[SIGNAL] Action: ${data.action}, Signal: ${data.signal}, From: ${data.from_id}, Target: ${rawTarget}, Match Found: ${!!targetWs}`);

          if (targetWs && targetWs.readyState === WebSocket.OPEN) {
            targetWs.send(JSON.stringify(data));
          } else {
            ws.send(JSON.stringify({ action: 'TARGET_OFFLINE', target_id: rawTarget }));
          }
          break;

        case 'JOIN_WORLDWAVE_CHANNEL':
          const channelId = data.channel_id || 'channel_108';
          if (!channelListeners.has(channelId)) {
            channelListeners.set(channelId, new Set());
          }
          channelListeners.get(channelId).add(ws);
          ws.channelId = channelId;

          const currentCount = channelListeners.get(channelId).size;
          const countPayload = JSON.stringify({
            action: 'CHANNEL_COUNT_UPDATE',
            channel_id: channelId,
            count: currentCount,
          });

          channelListeners.get(channelId).forEach((client) => {
            if (client.readyState === WebSocket.OPEN) {
              client.send(countPayload);
            }
          });
          break;

        case 'WORLDWAVE_LIVE_COMMENT':
        case 'WORLDWAVE_LIVE_REACTION':
          wss.clients.forEach((client) => {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(JSON.stringify(data));
            }
          });
          break;
      }
    } catch (err) {
      console.error('Error:', err);
    }
  });

  ws.on('close', () => {
    registeredKeys.forEach((key) => activeClients.delete(key));

    if (ws.channelId && channelListeners.has(ws.channelId)) {
      channelListeners.get(ws.channelId).delete(ws);
      const remainingCount = channelListeners.get(ws.channelId).size;
      const countPayload = JSON.stringify({
        action: 'CHANNEL_COUNT_UPDATE',
        channel_id: ws.channelId,
        count: remainingCount,
      });

      channelListeners.get(ws.channelId).forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(countPayload);
        }
      });
    }
  });
});
