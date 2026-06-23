(() => {
  'use strict';

  const canvas = document.getElementById('gameCanvas');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) {
    alert('当前浏览器不支持 WebGL，请换用 Chrome / Edge / Safari 的新版本。');
    return;
  }

  const $ = (id) => document.getElementById(id);
  const els = {
    startPanel: $('startPanel'),
    loadingBox: $('loadingBox'),
    loadingText: $('loadingText'),
    loadingBar: $('loadingBar'),
    gameOverPanel: $('gameOverPanel'),
    startBtn: $('startBtn'),
    restartBtn: $('restartBtn'),
    nextLevelBtn: $('nextLevelBtn'),
    resetLeaderboardBtn: $('resetLeaderboardBtn'),
    confettiLayer: $('confettiLayer'),
    levelSelect: $('levelSelect'),
    sideLevelSelect: $('sideLevelSelect'),
    levelName: $('levelName'),
    timer: $('timer'),
    goalCount: $('goalCount'),
    nextFruitName: $('nextFruitName'),
    gameOverTitle: $('gameOverTitle'),
    resultText: $('resultText'),
    galleryList: $('galleryList'),
    galleryPreview: $('galleryPreview'),
  };

  const W = canvas.width;
  const H = canvas.height;
  const WALL = 22;
  const FLOOR = H - 22;
  const DROP_Y = 64;
  const GAME_OVER_LINE = 112;
  const CONTACT_OVER_LINE_DELAY_MS = 3000;
  const ASSET_VERSION = 'v6';
  const UNLOCK_KEY = 'happy-merge-animals-unlocked-level-v1';
  const GALLERY_KEY = 'happy-merge-animals-gallery-v1';
  const SOUND_PATHS = {
    click: 'assets/sounds/click.wav',
    drop: 'assets/sounds/drop.wav',
    lose: 'assets/sounds/lose.wav',
    merge: 'assets/sounds/merge.wav',
    win: 'assets/sounds/win.wav',
  };
  const BGM_PATH = 'assets/sounds/bgm.wav';

  const LEVEL_RADII = [30, 40, 51, 66, 84, 103, 126, 156];
  const CHAINS = [
    { id: 'chick', name: '莱萌鸡', color: '#ffd85a', dir: 'chick' },
    { id: 'fox', name: '么么狐', color: '#ff4f4f', dir: 'fox' },
    { id: 'hippo', name: '嘟嘟河马', color: '#4f9dff', dir: 'hippo' },
    { id: 'frog', name: '爱逗蛙', color: '#50c878', dir: 'frog' },
  ];
  const LEVELS = [
    { name: '第 1 关', chain: 0 },
    { name: '第 2 关', chain: 1 },
    { name: '第 3 关', chain: 3 },
    { name: '第 4 关', chain: 2 },
    { name: '第 5 关', chainPoolSize: 2, ultra: true, goalTarget: 2 },
  ];
  const GALLERY_ORDER = [0, 1, 2, 3];
  const CONTACT_RADIUS_OVERRIDES = {
    '3-0': 0.86,
    '3-1': 0.82,
  };

  const vertexShader = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    uniform vec2 u_resolution;
    varying vec2 v_texCoord;
    void main() {
      vec2 zeroToOne = a_position / u_resolution;
      vec2 clip = zeroToOne * 2.0 - 1.0;
      gl_Position = vec4(clip * vec2(1.0, -1.0), 0.0, 1.0);
      v_texCoord = a_texCoord;
    }
  `;

  const fragmentShader = `
    precision mediump float;
    uniform sampler2D u_image;
    uniform float u_alpha;
    varying vec2 v_texCoord;
    void main() {
      vec4 color = texture2D(u_image, v_texCoord);
      gl_FragColor = vec4(color.rgb, color.a * u_alpha);
    }
  `;

  const program = createProgram(vertexShader, fragmentShader);
  const positionBuffer = gl.createBuffer();
  const texCoordBuffer = gl.createBuffer();
  const positionLoc = gl.getAttribLocation(program, 'a_position');
  const texCoordLoc = gl.getAttribLocation(program, 'a_texCoord');
  const resolutionLoc = gl.getUniformLocation(program, 'u_resolution');
  const alphaLoc = gl.getUniformLocation(program, 'u_alpha');

  gl.useProgram(program);
  gl.uniform2f(resolutionLoc, W, H);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  const textures = [];
  const assetLoaded = [];
  const assetSettled = [];
  const textureMeta = [];
  let assetsFinished = 0;
  const totalAssets = CHAINS.length * LEVEL_RADII.length;
  CHAINS.forEach((chain, chainIndex) => {
    LEVEL_RADII.forEach((_, level) => {
      const index = textureIndex(chainIndex, level);
      textures[index] = createFallbackTexture(`${chain.name}${level + 1}`, chain.color);
      assetLoaded[index] = false;
      assetSettled[index] = false;
      textureMeta[index] = { aspect: 1 };
      loadTexture(assetCandidates(chain, level), textures[index], index);
    });
  });

  let fruits = [];
  let pointerX = W / 2;
  let nextPiece = { chain: 0, level: 0 };
  let activeLevelChains = [LEVELS[0].chain];
  let unlockedGallery = readUnlockedGallery();
  let selectedLevel = 0;
  let unlockedLevel = readUnlockedLevel();
  let startedAt = 0;
  let elapsedMs = 0;
  let collectedGoal = 0;
  let running = false;
  let levelCompleting = false;
  let winTimer = 0;
  let lastTime = performance.now();
  let lastDropAt = 0;
  let bgmStarted = false;

  const soundBank = Object.fromEntries(Object.entries(SOUND_PATHS).map(([name, path]) => {
    const audio = new Audio(path);
    audio.preload = 'auto';
    audio.volume = 0.7;
    return [name, audio];
  }));
  const bgm = new Audio(BGM_PATH);
  bgm.preload = 'auto';
  bgm.loop = true;
  bgm.volume = 0.3;

  renderLevelSelect();
  unlockPiece(nextPiece);
  renderGallery();
  resetHud();
  requestAnimationFrame(loop);

  els.startBtn.addEventListener('click', () => {
    playSound('click');
    startBgm();
    startLevel(selectedLevel);
  });
  els.restartBtn.addEventListener('click', () => {
    playSound('click');
    startBgm();
    startLevel(selectedLevel);
  });
  els.nextLevelBtn.addEventListener('click', () => {
    playSound('click');
    startBgm();
    startLevel(Math.min(selectedLevel + 1, LEVELS.length - 1));
  });
  els.resetLeaderboardBtn.addEventListener('click', () => {
    playSound('click');
    startBgm();
    if (confirm('确定要重置已解锁图鉴吗？')) {
      unlockedGallery = new Set();
      localStorage.removeItem(GALLERY_KEY);
      unlockPiece(nextPiece);
      renderGallery();
    }
  });

  canvas.addEventListener('pointermove', updatePointer);
  canvas.addEventListener('pointerdown', (event) => {
    startBgm();
    updatePointer(event);
    dropFruit();
  });
  els.galleryList.addEventListener('pointermove', showGalleryPreview);
  els.galleryList.addEventListener('pointerleave', hideGalleryPreview);
  window.addEventListener('keydown', (event) => {
    if (!running) return;
    if (event.key === ' ' || event.key === 'Enter') startBgm();
    if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'a') pointerX -= 26;
    if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'd') pointerX += 26;
    if (event.key === ' ' || event.key === 'Enter') dropFruit();
    pointerX = clamp(pointerX, WALL + 30, W - WALL - 30);
  });

  function startLevel(levelIndex) {
    if (levelIndex > unlockedLevel) return;
    selectedLevel = levelIndex;
    setupActiveLevelChains(levelIndex);
    fruits = [];
    pointerX = W / 2;
    collectedGoal = 0;
    elapsedMs = 0;
    startedAt = performance.now();
    lastDropAt = 0;
    levelCompleting = false;
    clearTimeout(winTimer);
    clearConfetti();
    running = true;
    nextPiece = randomNextPiece();
    unlockPiece(nextPiece);
    els.startPanel.classList.remove('visible');
    els.gameOverPanel.classList.remove('visible');
    updateHud();
    renderLevelSelect();
  }

  function startBgm() {
    if (bgmStarted) return;
    bgmStarted = true;
    const playPromise = bgm.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => { bgmStarted = false; });
    }
  }

  function playSound(name) {
    const base = soundBank[name];
    if (!base) return;
    try {
      const audio = base.cloneNode(true);
      audio.volume = base.volume;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => {});
    } catch {
      // Audio should never interrupt gameplay.
    }
  }

  function resetHud() {
    els.levelName.textContent = LEVELS[selectedLevel].name;
    els.timer.textContent = '00:00';
    els.goalCount.textContent = `0 / ${goalTarget()}`;
    els.nextFruitName.textContent = pieceName(nextPiece);
  }

  function updateHud() {
    els.levelName.textContent = LEVELS[selectedLevel].name;
    els.goalCount.textContent = `${collectedGoal} / ${goalTarget()}`;
    els.nextFruitName.textContent = pieceName(nextPiece);
  }

  function updatePointer(event) {
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * W;
    pointerX = clamp(x, WALL + 30, W - WALL - 30);
  }

  function dropFruit() {
    if (!running || performance.now() - lastDropAt < 420) return;
    lastDropAt = performance.now();
    const radius = LEVEL_RADII[nextPiece.level];
    unlockPiece(nextPiece);
    fruits.push({
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
      x: pointerX,
      y: DROP_Y,
      vx: (Math.random() - 0.5) * 28,
      vy: 0,
      radius,
      chain: nextPiece.chain,
      level: nextPiece.level,
      merging: false,
      firstContactAt: 0,
    });
    playSound('drop');
    nextPiece = randomNextPiece();
    unlockPiece(nextPiece);
    updateHud();
  }

  function loop(now) {
    const dt = Math.min(0.032, (now - lastTime) / 1000 || 0.016);
    lastTime = now;
    if (running) {
      elapsedMs = now - startedAt;
      els.timer.textContent = formatTime(elapsedMs);
      stepPhysics(now, dt);
      checkGameOver(now);
    }
    draw();
    requestAnimationFrame(loop);
  }

  function stepPhysics(now, dt) {
    const gravity = 1320;
    for (const fruit of fruits) {
      fruit.vy += gravity * dt;
      fruit.x += fruit.vx * dt;
      fruit.y += fruit.vy * dt;
      fruit.vx *= 0.998;
      fruit.vy *= 0.999;
      const horizontalRadius = contactRadius(fruit);
      if (fruit.x - horizontalRadius < WALL) {
        fruit.x = WALL + horizontalRadius;
        fruit.vx = Math.abs(fruit.vx) * 0.55;
      }
      if (fruit.x + horizontalRadius > W - WALL) {
        fruit.x = W - WALL - horizontalRadius;
        fruit.vx = -Math.abs(fruit.vx) * 0.55;
      }
      if (fruit.y + fruit.radius > FLOOR) {
        fruit.y = FLOOR - fruit.radius;
        fruit.vy = -Math.abs(fruit.vy) * 0.26;
        fruit.vx *= 0.92;
        if (Math.abs(fruit.vy) < 18) fruit.vy = 0;
        fruit.firstContactAt = fruit.firstContactAt || now;
      }
    }

    for (let pass = 0; pass < 3; pass += 1) {
      for (let i = 0; i < fruits.length; i += 1) {
        for (let j = i + 1; j < fruits.length; j += 1) {
          const a = fruits[i];
          const b = fruits[j];
          if (a.merging || b.merging) continue;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.001;
          const minDist = contactRadius(a) + contactRadius(b);
          if (dist >= minDist) continue;
          if (a.chain === b.chain && a.level === b.level && a.level < LEVEL_RADII.length - 1) {
            mergeFruits(a, b);
            return;
          }
          a.firstContactAt = a.firstContactAt || now;
          b.firstContactAt = b.firstContactAt || now;
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = (minDist - dist) * 0.5;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;
          const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (rel < 0) {
            const impulse = -rel * 0.55;
            a.vx -= impulse * nx;
            a.vy -= impulse * ny;
            b.vx += impulse * nx;
            b.vy += impulse * ny;
          }
        }
      }
    }
  }

  function mergeFruits(a, b) {
    a.merging = true;
    b.merging = true;
    const nextLevel = a.level + 1;
    const x = (a.x + b.x) / 2;
    const y = (a.y + b.y) / 2;
    fruits = fruits.filter((fruit) => fruit !== a && fruit !== b);
    if (nextLevel === LEVEL_RADII.length - 1) {
      collectedGoal += 1;
      updateHud();
    }
    const mergedPiece = {
      id: `${Date.now()}-${Math.random()}`,
      x,
      y,
      vx: (a.vx + b.vx) * 0.25,
      vy: -120,
      radius: LEVEL_RADII[nextLevel],
      chain: a.chain,
      level: nextLevel,
      merging: false,
      firstContactAt: 0,
    };
    fruits.push(mergedPiece);
    playSound('merge');
    unlockPiece(mergedPiece);
    if (collectedGoal >= goalTarget()) scheduleWinLevel();
  }

  function scheduleWinLevel() {
    if (levelCompleting) return;
    levelCompleting = true;
    running = false;
    playSound('win');
    playConfetti();
    winTimer = window.setTimeout(winLevel, 3000);
  }

  function checkGameOver(now) {
    const contactedOverLine = fruits.some((fruit) => fruit.firstContactAt && now - fruit.firstContactAt >= CONTACT_OVER_LINE_DELAY_MS && fruit.y - fruit.radius <= GAME_OVER_LINE);
    if (contactedOverLine) failLevel();
  }

  function winLevel() {
    running = false;
    if (selectedLevel < LEVELS.length - 1 && unlockedLevel < selectedLevel + 1) {
      unlockedLevel = selectedLevel + 1;
      localStorage.setItem(UNLOCK_KEY, String(unlockedLevel));
    }
    els.gameOverTitle.textContent = selectedLevel === LEVELS.length - 1 ? '全部通关！' : '闯关成功';
    els.resultText.textContent = `${LEVELS[selectedLevel].name} 收集 ${collectedGoal} / ${goalTarget()} 个最高等级小动物，用时 ${formatTime(elapsedMs)}。${selectedLevel < LEVELS.length - 1 ? '已解锁下一关。' : '你完成了全部关卡！'}`;
    els.restartBtn.textContent = '重开本关';
    els.nextLevelBtn.hidden = selectedLevel >= LEVELS.length - 1;
    els.gameOverPanel.classList.add('visible');
    renderLevelSelect();
    renderGallery();
  }

  function failLevel() {
    running = false;
    playSound('lose');
    els.gameOverTitle.textContent = '闯关失败';
    els.resultText.textContent = `${LEVELS[selectedLevel].name} 收集 ${collectedGoal} / ${goalTarget()} 个目标，用时 ${formatTime(elapsedMs)}。请重开本关。`;
    els.restartBtn.textContent = '重开本关';
    els.nextLevelBtn.hidden = true;
    els.gameOverPanel.classList.add('visible');
    renderGallery();
  }

  function draw() {
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawGuide();
    for (const fruit of fruits) {
      drawPiece(fruit, 1);
    }
    if (running) {
      const radius = LEVEL_RADII[nextPiece.level];
      drawPiece({ x: pointerX, y: DROP_Y, radius, chain: nextPiece.chain, level: nextPiece.level }, 0.72);
    }
  }

  function drawGuide() {
    drawRect(WALL, 0, 4, H, [255, 122, 69, 180]);
    drawRect(W - WALL - 4, 0, 4, H, [255, 122, 69, 180]);
    drawRect(WALL, FLOOR, W - WALL * 2, 4, [255, 122, 69, 210]);
    drawRect(WALL, GAME_OVER_LINE, W - WALL * 2, 3, [231, 76, 60, 125]);
  }

  function drawRect(x, y, w, h, rgba) {
    const tex = solidTexture(rgba);
    drawSprite(tex, x, y, w, h, 1);
  }

  function playConfetti() {
    clearConfetti();
    const colors = ['#ff5f6d', '#ffc371', '#7bed9f', '#70a1ff', '#a29bfe', '#ffe66d'];
    for (let i = 0; i < 72; i += 1) {
      const piece = document.createElement('span');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.8}s`;
      piece.style.setProperty('--drift', `${Math.round((Math.random() - 0.5) * 220)}px`);
      piece.style.setProperty('--spin', `${Math.round(360 + Math.random() * 720)}deg`);
      els.confettiLayer.appendChild(piece);
    }
    window.setTimeout(clearConfetti, 3600);
  }

  function clearConfetti() {
    if (els.confettiLayer) els.confettiLayer.innerHTML = '';
  }

  const solidCache = new Map();
  function solidTexture(rgba) {
    const key = rgba.join(',');
    if (solidCache.has(key)) return solidCache.get(key);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
    setTextureParams();
    solidCache.set(key, tex);
    return tex;
  }

  function drawPiece(piece, alpha) {
    const meta = textureMeta[textureIndex(piece.chain, piece.level)] || { aspect: 1 };
    const maxSize = piece.radius * 2;
    const width = meta.aspect >= 1 ? maxSize : maxSize * meta.aspect;
    const height = meta.aspect >= 1 ? maxSize / meta.aspect : maxSize;
    drawSprite(textures[textureIndex(piece.chain, piece.level)], piece.x - width / 2, piece.y - height / 2, width, height, alpha);
  }

  function contactRadius(piece) {
    const meta = textureMeta[textureIndex(piece.chain, piece.level)] || { aspect: 1 };
    const override = CONTACT_RADIUS_OVERRIDES[galleryId(piece.chain, piece.level)];
    if (override) return piece.radius * override;
    return piece.radius * clamp(Math.min(meta.aspect || 1, 1), 0.62, 1);
  }

  function drawSprite(texture, x, y, width, height, alpha) {
    const x1 = x;
    const y1 = y;
    const x2 = x + width;
    const y2 = y + height;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([x1, y1, x2, y1, x1, y2, x1, y2, x2, y1, x2, y2]), gl.STREAM_DRAW);
    gl.enableVertexAttribArray(positionLoc);
    gl.vertexAttribPointer(positionLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(texCoordLoc);
    gl.vertexAttribPointer(texCoordLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1f(alphaLoc, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function createProgram(vsSource, fsSource) {
    const vs = compileShader(gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl.FRAGMENT_SHADER, fsSource);
    const linked = gl.createProgram();
    gl.attachShader(linked, vs);
    gl.attachShader(linked, fs);
    gl.linkProgram(linked);
    if (!gl.getProgramParameter(linked, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(linked));
    return linked;
  }

  function compileShader(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    return shader;
  }

  function createFallbackTexture(label, color) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#d7d7d7';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = '#9b9b9b';
    for (let y = 0; y < 128; y += 32) {
      for (let x = 0; x < 128; x += 32) {
        if ((x + y) / 32 % 2 === 0) ctx.fillRect(x, y, 32, 32);
      }
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(64, 40, 20, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#222';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FALLBACK', 64, 72);
    ctx.fillText(label, 64, 92);
    return textureFromCanvas(c);
  }

  function uploadImageTexture(image, texture, index, sourceUrl) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    setTextureParams();
    textureMeta[index] = { aspect: image.naturalWidth && image.naturalHeight ? image.naturalWidth / image.naturalHeight : 1 };
    assetLoaded[index] = true;
    updateLoadingProgress(index);
    console.info(`小动物素材加载成功：${sourceUrl}`);
  }

  function updateLoadingProgress(index) {
    if (assetSettled[index]) return;
    assetSettled[index] = true;
    assetsFinished += 1;
    const percent = Math.min(100, Math.round((assetsFinished / totalAssets) * 100));
    els.loadingText.textContent = `${percent}%`;
    els.loadingBar.style.width = `${percent}%`;
    if (assetsFinished >= totalAssets) {
      els.startBtn.disabled = false;
      els.startBtn.textContent = '开始当前关卡';
      window.setTimeout(() => els.loadingBox.classList.add('done'), 250);
    }
  }

  function loadTexture(candidates, texture, index) {
    const [src, ...rest] = candidates;
    const embeddedUrl = window.ANIMAL_ASSET_DATA && window.ANIMAL_ASSET_DATA[src];
    const url = new URL(src, document.baseURI);
    url.searchParams.set('v', ASSET_VERSION);
    const sourceUrl = embeddedUrl || url.href;

    const tryNext = (error) => {
      if (rest.length) {
        loadTexture(rest, texture, index);
        return;
      }
      assetLoaded[index] = false;
      updateLoadingProgress(index);
      console.warn(`小动物素材加载失败，使用临时占位图：${sourceUrl}`, error);
    };

    if (embeddedUrl || !src.endsWith('.svg')) {
      const image = new Image();
      image.onload = () => uploadImageTexture(image, texture, index, sourceUrl);
      image.onerror = () => tryNext(new Error('image load failed'));
      image.src = sourceUrl;
      return;
    }

    const tryDirectSvgImage = (error) => {
      const image = new Image();
      image.onload = () => uploadImageTexture(image, texture, index, sourceUrl);
      image.onerror = () => tryNext(error || new Error('svg direct image load failed'));
      image.src = sourceUrl;
    };

    fetch(sourceUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then((svgText) => {
        const sizedSvg = svgText.replace('<svg ', '<svg width="256" height="256" ');
        const blob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
        const objectUrl = URL.createObjectURL(blob);
        const image = new Image();
        image.onload = () => {
          uploadImageTexture(image, texture, index, sourceUrl);
          URL.revokeObjectURL(objectUrl);
        };
        image.onerror = () => {
          assetLoaded[index] = false;
          URL.revokeObjectURL(objectUrl);
          console.warn(`小动物素材 Blob 转图片失败，尝试直接加载：${sourceUrl}`);
          tryDirectSvgImage(new Error('svg blob image load failed'));
        };
        image.src = objectUrl;
      })
      .catch((error) => {
        console.warn(`小动物素材 fetch 失败，尝试直接加载：${sourceUrl}`, error);
        tryDirectSvgImage(error);
      });
  }

  function textureFromCanvas(source) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    setTextureParams();
    return tex;
  }

  function setTextureParams() {
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  }

  function randomNextPiece() {
    const levelConfig = LEVELS[selectedLevel];
    const pool = levelConfig.chainPoolSize ? activeLevelChains : [levelConfig.chain];
    const chain = pool[Math.floor(Math.random() * pool.length)];
    const level = Math.floor(Math.random() * 4);
    return { chain, level };
  }

  function setupActiveLevelChains(levelIndex) {
    const levelConfig = LEVELS[levelIndex];
    activeLevelChains = levelConfig.chainPoolSize ? randomUniqueChains(levelConfig.chainPoolSize) : [levelConfig.chain];
  }

  function randomUniqueChains(count) {
    const pool = CHAINS.map((_, index) => index);
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
  }

  function assetCandidates(chain, level) {
    const base = `assets/animals/${chain.dir}/level-${level}`;
    return [`${base}.png`, `${base}.svg`];
  }

  function pieceName(piece) {
    return `${CHAINS[piece.chain].name} Lv.${piece.level + 1}`;
  }

  function textureIndex(chain, level) {
    return chain * LEVEL_RADII.length + level;
  }

  function readUnlockedLevel() {
    const value = Number(localStorage.getItem(UNLOCK_KEY) || '0');
    return clamp(Number.isFinite(value) ? value : 0, 0, LEVELS.length - 1);
  }

  function galleryId(chain, level) {
    return `${chain}-${level}`;
  }

  function readUnlockedGallery() {
    try {
      const parsed = JSON.parse(localStorage.getItem(GALLERY_KEY) || '[]');
      return new Set(Array.isArray(parsed) ? parsed : []);
    } catch {
      return new Set();
    }
  }

  function unlockPiece(piece) {
    const id = galleryId(piece.chain, piece.level);
    if (unlockedGallery.has(id)) return;
    unlockedGallery.add(id);
    localStorage.setItem(GALLERY_KEY, JSON.stringify([...unlockedGallery]));
    renderGallery();
  }

  function renderGallery() {
    const finalLevels = [LEVEL_RADII.length - 2, LEVEL_RADII.length - 1];
    els.galleryList.innerHTML = GALLERY_ORDER.map((chainIndex) => {
      const chain = CHAINS[chainIndex];
      const items = finalLevels.map((level) => renderGalleryItem(chain, chainIndex, level)).join('');
      return `<div class="gallery-column"><h3>${escapeHtml(chain.name)}</h3><p>Lv.${finalLevels[0] + 1} 成熟体 → Lv.${finalLevels[1] + 1} 最美成熟体</p>${items}</div>`;
    }).join('');
  }

  function renderGalleryItem(chain, chainIndex, level) {
    const label = level === LEVEL_RADII.length - 1 ? '最美成熟体' : '成熟体';
    const id = galleryId(chainIndex, level);
    if (!unlockedGallery.has(id)) {
      return `<div class="gallery-item locked" title="${escapeHtml(chain.name)} Lv.${level + 1} ${label}"><span>🔒</span><small>Lv.${level + 1}<br>${label}</small></div>`;
    }
    const src = assetDisplayUrl(chain, level);
    return `<div class="gallery-item" title="${escapeHtml(chain.name)} Lv.${level + 1} ${label}" data-preview-src="${escapeHtml(src)}" data-preview-label="${escapeHtml(chain.name)} Lv.${level + 1} ${label}"><img src="${escapeHtml(src)}" alt="${escapeHtml(chain.name)} Lv.${level + 1} ${label}"><small>Lv.${level + 1}<br>${label}</small></div>`;
  }

  function showGalleryPreview(event) {
    const item = event.target.closest('.gallery-item[data-preview-src]');
    if (!item) {
      hideGalleryPreview();
      return;
    }
    const x = Math.min(event.clientX, window.innerWidth - 250);
    const y = clamp(event.clientY, 130, window.innerHeight - 130);
    els.galleryPreview.style.setProperty('--preview-x', `${x}px`);
    els.galleryPreview.style.setProperty('--preview-y', `${y}px`);
    els.galleryPreview.innerHTML = `<img src="${item.dataset.previewSrc}" alt="${escapeHtml(item.dataset.previewLabel || '')}"><small>${escapeHtml(item.dataset.previewLabel || '')}</small>`;
    els.galleryPreview.hidden = false;
  }

  function hideGalleryPreview() {
    els.galleryPreview.hidden = true;
  }

  function assetDisplayUrl(chain, level) {
    const candidates = assetCandidates(chain, level);
    const found = candidates.find((src) => window.ANIMAL_ASSET_DATA && window.ANIMAL_ASSET_DATA[src]);
    return found ? window.ANIMAL_ASSET_DATA[found] : candidates[0];
  }

  function renderLevelSelect() {
    const levelButtons = LEVELS.map((level, index) => {
      const locked = index > unlockedLevel;
      const active = index === selectedLevel;
      const title = `${level.name}${level.ultra ? ' · 超高难度' : ''}`;
      const role = level.chainPoolSize ? '随机双系列' : CHAINS[level.chain].name;
      return `<button type="button" class="level-btn ${active ? 'active' : ''}" data-level="${index}" ${locked ? 'disabled' : ''}>${title}<small>${locked ? `未解锁${level.ultra ? ' · 超高难度' : ''}` : `${level.ultra ? '超高难度：' : '角色：'}${role}`}</small></button>`;
    }).join('');
    els.levelSelect.innerHTML = levelButtons;
    els.sideLevelSelect.innerHTML = levelButtons;
    [els.levelSelect, els.sideLevelSelect].forEach((container) => container.querySelectorAll('button[data-level]').forEach((button) => {
      button.addEventListener('click', () => {
        const level = Number(button.dataset.level);
        if (level <= unlockedLevel) {
          playSound('click');
          startBgm();
          selectedLevel = level;
          setupActiveLevelChains(level);
          nextPiece = randomNextPiece();
          resetHud();
          renderLevelSelect();
          if (container === els.sideLevelSelect) startLevel(level);
        }
      });
    }));
  }

  function goalTarget(levelIndex = selectedLevel) {
    return LEVELS[levelIndex].goalTarget || levelIndex + 1;
  }

  function formatTime(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const min = String(Math.floor(total / 60)).padStart(2, '0');
    const sec = String(total % 60).padStart(2, '0');
    return `${min}:${sec}`;
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>'"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
  }
})();
