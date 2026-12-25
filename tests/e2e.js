/* Pruebas de extremo a extremo de Lectura Veloz (Playwright + Chromium).
 *
 *   node tests/e2e.js [carpeta-de-capturas]
 *
 * Levanta un servidor estático sobre web/, recorre la app como lo haría una
 * persona y guarda capturas de pantalla de cada pantalla importante.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..', 'web');
const FIX = path.join(__dirname, 'fixtures');
const OUT = path.resolve(process.argv[2] || path.join(__dirname, 'screenshots'));
const PORT = 8790;

const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
    '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.onnx': 'application/octet-stream',
};

function serve() {
    return new Promise((resolve) => {
        const srv = http.createServer((req, res) => {
            let p = decodeURIComponent(req.url.split('?')[0]);
            if (p.endsWith('/')) p += 'index.html';
            const file = path.join(ROOT, p);
            if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
            fs.readFile(file, (err, data) => {
                if (err) { res.writeHead(404); res.end(); return; }
                res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
                res.end(data);
            });
        }).listen(PORT, () => resolve(srv));
    });
}

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
    if (ok) { passed++; console.log('  ✓ ' + name); }
    else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); }
}

const MODES = ['focus', 'chunk', 'guided', 'line', 'bionic', 'gradient', 'scroll', 'peri', 'flash'];

// Voz simulada: Chromium sin interfaz no trae voces, así que imitamos la API del navegador
const FAKE_SPEECH = () => {
    const voices = [
        { name: 'Microsoft Elvira Online (Natural) - Spanish (Spain)', lang: 'es-ES', voiceURI: 'ms-elvira', localService: false, default: true },
        { name: 'Microsoft Helena - Spanish (Spain)', lang: 'es-ES', voiceURI: 'ms-helena', localService: true, default: false },
    ];
    class U { constructor(t) { this.text = t; this.rate = 1; this.pitch = 1; } }
    let cur = null;
    let timer = 0;
    const synth = {
        speaking: false, paused: false, pending: false,
        getVoices: () => voices,
        addEventListener() {}, removeEventListener() {},
        speak(u) {
            cur = u; synth.speaking = true;
            const words = [...u.text.matchAll(/\S+/g)];
            let i = 0;
            setTimeout(() => u.onstart && u.onstart({}), 10);
            const tick = () => {
                if (cur !== u) return;
                if (i < words.length) { u.onboundary && u.onboundary({ name: 'word', charIndex: words[i].index, charLength: words[i][0].length }); i++; timer = setTimeout(tick, 120 / (u.rate || 1)); }
                else { synth.speaking = false; cur = null; u.onend && u.onend({}); }
            };
            timer = setTimeout(tick, 20);
        },
        cancel() { clearTimeout(timer); cur = null; synth.speaking = false; },
        pause() {}, resume() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    window.SpeechSynthesisUtterance = U;
};

// Peticiones a otros servidores: la app no debe hacer ninguna (todo va en web/vendor)
const external = new Set();

async function newPage(browser, viewport, errors) {
    const ctx = await browser.newContext({ viewport, colorScheme: 'dark', locale: 'es-ES' });
    await ctx.addInitScript(FAKE_SPEECH);
    const page = await ctx.newPage();
    page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') external.add(u.hostname); });
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
    await page.goto(`http://localhost:${PORT}/`);
    await page.waitForFunction(() => window.LV && LV.app);
    return page;
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const state = (page) => page.evaluate(() => ({ pos: LV.app.state.pos, playing: LV.app.state.playing, mode: LV.app.settings.mode, n: LV.app.state.tok ? LV.app.state.tok.words.length : 0 }));

async function goHome(page) {
    if (await page.isVisible('#reader-back')) await page.click('#reader-back');
    await page.waitForSelector('#view-home:not([hidden])');
}

async function openSample(page) {
    await page.click('#load-sample');
    await page.waitForFunction(() => LV.app.state.tok);
}

(async () => {
    fs.mkdirSync(OUT, { recursive: true });
    const srv = await serve();
    const browser = await chromium.launch();
    const errors = [];

    /* ---------------- Escritorio ---------------- */
    console.log('\nEscritorio (1440×900)');
    const page = await newPage(browser, { width: 1440, height: 900 }, errors);
    await page.waitForTimeout(600);
    await shot(page, '01-inicio');
    check('La página de inicio carga', await page.isVisible('#view-home'));
    check('Se muestran las 10 tarjetas de modos', (await page.$$('.mode-card')).length === 10);

    await openSample(page);
    const s0 = await state(page);
    check('El texto de ejemplo se abre en el lector', s0.n > 300, s0);
    await page.evaluate(() => LV.app.setSetting('immersive', false));

    let i = 2;
    for (const m of MODES) {
        await page.evaluate((m) => { LV.app.setMode(m); LV.app.seek(40); }, m);
        const before = (await state(page)).pos;
        await page.evaluate(() => LV.app.play());
        await page.waitForTimeout(m === 'line' ? 5500 : 2200);
        const st = await state(page);
        await shot(page, String(i++).padStart(2, '0') + '-modo-' + m);
        await page.evaluate(() => LV.app.pause());
        check(`Modo «${m}» reproduce y avanza`, st.playing && st.pos > before, { before, after: st.pos });
    }

    // Precisión del ritmo: 600 ppm sin pausas inteligentes ≈ 10 palabras/s
    await page.evaluate(() => { LV.app.setSetting('smartPause', false); LV.app.setSetting('rewindOnPause', false); LV.app.setMode('focus'); LV.app.seek(0); LV.app.setSetting('wpm', 600); LV.app.play(); });
    await page.waitForTimeout(5000);
    const timed = (await state(page)).pos;
    await page.evaluate(() => LV.app.pause());
    check('Ritmo preciso a 600 ppm (≈50 palabras en 5 s, con arranque suave)', timed >= 40 && timed <= 56, timed);
    await page.evaluate(() => { LV.app.setSetting('smartPause', true); LV.app.setSetting('rewindOnPause', true); LV.app.setSetting('wpm', 300); });

    // Teclado
    await page.evaluate(() => LV.app.seek(10));
    await page.keyboard.press('ArrowRight');
    check('Tecla → avanza una palabra', (await state(page)).pos === 11);
    await page.keyboard.press('Shift+ArrowRight');
    check('Shift+→ salta a la frase siguiente', (await state(page)).pos > 11);
    await page.keyboard.press('ArrowUp');
    check('Tecla ↑ sube 25 ppm', (await page.evaluate(() => LV.app.settings.wpm)) === 325);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('2');
    check('Tecla 2 cambia al modo Bloques', (await state(page)).mode === 'chunk');
    await page.keyboard.press(' ');
    await page.waitForTimeout(300);
    check('Espacio inicia la lectura', (await state(page)).playing);
    await page.keyboard.press(' ');
    check('Espacio pausa la lectura', !(await state(page)).playing);
    await page.keyboard.press('1');

    // Barra de progreso
    const bar = await page.$('#scrubber');
    const box = await bar.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    const mid = await state(page);
    check('Clic en la barra de progreso salta a la mitad', Math.abs(mid.pos / mid.n - 0.5) < 0.05, mid);

    // Aa: tamaño, tema y letra junto al texto
    await page.click('#btn-text');
    await page.waitForTimeout(300);
    await shot(page, '11-texto');
    const sizeBefore = await page.evaluate(() => LV.app.settings.rsvpSize);
    await page.evaluate(() => { const r = document.querySelector('#pop-size'); r.value = Number(r.value) + 10; r.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#font-picker [data-font="literata"]');
    const aa = await page.evaluate(() => ({ size: LV.app.settings.rsvpSize, font: LV.app.settings.font, visible: !document.querySelector('#pop-text').hidden }));
    check('Aa: cambia el tamaño y la letra desde el lector', aa.visible && aa.size === sizeBefore + 10 && aa.font === 'literata', aa);
    await page.keyboard.press('Escape');
    check('Aa: Esc la cierra', await page.evaluate(() => document.querySelector('#pop-text').hidden));
    await page.evaluate((v) => { LV.app.setSetting('rsvpSize', v); LV.app.setSetting('font', 'atkinson'); }, sizeBefore);

    // Ajustes: solo lo personal
    await page.keyboard.press('s');
    await page.waitForTimeout(400);
    await shot(page, '11b-ajustes');
    const nSettings = await page.evaluate(() => document.querySelectorAll('#panel-settings [data-setting], #panel-settings select, #panel-settings .theme-picker, #panel-settings .font-picker').length);
    check('Ajustes: pocas opciones (velocidad, tamaños, voz, tema y letra)', nSettings <= 14, nSettings);
    await page.keyboard.press('Escape');
    await page.keyboard.press('?');
    await page.waitForTimeout(300);
    await shot(page, '12-atajos');
    await page.keyboard.press('Escape');

    // Temas
    for (const [k, t] of [['13', 'light'], ['14', 'sepia'], ['15', 'midnight']]) {
        await page.evaluate((t) => { LV.app.setSetting('theme', t); LV.app.setMode('bionic'); }, t);
        await page.waitForTimeout(250);
        await shot(page, `${k}-tema-${t}`);
        check(`Tema «${t}» aplicado`, (await page.evaluate(() => document.documentElement.dataset.theme)) === t);
    }
    await page.evaluate(() => { LV.app.setSetting('theme', 'auto'); LV.app.setMode('focus'); });

    // HUD que se oculta al leer
    await page.evaluate(() => { LV.app.setSetting('immersive', true); LV.app.setMode('focus'); LV.app.play(); });
    await page.waitForTimeout(3300);
    check('Los controles se ocultan mientras lees', await page.evaluate(() => document.querySelector('#view-reader').classList.contains('hud-hidden')));
    await shot(page, '16a-lectura-inmersiva');
    await page.mouse.move(700, 500);
    await page.mouse.move(720, 520);
    check('Los controles reaparecen al mover el ratón', !(await page.evaluate(() => document.querySelector('#view-reader').classList.contains('hud-hidden'))));
    await page.evaluate(() => { LV.app.pause(); LV.app.setSetting('immersive', false); });

    // Menú de modos
    await page.click('#mode-btn');
    await page.waitForTimeout(250);
    await shot(page, '16b-menu-modos');
    await page.click('.mode-item[data-mode="listen"]');
    check('El menú cambia al modo Escuchar', (await state(page)).mode === 'listen');

    // Modo Escuchar con voces de Microsoft
    await page.evaluate(() => LV.app.seek(0));
    await page.evaluate(() => LV.app.play());
    await page.waitForTimeout(2500);
    const heard = await state(page);
    await shot(page, '16c-modo-escuchar');
    await page.evaluate(() => LV.app.pause());
    check('Escuchar: la voz avanza el texto palabra a palabra', heard.pos > 5, heard);

    // Sincronía: con retraso, el resaltado espera a que suene la palabra
    await page.evaluate(() => { LV.app.setSetting('voiceDelay', 700); LV.app.seek(0); LV.app.play(); });
    await page.waitForTimeout(450);
    const early = (await state(page)).pos;
    await page.waitForTimeout(1600);
    const later = (await state(page)).pos;
    await page.evaluate(() => { LV.app.pause(); LV.app.setSetting('voiceDelay', 100); });
    check('Voz: el resaltado espera el retraso elegido (no se adelanta a la voz)', early === 0 && later > 3, { early, later });
    const voices = await page.$$eval('#voice-select option', (o) => o.map((x) => x.textContent));
    check('Lista las voces de Microsoft', voices.some((v) => /Microsoft/.test(v)), voices);
    await page.click('#btn-voice');
    await page.waitForTimeout(300);
    await shot(page, '16d-voz');
    check('🎧: la voz se elige desde el lector', await page.evaluate(() => !document.querySelector('#pop-voice').hidden && !!document.querySelector('#pop-voice #voice-select')));
    await page.keyboard.press('Escape');

    // Ventana flotante (Document Picture-in-Picture en Chrome/Edge)
    await page.evaluate(() => LV.app.setMode('focus'));
    const popup = page.context().waitForEvent('page', { timeout: 5000 }).catch(() => null);
    await page.click('#btn-pip');
    const pip = await popup;
    check('Se abre la ventana flotante', !!pip && (await page.evaluate(() => LV.app.state.mini && LV.app.state.mini.kind)) === 'docpip');
    if (pip) {
        await pip.click('#mini-stage');
        await page.waitForTimeout(1500);
        check('Clic en la ventana flotante inicia la lectura', (await state(page)).playing);
        await pip.mouse.wheel(0, -100);
        check('La rueda del ratón sube la velocidad', (await page.evaluate(() => LV.app.settings.wpm)) === 325);
        await pip.click('#mini-stage', { button: 'right' });
        check('Clic derecho cambia a vista de frase', (await page.evaluate(() => LV.app.settings.miniView)) === 'phrase');
        await page.waitForTimeout(500);
        await pip.screenshot({ path: path.join(OUT, '16e-ventana-flotante.png') });
        await shot(page, '16f-ventana-principal-con-flotante');
        await pip.click('#mini-stage', { button: 'right' });
        await pip.keyboard.press('ArrowDown');
        await pip.dblclick('#mini-stage');
        await page.waitForTimeout(400);
        check('Doble clic vuelve a la ventana completa', !(await page.evaluate(() => LV.app.state.mini)));
        await page.evaluate(() => { LV.app.pause(); LV.app.setSetting('wpm', 300); });
    }

    // Fin de lectura y test de comprensión
    await page.evaluate(() => { LV.app.setSetting('wpm', 300); LV.app.seek(LV.app.state.tok.words.length - 260); LV.app.setSetting('wpm', 1500); LV.app.play(); });
    await page.waitForSelector('#finish-card:not([hidden])', { timeout: 30000 });
    await page.waitForTimeout(300);
    await shot(page, '16-lectura-completada');
    check('Al terminar aparece el resumen', await page.isVisible('.finish-inner'));
    await page.click('[data-act="quiz"]');
    await page.waitForTimeout(200);
    await shot(page, '17-test-comprension');
    for (let q = 0; q < 6; q++) {
        const opt = await page.$('[data-opt]');
        if (!opt) break;
        await opt.click();
        await page.waitForTimeout(800);
    }
    await shot(page, '18-resultado-test');
    check('El test muestra PPM efectivas', (await page.textContent('#finish-card')).includes('ppm efectivas'));
    await page.click('[data-act="close"]');
    await page.evaluate(() => LV.app.setSetting('wpm', 300));

    // Importación de archivos
    await goHome(page);
    const files = ['latin1.txt', 'doc.md', 'page.html', 'book.epub', 'doc.pdf', 'documento.docx',
        'documento.odt', 'texto.rtf', 'libro.fb2', 'libro.mobi', 'libro-palmdoc.mobi', 'presentacion.pptx', 'tabla.xlsx', 'subtitulos.srt'];
    for (const f of files) {
        await goHome(page);
        await page.setInputFiles('#file-input', path.join(FIX, f));
        await page.waitForFunction(() => !document.querySelector('#view-reader').hidden, null, { timeout: 30000 });
        const t = await page.evaluate(() => ({ title: LV.app.state.book.title, n: LV.app.state.tok.words.length, first: LV.app.state.tok.words.slice(0, 6).join(' ') }));
        check(`Importa ${f}`, t.n > 3, t);
        if (f === 'latin1.txt') check('Texto Windows-1252 decodificado (ñ y acentos)', /[ñóáé]/.test(t.first + (await page.evaluate(() => LV.app.state.book.text))), t.first);
    }
    // Documentos con imágenes: se conservan y se muestran en la lectura
    for (const f of ['con-imagen.epub', 'con-imagen.docx', 'documento.odt', 'libro.fb2', 'libro.mobi', 'presentacion.pptx', 'con-imagen.pdf']) {
        await goHome(page);
        await page.setInputFiles('#file-input', path.join(FIX, f));
        await page.waitForFunction(() => !document.querySelector('#view-reader').hidden && LV.app.state.tok, null, { timeout: 60000 });
        await page.evaluate(() => LV.app.setMode('guided'));
        await page.waitForFunction(() => document.querySelector('#page .fig img'), null, { timeout: 10000 }).catch(() => {});
        const r = await page.evaluate(() => ({ marks: LV.app.state.tok.images.length, loaded: LV.app.state.images.length, figs: document.querySelectorAll('#page .fig img').length }));
        check(`${f}: imágenes conservadas y visibles`, r.marks > 0 && r.loaded === r.marks && r.figs > 0, r);
        if (f === 'con-imagen.epub') await shot(page, '19a-epub-con-imagenes');
    }

    // PDF: vista original con las páginas reales
    check('PDF: vista original disponible', await page.isVisible('#btn-original'));
    await page.click('#btn-original');
    await page.waitForSelector('#original-host canvas', { timeout: 30000 });
    await page.waitForTimeout(800);
    await shot(page, '19b-pdf-vista-original');
    await page.click('#original-read');
    await page.waitForTimeout(500);
    check('«Leer desde esta página» vuelve a la lectura', (await state(page)).playing && !(await page.isVisible('#original-view')));
    await page.evaluate(() => LV.app.pause());

    // PDF escaneado: OCR automático
    await goHome(page);
    await page.setInputFiles('#file-input', path.join(FIX, 'escaneado.pdf'));
    await page.waitForFunction(() => !document.querySelector('#view-reader').hidden && LV.app.state.book && /PDF/i.test(LV.app.state.book.source), null, { timeout: 120000 });
    const scanned = await page.evaluate(() => LV.app.state.book.text.slice(0, 80));
    check('PDF escaneado: texto reconocido por OCR', /murci|veloz|saxof/i.test(scanned), scanned);
    check('El OCR usado es Indra', await page.evaluate(() => LV.lastOcrEngine) === 'indra', await page.evaluate(() => LV.lastOcrEngine));

    // Página escaneada torcida y con ruido: Indra la endereza y quita cabecera y número de página
    await goHome(page);
    await page.setInputFiles('#file-input', path.join(FIX, 'pagina-inclinada.jpg'));
    await page.waitForFunction(() => LV.app.state.book && LV.app.state.book.source === 'OCR' && /hidalgo/.test(LV.app.state.book.text), null, { timeout: 120000 });
    const tilted = await page.evaluate(() => LV.app.state.book.text);
    check('OCR de página inclinada: empieza por el título', /^Capítulo primero/.test(tilted), tilted.slice(0, 60));
    check('OCR de página inclinada: texto completo y sin cabecera ni número de página',
        /En un lugar de la Mancha, de cuyo nombre no quiero acordarme/.test(tilted) && /podadera\./.test(tilted) &&
        !/DON QUIJOTE|\b17\b/.test(tilted), tilted.slice(-80));

    await goHome(page);
    await page.setInputFiles('#file-input', path.join(FIX, 'shot.png'));
    await page.waitForTimeout(400);
    await shot(page, '19-ocr-en-progreso');
    // Espera a ESTE libro (el anterior también es de OCR): si no, su OCR terminaría más tarde y se abriría encima
    await page.waitForFunction(() => LV.app.state.book && LV.app.state.book.source === 'OCR' && /primer párrafo/.test(LV.app.state.book.text), null, { timeout: 90000 });
    const ocr = await page.evaluate(() => LV.app.state.book.text.slice(0, 80));
    check('OCR de una captura de pantalla', ocr.length > 10, ocr);
    await page.evaluate(() => LV.app.setMode('guided'));
    await shot(page, '20-texto-desde-captura');

    // Pegar texto
    await goHome(page);
    await page.locator('[data-open="paste"]:visible').first().click();
    await page.fill('#paste-title', 'Texto pegado de prueba');
    await page.fill('#paste-text', 'La lectura veloz es una habilidad que se entrena. Con práctica diaria, la vista aprende a avanzar con menos pausas. Lo importante es mantener la comprensión.');
    await shot(page, '21-pegar-texto');
    await page.click('#paste-ok');
    await page.waitForFunction(() => LV.app.state.book && LV.app.state.book.title === 'Texto pegado de prueba');
    check('Pegar texto abre el lector', true);

    // Biblioteca
    await page.keyboard.press('b');
    await page.waitForTimeout(400);
    const books = (await page.$$('#library-list .book-card')).length;
    await shot(page, '22-biblioteca');
    check('La biblioteca guarda todos los textos', books >= 20, books);
    await page.keyboard.press('Escape');

    // Persistencia de la posición tras recargar
    await page.evaluate(() => LV.app.seek(15));
    await page.waitForTimeout(1800);
    await page.reload();
    await page.waitForFunction(() => window.LV && LV.app);
    await page.waitForTimeout(500);
    await page.click('#recent-books .book-card');
    await page.waitForFunction(() => LV.app.state.tok);
    const reopened = await page.evaluate(() => ({ pos: LV.app.state.pos, title: LV.app.state.book.title }));
    check('Recuerda la posición al recargar', reopened.pos === 15 && reopened.title === 'Texto pegado de prueba', reopened);

    // Inicio con historial y estadísticas
    await goHome(page);
    await page.waitForTimeout(400);
    await shot(page, '23-inicio-con-biblioteca');
    await page.locator('[data-open="stats"]:visible').first().click();
    await page.waitForTimeout(400);
    await shot(page, '24-estadisticas');
    check('Las estadísticas registran sesiones', (await page.$$('.session-item')).length > 0);
    await page.keyboard.press('Escape');

    // Entrenamiento
    await page.click('#open-training');
    await page.waitForTimeout(300);
    await shot(page, '25-entrenamiento');
    const cards = await page.$$('#view-training [data-ex], #view-training .tr-card, #view-training button.tr-hub-card');
    check('El centro de entrenamiento muestra ejercicios', cards.length >= 4, cards.length);
    if (cards[0]) {
        await cards[0].click();
        await page.waitForTimeout(400);
        await shot(page, '26-tabla-schulte');
        await page.keyboard.press('Escape');
    }
    const cards2 = await page.$$('#view-training [data-ex], #view-training .tr-card, #view-training button.tr-hub-card');
    if (cards2[1]) {
        await cards2[1].click();
        await page.waitForTimeout(300);
        const start = await page.$('#view-training .btn');
        if (start) await start.click();
        await page.waitForTimeout(900);
        await shot(page, '27-destello');
        await page.keyboard.press('Escape');
    }

    // Service worker (PWA)
    const sw = await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        return !!reg;
    });
    check('El service worker (modo sin conexión) se registra', sw);
    await page.context().close();

    /* ---------------- Móvil ---------------- */
    console.log('\nMóvil (390×844)');
    const mob = await newPage(browser, { width: 390, height: 844 }, errors);
    await mob.waitForTimeout(500);
    await shot(mob, '30-movil-inicio');
    await openSample(mob);
    await mob.evaluate(() => LV.app.setSetting('immersive', false));
    for (const [k, m] of [['31', 'focus'], ['32', 'guided'], ['33', 'peri']]) {
        await mob.evaluate((m) => { LV.app.setMode(m); LV.app.seek(30); LV.app.play(); }, m);
        await mob.waitForTimeout(1800);
        await shot(mob, `${k}-movil-${m}`);
        await mob.evaluate(() => LV.app.pause());
    }
    const overflow = await mob.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check('Sin desplazamiento horizontal en móvil', !overflow);
    await mob.keyboard.press('s');
    await mob.waitForTimeout(400);
    await shot(mob, '34-movil-ajustes');
    await mob.context().close();

    /* ---------------- Táctil (Android) ---------------- */
    console.log('\nTáctil: gestos al estilo VLC (390×844)');
    {
        const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
        const tp = await tctx.newPage();
        tp.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
        const cdp = await tctx.newCDPSession(tp);
        const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y]) => ({ x, y })) });
        const swipe = async (x0, y0, x1, y1, name) => {
            await touch('touchStart', [[x0, y0]]);
            for (let i = 1; i <= 12; i++) { await touch('touchMove', [[x0 + ((x1 - x0) * i) / 12, y0 + ((y1 - y0) * i) / 12]]); await tp.waitForTimeout(16); }
            if (name) await tp.screenshot({ path: path.join(OUT, name + '.png') });
            await touch('touchEnd', []);
            await tp.waitForTimeout(150);
        };
        const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await tp.waitForTimeout(40); await touch('touchEnd', []); };
        const ts = () => tp.evaluate(() => ({ pos: LV.app.state.pos, playing: LV.app.state.playing, wpm: LV.app.settings.wpm, size: LV.app.settings.rsvpSize, sheet: !document.querySelector('#quick-sheet').hidden }));
        await tp.goto(`http://localhost:${PORT}/`);
        await tp.waitForFunction(() => window.LV && LV.app);
        await tp.click('#load-sample');
        await tp.waitForFunction(() => LV.app.state.tok);
        await tp.waitForTimeout(300);
        check('Táctil: guía de gestos la primera vez', await tp.isVisible('#gesture-coach'));
        await tp.screenshot({ path: path.join(OUT, '40-tactil-guia.png') });
        await tp.tap('#coach-ok');
        await tp.evaluate(() => LV.app.seek(20));
        await tp.screenshot({ path: path.join(OUT, '41-tactil-lector.png') });
        let t0 = await ts();
        await swipe(330, 520, 330, 300, '42-tactil-velocidad');
        let t1 = await ts();
        check('Táctil: deslizar arriba a la derecha sube la velocidad', t1.wpm > t0.wpm, [t0.wpm, t1.wpm]);
        await swipe(60, 400, 60, 520);
        let t2 = await ts();
        check('Táctil: deslizar abajo a la izquierda reduce el texto', t2.size < t1.size, [t1.size, t2.size]);
        await swipe(100, 420, 320, 420, '43-tactil-avanzar');
        let t3 = await ts();
        check('Táctil: deslizar en horizontal avanza en el texto', t3.pos > t2.pos, [t2.pos, t3.pos]);
        await tap(195, 420);
        await tp.waitForTimeout(200);
        check('Táctil: un toque inicia la lectura', (await ts()).playing);
        await tap(195, 420);
        await tp.waitForTimeout(200);
        check('Táctil: otro toque la pausa', !(await ts()).playing);
        const before = (await ts()).pos;
        await tap(340, 420);
        await tp.waitForTimeout(80);
        await tap(340, 420);
        await tp.waitForTimeout(200);
        check('Táctil: doble toque a la derecha salta a la frase siguiente', (await ts()).pos > before);
        await touch('touchStart', [[195, 420]]);
        await tp.waitForTimeout(750);
        await touch('touchEnd', []);
        await tp.waitForTimeout(350);
        check('Táctil: mantener pulsado abre el panel rápido', (await ts()).sheet);
        await tp.screenshot({ path: path.join(OUT, '44-tactil-panel.png') });
        await tp.evaluate(() => { document.querySelector('#sheet-scrim').click(); });
        await tp.waitForTimeout(600);

        // Pellizcar: tamaño del texto (dos dedos)
        const p0 = await ts();
        await touch('touchStart', [[150, 420], [240, 420]]);
        for (let i = 1; i <= 10; i++) { await touch('touchMove', [[150 - i * 8, 420], [240 + i * 8, 420]]); await tp.waitForTimeout(16); }
        await tp.screenshot({ path: path.join(OUT, '45-tactil-pellizcar.png') });
        await touch('touchEnd', []);
        await tp.waitForTimeout(200);
        const p1 = await ts();
        check('Táctil: pellizcar agranda el texto', p1.size > p0.size && !p1.playing && !p1.sheet, [p0.size, p1.size]);

        // Modos de página: los mismos gestos en toda la pantalla (antes solo en los bordes)
        await tp.evaluate(() => { LV.app.setMode('guided'); LV.app.seek(20); });
        await tp.waitForTimeout(300);
        const g0 = await tp.evaluate(() => ({ wpm: LV.app.settings.wpm, size: LV.app.settings.pageSize, pos: LV.app.state.pos }));
        await swipe(280, 520, 280, 320);
        await swipe(110, 320, 110, 480);
        await swipe(90, 420, 330, 420);
        const g1 = await tp.evaluate(() => ({ wpm: LV.app.settings.wpm, size: LV.app.settings.pageSize, pos: LV.app.state.pos }));
        check('Táctil (modo página): deslizar en la mitad derecha cambia la velocidad', g1.wpm > g0.wpm, [g0.wpm, g1.wpm]);
        check('Táctil (modo página): en la mitad izquierda, el tamaño', g1.size < g0.size, [g0.size, g1.size]);
        check('Táctil (modo página): deslizar en horizontal avanza', g1.pos > g0.pos, [g0.pos, g1.pos]);
        await tap(195, 420);
        await tp.waitForTimeout(450);
        check('Táctil (modo página): un toque inicia la lectura', (await ts()).playing);
        await tp.evaluate(() => LV.app.pause());
        await tctx.close();
    }

    /* ---------------- Integración con PixPin (simulada) ---------------- */
    console.log('\nIntegración con PixPin');
    {
        const pctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const pp = await pctx.newPage();
        pp.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
        const pdf = fs.readFileSync(path.join(FIX, 'con-imagen.pdf')).toString('base64');
        await pp.addInitScript((pdf) => {
            window.__calls = [];
            window.__ev = {};
            const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
            window.__TAURI__ = {
                core: { invoke: async (c, a) => { window.__calls.push([c, JSON.parse(JSON.stringify(a || {}))]); return c === 'pixpin_read_file' ? bytes.buffer.slice(0) : null; } },
                event: { listen: async (n, f) => { window.__ev[n] = f; return () => {}; } },
            };
        }, pdf);
        await pp.goto(`http://localhost:${PORT}/`);
        await pp.waitForFunction(() => window.__ev && window.__ev['pixpin-open']);
        const link = (t) => 'lecturaveloz://pixpin/abrir?v=1&doc=abc123&ruta=' + encodeURIComponent('C:\\Docs\\Informe.pdf') + '&nombre=Informe.pdf&tipo=pdf&pagina=1&frac=0.5&fraccion=0.5&paginas=3&t=' + t;
        await pp.evaluate((u) => window.__ev['pixpin-open']({ payload: u }), link(Date.now()));
        await pp.waitForFunction(() => LV.app.state.book && LV.app.state.book.source === 'PixPin', null, { timeout: 30000 });
        await pp.waitForTimeout(500);
        const o = await pp.evaluate(() => ({ pos: LV.app.state.pos, n: LV.app.state.tok.words.length, tags: LV.app.state.book.tags, reader: !document.querySelector('#view-reader').hidden }));
        check('PixPin: abre el documento directamente en el lector', o.reader, o);
        check('PixPin: continúa desde el marcador verde (página 2)', o.pos > 20 && o.pos < 49, o.pos);
        check('PixPin: el libro queda etiquetado «PixPin»', (o.tags || []).includes('PixPin'), o.tags);
        await pp.evaluate(() => { LV.app.setSetting('wpm', 600); LV.app.play(); });
        await pp.waitForTimeout(1200);
        await pp.evaluate(() => LV.app.pause());
        await pp.waitForTimeout(300);
        const sync = await pp.evaluate(() => window.__calls.filter((c) => c[0] === 'pixpin_sync').map((c) => c[1].progress));
        const lastSync = sync[sync.length - 1] || {};
        check('PixPin: devuelve el progreso (página y posición) al pausar', lastSync.doc === 'abc123' && lastSync.tipo === 'pdf' && typeof lastSync.pagina === 'number', lastSync);
        const lvPos = await pp.evaluate(() => LV.app.state.pos);
        await pp.evaluate((u) => window.__ev['pixpin-open']({ payload: u }), link(1000));
        await pp.waitForTimeout(800);
        check('PixPin: si el marcador de PixPin es más antiguo, gana Lectura Veloz', (await pp.evaluate(() => LV.app.state.pos)) === lvPos);
        check('PixPin: no duplica el libro al reabrirlo', (await pp.evaluate(async () => (await LV.storage.books.all()).length)) === 1);
        check('PixPin: lo que llegó por lecturaveloz://pixpin vuelve a pixpinmax:// (PC sin actualizar)', lastSync.origen === 'pixpin', lastSync);
        // PinDesk (1-nov-2026): el anfitrión nuevo abre igual y el punto vuelve a pindesk://.
        const linkPD = 'lecturaveloz://pindesk/abrir?v=1&doc=pd0001&ruta=' + encodeURIComponent('C:\\Docs\\Otro.pdf') + '&nombre=Otro.pdf&tipo=pdf&pagina=0&frac=0&fraccion=0.5&paginas=3&t=' + Date.now();
        await pp.evaluate((u) => window.__ev['pixpin-open']({ payload: u }), linkPD);
        await pp.waitForFunction(() => LV.app.state.book && LV.app.state.book.pixpin && LV.app.state.book.pixpin.doc === 'pd0001', null, { timeout: 30000 });
        await pp.waitForTimeout(500);
        await pp.evaluate(() => { LV.app.play(); });
        await pp.waitForTimeout(800);
        await pp.evaluate(() => LV.app.pause());
        await pp.waitForTimeout(300);
        const syncPD = await pp.evaluate(() => window.__calls.filter((c) => c[0] === 'pixpin_sync').map((c) => c[1].progress).filter((x) => x.doc === 'pd0001'));
        const lastPD = syncPD[syncPD.length - 1] || {};
        check('PinDesk: lecturaveloz://pindesk/abrir abre el documento', (await pp.evaluate(() => LV.app.state.book.source)) === 'PixPin');
        check('PinDesk: el punto vuelve con origen «pindesk» (pindesk://lectura-veloz)', lastPD.origen === 'pindesk', lastPD);
        await pp.click('#reader-back');
        await pp.waitForTimeout(400);
        await pp.screenshot({ path: path.join(OUT, '50-pixpin-biblioteca.png') });
        await pctx.close();
    }

    /* ------- PixPin en Android (simulado, con la comprobación de permisos de Tauri) ------- */
    console.log('\nIntegración con PixPin en Android');
    {
        const actx = await browser.newContext({
            viewport: { width: 412, height: 860 },
            userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36',
        });
        const ap = await actx.newPage();
        ap.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
        await ap.addInitScript(() => {
            window.__calls = [];
            window.__ev = {};
            window.__fail = null;
            // Como Tauri 2: el permiso de un comando de plugin se mira con el nombre tal cual llega
            // (`lv-tts:allow-copy-uri` permite `copy_uri`, no `copyUri`), y luego se pasa a camelCase.
            const ALLOWED = ['speak', 'stop', 'voices', 'vibrate', 'copy_uri', 'notify_pixpin', 'register_listener', 'remove_listener', 'insets', 'system_bars', 'open_in_pixpin'];
            const md = '# Capítulo uno\n\n' + Array.from({ length: 40 }, (_, i) => 'Frase número ' + (i + 1) + ' del documento de prueba.').join(' ') + '\n';
            window.__TAURI__ = {
                core: {
                    invoke: async (c, a, o) => {
                        if (c === 'pixpin_stage_file') {
                            const name = decodeURIComponent((o && o.headers && o.headers['x-name']) || '');
                            window.__stage = { size: a && a.byteLength, name };
                            window.__calls.push([c, window.__stage]);
                            return '/data/user/0/com.lecturaveloz.app/cache/abrir-en-pixpin/' + name;
                        }
                        window.__calls.push([c, JSON.parse(JSON.stringify(a || {}))]);
                        const m = /^plugin:lv-tts\|(.+)$/.exec(c);
                        if (m && !ALLOWED.includes(m[1])) throw 'Command ' + c + ' not allowed by ACL';
                        if (c === 'plugin:lv-tts|copy_uri') {
                            if (window.__fail) throw window.__fail;
                            return { path: '/data/user/0/com.lecturaveloz.app/cache/pixpin/' + a.name };
                        }
                        if (c === 'pixpin_read_file') return new TextEncoder().encode(md).buffer;
                        if (c === 'plugin:lv-tts|insets') return { top: 32, right: 0, bottom: 24, left: 0 };
                        return null;
                    },
                    addPluginListener: async () => ({ unregister() {} }),
                },
                event: { listen: async (n, f) => { window.__ev[n] = f; return () => {}; } },
            };
        });
        await ap.goto(`http://localhost:${PORT}/`);
        await ap.waitForFunction(() => window.__ev && window.__ev['pixpin-open']);
        const uri = 'content://com.forge.pixpin.fileprovider/guardados/Mi%20nota%20(1).md';
        const link = (doc, nombre) => 'lecturaveloz://pixpin/abrir?doc=' + doc + '&nombre=' + encodeURIComponent(nombre) +
            '&uri=' + encodeURIComponent(uri) + '&tipo=texto&pagina=0&frac=0&fraccion=0.5&paginas=0&t=' + Date.now();
        const l1 = link('nota01', 'Mi nota (1) ñ+.md');
        // Llega dos veces seguidas (evento y quick_read_ready al arrancar en frío)
        await ap.evaluate((u) => { window.__ev['pixpin-open']({ payload: u }); window.__ev['pixpin-open']({ payload: u }); }, l1);
        await ap.waitForFunction(() => LV.app.state.book && LV.app.state.book.source === 'PixPin', null, { timeout: 30000 });
        await ap.waitForTimeout(500);
        const calls = await ap.evaluate(() => window.__calls.map((c) => c[0]));
        const bar = await ap.evaluate(() => ({
            btn: Math.round(document.querySelector('.hud-top .hud-btn, .hud-top button').getBoundingClientRect().top),
            bars: window.__calls.filter((c) => c[0] === 'plugin:lv-tts|system_bars').length,
        }));
        check('Android: los botones de arriba quedan debajo de la barra de estado', bar.btn >= 32 + 6, bar);
        check('Android: el color de los iconos de la barra de estado sigue al tema', bar.bars > 0, bar);
        const copy = await ap.evaluate(() => (window.__calls.find((c) => c[0] === 'plugin:lv-tts|copy_uri') || [])[1]);
        check('PixPin Android: copia el content:// con `plugin:lv-tts|copy_uri`', !!copy && copy.uri === uri, calls);
        check('PixPin Android: el nombre llega descodificado y con su extensión', copy && copy.name === 'Mi nota (1) ñ+.md', copy);
        const ab = await ap.evaluate(() => ({ title: LV.app.state.book.title, pos: LV.app.state.pos, n: LV.app.state.tok.words.length, books: 0 }));
        ab.books = await ap.evaluate(async () => (await LV.storage.books.all()).length);
        check('PixPin Android: abre el documento en su marcador verde', ab.pos > ab.n * 0.3 && ab.pos < ab.n * 0.7, ab);
        check('PixPin Android: el enlace repetido no duplica el libro', ab.books === 1, ab.books);
        await ap.evaluate(() => { LV.app.play(); });
        await ap.waitForTimeout(800);
        await ap.evaluate(() => LV.app.pause());
        await ap.waitForTimeout(300);
        const back = await ap.evaluate(() => window.__calls.filter((c) => /notify/i.test(c[0])).map((c) => c[0]));
        check('PixPin Android: devuelve el punto con `plugin:lv-tts|notify_pixpin`', back.length > 0 && back.every((c) => c === 'plugin:lv-tts|notify_pixpin'), back);
        // «Original» → el documento se abre en PixPin (no en un visor de Lectura Veloz)
        await ap.evaluate(() => { document.querySelector('#sheet-original').click(); });
        await ap.waitForTimeout(800);
        const opened = await ap.evaluate(() => ({
            stage: window.__stage || null,
            open: (window.__calls.find((c) => c[0] === 'plugin:lv-tts|open_in_pixpin') || [])[1] || null,
            inside: !document.querySelector('#original-view').hidden,
        }));
        check('Abrir en PixPin: manda el archivo original tal cual (nombre y bytes)',
            !!opened.stage && opened.stage.name === 'Mi nota (1) ñ+.md' && opened.stage.size > 10, opened.stage);
        check('Abrir en PixPin: Android lo abre en PixPin con su código de mensaje y tipo',
            !!opened.open && opened.open.doc === 'nota01' && opened.open.mime === 'text/markdown' &&
            /abrir-en-pixpin\/Mi nota/.test(opened.open.path) && !opened.inside, opened.open);
        // Si falla, el aviso dice qué paso y por qué
        await ap.evaluate(() => { window.__fail = 'No se pudo leer el documento de PixPin: PixPin no dio permiso de lectura'; });
        await ap.evaluate((u) => window.__ev['pixpin-open']({ payload: u }), link('otro02', 'Otro.pdf'));
        await ap.waitForTimeout(800);
        const err = await ap.evaluate(() => Array.from(document.querySelectorAll('.toast, [class*="toast"]')).map((x) => x.textContent).join(' | '));
        check('PixPin Android: el error dice el motivo de verdad', /copiar el documento de PixPin/.test(err) && /permiso de lectura/.test(err), err);
        await actx.close();
    }

    /* ------- iPhone y iPad (simulados: UA, pantalla táctil y plugin nativo con sus permisos) ------- */
    const IOS_MOCK = ({ touchPoints, files, cold }) => {
        Object.defineProperty(navigator, 'maxTouchPoints', { value: touchPoints, configurable: true });
        const calls = window.__calls = [];
        window.__ev = {};
        window.__pixpin = [];
        window.__pl = {};
        const st = window.__ios = {
            voices: [], openError: null, speaking: null,
            read: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, Uint8Array.from(atob(v), (c) => c.charCodeAt(0))])),
        };
        const ALLOWED = ['speak', 'stop', 'voices', 'vibrate', 'register_listener', 'remove_listener', 'insets', 'system_bars', 'keep_awake', 'open_document'];
        const fire = (ev, p) => (window.__pl[ev] || []).forEach((f) => f(p));
        const speak = (a) => {
            const me = st.speaking = { id: a.id };
            const words = [...a.text.matchAll(/\S+/g)];
            let i = 0;
            const tick = () => {
                if (st.speaking !== me) return; // cortado: el nativo no avisa del final
                if (i < words.length) { fire('word', { id: a.id, start: words[i].index, end: words[i].index + words[i][0].length }); i++; setTimeout(tick, 60); }
                else { st.speaking = null; fire('end', { id: a.id }); }
            };
            setTimeout(() => { fire('start', { id: a.id }); tick(); }, 20);
        };
        window.__TAURI__ = {
            core: {
                invoke: async (c, a, o) => {
                    if (c === 'pixpin_stage_file') {
                        const name = decodeURIComponent((o && o.headers && o.headers['x-name']) || '');
                        calls.push([c, { name, size: a && a.byteLength }]);
                        return '/var/mobile/Containers/Data/Application/X/Library/Caches/com.lecturaveloz.app/abrir-en-pixpin/' + name;
                    }
                    calls.push([c, JSON.parse(JSON.stringify(a || {}))]);
                    if (/copy_uri|notify_pixpin|open_in_pixpin|pixpin_sync|pixpin_open/.test(c)) window.__pixpin.push(c);
                    const m = /^plugin:lv-tts\|(.+)$/.exec(c);
                    if (m && !ALLOWED.includes(m[1])) throw 'Command ' + c + ' not allowed by ACL';
                    if (c === 'plugin:lv-tts|voices') return { voices: st.voices, engine: 'AVSpeechSynthesizer' };
                    if (c === 'plugin:lv-tts|speak') speak(a);
                    if (c === 'plugin:lv-tts|stop') st.speaking = null;
                    if (c === 'plugin:lv-tts|insets') return { top: 0, right: 0, bottom: 0, left: 0 };
                    if (c === 'plugin:lv-tts|open_document' && st.openError) throw st.openError;
                    if (c === 'pixpin_read_file') {
                        // Rust borra la copia al leerla: una segunda lectura falla
                        const b = st.read[a.path];
                        delete st.read[a.path];
                        if (!b) throw 'No se encontró el documento (' + a.path + ')';
                        return b.buffer.slice(0);
                    }
                    if (c === 'quick_read_ready') return cold ? { type: 'files', files: cold } : null;
                    return null;
                },
                addPluginListener: async (p, ev, f) => { (window.__pl[ev] = window.__pl[ev] || []).push(f); return { unregister() {} }; },
            },
            event: {
                listen: async (n, f) => {
                    window.__ev[n] = f;
                    if (n === 'open-files' && cold) setTimeout(() => f({ payload: cold }), 0); // en frío llega por las dos vías
                    return () => {};
                },
            },
        };
    };
    const b64 = (s) => Buffer.from(s).toString('base64');
    const INBOX = '/private/var/mobile/Containers/Data/Application/X/Documents/Inbox/';
    const IOS_DEVICES = [
        { name: 'iPhone', w: 393, h: 852, top: 59, bottom: 34, side: 59, scheme: 'dark',
            ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148' },
        // El WKWebView del iPad se presenta como un Mac
        { name: 'iPad', w: 820, h: 1180, top: 24, bottom: 20, side: 0, scheme: 'light',
            ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)' },
    ];
    for (const [d, dev] of IOS_DEVICES.entries()) {
        console.log(`\n${dev.name} (simulado, ${dev.w}×${dev.h})`);
        const N = dev.name;
        const ictx = await browser.newContext({ viewport: { width: dev.w, height: dev.h }, hasTouch: true, isMobile: true, colorScheme: dev.scheme, locale: 'es-ES', userAgent: dev.ua });
        const ip = await ictx.newPage();
        ip.on('pageerror', (e) => errors.push(`pageerror (${N}): ` + e.message));
        const cdp = await ictx.newCDPSession(ip);
        const safe = (land) => cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: land
            ? { top: dev.side ? 0 : dev.top, bottom: 21, left: dev.side, right: dev.side } : { top: dev.top, bottom: dev.bottom, left: 0, right: 0 } });
        await safe(false);
        const cshot = (n) => ip.screenshot({ path: path.join(OUT, `${60 + d * 20 + n[0]}-${N.toLowerCase()}-${n[1]}.png`) });
        const cold = [{ path: INBOX + 'Nota fría.md', name: 'Nota fría.md' }];
        await ip.addInitScript(IOS_MOCK, { touchPoints: 5, cold, files: {
            [cold[0].path]: b64('# Nota fría\n\nEste documento se abrió con la app cerrada, desde Archivos.\n'),
            [INBOX + 'Caliente.txt']: b64('Este documento llegó con la app abierta y se lee en el momento.'),
            [INBOX + 'Otro.txt']: b64('Y este otro venía en la misma tanda, justo después del primero.'),
            [INBOX + 'IMG_0042.HEIC']: fs.readFileSync(path.join(FIX, 'shot.png')).toString('base64'),
        } });
        const names = () => ip.evaluate(() => window.__calls.map((c) => c[0]));
        const callsOf = (c) => ip.evaluate((c) => window.__calls.filter((x) => x[0] === c).map((x) => x[1]), c);
        const libCount = () => ip.evaluate(async () => (await LV.storage.books.all()).length);
        const clearCalls = () => ip.evaluate(() => { window.__calls.length = 0; });

        // Arranque en frío con un archivo (evento y quick_read_ready a la vez)
        await ip.goto(`http://localhost:${PORT}/`);
        await ip.waitForFunction(() => window.LV && LV.app && LV.app.state.book, null, { timeout: 30000 });
        await ip.waitForTimeout(700);
        check(`${N}: se reconoce como app de iOS`, await ip.evaluate(() => LV.platform.iosApp && LV.platform.mobileApp && !LV.platform.android && document.body.classList.contains('mobile-app') && document.body.classList.contains('touch') && document.body.classList.contains('no-mini')));
        const coldRes = { title: await ip.evaluate(() => LV.app.state.book.title), books: await libCount(), reads: (await callsOf('pixpin_read_file')).length, toasts: await ip.evaluate(() => document.querySelectorAll('.toast.is-error').length) };
        check(`${N}: archivo abierto en frío, sin duplicar aunque llegue por las dos vías`, /Nota fría/.test(coldRes.title) && coldRes.books === 1 && coldRes.reads === 1 && coldRes.toasts === 0, coldRes);
        await cshot([0, 'guia']);
        await ip.tap('#coach-ok');

        // Barras del sistema: {light, auto} y las env() intactas
        const bars = async () => { const b = await callsOf('plugin:lv-tts|system_bars'); return b[b.length - 1]; };
        const b1 = await bars();
        await ip.evaluate(() => LV.app.setSetting('theme', 'sepia'));
        const b2 = await bars();
        await ip.evaluate(() => LV.app.setSetting('theme', 'midnight'));
        const b3 = await bars();
        await ip.evaluate(() => LV.app.setSetting('theme', 'auto'));
        check(`${N}: barra de estado con {light, auto}`, b1.auto === true && b1.light === (dev.scheme === 'light') && b2.light === true && b2.auto === false && b3.light === false && b3.auto === false, [b1, b2, b3]);
        const topOf = (s) => ip.evaluate((s) => Math.round(document.querySelector(s).getBoundingClientRect().top), s);
        check(`${N}: los márgenes seguros son los de env()`, (await ip.evaluate(() => document.documentElement.style.getPropertyValue('--safe-top'))) === '' && (await topOf('#reader-back')) >= dev.top, await topOf('#reader-back'));

        // Pantalla encendida solo mientras se lee
        await clearCalls();
        await ip.evaluate(() => { LV.app.setMode('focus'); LV.app.seek(0); LV.app.play(); });
        await ip.waitForTimeout(500);
        await ip.evaluate(() => LV.app.pause());
        await ip.evaluate(() => LV.app.play());
        await ip.waitForTimeout(200);
        await ip.evaluate(() => document.querySelector('#reader-back').click());
        await ip.waitForTimeout(300);
        const awake = (await callsOf('plugin:lv-tts|keep_awake')).map((x) => x.on);
        check(`${N}: la pantalla no se apaga mientras se lee (leer, pausar, leer, salir)`, JSON.stringify(awake) === '[true,false,true,false]', awake);
        await cshot([1, 'inicio']);

        // Textos: ni PixPin ni atajos de teclado que no existen
        const texts = await ip.evaluate(() => {
            const bad = [];
            const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
            while (w.nextNode()) {
                const x = w.currentNode;
                if (x.nodeType === 3) { if (!/^(SCRIPT|STYLE)$/.test(x.parentNode.tagName) && /pixpin/i.test(x.data)) bad.push(x.data.trim()); }
                else ['title', 'aria-label', 'placeholder', 'alt'].forEach((a) => { if (/pixpin/i.test(x.getAttribute(a) || '')) bad.push(a + '=' + x.getAttribute(a)); });
            }
            return { bad, drop: document.querySelector('.dropzone-title').textContent, orig: document.querySelector('#sheet-original').textContent.trim(), accept: document.querySelector('#file-input').hasAttribute('accept') };
        });
        check(`${N}: ningún texto, título ni etiqueta menciona PixPin`, texts.bad.length === 0 && texts.orig === 'Ver original' && /Toca/.test(texts.drop) && texts.accept, texts);

        // Voces: la lista vacía del arranque no se queda guardada; al volver de Ajustes aparecen las nuevas
        const voicesUi = () => ip.evaluate(() => ({ opts: [...document.querySelectorAll('#voice-select option')].map((o) => o.textContent), sel: LV.app.settings.voiceId, hint: document.querySelector('#voice-hint').textContent }));
        const back = () => ip.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        await ip.evaluate(() => {
            window.__ios.voices = [
                { id: 'com.apple.eloquence.es-ES.Eddy', lang: 'es-ES', network: false, quality: 300, name: 'Eddy' },
                { id: 'com.apple.voice.compact.es-MX.Paulina', lang: 'es-MX', network: false, quality: 300, name: 'Paulina' },
                { id: 'com.apple.voice.compact.es-ES.Monica', lang: 'es-ES', network: false, quality: 300, name: 'Mónica' },
                { id: 'com.apple.voice.enhanced.en-US.Ava', lang: 'en-US', network: false, quality: 400, name: 'Ava (Enhanced)' },
            ];
        });
        await back();
        await ip.waitForTimeout(200);
        const v1 = await voicesUi();
        check(`${N}: las voces aparecen al volver a la app y se elige una normal en español`, v1.opts.length === 4 && v1.sel === 'com.apple.voice.compact.es-ES.Monica' && v1.opts.some((o) => /^Mónica · Español/.test(o)), v1);
        await ip.evaluate(() => {
            window.__ios.voices.push({ id: 'com.apple.voice.enhanced.es-ES.Monica', lang: 'es-ES', network: false, quality: 400, name: 'Mónica (Enhanced)' },
                { id: 'com.apple.voice.premium.es-ES.Marisol', lang: 'es-ES', network: false, quality: 500, name: 'Marisol (Premium)' });
        });
        await back();
        await ip.waitForTimeout(200);
        const v2 = await voicesUi();
        check(`${N}: voces recién descargadas, con su calidad en el nombre`, v2.sel === 'com.apple.voice.premium.es-ES.Marisol' && v2.opts.some((o) => /^Mónica \(mejorada\) · Español.*✦/.test(o)) && v2.opts.some((o) => /^Marisol \(premium\) · /.test(o)), v2);
        check(`${N}: explica dónde se descargan voces`, new RegExp(`Ajustes del ${N} → Accesibilidad → Leer y hablar.*Voces`).test(v2.hint), v2.hint);

        // Leer en voz alta con el motor nativo: palabra a palabra y de una frase a la siguiente
        await ip.tap('#load-sample');
        await ip.waitForFunction(() => LV.app.state.tok && LV.app.state.book.source === 'ejemplo');
        await clearCalls();
        await ip.evaluate(() => { LV.app.setMode('listen'); LV.app.seek(0); LV.app.play(); });
        await ip.waitForFunction(() => window.__calls.filter((c) => c[0] === 'plugin:lv-tts|speak').length >= 3, null, { timeout: 15000 }).catch(() => {});
        await ip.waitForTimeout(400);
        const spk = await callsOf('plugin:lv-tts|speak');
        const spPos = (await state(ip)).pos;
        await cshot([2, 'escuchar']);
        await ip.evaluate(() => LV.app.pause());
        const firstTwo = spk.slice(0, 2).map((s) => s.text.split(/\s+/).length).reduce((a, b) => a + b, 0);
        check(`${N}: voz nativa: «end» pasa a la frase siguiente y «word» mueve el resaltado`, spk.length >= 3 && spPos >= firstTwo - 1 && spk[0].voice === 'com.apple.voice.premium.es-ES.Marisol' && spk[0].rate === 1, { n: spk.length, spPos, firstTwo });
        check(`${N}: al pausar se para la voz`, (await ip.evaluate(() => window.__ios.speaking)) === null && (await names()).includes('plugin:lv-tts|stop'));

        // «Ver original»: el visor del sistema (aquí, el texto: no hay archivo)
        await ip.evaluate(() => document.querySelector('#sheet-original').click());
        await ip.waitForTimeout(400);
        const staged = (await callsOf('pixpin_stage_file'))[0];
        const opened = (await callsOf('plugin:lv-tts|open_document'))[0];
        check(`${N}: «Ver original» usa open_document con la ruta preparada`, !!staged && staged.size > 10 && !!opened && /^\/var\/mobile\/.*\/abrir-en-pixpin\/.+\.txt$/.test(opened.path), { staged, opened });
        await ip.evaluate(() => { window.__ios.openError = 'No hay ninguna app para abrir este documento.'; document.querySelector('#sheet-original').click(); });
        await ip.waitForTimeout(400);
        check(`${N}: si no se puede abrir, dice por qué`, await ip.evaluate(() => /No hay ninguna app/.test(document.querySelector('#toasts').textContent)));

        // Archivos con la app abierta: en mitad de una lectura y con un diálogo encima
        await ip.evaluate(() => { LV.app.setMode('focus'); LV.app.play(); document.querySelector('#modal-paste').showModal(); });
        await clearCalls();
        const before = await libCount();
        await ip.evaluate((dir) => {
            const one = [{ path: dir + 'Caliente.txt', name: 'Caliente.txt' }];
            window.__ev['open-files']({ payload: one });
            window.__ev['open-files']({ payload: one }); // repetido
            window.__ev['open-files']({ payload: [{ path: dir + 'Otro.txt', name: 'Otro.txt' }] });
        }, INBOX);
        await ip.waitForFunction(() => /misma tanda/.test(LV.app.state.book.text), null, { timeout: 15000 }).catch(() => {});
        await ip.waitForTimeout(300);
        const hot = { added: (await libCount()) - before, reads: (await callsOf('pixpin_read_file')).length, dialog: await ip.evaluate(() => !!document.querySelector('dialog[open]')), playing: (await state(ip)).playing, err: await ip.evaluate(() => [...document.querySelectorAll('.toast.is-error')].map((t) => t.textContent)) };
        check(`${N}: archivos abiertos en caliente, cada uno una sola vez`, hot.added === 2 && hot.reads === 2 && !hot.dialog && !hot.playing && !hot.err.some((t) => /No se pudo abrir «/.test(t)), hot);

        // Foto sin tipo MIME: OCR por la extensión
        if (N === 'iPhone') {
            await ip.evaluate((dir) => window.__ev['open-files']({ payload: [{ path: dir + 'IMG_0042.HEIC', name: 'IMG_0042.HEIC' }] }), INBOX);
            await ip.waitForFunction(() => LV.app.state.book.source === 'OCR', null, { timeout: 90000 }).catch(() => {});
            check(`${N}: una foto .HEIC sin tipo va por OCR`, await ip.evaluate(() => LV.app.state.book.source === 'OCR' && /primer párrafo/.test(LV.app.state.book.text)));
        }

        // PDF: el visor de la app, que se desplaza y amplía con los dedos sin activar los gestos de lectura
        await ip.setInputFiles('#file-input', path.join(FIX, 'con-imagen.pdf'));
        await ip.waitForFunction(() => LV.app.state.book.source === 'PDF', null, { timeout: 60000 });
        await ip.waitForTimeout(400);
        await ip.evaluate(() => document.querySelector('#sheet-original').click());
        await ip.waitForSelector('#original-host canvas', { timeout: 30000 });
        await ip.waitForTimeout(500);
        await cshot([3, 'pdf']);
        const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
        const pv = () => ip.evaluate(() => ({ zoom: parseInt(document.querySelector('.pv-zoom').textContent, 10), top: document.querySelector('.pv-scroll').scrollTop, size: LV.app.settings.rsvpSize, wpm: LV.app.settings.wpm, sheet: !document.querySelector('#quick-sheet').hidden }));
        const p0 = await pv();
        const cx = dev.w / 2, cy = dev.h / 2;
        await touch('touchStart', [[cx - 40, cy], [cx + 40, cy]]);
        for (let i = 1; i <= 10; i++) { await touch('touchMove', [[cx - 40 - i * 6, cy], [cx + 40 + i * 6, cy]]); await ip.waitForTimeout(16); }
        await touch('touchEnd', []);
        await ip.waitForTimeout(300);
        const p1 = await pv();
        await touch('touchStart', [[cx, cy + 150]]);
        for (let i = 1; i <= 10; i++) { await touch('touchMove', [[cx, cy + 150 - i * 30]]); await ip.waitForTimeout(16); }
        await touch('touchEnd', []);
        await ip.waitForTimeout(500);
        const p2 = await pv();
        check(`${N}: PDF: pellizcar amplía y deslizar desplaza, sin tocar tamaño ni velocidad`, p1.zoom > p0.zoom * 1.5 && p2.top > p1.top + 50 && p2.size === p0.size && p2.wpm === p0.wpm && !p2.sheet, [p0, p1, p2]);
        await ip.tap('.pv-close');
        await ip.waitForTimeout(200);

        // Horizontal: nada debajo de la muesca ni fuera de la pantalla
        await ip.evaluate(() => { document.querySelector('#toasts').innerHTML = ''; });
        await ip.tap('#reader-back');
        await ip.waitForTimeout(200);
        await cshot([4, 'biblioteca-inicio']);
        await ip.evaluate(() => document.querySelector('#load-sample').click());
        await ip.waitForFunction(() => LV.app.state.book.source === 'ejemplo');
        await ip.evaluate(() => { LV.app.setSetting('immersive', false); LV.app.setMode('focus'); LV.app.seek(30); });
        await ip.waitForTimeout(300);
        await cshot([5, 'lector']);
        await ip.evaluate(() => LV.app.setMode('guided'));
        await ip.waitForTimeout(300);
        await cshot([6, 'pagina']);
        await ip.setViewportSize({ width: dev.h, height: dev.w });
        await safe(true);
        await ip.waitForTimeout(500);
        await cshot([7, 'horizontal-pagina']);
        await ip.evaluate(() => LV.app.setMode('focus'));
        await ip.waitForTimeout(300);
        await cshot([8, 'horizontal-lector']);
        const land = await ip.evaluate((side) => {
            const out = [];
            const W = innerWidth, H = innerHeight;
            const vis = (s) => [...document.querySelectorAll(s)].filter((x) => x.offsetWidth);
            vis('.hud-top button, .hud-bottom button, .edge-progress, .touch-meta span, .rsvp-frame').forEach((x) => {
                const r = x.getBoundingClientRect();
                if (r.left < side || r.right > W - side || r.top < 0 || r.bottom > H) out.push([x.id || x.className, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]);
            });
            const box = (s) => document.querySelector(s).getBoundingClientRect();
            const f = box('.rsvp-frame'), pill = box('.pill');
            const overlap = [f.top < box('.hud-top').bottom - 14 && 'arriba', f.bottom > box('.edge-progress').top && 'progreso',
                box('#tm-progress').bottom > pill.top && (box('#tm-progress').right > pill.left || box('#tm-left').left < pill.right) && 'números'].filter(Boolean);
            return { out, overlap, scroll: document.documentElement.scrollWidth > W, small: vis('.hud-top button, .hud-bottom button').filter((x) => x.offsetWidth < 44 || x.offsetHeight < 38).map((x) => x.id) };
        }, dev.side);
        check(`${N}: en horizontal nada queda bajo la muesca, fuera de la pantalla ni encima de la palabra`, !land.out.length && !land.overlap.length && !land.scroll, land);
        check(`${N}: botones del lector cómodos para el dedo`, !land.small.length, land.small);
        await ip.evaluate(() => document.querySelector('#btn-voice').click());
        await ip.waitForTimeout(500);
        await cshot([9, 'horizontal-voz']);
        await ip.evaluate(() => document.querySelector('#pop-voice [data-pop-close]').click());
        await ip.tap('#reader-back');
        await ip.waitForTimeout(300);
        await cshot([10, 'horizontal-inicio']);
        await ip.evaluate(() => document.querySelector('[data-open="settings"]').click());
        await ip.waitForTimeout(500);
        await cshot([11, 'horizontal-ajustes']);
        const smallFonts = await ip.evaluate(() => [...document.querySelectorAll('input:not([type=range]):not([type=checkbox]):not([type=file]), select, textarea')].filter((x) => parseFloat(getComputedStyle(x).fontSize) < 16).map((x) => x.id || x.dataset.setting));
        check(`${N}: ningún campo amplía la página al enfocarlo (letra de 16 px o más)`, smallFonts.length === 0, smallFonts);
        await ip.setViewportSize({ width: dev.w, height: dev.h });
        await safe(false);

        // Azure avisa de que el texto sale del dispositivo
        await ip.evaluate(() => { LV.app.setSetting('voiceProvider', 'azure'); document.querySelectorAll('#voice-block details').forEach((x) => { x.open = true; }); document.querySelector('#azure-notice').scrollIntoView(); });
        await ip.waitForTimeout(300);
        await cshot([12, 'azure']);
        check(`${N}: Azure avisa de que el texto se envía a Microsoft`, await ip.isVisible('#azure-notice') && !(await ip.evaluate(() => /nada se envía/.test(document.body.textContent))));
        await ip.evaluate(() => { LV.app.setSetting('voiceProvider', 'system'); document.querySelector('#panel-settings [data-close]').click(); });

        // Borrar un libro: con un diálogo propio (WKWebView no muestra confirm())
        const n0 = await libCount();
        await ip.evaluate(() => { document.querySelector('[data-open="library"]').click(); });
        await ip.waitForSelector('#library-list [data-delete]');
        await ip.evaluate(() => document.querySelector('#library-list [data-delete]').click());
        await ip.waitForSelector('#modal-confirm[open]');
        await ip.waitForTimeout(300);
        await cshot([13, 'confirmar']);
        await ip.tap('#modal-confirm [value="cancel"]');
        await ip.waitForTimeout(200);
        const n1 = await libCount();
        await ip.evaluate(() => document.querySelector('#library-list [data-delete]').click());
        await ip.waitForSelector('#modal-confirm[open]');
        await ip.tap('#confirm-ok');
        await ip.waitForTimeout(400);
        const n2 = await libCount();
        check(`${N}: borrar un libro pregunta antes, cancelar lo conserva`, n1 === n0 && n2 === n0 - 1, [n0, n1, n2]);

        // Un enlace de PixPin y todo lo anterior: nunca se llama a nada de PixPin
        await ip.evaluate(() => { const f = window.__ev['pixpin-open']; if (f) f({ payload: 'lecturaveloz://pixpin/abrir?doc=x1&nombre=a.md&uri=content%3A%2F%2Fa' }); });
        await ip.evaluate(async () => {
            const b = (await LV.storage.books.all())[0];
            await LV.storage.books.patch(b.id, { pixpin: { doc: 'x1', tipo: 'texto' } });
        });
        await ip.evaluate(() => document.querySelector('#library-list .book-card').click());
        await ip.waitForTimeout(300);
        await ip.evaluate(() => { LV.app.play(); });
        await ip.waitForTimeout(500);
        await ip.evaluate(() => { LV.app.pause(); });
        await ip.waitForTimeout(200);
        const px = await ip.evaluate(() => ({ calls: window.__pixpin, marked: !!LV.app.state.book.pixpin }));
        check(`${N}: no se llama a nada de PixPin (copy_uri, notify_pixpin, open_in_pixpin, sync)`, px.calls.length === 0 && px.marked, px);
        await ictx.close();
    }

    // Un Mac de verdad (sin pantalla táctil)
    {
        const mctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, userAgent: IOS_DEVICES[1].ua });
        const mp = await mctx.newPage();
        mp.on('pageerror', (e) => errors.push('pageerror (Mac): ' + e.message));
        await mp.addInitScript(IOS_MOCK, { touchPoints: 0, files: {}, cold: null });
        await mp.goto(`http://localhost:${PORT}/`);
        await mp.waitForFunction(() => window.LV && LV.app && window.__ev['open-files']);
        const mac = await mp.evaluate(() => ({ p: LV.platform, native: LV.speech.nativeTts, mobile: document.body.classList.contains('mobile-app'), touch: document.body.classList.contains('touch'), pix: !!window.__ev['pixpin-open'], plugin: window.__calls.filter((c) => /lv-tts/.test(c[0])).length }));
        check('Mac: la app de escritorio no se confunde con un iPad', !mac.p.ios && !mac.p.mobileApp && !mac.native && !mac.mobile && !mac.touch && mac.pix && mac.plugin === 0, mac);
        await mctx.close();
    }

    check('Sin errores de JavaScript en consola', errors.length === 0, errors);
    check('Sin conexiones a terceros (fuentes, librerías y OCR van dentro de la app)', external.size === 0, [...external]);

    await browser.close();
    srv.close();
    console.log(`\n${passed} correctas, ${failed} fallidas. Capturas en ${OUT}`);
    process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
