// Pxxl 免费档部署：免费档禁 Docker，只能走 GitHub 仓库 + Node 包装。
// 启动时下载 xray-core 官方 release，按环境变量生成配置并拉起 xray。
// 平台边缘终结 TLS，容器内跑明文 WS（或 XHTTP），监听 $PORT。
// 环境变量：PORT（平台注入）/ UUID（部署时在面板里设，必须设）/
// WS_PATH / XHTTP_PATH / XRAY_VERSION / TRANSPORT（ws 或 xhttp）
// 注意：UUID 不打印到日志，部署时由面板环境变量传入。
const { spawn } = require('child_process');
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const AdmZip = require('adm-zip');

const PORT = process.env.PORT || 8080;
const UUID = process.env.UUID || crypto.randomUUID();
const WS_PATH = process.env.WS_PATH || '/ray';
const XHTTP_PATH = process.env.XHTTP_PATH || '/xhttp';
const TRANSPORT = process.env.TRANSPORT || 'ws';
const XRAY_VERSION = process.env.XRAY_VERSION || 'v26.11.9';
const XRAY_URL = `https://github.com/XTLS/Xray-core/releases/download/${XRAY_VERSION}/Xray-linux-64.zip`;

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const get = (u) => {
      https.get(u, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          get(res.headers.location);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`download failed: HTTP ${res.statusCode}`));
          return;
        }
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
      }).on('error', reject);
    };
    get(url);
  });
}

async function ensureXray() {
  if (fs.existsSync('./xray')) return;
  console.log(`[setup] downloading Xray-core ${XRAY_VERSION} ...`);
  await download(XRAY_URL, '/tmp/xray.zip');
  new AdmZip('/tmp/xray.zip').extractAllTo('/tmp/xray-bin', true);
  fs.copyFileSync('/tmp/xray-bin/xray', './xray');
  fs.chmodSync('./xray', 0o755);
  console.log('[setup] xray binary ready');
}

function writeConfig() {
  const stream = TRANSPORT === 'xhttp'
    ? { network: 'xhttp', xhttpSettings: { path: XHTTP_PATH, mode: 'packet-up' } }
    : { network: 'ws', wsSettings: { path: WS_PATH } };
  const config = {
    log: { loglevel: 'warning' },
    inbounds: [{
      port: Number(PORT),
      protocol: 'vless',
      settings: { clients: [{ id: UUID }], decryption: 'none' },
      streamSettings: stream,
    }],
    outbounds: [{ protocol: 'freedom', tag: 'direct' }],
  };
  fs.writeFileSync('/tmp/config.json', JSON.stringify(config));
  console.log(`[xray] transport=${TRANSPORT} port=${PORT} ws_path=${WS_PATH} xhttp_path=${XHTTP_PATH}`);
}

function start() {
  const child = spawn('./xray', ['run', '-config', '/tmp/config.json'], { stdio: 'inherit' });
  child.on('exit', (code) => {
    console.log(`[xray] exited with code ${code}, restarting in 3s`);
    setTimeout(() => { writeConfig(); start(); }, 3000);
  });
}

(async () => {
  await ensureXray();
  writeConfig();
  start();
})().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
