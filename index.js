// Ziko Connect — Real-Time Dynamic WorldWave & WebRTC Relay Server
const WebSocket = require('ws');
const PORT = process.env.PORT || 8080;

const wss = new WebSocket.Server({ port: PORT });
const activeClients = new Map(); // alias -> ws connection
const channelListeners = new Map(); // channel_id -> Set(ws)

console.log(`[Ziko Connect Server] Running on port ${PORT}`);

wss.on('connection', (ws) => {
  const registeredKeys = new Set();

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);

      switch (data.action) {
        case 'REGISTER':
        case 'REGISTER_DEVICE':
          if (data.id) {
            const cleanId = String(data.id).trim().toUpperCase();
            const compactKey = cleanId.replace(/[-@ ]/g, '');
            activeClients.set(cleanId, ws);
            activeClients.set(compactKey, ws);
            registeredKeys.add(cleanId);
            registeredKeys.add(compactKey);
          }
          if (data.ziko_number) {
            const cleanNum = String(data.ziko_number).trim().toUpperCase();
            const compactNum = cleanNum.replace(/[-@ ]/g, '');
            activeClients.set(cleanNum, ws);
            activeClients.set(compactNum, ws);
            registeredKeys.add(cleanNum);
            registeredKeys.add(compactNum);
          }
          console.log(`[REGISTERED] Device online: ${Array.from(registeredKeys).join(', ')}`);
          break;

        case 'E2EE_CHAT_MESSAGE':
        case 'CALL_SIGNAL':
        case 'WEBRTC_CALL_SIGNAL':
          const rawTarget = String(data.target_id || data.recipient_uuid || '').trim().toUpperCase();
          const compactTarget = rawTarget.replace(/[-@ ]/g, '');
          const targetWs = activeClients.get(rawTarget) || activeClients.get(compactTarget);

          console.log(`[SIGNAL] Action: ${data.action}, Signal: ${data.signal}, From: ${data.from_id}, Target: ${rawTarget}, Found: ${!!targetWs}`);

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
