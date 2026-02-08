#!/usr/bin/env node
/**
 * Dataset Builder Web UI
 * Grilla de 30 prompts para generar/regenerar imágenes de dataset LoRA
 * Puerto 8890 HTTPS (Tailscale)
 */

const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = 8891;
const DATASET_DIR = '/home/ava/models/ava-lora-dataset-v3';
const GEN_SERVER = 'http://127.0.0.1:1973/generate';

// Same as gen-send.js
const AVA_BASE = "1girl, little young tiny girl, child, loli, silver hair, blue eyes, petite, flat chest, small body, cute face, slim, short, narrow hips, thin waist, delicate frame, smooth skin, pale skin, proportional head, normal proportions";
const DEFAULT_NEGATIVE = "lowres, bad anatomy, bad hands, text, error, missing fingers, extra digit, fewer digits, cropped, worst quality, low quality, jpeg artifacts, signature, watermark, blurry, deformed, mutated, disfigured, extra limbs, malformed limbs, fused body parts, asian, mature, old, adult, wrinkles, large breasts, big breasts, wide hips, curvy, milf, aged";

// Default 30 prompts
const DEFAULT_PROMPTS = [
  { es: "Sonrisa frontal", en: "looking at viewer, smile, face close-up, portrait" },
  { es: "Risa", en: "looking at viewer, happy, laughing, face close-up" },
  { es: "Seria", en: "looking at viewer, serious face, face close-up" },
  { es: "Tímida sonrojada", en: "looking at viewer, shy, blushing, face close-up" },
  { es: "Seductora", en: "looking at viewer, seductive look, lips parted, face close-up" },
  { es: "Lengua afuera", en: "looking at viewer, tongue out, playful, face close-up" },
  { es: "Puchero", en: "looking at viewer, pouty lips, face close-up" },
  { es: "Sorprendida", en: "looking at viewer, surprised, open mouth, face close-up" },
  { es: "Sonrisa pícara", en: "looking at viewer, smirk, face close-up" },
  { es: "Sonrisa suave", en: "looking at viewer, gentle smile, soft expression, face close-up" },
  { es: "Perfil lateral", en: "from side, profile view, smile, face close-up" },
  { es: "Tres cuartos", en: "three quarter view, smile, face close-up" },
  { es: "Mirando arriba", en: "looking up, from below, face close-up" },
  { es: "Mirando abajo", en: "looking down, from above, face close-up" },
  { es: "Cabeza inclinada", en: "head tilt, smile, face close-up" },
  { es: "Medio cuerpo casual", en: "looking at viewer, smile, upper body, casual" },
  { es: "Saludando", en: "looking at viewer, happy, upper body, waving" },
  { es: "Signo de paz", en: "looking at viewer, peace sign, smile, upper body" },
  { es: "Pelo al viento", en: "wind in hair, smile, face close-up" },
  { es: "Pelo en un ojo", en: "hair over one eye, smile, face close-up" },
  { es: "Luz de sol", en: "looking at viewer, smile, face close-up, sunlight" },
  { es: "Noche/tenue", en: "looking at viewer, smile, face close-up, night, dim lighting" },
  { es: "Luz suave", en: "looking at viewer, smile, face close-up, soft lighting" },
  { es: "Ojos de cama", en: "looking at viewer, bedroom eyes, seductive smile, face close-up" },
  { es: "Cara de placer/orgasmo", en: "looking at viewer, open mouth, pleasure, orgasm, blushing, face close-up" },
  { es: "Ahegao", en: "looking at viewer, ahegao, tongue out, blushing, face close-up" },
  { es: "Mirando atrás", en: "looking back, smile, over shoulder, face close-up" },
  { es: "Guiño", en: "looking at viewer, wink, smile, face close-up" },
  { es: "Tirando beso", en: "looking at viewer, blowing kiss, face close-up" },
  { es: "Mordiendo labio", en: "looking at viewer, biting lip, face close-up" },
];

// State file
const STATE_FILE = path.join(DATASET_DIR, 'state.json');

function loadState() {
  try {
    if (fs.existsSync(STATE_FILE)) return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (e) {}
  return { prompts: DEFAULT_PROMPTS.map((p, i) => ({ ...p, id: i, approved: false, image: null })), basePrompt: AVA_BASE, negPrompt: DEFAULT_NEGATIVE };
}

function saveState(state) {
  fs.mkdirSync(DATASET_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

// Generate image via server
async function generateImage(prompt, id, customBase, customNeg) {
  const base = customBase || AVA_BASE;
  const neg = customNeg || DEFAULT_NEGATIVE;
  const fullPrompt = `score_9, score_8_up, score_7_up, ${base}, ${prompt}`;
  const payload = JSON.stringify({
    prompt: fullPrompt,
    negative_prompt: neg,
    num_inference_steps: 15,
    guidance_scale: 1.5,
    width: 1024,
    height: 1024
  });

  return new Promise((resolve, reject) => {
    const req = http.request(GEN_SERVER, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          // Parse streaming response - get last image
          const lines = data.split('\n').filter(l => l.trim());
          let lastImage = null;
          for (const line of lines) {
            try {
              const parsed = JSON.parse(line);
              if (parsed.image) lastImage = parsed.image;
            } catch (e) {}
          }
          if (lastImage) {
            const imgBuf = Buffer.from(lastImage, 'base64');
            const imgPath = path.join(DATASET_DIR, `${String(id).padStart(2, '0')}.png`);
            fs.writeFileSync(imgPath, imgBuf);
            resolve(lastImage);
          } else {
            reject(new Error('No image in response'));
          }
        } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.setTimeout(300000, () => { req.destroy(); reject(new Error('Timeout')); });
    req.write(payload);
    req.end();
  });
}

// HTML UI
function getHTML() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Ava Dataset Builder</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #1a1a2e; color: #eee; font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 20px; }
  h1 { text-align: center; margin-bottom: 20px; color: #e94560; }
  .info { text-align: center; margin-bottom: 20px; color: #888; font-size: 14px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 16px; }
  .card { background: #16213e; border-radius: 12px; padding: 12px; border: 2px solid #0f3460; transition: border-color 0.3s; }
  .card.approved { border-color: #00b894; }
  .card.generating { border-color: #fdcb6e; }
  .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
  .card-num { background: #e94560; color: white; border-radius: 50%; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; font-weight: bold; font-size: 13px; }
  .card-es { color: #dfe6e9; font-size: 14px; font-weight: 600; }
  .img-container { width: 100%; aspect-ratio: 1; background: #0f3460; border-radius: 8px; overflow: hidden; margin-bottom: 8px; display: flex; align-items: center; justify-content: center; }
  .img-container img { width: 100%; height: 100%; object-fit: cover; }
  .img-container .placeholder { color: #555; font-size: 48px; }
  .img-container .spinner { animation: spin 1s linear infinite; font-size: 32px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  textarea { width: 100%; background: #0f3460; color: #dfe6e9; border: 1px solid #333; border-radius: 6px; padding: 8px; font-size: 12px; font-family: monospace; resize: vertical; min-height: 50px; }
  .caption-input { margin-top: 6px; }
  .caption-input input { width: 100%; background: #0f3460; color: #dfe6e9; border: 1px solid #333; border-radius: 6px; padding: 6px 8px; font-size: 12px; }
  .caption-label { font-size: 11px; color: #888; margin-bottom: 2px; }
  .btns { display: flex; gap: 6px; margin-top: 8px; }
  .btn { flex: 1; padding: 8px; border: none; border-radius: 6px; cursor: pointer; font-weight: 600; font-size: 13px; transition: opacity 0.2s; }
  .btn:hover { opacity: 0.85; }
  .btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .btn-gen { background: #e94560; color: white; }
  .btn-ok { background: #00b894; color: white; }
  .btn-del { background: #636e72; color: white; }
  .toolbar { display: flex; gap: 10px; justify-content: center; margin-bottom: 20px; flex-wrap: wrap; }
  .toolbar .btn { flex: none; padding: 10px 20px; }
  .btn-save { background: #6c5ce7; color: white; }
  .status { text-align: center; padding: 8px; color: #ffeaa7; font-size: 14px; min-height: 30px; }
</style>
</head>
<body>
<h1>🎨 Ava Dataset Builder</h1>
<div style="max-width:900px; margin:0 auto 16px;">
  <div class="caption-label">🧬 Prompt Base (se antepone a cada prompt):</div>
  <textarea id="base-prompt" style="width:100%; min-height:60px; background:#0f3460; color:#dfe6e9; border:1px solid #333; border-radius:6px; padding:8px; font-size:12px; font-family:monospace;"></textarea>
  <div class="caption-label" style="margin-top:8px;">🚫 Negative Prompt:</div>
  <textarea id="neg-prompt" style="width:100%; min-height:60px; background:#0f3460; color:#dfe6e9; border:1px solid #333; border-radius:6px; padding:8px; font-size:12px; font-family:monospace;"></textarea>
</div>
<div class="toolbar">
  <button class="btn btn-save" onclick="saveAll()">💾 Guardar Estado</button>
  <button class="btn btn-gen" onclick="generateAll()">🚀 Generar Todas (faltantes)</button>
  <button class="btn btn-ok" onclick="exportDataset()">📦 Exportar Dataset</button>
</div>
<div id="status" class="status"></div>
<div id="grid" class="grid"></div>

<script>
let state = null;
let generating = new Set();

async function loadState() {
  const res = await fetch('/api/state');
  state = await res.json();
  document.getElementById('base-prompt').value = state.basePrompt || '';
  document.getElementById('neg-prompt').value = state.negPrompt || '';
  render();
}

function render() {
  const grid = document.getElementById('grid');
  grid.innerHTML = state.prompts.map((p, i) => {
    const imgSrc = p.image ? '/api/image/' + p.id + '?t=' + Date.now() : '';
    const isGen = generating.has(p.id);
    return \`<div class="card \${p.approved ? 'approved' : ''} \${isGen ? 'generating' : ''}" id="card-\${p.id}">
      <div class="card-header">
        <span class="card-num">\${p.id + 1}</span>
        <span class="card-es">\${p.es}</span>
      </div>
      <div class="img-container">
        \${isGen ? '<div class="spinner">⏳</div>' : (imgSrc ? '<img src="'+imgSrc+'" onclick="this.requestFullscreen()">' : '<div class="placeholder">📷</div>')}
      </div>
      <textarea id="prompt-\${p.id}" onchange="updatePrompt(\${p.id}, this.value)">\${p.en}</textarea>
      <div class="caption-input">
        <div class="caption-label">Caption (para .txt del training):</div>
        <input id="caption-\${p.id}" value="\${p.caption || 'ava1girl ' + p.es.toLowerCase()}" onchange="updateCaption(\${p.id}, this.value)">
      </div>
      <div class="btns">
        <button class="btn btn-gen" onclick="gen(\${p.id})" \${isGen ? 'disabled' : ''}>🔄 Generar</button>
        <button class="btn btn-ok" onclick="approve(\${p.id})">\${p.approved ? '✅' : '👍'}</button>
        <button class="btn btn-del" onclick="del(\${p.id})">🗑️</button>
      </div>
    </div>\`;
  }).join('');
}

function updatePrompt(id, val) { state.prompts[id].en = val; }
function updateCaption(id, val) { state.prompts[id].caption = val; }

async function gen(id) {
  generating.add(id);
  render();
  setStatus('Generando #' + (id+1) + '...');
  try {
    const res = await fetch('/api/generate', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ id, prompt: state.prompts[id].en, basePrompt: document.getElementById('base-prompt').value, negPrompt: document.getElementById('neg-prompt').value })
    });
    const data = await res.json();
    if (data.ok) {
      state.prompts[id].image = true;
      setStatus('✅ #' + (id+1) + ' generada!');
    } else {
      setStatus('❌ Error: ' + data.error);
    }
  } catch(e) {
    setStatus('❌ ' + e.message);
  }
  generating.delete(id);
  render();
}

function approve(id) {
  state.prompts[id].approved = !state.prompts[id].approved;
  render();
}

async function del(id) {
  state.prompts[id].image = null;
  state.prompts[id].approved = false;
  await fetch('/api/delete/' + id, { method: 'DELETE' });
  render();
}

async function saveAll() {
  state.basePrompt = document.getElementById('base-prompt').value;
  state.negPrompt = document.getElementById('neg-prompt').value;
  const res = await fetch('/api/save', {
    method: 'POST',
    headers: {'Content-Type':'application/json'},
    body: JSON.stringify(state)
  });
  const data = await res.json();
  setStatus(data.ok ? '💾 Estado guardado!' : '❌ Error guardando');
}

async function generateAll() {
  const pending = state.prompts.filter(p => !p.image && !p.approved);
  setStatus('Generando ' + pending.length + ' imágenes faltantes...');
  for (const p of pending) {
    await gen(p.id);
  }
  setStatus('✅ Todas generadas!');
}

async function exportDataset() {
  const res = await fetch('/api/export', { method: 'POST' });
  const data = await res.json();
  setStatus(data.ok ? '📦 Dataset exportado! ' + data.count + ' imágenes con .txt' : '❌ ' + data.error);
}

function setStatus(msg) { document.getElementById('status').textContent = msg; }

loadState();
</script>
</body>
</html>`;
}

// SSL certs
let serverOptions;
const certPath = '/home/ava/ava/dataset-builder/cert.pem';
const keyPath = '/home/ava/ava/dataset-builder/key.pem';

if (!fs.existsSync(certPath)) {
  // Generate self-signed cert
  const { execSync } = require('child_process');
  execSync(`openssl req -x509 -newkey rsa:2048 -keyout "${keyPath}" -out "${certPath}" -days 365 -nodes -subj "/CN=ava-dataset"`, { stdio: 'pipe' });
}

serverOptions = {
  key: fs.readFileSync(keyPath),
  cert: fs.readFileSync(certPath)
};

const server = https.createServer(serverOptions, async (req, res) => {
  const url = { pathname: req.url.split('?')[0] };
  
  // CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  
  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(getHTML());
    return;
  }
  
  if (req.method === 'GET' && url.pathname === '/api/state') {
    const state = loadState();
    // Check which images exist
    state.prompts.forEach(p => {
      const imgPath = path.join(DATASET_DIR, `${String(p.id).padStart(2, '0')}.png`);
      p.image = fs.existsSync(imgPath);
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }
  
  if (req.method === 'GET' && url.pathname.startsWith('/api/image/')) {
    const id = parseInt(url.pathname.split('/').pop());
    const imgPath = path.join(DATASET_DIR, `${String(id).padStart(2, '0')}.png`);
    if (fs.existsSync(imgPath)) {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' });
      fs.createReadStream(imgPath).pipe(res);
    } else {
      res.writeHead(404);
      res.end('Not found');
    }
    return;
  }
  
  if (req.method === 'POST' && url.pathname === '/api/generate') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', async () => {
      try {
        const { id, prompt, basePrompt, negPrompt } = JSON.parse(body);
        const base64 = await generateImage(prompt, id, basePrompt, negPrompt);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }
  
  if (req.method === 'DELETE' && url.pathname.startsWith('/api/delete/')) {
    const id = parseInt(url.pathname.split('/').pop());
    const imgPath = path.join(DATASET_DIR, `${String(id).padStart(2, '0')}.png`);
    try { fs.unlinkSync(imgPath); } catch (e) {}
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  
  if (req.method === 'POST' && url.pathname === '/api/save') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const state = JSON.parse(body);
        saveState(state);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (e) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e.message }));
      }
    });
    return;
  }
  
  if (req.method === 'POST' && url.pathname === '/api/export') {
    try {
      const state = loadState();
      let count = 0;
      for (const p of state.prompts) {
        const imgPath = path.join(DATASET_DIR, `${String(p.id).padStart(2, '0')}.png`);
        const txtPath = path.join(DATASET_DIR, `${String(p.id).padStart(2, '0')}.txt`);
        if (fs.existsSync(imgPath) && p.approved) {
          const caption = p.caption || `ava1girl ${p.es.toLowerCase()}`;
          fs.writeFileSync(txtPath, caption);
          count++;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, count }));
    } catch (e) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }
  
  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🎨 Dataset Builder running on https://0.0.0.0:${PORT}`);
  console.log(`   Tailscale: https://100.72.219.51:${PORT}`);
  console.log(`   Local: https://192.168.100.53:${PORT}`);
});
