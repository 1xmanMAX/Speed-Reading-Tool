/* Lectura Veloz — aplicación
 * Motor de reproducción, modos de lectura e interfaz.
 */
(function () {
    'use strict';

    const T = LV.text;
    const S = LV.storage;
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
    const esc = T.escapeHtml;
    // iOS = iPhone o iPad (app o navegador); IOS_APP = dentro de la app. Detección en storage.js
    const IOS = LV.platform.ios;
    const IOS_APP = LV.platform.iosApp;

    /* =====================================================
       Modos de lectura
       ===================================================== */
    const MODES = [
        { id: 'focus', name: 'Enfoque', kind: 'rsvp', desc: 'Una palabra a la vez, fija en el centro, con la letra de reconocimiento óptimo resaltada.', demo: 'lec<span class="o">t</span>ura' },
        { id: 'chunk', name: 'Bloques', kind: 'rsvp', chunk: true, desc: 'Grupos de palabras que forman frases con sentido, para captar más de un vistazo.', demo: 'una idea nueva,' },
        { id: 'guided', name: 'Resaltado', kind: 'page', desc: 'El texto completo con una marca que avanza a tu ritmo, sin perder el contexto.', demo: '<span class="dim">Cada libro</span> <span class="hl">abre</span> una puerta' },
        { id: 'line', name: 'Línea', kind: 'page', desc: 'Un pautador recorre cada renglón como si guiaras la lectura con el dedo.', demo: '<span class="dim">texto anterior</span><br><span class="hl">renglón activo ———</span>' },
        { id: 'bionic', name: 'Biónica', kind: 'page', desc: 'El inicio de cada palabra en negrita para anclar la mirada. Ajusta la intensidad.', demo: '<b>Le</b>er <b>e</b>s <b>u</b>na <b>habil</b>idad' },
        { id: 'gradient', name: 'Degradado', kind: 'page', desc: 'Cada renglón cambia de color y continúa en el siguiente para saltar de línea sin esfuerzo.', demo: '<span style="background:linear-gradient(90deg,var(--grad-a),var(--grad-b));-webkit-background-clip:text;background-clip:text;color:transparent">un color que fluye</span>' },
        { id: 'scroll', name: 'Teleprompter', kind: 'scroll', desc: 'El texto se desplaza de forma continua a la velocidad elegida. Ideal para relajarse.', demo: '<span class="dim">↑ desplazamiento</span><br>suave y continuo' },
        { id: 'peri', name: 'Periférica', kind: 'peri', chunk: true, desc: 'Columna estrecha: fija la vista en el centro y capta cada renglón completo.', demo: 'capta · | · el renglón' },
        { id: 'flash', name: 'Destello', kind: 'rsvp', chunk: true, flash: true, desc: 'El bloque aparece un instante y se oculta. Entrena la amplitud y la atención.', demo: '<span class="dim">#### ## ####</span>' },
        { id: 'listen', name: 'Escuchar', kind: 'page', voice: true, desc: 'Audiolibro: una voz lee el libro y el texto se resalta palabra a palabra.', demo: '🎧 <span class="hl">lee</span> <span class="dim">en voz alta</span>' },
    ];
    const MODE_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
    const MODE = Object.fromEntries(MODES.map((m) => [m.id, m]));

    const DEFAULTS = {
        mode: 'focus',
        wpm: 300,
        chunkSize: 3,
        rampUp: false,
        rampSeconds: 30,
        smartPause: true,
        rewindOnPause: true,
        countdown: false,
        sessionLimit: 0,
        theme: 'auto',
        font: 'atkinson',
        rsvpSize: 56,
        pageSize: 20,
        lineHeight: 1.65,
        columnWidth: 65,
        showOrp: true,
        showGuides: true,
        showContext: true,
        dimInactive: true,
        bionicRatio: 0.45,
        voice: false,
        voiceProvider: 'system',
        voiceId: '',
        voiceRate: 1,
        // Retraso del resaltado respecto al motor de voz (ms): el sonido sale un poco después
        // de que el motor marca la palabra (más con auriculares Bluetooth).
        voiceDelay: /Android/i.test(navigator.userAgent) ? 200 : 100,
        azureKey: '',
        azureRegion: '',
        immersive: true,
        showImages: true,
        imagePause: 2,
        favs: { wpm: [], voiceRate: [], rsvpSize: [], pageSize: [] },
        miniView: 'auto',
        miniScale: 1,
    };

    const THEMES = [
        { id: 'auto', name: 'Auto', bg: 'linear-gradient(135deg,#fafaf7 50%,#121418 50%)', fg: '#7aa2ff' },
        { id: 'dark', name: 'Oscuro', bg: '#121418', fg: '#e6e8eb' },
        { id: 'light', name: 'Claro', bg: '#fafaf7', fg: '#1f2328' },
        { id: 'sepia', name: 'Sepia', bg: '#f4ecd8', fg: '#3b2f22' },
        { id: 'midnight', name: 'OLED', bg: '#000000', fg: '#ffb454' },
    ];

    // Lo que no se pregunta: valores recomendados (los de la mayoría de lectores y de los
    // estudios de RSVP). Antes eran ajustes; ahora son fijos para que Ajustes sea corto.
    const FIXED = {
        rampUp: false,          // el arranque suave de las 3 primeras palabras ya está en unitDuration
        rampSeconds: 30,
        smartPause: true,       // más tiempo en puntuación, palabras largas y números
        rewindOnPause: true,    // al reanudar, vuelve al inicio de la frase
        countdown: false,
        sessionLimit: 0,
        immersive: true,        // los controles se ocultan al leer y vuelven al mover o tocar
        lineHeight: 1.65,
        columnWidth: 65,
        showOrp: true,
        showGuides: true,
        showContext: true,
        dimInactive: true,
        bionicRatio: 0.45,
        showImages: true,
        imagePause: 2,
    };

    const settings = Object.assign(S.settings.load(DEFAULTS), FIXED);
    if (!MODE[settings.mode]) settings.mode = DEFAULTS.mode;

    /* =====================================================
       Estado
       ===================================================== */
    const state = {
        book: null,         // registro guardado
        tok: null,          // { words, flags, paraStarts }
        prefix: null,       // sumas acumuladas de factores de tiempo
        chunkCache: new Map(),
        pos: 0,
        playing: false,
        timer: 0,
        flashTimer: 0,
        stepStart: 0,
        stepDur: 0,
        wordsSinceResume: 0,
        playStartedAt: 0,
        pausedByUser: false,
        // ventana de página renderizada
        win: { start: 0, end: 0, el: null, spans: [], lines: null, kind: '' },
        curRange: [0, 0],
        session: null,
        saveTimer: 0,
        rafId: 0,
        speaking: false,
        images: [],          // [{url, alt}] imágenes del libro
        imgAt: new Map(),    // índice de palabra → [k] imágenes antes de esa palabra
        original: null,      // { blob, type } archivo original (PDF)
        pdfView: null,
    };

    const el = {
        app: $('#app'),
        home: $('#view-home'),
        reader: $('#view-reader'),
        title: $('#book-title'),
        readerTitle: $('#reader-title'),
        modeBar: $('#mode-bar'),
        modeMenu: $('#mode-menu'),
        modeBtn: $('#mode-btn'),
        modeName: $('#mode-name'),
        voiceBtn: $('#btn-voice'),
        wpmUnit: $('#wpm-unit'),
        pipNote: $('#pip-note'),
        mini: $('#mini-player'),
        miniWord: $('#mini-word'),
        miniFill: $('#mini-fill'),
        stage: $('#stage'),
        rsvp: $('#rsvp'),
        rsvpWord: $('#rsvp-word'),
        rsvpPrev: $('#rsvp-prev'),
        rsvpNext: $('#rsvp-next'),
        pageWrap: $('#page-wrap'),
        page: $('#page'),
        scrollBox: $('#scroll-box'),
        scrollWrap: $('#scroll-wrap'),
        scrollPage: $('#scroll-page'),
        peri: $('#peri'),
        periCol: $('#peri-col'),
        countdown: $('#countdown'),
        finish: $('#finish-card'),
        scrubber: $('#scrubber'),
        scrubFill: $('#scrubber-fill'),
        scrubThumb: $('#scrubber-thumb'),
        scrubTip: $('#scrubber-tip'),
        metaProgress: $('#meta-progress'),
        metaWords: $('#meta-words'),
        metaLeft: $('#meta-left'),
        play: $('#btn-play'),
        wpmValue: $('#wpm-value'),
        chunkValue: $('#chunk-value'),
        chunkStepper: $('#chunk-stepper'),
        sessionTime: $('#session-time'),
        fileInput: $('#file-input'),
        toasts: $('#toasts'),
        scrim: $('#scrim'),
    };

    const n = () => (state.tok ? state.tok.words.length : 0);
    const mode = () => MODE[settings.mode];

    /* =====================================================
       Utilidades
       ===================================================== */
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    function fmtDuration(ms) {
        const s = Math.max(0, Math.round(ms / 1000));
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        if (h) return `${h} h ${m} min`;
        if (m >= 1) return `${m} min`;
        return `${s} s`;
    }

    function fmtClock(ms) {
        const s = Math.floor(ms / 1000);
        return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }

    const nf = new Intl.NumberFormat('es');
    const fmtNum = (v) => nf.format(Math.round(v));

    function hashHue(str) {
        let h = 0;
        for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
        return Math.abs(h) % 360;
    }

    function lowerBound(arr, v) {
        // último índice con arr[i] <= v
        let lo = 0, hi = arr.length - 1, ans = 0;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (arr[mid] <= v) { ans = mid; lo = mid + 1; } else hi = mid - 1;
        }
        return ans;
    }

    function toast(message, opts = {}) {
        const t = document.createElement('div');
        t.className = 'toast' + (opts.error ? ' is-error' : '');
        t.innerHTML = `<span class="toast-msg">${esc(message)}</span>` + (opts.progress ? '<div class="loading-bar"><i></i></div>' : '');
        el.toasts.appendChild(t);
        const close = () => {
            t.classList.add('is-out');
            setTimeout(() => t.remove(), 250);
        };
        if (!opts.progress) setTimeout(close, opts.duration || 3200);
        return {
            update(pct, msg) {
                if (msg) $('.toast-msg', t).textContent = msg;
                const bar = $('.loading-bar i', t);
                if (bar) bar.style.width = clamp(pct, 0, 100) + '%';
            },
            close,
        };
    }

    /** Pregunta con dos botones. No se usa confirm(): la app de iOS (WKWebView) no lo muestra y responde «no». */
    function askConfirm(msg, okText) {
        const d = $('#modal-confirm');
        $('#confirm-msg').textContent = msg;
        $('#confirm-ok').textContent = okText;
        d.returnValue = '';
        d.showModal();
        return new Promise((resolve) => d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true }));
    }

    /* =====================================================
       Ajustes y apariencia
       ===================================================== */
    function applyAppearance() {
        const root = document.documentElement;
        root.dataset.theme = settings.theme;
        root.dataset.font = settings.font;
        root.style.setProperty('--rsvp-size', settings.rsvpSize + 'px');
        root.style.setProperty('--page-size', settings.pageSize + 'px');
        root.style.setProperty('--line-height', settings.lineHeight);
        root.style.setProperty('--column', settings.columnWidth + 'ch');
        el.app.classList.toggle('no-orp', !settings.showOrp);
        el.app.classList.toggle('no-guides', !settings.showGuides);
        el.app.classList.toggle('no-context', !settings.showContext);
        el.app.classList.toggle('immersive', settings.immersive);
        const meta = document.querySelector('meta[name="theme-color"]');
        const bg = getComputedStyle(root).getPropertyValue('--bg').trim() || '#121418';
        if (meta) meta.content = bg;
        syncSystemBars(bg);
    }

    /* Apps móviles: la barra de estado va encima de la página (de borde a borde) y aquí se
       eligen iconos oscuros o claros según lo claro que sea el fondo del tema.
       En Android la app nativa da además su alto (--safe-top/--safe-bottom, ver styles.css).
       En iOS no se pide: env() ya lo da bien y se actualiza solo al girar. */
    let insetsAsked = false;
    function syncSystemBars(bg) {
        const core = window.__TAURI__ && window.__TAURI__.core;
        if (!core || !LV.platform.mobileApp) return;
        if (!insetsAsked) {
            insetsAsked = true;
            if (!IOS_APP) core.invoke('plugin:lv-tts|insets').then((i) => {
                const st = document.documentElement.style;
                if (i && i.top > 0) st.setProperty('--safe-top', i.top + 'px');
                if (i && i.bottom > 0) st.setProperty('--safe-bottom', i.bottom + 'px');
            }).catch(() => {});
            matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
                syncSystemBars(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
            });
        }
        const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg || '');
        const light = !!m && (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) > 150;
        // Con el tema «auto», iOS debe seguir al sistema: fijar claro u oscuro congelaría prefers-color-scheme
        core.invoke('plugin:lv-tts|system_bars', IOS_APP ? { light, auto: settings.theme === 'auto' } : { light }).catch(() => {});
    }

    const FORMAT = {
        wpm: (v) => `${v} ppm`,
        chunkSize: (v) => `${v}`,
        rampSeconds: (v) => `${v} s`,
        sessionLimit: (v) => (Number(v) === 0 ? 'Sin límite' : `${v} min`),
        rsvpSize: (v) => `${v} px`,
        pageSize: (v) => `${v} px`,
        lineHeight: (v) => Number(v).toFixed(2),
        columnWidth: (v) => `${v} car.`,
        bionicRatio: (v) => `${Math.round(v * 100)}%`,
        voiceRate: (v) => `${Number(v).toFixed(1)}×`,
        voiceDelay: (v) => (Number(v) === 0 ? 'sin retraso' : `${v} ms`),
        imagePause: (v) => `${Number(v).toFixed(1)} s`,
    };

    const voiceActive = () => !!(mode().voice || settings.voice) && !!LV.speech && LV.speech.supported !== false;

    function syncSettingsUI() {
        $$('[data-setting]').forEach((input) => {
            const key = input.dataset.setting;
            if (input.type === 'checkbox') input.checked = !!settings[key];
            else input.value = settings[key];
            if (input.type === 'range') paintRange(input);
        });
        $$('output[data-for]').forEach((o) => {
            const key = o.dataset.for;
            o.textContent = FORMAT[key] ? FORMAT[key](settings[key]) : settings[key];
        });
        $$('[data-depends]').forEach((f) => {
            if (settings[f.dataset.depends]) f.removeAttribute('data-disabled');
            else f.setAttribute('data-disabled', '');
        });
        $$('[data-show-if]').forEach((f) => {
            const [k, v] = f.dataset.showIf.split('=');
            f.hidden = String(settings[k]) !== v;
        });
        $$('.theme-swatch').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === settings.theme)));
        $$('#font-picker [data-font]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.font === settings.font)));
        if (openPop) syncPopSize();
        syncSpeedLabel();
        el.chunkValue.textContent = settings.chunkSize;
        el.voiceBtn.classList.toggle('is-on', voiceActive());
        el.voiceBtn.setAttribute('aria-pressed', String(voiceActive()));
    }

    /** En modo voz, el selector de velocidad controla la velocidad de la voz */
    function syncSpeedLabel() {
        const v = voiceActive();
        el.wpmValue.textContent = v ? Number(settings.voiceRate).toFixed(1) + '×' : settings.wpm;
        el.wpmUnit.textContent = v ? 'voz' : 'ppm';
        const badge = $('#speed-badge-val');
        if (badge) {
            badge.textContent = el.wpmValue.textContent;
            $('#speed-badge-unit').textContent = el.wpmUnit.textContent;
        }
    }

    function paintRange(input) {
        const min = Number(input.min), max = Number(input.max);
        input.style.setProperty('--fill', ((input.value - min) / (max - min)) * 100 + '%');
    }

    let saveSettingsTimer = 0;
    function setSetting(key, value) {
        if (settings[key] === value) return;
        settings[key] = value;
        clearTimeout(saveSettingsTimer);
        saveSettingsTimer = setTimeout(() => S.settings.save(settings), 250);
        syncSettingsUI();
        onSettingChanged(key);
    }

    function onSettingChanged(key) {
        switch (key) {
            case 'theme': case 'font': case 'rsvpSize': case 'pageSize': case 'lineHeight': case 'columnWidth':
            case 'showOrp': case 'showGuides': case 'showContext': case 'immersive':
                applyAppearance();
                if (['font', 'pageSize', 'lineHeight', 'columnWidth'].includes(key)) relayout();
                break;
            case 'smartPause':
                buildPrefix();
                updateMeta();
                break;
            case 'wpm':
                updateMeta();
                break;
            case 'chunkSize':
                if (mode().chunk) {
                    state.pos = unitStart(state.pos);
                    restartIfPlaying();
                    render();
                }
                break;
            case 'bionicRatio':
                if (settings.mode === 'bionic') { invalidateWindow(); render(); }
                break;
            case 'dimInactive':
                render();
                break;
            case 'showImages':
                invalidateWindow();
                render({ jump: true });
                break;
            case 'voice':
                restartIfPlaying();
                updateMeta();
                break;
            case 'voiceDelay':
                break;
            case 'voiceRate': case 'voiceId':
                configureSpeech();
                restartIfPlaying();
                updateMeta();
                break;
            case 'voiceProvider': case 'azureKey': case 'azureRegion':
                configureSpeech();
                populateVoices();
                break;
        }
    }

    function buildSettingsUI() {
        const picker = $('[data-setting-group="theme"]');
        picker.innerHTML = THEMES.map((t) => `<button type="button" class="theme-swatch" data-theme="${t.id}" aria-pressed="false"><i style="background:${t.bg};color:${t.fg}">Aa</i>${t.name}</button>`).join('');
        picker.addEventListener('click', (e) => {
            const b = e.target.closest('.theme-swatch');
            if (b) setSetting('theme', b.dataset.theme);
        });

        $('#font-picker').addEventListener('click', (e) => {
            const b = e.target.closest('[data-font]');
            if (b) setSetting('font', b.dataset.font);
        });

        $$('[data-setting]').forEach((input) => {
            const key = input.dataset.setting;
            const handler = () => {
                let v;
                if (input.type === 'checkbox') v = input.checked;
                else if (input.type === 'range') v = Number(input.value);
                else v = input.value;
                setSetting(key, v);
            };
            input.addEventListener(input.type === 'range' ? 'input' : 'change', handler);
        });

        $('#reset-settings').addEventListener('click', () => {
            const keep = { mode: settings.mode, azureKey: settings.azureKey, azureRegion: settings.azureRegion, favs: settings.favs };
            Object.assign(settings, DEFAULTS, FIXED, keep);
            S.settings.save(settings);
            applyAppearance();
            syncSettingsUI();
            buildPrefix();
            relayout();
            toast('Ajustes restablecidos');
        });

        $('#voice-select').addEventListener('change', (e) => setSetting('voiceId', e.target.value));
        $('#voice-test').addEventListener('click', () => {
            if (!LV.speech) return;
            configureSpeech();
            try { LV.speech.test(); } catch (err) { toast(err.message || 'No se pudo reproducir la voz.', { error: true }); }
        });

        $('#clear-stats').addEventListener('click', async () => {
            if (!(await askConfirm('¿Borrar todas las estadísticas de lectura?', 'Borrar'))) return;
            S.stats.clear();
            renderStats();
            renderHomeStats();
            toast('Estadísticas borradas');
        });
    }

    /* =====================================================
       Preparación del texto
       ===================================================== */
    function buildPrefix() {
        if (!state.tok) return;
        const { words, flags } = state.tok;
        const p = new Float64Array(words.length + 1);
        for (let i = 0; i < words.length; i++) p[i + 1] = p[i] + T.delayFactor(words[i], flags[i], settings.smartPause);
        state.prefix = p;
    }

    function chunks() {
        const size = settings.chunkSize;
        if (!state.chunkCache.has(size)) state.chunkCache.set(size, T.buildChunks(state.tok, size));
        return state.chunkCache.get(size);
    }

    /** Inicio de la unidad (palabra, bloque o renglón) que contiene `i` */
    function unitStart(i) {
        const m = mode();
        if (m.chunk) {
            const c = chunks();
            return c[lowerBound(c, i)];
        }
        if (m.id === 'line') {
            const lines = ensureLines();
            if (lines && lines.starts.length) {
                const k = lowerBound(lines.starts, i);
                if (i >= lines.starts[0]) return lines.starts[k];
            }
        }
        return i;
    }

    /** Fin (exclusivo) de la unidad que empieza en `i` */
    function unitEnd(i) {
        const m = mode();
        const total = n();
        if (m.chunk) {
            const c = chunks();
            const k = lowerBound(c, i);
            return k + 1 < c.length ? c[k + 1] : total;
        }
        if (m.id === 'line') {
            const lines = ensureLines();
            if (lines && lines.starts.length) {
                const k = lowerBound(lines.starts, i);
                if (k + 1 < lines.starts.length) return Math.max(i + 1, lines.starts[k + 1]);
                return Math.max(i + 1, state.win.end);
            }
        }
        return Math.min(total, i + 1);
    }

    function effectiveWpm() {
        let wpm = settings.wpm;
        if (settings.rampUp && state.playing) {
            const t = (performance.now() - state.playStartedAt) / 1000;
            const f = clamp(t / settings.rampSeconds, 0, 1);
            wpm = wpm * (0.6 + 0.4 * f);
        }
        return wpm;
    }

    function unitDuration(start, end) {
        const base = 60000 / effectiveWpm();
        const factor = state.prefix[end] - state.prefix[start];
        // Arranque suave: solo las 3 primeras palabras tras reanudar van más lentas
        const WARM = [0.5, 0.25, 0.1];
        let extra = 0;
        for (let k = state.wordsSinceResume; k < WARM.length && k - state.wordsSinceResume < end - start; k++) extra += WARM[k];
        let d = base * (factor + extra);
        if (mode().chunk) {
            // Los bloques se leen algo más rápido que palabra a palabra
            d *= 0.92;
        }
        return Math.max(40, d);
    }

    /* =====================================================
       Reproducción
       ===================================================== */
    function play() {
        if (!state.tok || n() === 0 || state.playing) return;
        hideFinish();
        if (state.pos >= n() - 1) state.pos = 0;
        if (settings.rewindOnPause && state.pausedByUser) {
            state.pos = unitStart(Math.max(T.sentenceStart(state.tok, state.pos + 1), state.pos - 8));
        }
        state.pausedByUser = false;
        const start = () => {
            state.playing = true;
            state.playStartedAt = performance.now();
            state.wordsSinceResume = 0;
            beginSession();
            updatePlayButton();
            render();
            if (voiceActive()) speakFrom(state.pos);
            else scheduleNext();
            if (settings.mode === 'scroll') startScrollLoop();
        };
        if (settings.countdown) runCountdown(start);
        else start();
    }

    function pause(byUser = true) {
        if (!state.playing) {
            cancelCountdown();
            return;
        }
        state.playing = false;
        state.pausedByUser = byUser;
        clearTimeout(state.timer);
        clearTimeout(state.flashTimer);
        stopSpeech();
        stopScrollLoop();
        freezePacer();
        hideImageFlash();
        updatePlayButton();
        tickSession();
        saveProgress(true);
        if (settings.mode === 'flash') renderRsvp();
    }

    function toggle() {
        if (state.playing || countdownTimer) pause();
        else play();
    }

    function restartIfPlaying() {
        if (!state.playing) return;
        clearTimeout(state.timer);
        clearTimeout(state.flashTimer);
        stopSpeech();
        state.wordsSinceResume = 0;
        if (voiceActive()) speakFrom(state.pos);
        else scheduleNext();
    }

    function scheduleNext() {
        const start = state.pos;
        const end = unitEnd(start);
        const dur = unitDuration(start, end);
        state.stepStart = performance.now();
        state.stepDur = dur;
        onStepStart(dur);
        state.timer = setTimeout(() => {
            if (!state.playing) return;
            countRead(end - start);
            state.wordsSinceResume += end - start;
            if (end >= n()) {
                finish();
                return;
            }
            setPos(end);
            if (checkSessionLimit()) return;
            // En los modos de una palabra/bloque, las imágenes se muestran un momento al llegar a ellas
            const imgs = imagesBetween(start, end);
            if (imgs.length && (mode().kind === 'rsvp' || mode().kind === 'peri')) {
                showImageFlash(imgs);
                state.timer = setTimeout(() => {
                    hideImageFlash();
                    if (state.playing) scheduleNext();
                }, settings.imagePause * 1000 * imgs.length);
                return;
            }
            scheduleNext();
        }, dur);
    }

    function imagesBetween(start, end) {
        if (!settings.showImages || !state.imgAt.size || !state.images.length) return [];
        const out = [];
        for (let i = start + 1; i <= end; i++) if (state.imgAt.has(i)) out.push(...state.imgAt.get(i));
        return out.filter((k) => state.images[k]);
    }

    function showImageFlash(ks) {
        let box = $('#img-flash');
        if (!box) {
            box = document.createElement('div');
            box.id = 'img-flash';
            box.className = 'img-flash';
            box.addEventListener('click', () => openLightbox(Number(box.dataset.k)));
            el.stage.appendChild(box);
        }
        const k = ks[0];
        const img = state.images[k];
        box.dataset.k = k;
        box.innerHTML = `<img src="${img.url}" alt="${esc(img.alt)}">${ks.length > 1 ? `<span>+${ks.length - 1}</span>` : ''}`;
        box.hidden = false;
    }

    function hideImageFlash() {
        const box = $('#img-flash');
        if (box) box.hidden = true;
    }

    function openLightbox(k) {
        const img = state.images[k];
        if (!img) return;
        const d = $('#modal-image');
        $('#lightbox-img').src = img.url;
        $('#lightbox-img').alt = img.alt || '';
        $('#lightbox-cap').textContent = img.alt || '';
        if (state.playing) pause();
        if (!d.open) d.showModal();
    }

    function onStepStart(dur) {
        const m = mode();
        if (m.flash) {
            const show = clamp(dur * 0.35, 70, 260);
            clearTimeout(state.flashTimer);
            state.flashTimer = setTimeout(() => {
                if (state.playing) maskFlash();
            }, show);
        }
        if (m.id === 'line') animatePacer(dur);
    }

    function setPos(i, opts = {}) {
        if (!state.tok) return;
        state.pos = clamp(i, 0, n() - 1);
        render(opts);
        scheduleSave();
    }

    /** Salto manual (flechas, barra de progreso, clic en palabra) */
    function seek(i) {
        if (!state.tok) return;
        hideFinish();
        hideImageFlash();
        state.pos = unitStart(clamp(i, 0, n() - 1));
        state.pausedByUser = false;
        render({ jump: true });
        scheduleSave();
        restartIfPlaying();
    }

    function step(dir) {
        if (!state.tok) return;
        if (dir > 0) seek(unitEnd(state.pos));
        else seek(Math.max(0, state.pos - 1));
    }

    function stepSentence(dir) {
        if (!state.tok) return;
        if (dir > 0) seek(T.nextSentence(state.tok, state.pos));
        else {
            let s = T.sentenceStart(state.tok, state.pos);
            if (state.pos - s < 2) s = T.sentenceStart(state.tok, Math.max(0, s - 1));
            seek(s);
        }
    }

    function finish() {
        state.playing = false;
        clearTimeout(state.timer);
        stopSpeech();
        stopScrollLoop();
        updatePlayButton();
        state.pos = n() - 1;
        render();
        const sess = state.session;
        tickSession();
        saveProgress(true, true);
        showFinish(sess);
    }

    /* --- Cuenta atrás --- */
    let countdownTimer = 0;
    function runCountdown(done) {
        let k = 3;
        el.countdown.hidden = false;
        const tick = () => {
            if (k === 0) {
                el.countdown.hidden = true;
                countdownTimer = 0;
                done();
                return;
            }
            el.countdown.innerHTML = `<span>${k}</span>`;
            k--;
            countdownTimer = setTimeout(tick, 700);
        };
        tick();
    }

    function cancelCountdown() {
        if (!countdownTimer) return;
        clearTimeout(countdownTimer);
        countdownTimer = 0;
        el.countdown.hidden = true;
    }

    /* --- Voz: voces del sistema (Microsoft en Windows/Edge) o Azure --- */
    function configureSpeech() {
        if (!LV.speech) return;
        LV.speech.configure({
            provider: settings.voiceProvider,
            voiceId: settings.voiceId,
            rate: Number(settings.voiceRate) || 1,
            azureKey: settings.azureKey,
            azureRegion: settings.azureRegion,
        });
    }

    let voiceRetries = 0;
    async function populateVoices() {
        const sel = $('#voice-select');
        if (!LV.speech || !sel) return;
        let voices = [];
        try { voices = await LV.speech.listVoices(); } catch (e) { voices = []; }
        const wanted = settings.voiceProvider === 'azure' ? 'azure' : 'system';
        const all = voices.filter((v) => v.provider === wanted);
        // Solo las mejores voces: neuronales / con IA (Microsoft «Natural», Azure, Google en línea…)
        const best = all.filter((v) => v.natural || v.provider === 'azure');
        let list = best.length ? best : all;
        const isEs = (v) => /^es/i.test(v.lang);
        // En iOS las buenas se descargan por idioma: si solo las hay en otro, no esconder las de español
        if (IOS_APP && best.length && !best.some(isEs)) list = all.filter(isEs).concat(best);
        if (!list.length) {
            // El motor nativo puede tardar en tener las voces al abrir la app
            if (LV.speech.nativeTts && wanted === 'system' && voiceRetries++ < 4) setTimeout(populateVoices, 1500);
            sel.innerHTML = `<option value="">${wanted === 'azure' ? 'Añade tu clave de Azure para ver las voces' : `No hay voces disponibles en este ${LV.platform.mobileApp ? 'dispositivo' : 'navegador'}`}</option>`;
            return;
        }
        const label = (v) => v.name + (v.natural ? ' ✦' : '');
        const groups = [
            ['Microsoft · español', list.filter((v) => v.microsoft && /^es/i.test(v.lang))],
            ['Español', list.filter((v) => !v.microsoft && /^es/i.test(v.lang))],
            ['Microsoft · otros idiomas', list.filter((v) => v.microsoft && !/^es/i.test(v.lang))],
            ['Otros idiomas', list.filter((v) => !v.microsoft && !/^es/i.test(v.lang))],
        ].filter(([, g]) => g.length);
        sel.innerHTML = groups.map(([name, g]) => `<optgroup label="${esc(name)}">${g.map((v) => `<option value="${esc(v.id)}">${esc(label(v))}</option>`).join('')}</optgroup>`).join('');
        if (!list.some((v) => v.id === settings.voiceId)) {
            settings.voiceId = list[0].id;
            S.settings.save(settings);
            configureSpeech();
        }
        sel.value = settings.voiceId;
        voiceRetries = 0;
        if (IOS_APP && wanted === 'system') {
            $('#voice-hint').textContent = (best.length ? '✦ Voces mejoradas o premium: son las que suenan más naturales. ' : 'Hay voces mucho más naturales y gratuitas: descarga una «mejorada» o «premium». ') +
                `Para añadir voces, abre los Ajustes del ${/iPhone|iPod/.test(navigator.userAgent) ? 'iPhone' : 'iPad'} → Accesibilidad → Leer y hablar (o «Contenido leído») → Voces → Español. Al volver aparecerán aquí.`;
            return;
        }
        $('#voice-hint').textContent = best.length
            ? `✦ Solo se muestran las ${best.length} voces neuronales (con IA) de mejor calidad.`
            : 'Este dispositivo no tiene voces neuronales: se muestran las disponibles. Para voces con IA usa Microsoft Edge (voces «Natural»), activa Azure o, en Android, instala «Speech Services by Google».';
    }

    let speechHandle = null;
    const voiceTimers = new Set(); // resaltados pendientes (voiceDelay)

    function speakFrom(start) {
        if (!state.playing || !LV.speech) return;
        const words = state.tok.words;
        const end = Math.min(n(), sentenceEndFrom(start));
        const offsets = [];
        let text = '';
        for (let i = start; i < end; i++) {
            offsets.push(text.length);
            text += words[i] + ' ';
        }
        // Precargar la frase siguiente (evita silencios con Azure)
        if (end < n()) {
            const nEnd = sentenceEndFrom(end);
            LV.speech.prefetch && LV.speech.prefetch(words.slice(end, nEnd).join(' ') + ' ');
        }
        state.speaking = true;
        const myHandle = {};
        speechHandle = myHandle;
        const live = () => state.playing && state.speaking && speechHandle === myHandle;
        // El resaltado va `voiceDelay` ms por detrás del motor, para que coincida con lo que se oye.
        // La frase siguiente se pide ya (sin silencios); su resaltado espera igual que el resto.
        const delay = Math.max(0, Number(settings.voiceDelay) || 0);
        const later = (fn) => {
            if (!delay) { fn(); return; }
            const t = setTimeout(() => { voiceTimers.delete(t); if (state.playing && state.speaking) fn(); }, delay);
            voiceTimers.add(t);
        };
        myHandle.h = LV.speech.speak(text, {
            lang: 'es-ES',
            onWord: (charIndex) => {
                if (!live()) return;
                const idx = start + lowerBound(offsets, charIndex);
                later(() => {
                    if (idx > state.pos) countRead(idx - state.pos);
                    if (idx !== state.pos) setPos(unitStart(idx));
                });
            },
            onEnd: () => {
                if (!live()) return;
                if (end >= n()) { later(() => { countRead(Math.max(0, end - state.pos)); finish(); }); return; }
                later(() => {
                    countRead(Math.max(0, end - state.pos));
                    setPos(end);
                    checkSessionLimit();
                });
                speakFrom(end);
            },
            onError: (err) => {
                if (!live()) return;
                pause(false);
                toast((err && err.message) || 'La voz no está disponible.', { error: true, duration: 5000 });
            },
        });
    }

    function sentenceEndFrom(i) {
        const { flags } = state.tok;
        let j = i;
        while (j < n() - 1 && !(flags[j] & T.F_SENTENCE) && j - i < 60) j++;
        return j + 1;
    }

    function stopSpeech() {
        voiceTimers.forEach(clearTimeout);
        voiceTimers.clear();
        if (!state.speaking) return;
        state.speaking = false;
        speechHandle = null;
        try { LV.speech && LV.speech.stop(); } catch (e) { /* sin soporte */ }
    }

    /* =====================================================
       Sesiones y estadísticas
       ===================================================== */
    function beginSession() {
        const now = Date.now();
        if (!state.session || state.session.bookId !== state.book.id || now - state.session.lastActive > 5 * 60000) {
            flushSession();
            state.session = { bookId: state.book.id, title: state.book.title, mode: settings.mode, words: 0, ms: 0, start: now, lastActive: now, activeSince: performance.now() };
        } else {
            state.session.activeSince = performance.now();
        }
    }

    function countRead(k) {
        if (state.session && k > 0) state.session.words += k;
    }

    function tickSession() {
        const s = state.session;
        if (!s || !s.activeSince) return;
        s.ms += performance.now() - s.activeSince;
        s.activeSince = 0;
        s.lastActive = Date.now();
        updateSessionClock();
    }

    function sessionMs() {
        const s = state.session;
        if (!s) return 0;
        return s.ms + (s.activeSince ? performance.now() - s.activeSince : 0);
    }

    function flushSession(extra) {
        const s = state.session;
        if (!s) return;
        tickSession();
        S.stats.add(Object.assign({
            date: s.start,
            words: s.words,
            ms: Math.round(s.ms),
            mode: s.mode,
            wpm: settings.wpm,
            bookId: s.bookId,
            title: s.title,
        }, extra || {}));
        state.session = null;
        updateSessionClock();
    }

    function checkSessionLimit() {
        if (!settings.sessionLimit) return false;
        if (sessionMs() >= settings.sessionLimit * 60000) {
            pause(false);
            toast(`¡Sesión de ${settings.sessionLimit} min completada! Buen trabajo.`, { duration: 5000 });
            return true;
        }
        return false;
    }

    function updateSessionClock() {
        if (el.sessionTime) el.sessionTime.textContent = fmtClock(sessionMs());
    }
    setInterval(() => { if (state.playing) updateSessionClock(); }, 1000);

    /* =====================================================
       Progreso del libro
       ===================================================== */
    function scheduleSave() {
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(() => saveProgress(false), 1500);
    }

    function saveProgress(now, finished) {
        if (!state.book) return;
        clearTimeout(state.saveTimer);
        const moved = state.book.index !== state.pos;
        state.book.index = state.pos;
        state.book.lastOpened = Date.now();
        if (moved) state.book.progressAt = Date.now();
        if (finished) state.book.finished = true;
        const fields = { index: state.pos, lastOpened: state.book.lastOpened, progressAt: state.book.progressAt || 0, finished: !!state.book.finished, mode: settings.mode };
        // Copia síncrona: si la app se cierra antes de que IndexedDB termine de escribir
        // (salir de golpe en Android, recargar), al volver se usa esta (lastPos).
        try { localStorage.setItem('lv.pos.' + state.book.id, JSON.stringify({ i: state.pos, t: state.book.lastOpened, p: fields.progressAt })); } catch (e) { /* lleno */ }
        S.books.patch(state.book.id, fields).catch(() => {});
        if (state.book.pixpin && (moved || now)) syncPixpin(!!now);
    }

    /* =====================================================
       Renderizado
       ===================================================== */
    function render(opts = {}) {
        if (!state.tok) return;
        const m = mode();
        el.rsvp.hidden = m.kind !== 'rsvp';
        el.pageWrap.hidden = m.kind !== 'page';
        el.scrollBox.hidden = m.kind !== 'scroll';
        el.peri.hidden = m.kind !== 'peri';
        el.chunkStepper.hidden = !m.chunk;
        el.reader.classList.toggle('gesture-full', m.kind === 'rsvp' || m.kind === 'peri');
        $('#chunk-sep').hidden = !m.chunk;

        if (m.kind === 'rsvp') renderRsvp();
        else if (m.kind === 'page') renderPage(el.page, el.pageWrap, opts);
        else if (m.kind === 'scroll') renderPage(el.scrollPage, el.scrollWrap, opts);
        else if (m.kind === 'peri') renderPeri();
        updateMeta();
    }

    /* --- RSVP --- */
    function renderRsvp() {
        const m = mode();
        const { words } = state.tok;
        const s = state.pos;
        const e = unitEnd(s);
        const w = el.rsvpWord;
        if (m.chunk) {
            w.className = 'rsvp-word is-chunk';
            w.textContent = words.slice(s, e).join(' ');
        } else {
            const word = words[s] || '';
            const o = T.orpIndex(word);
            const chars = [...word];
            const oi = Math.min(o, chars.length - 1);
            w.className = 'rsvp-word';
            w.innerHTML = `<span class="l">${esc(chars.slice(0, oi).join(''))}</span><span class="p">${esc(chars[oi] || '')}</span><span class="r">${esc(chars.slice(oi + 1).join(''))}</span>`;
        }
        el.rsvp.classList.toggle('is-chunk-mode', !!m.chunk);
        if (settings.showContext) {
            el.rsvpPrev.textContent = words.slice(Math.max(0, s - 8), s).join(' ');
            el.rsvpNext.textContent = words.slice(e, e + 8).join(' ');
        }
    }

    function maskFlash() {
        el.rsvpWord.className = 'rsvp-word is-chunk is-flash-mask';
        el.rsvpWord.textContent = el.rsvpWord.textContent.replace(/[^\s]/g, '#');
    }

    /* --- Ventana de página --- */
    const WIN_BEFORE = 200;
    const WIN_SIZE = 1600;

    function invalidateWindow() {
        state.win.kind = '';
    }

    function ensureWindow(container, kind) {
        const w = state.win;
        const total = n();
        const pos = state.pos;
        const key = kind + ':' + settings.mode;
        const needsEnd = Math.min(total, pos + 60);
        if (w.kind === key && w.el === container && pos >= w.start && needsEnd <= w.end) return false;

        const { words, paraStarts } = state.tok;
        const pIdx = lowerBound(paraStarts, Math.max(0, pos - WIN_BEFORE));
        const start = paraStarts[pIdx] || 0;
        let pEnd = pIdx;
        while (pEnd + 1 < paraStarts.length && paraStarts[pEnd + 1] < start + WIN_SIZE) pEnd++;
        let end = pEnd + 1 < paraStarts.length ? paraStarts[pEnd + 1] : total;
        if (end <= pos) end = Math.min(total, pos + WIN_SIZE); // párrafo gigantesco
        const bionic = settings.mode === 'bionic';
        const ratio = settings.bionicRatio;

        let html = '';
        let p = pIdx;
        let open = false;
        const imgAt = settings.showImages ? state.imgAt : null;
        for (let i = start; i < end; i++) {
            if (imgAt && imgAt.has(i)) {
                if (open) { html += '</p>'; open = false; }
                html += imgAt.get(i).map(figureHtml).join('');
            }
            if (p < paraStarts.length && paraStarts[p] === i) {
                if (open) html += '</p>';
                html += '<p>';
                open = true;
                p++;
            } else if (!open) {
                html += '<p>';
                open = true;
            } else {
                html += ' ';
            }
            html += `<span class="w" data-i="${i}">${bionic ? T.bionicHtml(words[i], ratio) : esc(words[i])}</span>`;
        }
        if (open) html += '</p>';
        if (imgAt && end === total && imgAt.has(total)) html += imgAt.get(total).map(figureHtml).join('');
        if (start > 0) html = '<p class="fine">…</p>' + html;
        if (end < total) html += '<p class="fine">…</p>';

        container.innerHTML = html;
        if (w.el && w.el !== container) w.el.innerHTML = '';
        w.el = container;
        w.kind = key;
        w.start = start;
        w.end = end;
        w.spans = $$('.w', container);
        w.lines = null;
        state.curRange = [0, 0];
        return true;
    }

    function figureHtml(k) {
        const img = state.images[k];
        if (!img) return '';
        const alt = esc(img.alt || '');
        return `<figure class="fig" data-img="${k}"><img src="${img.url}" alt="${alt}" loading="lazy" decoding="async">${img.alt && !/^(Página \d+|image|imagen)$/i.test(img.alt) ? `<figcaption>${alt}</figcaption>` : ''}</figure>`;
    }

    function spanAt(i) {
        const w = state.win;
        return i >= w.start && i < w.end ? w.spans[i - w.start] : null;
    }

    /** Agrupa las palabras de la ventana en renglones visuales */
    function ensureLines() {
        const w = state.win;
        if (!w.el || !w.spans.length) return null;
        if (w.lines) return w.lines;
        const starts = [];
        const tops = [];
        const heights = [];
        let lastTop = -1e9;
        for (let k = 0; k < w.spans.length; k++) {
            const s = w.spans[k];
            const top = s.offsetTop;
            if (Math.abs(top - lastTop) > 4) {
                starts.push(w.start + k);
                tops.push(top);
                heights.push(s.offsetHeight);
                lastTop = top;
            }
        }
        w.lines = { starts, tops, heights };
        return w.lines;
    }

    function relayout() {
        if (!state.win.el) return;
        state.win.lines = null;
        if (settings.mode === 'gradient') paintGradient();
        render({ jump: true });
    }

    function paintGradient() {
        const w = state.win;
        const lines = ensureLines();
        if (!lines) return;
        const pairs = [['a', 'b'], ['b', 'a'], ['a', 'c'], ['c', 'a']];
        const width = w.el.clientWidth || 1;
        let li = 0;
        for (let k = 0; k < w.spans.length; k++) {
            const i = w.start + k;
            while (li + 1 < lines.starts.length && lines.starts[li + 1] <= i) li++;
            const s = w.spans[k];
            const x = clamp((s.offsetLeft + s.offsetWidth / 2) / width, 0, 1);
            const [from, to] = pairs[(lines.starts[0] === w.start ? li : li) % 4];
            s.style.color = `color-mix(in oklab, var(--grad-${from}) ${Math.round((1 - x) * 100)}%, var(--grad-${to}))`;
        }
    }

    function renderPage(container, wrap, opts) {
        const m = mode();
        const rebuilt = ensureWindow(container, m.kind);
        container.className = 'page mode-' + m.id + (m.kind === 'scroll' ? ' scroll-page' : '');
        if (rebuilt && m.id === 'gradient') paintGradient();
        if (rebuilt && m.id === 'line') {
            const band = document.createElement('div');
            band.className = 'line-band';
            const pacer = document.createElement('div');
            pacer.className = 'pacer';
            container.prepend(band, pacer);
            state.win.band = band;
            state.win.pacer = pacer;
        }

        const dim = settings.dimInactive;
        container.classList.toggle('dim-read', dim && (m.id === 'guided' || m.id === 'scroll'));
        container.classList.toggle('dim-all', dim && m.id === 'line');

        const start = state.pos;
        const end = m.id === 'line' ? unitEnd(start) : start + 1;
        updateCursor(start, end, rebuilt || opts.jump, m);

        if (m.id === 'line') positionBand(start);
        if (m.id === 'listen') markSentence(start, rebuilt || opts.jump);
        if (m.kind === 'page') autoScroll(wrap, start, rebuilt || opts.jump);
        else if (!state.playing || rebuilt || opts.jump) snapScroll();
    }

    /** Modo Escuchar: fondo suave en la frase que se está leyendo */
    function markSentence(i, full) {
        const s0 = T.sentenceStart(state.tok, i + 1);
        const s1 = sentenceEndFrom(s0);
        const prev = state.sentRange || [0, 0];
        if (!full && prev[0] === s0 && prev[1] === s1) return;
        if (full) $$('.w.sent', state.win.el).forEach((x) => x.classList.remove('sent'));
        else for (let k = prev[0]; k < prev[1]; k++) { const x = spanAt(k); if (x) x.classList.remove('sent'); }
        for (let k = s0; k < s1; k++) { const x = spanAt(k); if (x) x.classList.add('sent'); }
        state.sentRange = [s0, s1];
    }

    function updateCursor(start, end, full, m) {
        const w = state.win;
        const [ps, pe] = state.curRange;
        const cls = m.id === 'line' ? 'line-on' : 'cur';
        for (let i = ps; i < pe; i++) {
            const s = spanAt(i);
            if (s) s.classList.remove('cur', 'line-on');
        }
        for (let i = start; i < end; i++) {
            const s = spanAt(i);
            if (s) s.classList.add(cls);
        }
        if (m.id !== 'line' && m.id !== 'bionic' && m.id !== 'gradient') {
            if (full) {
                for (let k = 0; k < w.spans.length; k++) w.spans[k].classList.toggle('read', w.start + k < start);
            } else if (start > ps) {
                for (let i = ps; i < start; i++) { const s = spanAt(i); if (s) s.classList.add('read'); }
            } else {
                for (let i = start; i < ps; i++) { const s = spanAt(i); if (s) s.classList.remove('read'); }
            }
        }
        state.curRange = [start, end];
    }

    function autoScroll(wrap, i, instant) {
        const s = spanAt(i);
        if (!s) return;
        const wr = wrap.getBoundingClientRect();
        const r = s.getBoundingClientRect();
        const target = wr.height * 0.36;
        const rel = r.top - wr.top;
        if (instant || rel < wr.height * 0.15 || rel > wr.height * 0.62) {
            wrap.scrollTo({ top: wrap.scrollTop + rel - target, behavior: instant ? 'auto' : 'smooth' });
        }
    }

    /* --- Pautador de línea --- */
    function positionBand(i) {
        const w = state.win;
        const lines = ensureLines();
        if (!lines || !w.band) return;
        const k = lowerBound(lines.starts, i);
        const pad = settings.pageSize * 0.2;
        w.band.style.top = (lines.tops[k] - pad) + 'px';
        w.band.style.height = (lines.heights[k] + pad * 2) + 'px';
        const p = w.pacer;
        p.style.transition = 'none';
        p.style.top = (lines.tops[k] + lines.heights[k] + 1) + 'px';
        const first = spanAt(lines.starts[k]);
        p.style.left = (first ? first.offsetLeft : 0) + 'px';
        p.style.width = '0px';
        p.classList.toggle('is-on', state.playing);
    }

    function animatePacer(dur) {
        const w = state.win;
        if (!w.pacer) return;
        const lines = ensureLines();
        const k = lowerBound(lines.starts, state.pos);
        const lastIdx = (k + 1 < lines.starts.length ? lines.starts[k + 1] : w.end) - 1;
        const first = spanAt(lines.starts[k]);
        const last = spanAt(lastIdx);
        if (!first || !last) return;
        const width = last.offsetLeft + last.offsetWidth - first.offsetLeft;
        const p = w.pacer;
        p.classList.add('is-on');
        p.style.transition = 'none';
        p.style.width = '0px';
        void p.offsetWidth;
        p.style.transition = `width ${dur}ms linear`;
        p.style.width = width + 'px';
    }

    function freezePacer() {
        const p = state.win.pacer;
        if (!p || settings.mode !== 'line') return;
        const cw = getComputedStyle(p).width;
        p.style.transition = 'none';
        p.style.width = cw;
    }

    /* --- Teleprompter: desplazamiento continuo --- */
    function scrollTargetY() {
        const lines = ensureLines();
        if (!lines) return 0;
        const pos = state.pos;
        const k = lowerBound(lines.starts, pos);
        const ls = lines.starts[k];
        const le = k + 1 < lines.starts.length ? lines.starts[k + 1] : state.win.end;
        let frac = 0;
        if (state.playing && state.stepDur) frac = clamp((performance.now() - state.stepStart) / state.stepDur, 0, 1);
        const within = (pos - ls + frac) / Math.max(1, le - ls);
        const lineH = k + 1 < lines.tops.length ? lines.tops[k + 1] - lines.tops[k] : lines.heights[k];
        return el.scrollPage.offsetTop + lines.tops[k] + lineH * within;
    }

    function snapScroll() {
        const wrap = el.scrollWrap;
        wrap.scrollTop = scrollTargetY() - wrap.clientHeight * 0.38;
    }

    function startScrollLoop() {
        stopScrollLoop();
        const wrap = el.scrollWrap;
        const loop = () => {
            const target = scrollTargetY() - wrap.clientHeight * 0.38;
            wrap.scrollTop += (target - wrap.scrollTop) * 0.18;
            state.rafId = requestAnimationFrame(loop);
        };
        state.rafId = requestAnimationFrame(loop);
    }

    function stopScrollLoop() {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
    }

    /* --- Periférica --- */
    function renderPeri() {
        const c = chunks();
        const k = lowerBound(c, state.pos);
        const { words } = state.tok;
        let html = '';
        for (let j = k - 3; j <= k + 3; j++) {
            if (j < 0 || j >= c.length) {
                html += '<div class="peri-line"><span>&nbsp;</span></div>';
                continue;
            }
            const ws = words.slice(c[j], j + 1 < c.length ? c[j + 1] : words.length);
            const half = Math.ceil(ws.length / 2);
            const left = ws.slice(0, half).join(' ');
            const right = ws.slice(half).join(' ');
            const cls = j === k ? ' cur' : j < k ? ' done' : '';
            html += `<div class="peri-line${cls}">` + (right ? `<span>${esc(left)}</span><span>${esc(right)}</span>` : `<span>${esc(left)}</span>`) + '</div>';
        }
        el.periCol.innerHTML = html;
    }

    /* --- Metadatos y barra de progreso --- */
    function updateMeta() {
        const total = n();
        if (!total) return;
        const pos = state.pos;
        const frac = total > 1 ? pos / (total - 1) : 0;
        el.scrubFill.style.width = frac * 100 + '%';
        el.scrubThumb.style.left = frac * 100 + '%';
        el.metaProgress.textContent = Math.round(frac * 100) + '%';
        el.metaWords.textContent = `${fmtNum(pos + 1)} / ${fmtNum(total)} palabras`;
        const left = voiceActive()
            ? ((total - pos) / (165 * (Number(settings.voiceRate) || 1))) * 60000
            : state.prefix ? (state.prefix[total] - state.prefix[pos]) * (60000 / settings.wpm) : 0;
        el.metaLeft.textContent = left > 0 ? `quedan ${fmtDuration(left)}` : 'terminado';
        if (TOUCH) {
            $('#tm-progress').textContent = `${Math.round(frac * 100)}% · ${fmtNum(pos + 1)} / ${fmtNum(total)}`;
            $('#tm-left').textContent = el.metaLeft.textContent;
        }
        renderMini();
    }

    function updatePlayButton() {
        el.play.innerHTML = `<svg><use href="#i-${state.playing ? 'pause' : 'play'}"/></svg>`;
        el.play.setAttribute('aria-label', state.playing ? 'Pausar' : 'Reproducir');
        el.app.classList.toggle('is-playing', state.playing);
        if (state.win.pacer) state.win.pacer.classList.toggle('is-on', state.playing);
        el.mini.classList.toggle('is-playing', state.playing);
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
        hud.poke();
        keepAwake(state.playing);
    }

    /** iOS: que la pantalla no se apague mientras se lee sin tocarla */
    let awake = false;
    function keepAwake(on) {
        if (!IOS_APP || on === awake) return;
        awake = on;
        window.__TAURI__.core.invoke('plugin:lv-tts|keep_awake', { on }).catch(() => {});
    }

    /* --- Tarjeta de fin y test de comprensión --- */
    function showFinish(sess) {
        const words = sess ? sess.words : 0;
        const ms = sess ? sess.ms : 0;
        const real = ms > 0 ? Math.round(words / (ms / 60000)) : 0;
        const canQuiz = LV.training && typeof LV.training.cloze === 'function';
        el.finish.innerHTML = `
            <div class="finish-inner">
                <h2>¡Lectura completada! 🎉</h2>
                <p>${esc(state.book.title)}</p>
                <div class="finish-grid">
                    <div><strong>${fmtNum(words)}</strong><small>palabras</small></div>
                    <div><strong>${fmtClock(ms)}</strong><small>tiempo</small></div>
                    <div><strong>${fmtNum(real)}</strong><small>ppm reales</small></div>
                </div>
                <div class="btn-row">
                    ${canQuiz ? '<button class="btn" data-act="quiz">Test de comprensión</button>' : ''}
                    <button class="btn btn-ghost" data-act="restart">Leer de nuevo</button>
                    <button class="btn btn-ghost" data-act="close">Cerrar</button>
                </div>
            </div>`;
        el.finish.hidden = false;
        state.lastSession = { words, ms, real };
        el.finish.onclick = (e) => {
            const act = e.target.closest('[data-act]');
            if (!act) return;
            if (act.dataset.act === 'quiz') showQuiz();
            if (act.dataset.act === 'restart') { hideFinish(); seek(0); }
            if (act.dataset.act === 'close') hideFinish();
        };
        flushSession({ finished: true });
    }

    function showQuiz() {
        // Preguntas sobre las últimas ~1200 palabras leídas
        const { words } = state.tok;
        const from = Math.max(0, n() - 1200);
        const text = words.slice(from).join(' ');
        const qs = LV.training.cloze(text, 4);
        if (!qs.length) {
            toast('El texto es demasiado corto para generar preguntas.');
            return;
        }
        let k = 0;
        let correct = 0;
        const inner = $('.finish-inner', el.finish);
        const showQ = () => {
            if (k >= qs.length) {
                const pct = correct / qs.length;
                const real = state.lastSession ? state.lastSession.real : 0;
                const eff = Math.round(real * pct);
                inner.innerHTML = `
                    <h2>Resultado</h2>
                    <p>Comprensión estimada con preguntas de completar.</p>
                    <div class="finish-grid">
                        <div><strong>${correct}/${qs.length}</strong><small>aciertos</small></div>
                        <div><strong>${Math.round(pct * 100)}%</strong><small>comprensión</small></div>
                        <div><strong>${fmtNum(eff)}</strong><small>ppm efectivas</small></div>
                    </div>
                    <p class="fine">PPM efectivas = velocidad real × comprensión. ${pct < 0.7 ? 'Prueba a bajar un poco la velocidad.' : 'Buen equilibrio: puedes subir un 5–10 %.'}</p>
                    <div class="btn-row" style="margin-top:16px"><button class="btn" data-act="close">Listo</button></div>`;
                const s = S.stats.load();
                const last = s.sessions[s.sessions.length - 1];
                if (last && last.bookId === state.book.id) {
                    last.comprehension = pct;
                    last.effective = eff;
                    try { localStorage.setItem('lv.stats', JSON.stringify(s)); } catch (e) { /* lleno */ }
                }
                return;
            }
            const q = qs[k];
            inner.innerHTML = `
                <p class="fine">Pregunta ${k + 1} de ${qs.length}</p>
                <h2 style="font-size:18px;font-family:var(--font-read);font-weight:500;margin:12px 0 16px;line-height:1.5">${esc(q.sentence)}</h2>
                <div class="quiz-options">${q.options.map((o, i) => `<button class="btn btn-ghost" data-opt="${i}">${esc(o)}</button>`).join('')}</div>`;
        };
        el.finish.onclick = (e) => {
            const opt = e.target.closest('[data-opt]');
            const act = e.target.closest('[data-act]');
            if (act && act.dataset.act === 'close') { hideFinish(); return; }
            if (!opt) return;
            const q = qs[k];
            const chosen = Number(opt.dataset.opt);
            if (chosen === q.answer) correct++;
            $$('[data-opt]', inner).forEach((b) => {
                b.disabled = true;
                const i = Number(b.dataset.opt);
                if (i === q.answer) b.classList.add('is-right');
                else if (i === chosen) b.classList.add('is-wrong');
            });
            k++;
            setTimeout(showQ, 700);
        };
        showQ();
    }

    function hideFinish() {
        el.finish.hidden = true;
        el.finish.innerHTML = '';
    }

    /* =====================================================
       Barra de modos y controles
       ===================================================== */
    function buildModeBar() {
        el.modeBar.innerHTML = MODES.map((m, i) => `
            <button class="mode-item" role="menuitemradio" data-mode="${m.id}" aria-checked="false">
                <span class="mode-dot"></span><strong>${m.name}</strong><kbd>${MODE_KEYS[i]}</kbd>
                <small>${esc(m.desc)}</small>
            </button>`).join('');
        el.modeBar.addEventListener('click', (e) => {
            const b = e.target.closest('[data-mode]');
            if (!b) return;
            setMode(b.dataset.mode);
            toggleModeMenu(false);
        });
        el.modeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleModeMenu();
        });
        document.addEventListener('pointerdown', (e) => {
            if (!el.modeMenu.hidden && !e.target.closest('#mode-menu, #mode-btn')) toggleModeMenu(false);
        });

        $('#mode-cards').innerHTML = MODES.map((m, i) => `
            <button class="mode-card" data-mode="${m.id}">
                <div class="mode-demo">${m.demo}</div>
                <h3>${m.name}<span class="mode-key">${MODE_KEYS[i]}</span></h3>
                <p>${esc(m.desc)}</p>
            </button>`).join('');
        $('#mode-cards').addEventListener('click', async (e) => {
            const b = e.target.closest('[data-mode]');
            if (!b) return;
            settings.mode = b.dataset.mode;
            S.settings.save(settings);
            const recent = (await S.books.all())[0];
            if (recent) openBook(recent);
            else openSample();
        });
        syncModeUI();
    }

    /* --- Aa y 🎧: ventanas pequeñas del lector (en táctil, hojas desde abajo) --- */
    let openPop = null;

    // Los bloques de voz y apariencia existen una vez y se mueven a donde se abren
    // (Ajustes o la ventana del lector), así no hay controles duplicados.
    function placeBlock(id, slot) {
        const blk = $('#' + id);
        const dest = $(`[data-slot="${slot}"]`);
        if (blk && dest && blk.parentNode !== dest) dest.appendChild(blk);
    }

    function syncPopSize() {
        const sz = sizeInfo();
        const r = $('#pop-size');
        r.min = sz.min;
        r.max = sz.max;
        r.step = sz.step;
        r.value = sz.val;
        $('#pop-size-val').textContent = `${sz.val} px`;
        paintRange(r);
    }

    function togglePop(name, force) {
        const pop = $('#pop-' + name);
        if (!pop) return;
        const open = force === undefined ? pop.hidden : force;
        if (open) {
            if (openPop && openPop !== name) togglePop(openPop, false);
            if (!el.modeMenu.hidden) toggleModeMenu(false);
            if (name === 'text') { placeBlock('look-block', 'look-pop'); syncPopSize(); }
            if (name === 'voice') { placeBlock('voice-block', 'voice-pop'); populateVoices(); }
            syncSettingsUI();
            pop.hidden = false;
            openPop = name;
            hud.show(true);
        } else {
            pop.hidden = true;
            if (openPop === name) openPop = null;
            hud.poke();
        }
        const btn = name === 'text' ? $('#btn-text') : el.voiceBtn;
        btn.setAttribute('aria-expanded', String(open));
    }

    function bindPops() {
        $('#pop-size').addEventListener('input', (e) => {
            const v = Number(e.target.value);
            setSetting(sizeInfo().key, v);
            $('#pop-size-val').textContent = `${v} px`;
            paintRange(e.target);
        });
        $$('[data-pop-close]').forEach((b) => b.addEventListener('click', () => togglePop(b.closest('.pop').id.slice(4), false)));
        document.addEventListener('pointerdown', (e) => {
            if (openPop && !e.target.closest('.pop, #btn-text, #btn-voice, #sheet-text, #sheet-voice')) togglePop(openPop, false);
        });
    }

    function toggleModeMenu(force) {
        const open = force === undefined ? el.modeMenu.hidden : force;
        if (open && openPop) togglePop(openPop, false);
        el.modeMenu.hidden = !open;
        el.modeBtn.setAttribute('aria-expanded', String(open));
        if (open) hud.show(true);
        else hud.poke();
    }

    function syncModeUI() {
        $$('.mode-item').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.mode === settings.mode)));
        el.modeName.textContent = mode().name;
        syncSettingsUI();
    }

    function setMode(id) {
        if (!MODE[id]) return;
        const wasPlaying = state.playing;
        if (wasPlaying) pause(false);
        stopScrollLoop();
        settings.mode = id;
        S.settings.save(settings);
        syncModeUI();
        invalidateWindow();
        if (state.tok) {
            state.pos = unitStart(state.pos);
            render({ jump: true });
            if (MODE[id].kind === 'page' || MODE[id].kind === 'scroll') state.pos = unitStart(state.pos);
        }
        if (wasPlaying) play();
    }

    /* =====================================================
       Vista original del documento (PDF con su diseño e imágenes)
       ===================================================== */
    /** Índice de la primera palabra de cada página (a partir de los desplazamientos de caracteres) */
    function pageWordStarts() {
        const b = state.book;
        if (!b || !Array.isArray(b.pageOffsets)) return null;
        if (state.pageWords && state.pageWords.id === b.id) return state.pageWords.list;
        const list = [];
        let prev = 0;
        let acc = 0;
        for (const off of b.pageOffsets) {
            acc += T.countWords(b.text.slice(prev, off));
            list.push(Math.min(acc, Math.max(0, n() - 1)));
            prev = off;
        }
        state.pageWords = { id: b.id, list };
        return list;
    }

    function pageOfPos(pos) {
        const starts = pageWordStarts();
        return starts && starts.length ? lowerBound(starts, pos) + 1 : 1;
    }

    // La vista original de dentro de la app (pdf.js) es para PDF, en el navegador y en iOS (no hay
    // PixPin); en las demás apps los documentos se abren en PixPin (openInPixpin).
    const canViewOriginal = (b) => !!(b && b.hasOriginal && (b.originalType || 'pdf') === 'pdf');

    async function openOriginal() {
        if (state.pdfView) return closeOriginal();
        if (!state.original && state.book && state.book.hasOriginal && state.assetsReady) await state.assetsReady;
        if (!state.original || !LV.pdfview) {
            toast(canViewOriginal(state.book) ? 'Cargando el documento…' : 'Este documento no tiene vista original.', { duration: 1800 });
            return;
        }
        if (state.playing) pause();
        const view = $('#original-view');
        view.hidden = false;
        el.reader.classList.add('is-original');
        $('#btn-original').classList.add('is-on');
        try {
            state.pdfView = await LV.pdfview.open($('#original-host'), state.original.blob, {
                page: pageOfPos(state.pos),
                onClose: closeOriginal,
            });
        } catch (err) {
            closeOriginal();
            toast((err && err.message) || 'No se pudo abrir el documento original.', { error: true });
        }
    }

    function closeOriginal() {
        const v = state.pdfView;
        state.pdfView = null;
        if (v && v.destroy) { try { v.destroy(); } catch (e) { /* ya cerrado */ } }
        $('#original-host').innerHTML = '';
        $('#original-view').hidden = true;
        el.reader.classList.remove('is-original');
        $('#btn-original').classList.remove('is-on');
    }

    function readFromOriginalPage() {
        const v = state.pdfView;
        const starts = pageWordStarts();
        const page = v ? v.page : 1;
        closeOriginal();
        if (starts && starts[page - 1] !== undefined) seek(starts[page - 1]);
        play();
    }

    /* =====================================================
       HUD: controles flotantes que se ocultan al leer
       ===================================================== */
    const hud = (() => {
        let timer = 0;
        let pinned = false;
        const reader = $('#view-reader');
        const hide = () => {
            if (!state.playing || pinned || !el.modeMenu.hidden || openPop || !settings.immersive) return;
            reader.classList.add('hud-hidden');
        };
        return {
            show(pin) {
                pinned = !!pin;
                reader.classList.remove('hud-hidden');
                clearTimeout(timer);
                timer = setTimeout(hide, 2600);
            },
            poke() { this.show(false); },
            hideNow() { pinned = false; hide(); },
        };
    })();

    /* =====================================================
       Gestos táctiles al estilo VLC
       - Derecha ↕: velocidad · Izquierda ↕: tamaño del texto
       - Deslizar ↔: avanzar/retroceder con vista previa
       - Toque: pausa · Doble toque a los lados: frase anterior/siguiente
       - Mantener pulsado: panel rápido
       ===================================================== */
    // En el móvil los gestos mandan en toda la pantalla y en todos los modos, como en VLC:
    // el texto se mueve deslizando a los lados (el lector ya sigue la posición).
    const isFullGesture = () => TOUCH || mode().kind === 'rsvp' || mode().kind === 'peri';

    function speedInfo() {
        return voiceActive()
            ? { key: 'voiceRate', val: Number(settings.voiceRate), min: 0.5, max: 3, step: 0.05, fmt: (v) => Number(v).toFixed(2).replace(/0$/, '') + '×', label: 'velocidad de la voz' }
            : { key: 'wpm', val: settings.wpm, min: 60, max: 1500, step: 10, fmt: (v) => String(Math.round(v)), label: 'palabras por minuto' };
    }

    function sizeInfo() {
        return mode().kind === 'rsvp' || mode().kind === 'peri'
            ? { key: 'rsvpSize', val: settings.rsvpSize, min: 28, max: 120, step: 2, fmt: (v) => String(v), label: 'tamaño del texto · px' }
            : { key: 'pageSize', val: settings.pageSize, min: 14, max: 32, step: 1, fmt: (v) => String(v), label: 'tamaño del texto · px' };
    }

    /* --- Favoritos (tamaños y velocidades preferidos) --- */
    const sameVal = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;

    function favList(key) {
        const f = settings.favs && settings.favs[key];
        return Array.isArray(f) ? f : [];
    }

    function isFav(key, v) {
        return favList(key).some((x) => sameVal(x, v));
    }

    function toggleFav(key, v) {
        const favs = Object.assign({}, settings.favs || {});
        const list = favList(key).filter((x) => !sameVal(x, v));
        if (list.length === favList(key).length) list.push(Math.round(Number(v) * 100) / 100);
        favs[key] = list.sort((a, b) => a - b);
        setSetting('favs', favs);
        haptic(25);
    }

    /** Vibración corta (motor nativo en las apps de Android e iOS; Vibration API en el navegador) */
    function haptic(ms = 18) {
        try {
            if (IS_MOBILE_APP && window.__TAURI__.core) {
                window.__TAURI__.core.invoke('plugin:lv-tts|vibrate', { ms }).catch(() => {});
                return;
            }
            if (navigator.vibrate) navigator.vibrate(ms);
        } catch (e) { /* sin vibración */ }
    }

    /* --- Indicador de texto (sin recuadro) --- */
    function showOsd(value, label, fav) {
        const o = $('#gesture-osd');
        $('#go-value').textContent = value;
        $('#go-label').textContent = label;
        o.classList.toggle('is-fav', !!fav);
        o.hidden = false;
        clearTimeout(osdHide);
    }

    let osdHide = 0;
    function hideOsd(delay = 500) {
        clearTimeout(osdHide);
        osdHide = setTimeout(() => {
            $('#gesture-osd').hidden = true;
            $('#go-ruler').hidden = true;
        }, delay);
    }

    /* Regla vertical de valores junto al dedo */
    const TICK_H = 30;
    function buildRuler(info, side) {
        const vals = [];
        for (let v = info.min; v <= info.max + 1e-9; v += info.step) vals.push(Math.round(v * 100) / 100);
        const track = $('#go-ruler-track');
        track.innerHTML = vals.map((v) => `<div class="go-tick${isFav(info.key, v) ? ' is-fav' : ''}" data-v="${v}">${info.fmt(v)}</div>`).join('');
        const ruler = $('#go-ruler');
        ruler.classList.toggle('on-left', side === 'left');
        ruler.classList.toggle('on-right', side !== 'left');
        ruler.hidden = false;
        return vals;
    }

    function moveRuler(vals, v) {
        let idx = 0;
        for (let i = 0; i < vals.length; i++) if (Math.abs(vals[i] - v) < Math.abs(vals[idx] - v)) idx = i;
        const track = $('#go-ruler-track');
        track.style.transform = `translateY(${-(idx + 0.5) * TICK_H}px)`;
        const prev = $('.go-tick.is-cur', track);
        if (prev) prev.classList.remove('is-cur');
        if (track.children[idx]) track.children[idx].classList.add('is-cur');
    }

    /* Tira de texto que se desliza con el dedo */
    const STRIP_SPAN = 60;
    let strip = { start: -1, end: -1 };

    function renderStrip(target) {
        const words = state.tok.words;
        const track = $('#ss-track');
        if (target < strip.start + 10 || target > strip.end - 10 || strip.start < 0) {
            strip.start = Math.max(0, target - STRIP_SPAN);
            strip.end = Math.min(n(), target + STRIP_SPAN);
            track.style.transition = 'none';
            track.innerHTML = words.slice(strip.start, strip.end).map((w, k) => `<span data-i="${strip.start + k}">${esc(w)}</span>`).join('');
            void track.offsetWidth;
            track.style.transition = '';
        }
        $$('span.on', track).forEach((s) => s.classList.remove('on'));
        const spans = track.children;
        for (let k = 0; k < spans.length; k++) spans[k].classList.toggle('past', strip.start + k < target);
        const cur = spans[target - strip.start];
        if (!cur) return;
        cur.classList.add('on');
        const vw = $('#scrub-strip').clientWidth || el.reader.clientWidth;
        track.style.transform = `translateX(${vw / 2 - (cur.offsetLeft + cur.offsetWidth / 2)}px)`;
        const frame = $('.ss-frame');
        frame.style.width = Math.max(64, cur.offsetWidth + 22) + 'px';
    }

    function showStrip(target, diff) {
        const box = $('#scrub-strip');
        if (box.hidden) {
            strip = { start: -1, end: -1 };
            box.hidden = false;
            el.reader.classList.add('is-scrubbing');
        }
        renderStrip(target);
        const pct = Math.round((target / Math.max(1, n() - 1)) * 100);
        $('#ss-info').innerHTML = `<strong>${diff >= 0 ? '+' : '−'}${fmtNum(Math.abs(diff))}</strong>palabras · ${pct}%`;
    }

    function hideStrip() {
        $('#scrub-strip').hidden = true;
        el.reader.classList.remove('is-scrubbing');
    }

    function ripple(x, y, text) {
        const r = $('#tap-ripple');
        const box = el.reader.getBoundingClientRect();
        r.style.left = x - box.left + 'px';
        r.style.top = y - box.top + 'px';
        r.textContent = text;
        r.classList.remove('is-on');
        void r.offsetWidth;
        r.classList.add('is-on');
    }

    function bindGestures() {
        if (!TOUCH) return;
        document.body.classList.add('touch');
        let g = null;
        let lastTap = null;
        let tapTimer = 0;

        const halfOf = (x) => {
            const r = el.reader.getBoundingClientRect();
            return x - r.left < r.width / 2 ? 'left' : 'right';
        };
        const zoneOf = (x) => {
            const r = el.reader.getBoundingClientRect();
            const f = (x - r.left) / r.width;
            return f < 0.33 ? 'left' : f > 0.67 ? 'right' : 'center';
        };

        // Pellizcar = tamaño del texto (dos dedos), como el zoom de VLC
        const touches = new Map();
        let pinch = null;
        const dist = () => { const p = [...touches.values()]; return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); };
        const track = (e) => { if (e.pointerType !== 'mouse') touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); };
        const untrack = (e) => {
            touches.delete(e.pointerId);
            if (pinch && touches.size < 2) {
                pinch = null;
                el.reader.classList.remove('is-adjusting');
                hideOsd(650);
            }
        };
        const startPinch = () => {
            if (g) {
                clearTimeout(g.longTimer);
                if (g.axis === 'h') { hideStrip(); if (g.wasPlaying) play(); }
                g = null;
            }
            const info = sizeInfo();
            pinch = { d0: Math.max(30, dist()), info, vals: buildRuler(info, 'left'), last: info.val };
            el.reader.classList.add('is-adjusting');
        };
        const movePinch = () => {
            const { info } = pinch;
            let v = Math.round((info.val * dist() / pinch.d0) / info.step) * info.step;
            v = clamp(v, info.min, info.max);
            const fav = isFav(info.key, v);
            if (!sameVal(v, pinch.last)) { if (fav) haptic(22); pinch.last = v; }
            moveRuler(pinch.vals, v);
            showOsd(info.fmt(v), (fav ? '★ ' : '') + info.label, fav);
            if (!sameVal(v, settings[info.key])) setSetting(info.key, v);
        };

        const inOriginal = (e) => !!(e.target.closest && e.target.closest('.original-view')); // el visor de PDF tiene sus gestos
        const down = (e, forced) => {
            if (inOriginal(e)) return;
            track(e);
            if (touches.size === 2 && !pinch && state.tok) { startPinch(); return; }
            if (pinch) return;
            if (e.pointerType === 'mouse' || g || !state.tok) return;
            if (e.target.closest('button, a, input, .fig, .pv-root')) return;
            g = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: performance.now(), zone: forced || zoneOf(e.clientX), forced: !!forced, axis: null, el: e.currentTarget };
            g.longTimer = setTimeout(() => {
                if (g && !g.axis) { g.long = true; haptic(15); openSheet(); }
            }, 500);
            if (forced || isFullGesture()) { try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* sin captura */ } }
        };

        const move = (e) => {
            if (touches.has(e.pointerId)) track(e);
            if (pinch) { if (touches.size >= 2) movePinch(); return; }
            if (!g || e.pointerId !== g.id || g.long) return;
            const dx = e.clientX - g.x0;
            const dy = e.clientY - g.y0;
            if (!g.axis) {
                if (Math.hypot(dx, dy) < 14) return;
                clearTimeout(g.longTimer);
                if (Math.abs(dy) > Math.abs(dx)) {
                    // En los modos de página el centro desplaza el texto: solo los bordes cambian valores
                    if (!g.forced && !isFullGesture()) { g.axis = 'none'; return; }
                    g.axis = 'v';
                    // Como VLC: mitad izquierda tamaño (su brillo), mitad derecha velocidad (su volumen)
                    g.kind = g.forced ? (g.zone === 'left' ? 'size' : 'speed') : (halfOf(g.x0) === 'left' ? 'size' : 'speed');
                    g.info = g.kind === 'size' ? sizeInfo() : speedInfo();
                    g.vals = buildRuler(g.info, g.kind === 'size' ? 'left' : 'right');
                    el.reader.classList.add('is-adjusting');
                    g.last = g.info.val;
                } else {
                    g.axis = 'h';
                    g.startPos = state.pos;
                    g.wasPlaying = state.playing;
                    if (state.playing) pause(false);
                }
                try { g.el.setPointerCapture(g.id); } catch (err) { /* sin captura */ }
            }
            if (g.axis === 'v') {
                const info = g.info;
                const px = g.kind === 'size' ? 14 : 12; // píxeles por paso (sensibilidad)
                let v = clamp(info.val + Math.round(-dy / px) * info.step, info.min, info.max);
                v = Math.round(v * 100) / 100;
                // Imán suave: los favoritos «atrapan» el valor cuando pasas cerca
                const near = favList(info.key).find((f) => Math.abs(f - v) <= info.step + 1e-9);
                if (near !== undefined && Math.abs(-dy / px - (near - info.val) / info.step) < 0.8) v = near;
                g.value = v;
                const fav = isFav(info.key, v);
                if (!sameVal(v, g.last)) {
                    if (fav) haptic(22);
                    g.last = v;
                }
                moveRuler(g.vals, v);
                showOsd(info.fmt(v), (fav ? '★ ' : '') + info.label, fav);
                // La velocidad de lectura y el tamaño se aplican en vivo; la de la voz al soltar
                if (info.key !== 'voiceRate' && !sameVal(v, settings[info.key])) setSetting(info.key, v);
            } else if (g.axis === 'h') {
                const w = el.reader.clientWidth || 400;
                const perPx = clamp(n() / (w * 3), 0.12, 60);
                const target = clamp(Math.round(g.startPos + dx * perPx), 0, n() - 1);
                if (target !== g.target) {
                    if (g.target !== undefined && T.F_SENTENCE & state.tok.flags[target - 1]) haptic(6);
                    g.target = target;
                    showStrip(target, target - g.startPos);
                }
            }
        };

        const up = (e) => {
            const wasPinch = !!pinch;
            untrack(e);
            if (wasPinch) return;
            if (!g || e.pointerId !== g.id) return;
            const cur = g;
            g = null;
            clearTimeout(cur.longTimer);
            if (cur.long) return;
            if (cur.axis === 'v') {
                el.reader.classList.remove('is-adjusting');
                if (cur.info.key === 'voiceRate' && cur.value !== undefined) setSetting('voiceRate', cur.value);
                hideOsd(650);
                return;
            }
            if (cur.axis === 'h') {
                hideStrip();
                if (cur.target !== undefined && cur.target !== cur.startPos) seek(cur.target);
                if (cur.wasPlaying) play();
                return;
            }
            if (cur.axis === 'none' || performance.now() - cur.t0 > 400) return;
            // Toques
            if (cur.zone === 'center') {
                if (!isFullGesture() && !cur.forced) return; // en modos de página el toque sirve para elegir palabra
                toggle();
                ripple(e.clientX, e.clientY, state.playing ? '▶\uFE0E' : '❚❚');
                return;
            }
            const now = performance.now();
            if (lastTap && lastTap.zone === cur.zone && now - lastTap.t < 320) {
                clearTimeout(tapTimer);
                lastTap = null;
                stepSentence(cur.zone === 'left' ? -1 : 1);
                ripple(e.clientX, e.clientY, cur.zone === 'left' ? '« frase' : 'frase »');
                haptic(10);
                return;
            }
            lastTap = { zone: cur.zone, t: now };
            const x = e.clientX, y = e.clientY;
            clearTimeout(tapTimer);
            tapTimer = setTimeout(() => {
                lastTap = null;
                if (!isFullGesture() && !cur.forced) return;
                toggle();
                ripple(x, y, state.playing ? '▶\uFE0E' : '❚❚');
            }, 320);
        };

        const cancel = (e) => {
            untrack(e);
            if (g && e.pointerId === g.id) {
                clearTimeout(g.longTimer);
                if (g.axis === 'h') { hideStrip(); if (g.wasPlaying) play(); }
                el.reader.classList.remove('is-adjusting');
                g = null;
                hideOsd(200);
            }
        };

        el.stage.addEventListener('pointerdown', (e) => down(e, null));
        $$('.gesture-edge').forEach((edge) => edge.addEventListener('pointerdown', (e) => down(e, edge.dataset.side)));
        [el.stage, ...$$('.gesture-edge')].forEach((t) => {
            t.addEventListener('pointermove', move);
            t.addEventListener('pointerup', up);
            t.addEventListener('pointercancel', cancel);
        });
        // Mantener pulsado: el sistema lo anuncia como «menú contextual» (y cancela el toque)
        [el.stage, ...$$('.gesture-edge')].forEach((t) => t.addEventListener('contextmenu', (e) => {
            if (inOriginal(e)) return;
            e.preventDefault();
            if (g && g.axis) return;
            if (g) { clearTimeout(g.longTimer); g = null; }
            if ($('#quick-sheet').hidden) { haptic(15); openSheet(); }
        }));

        $('#speed-badge').addEventListener('click', openSheet);
        bindSheet();
        $('#coach-ok').addEventListener('click', () => {
            $('#gesture-coach').hidden = true;
            try { localStorage.setItem('lv.coach', '1'); } catch (e) { /* sin almacenamiento */ }
        });
    }

    function maybeShowCoach() {
        if (!TOUCH) return;
        let seen = false;
        try { seen = localStorage.getItem('lv.coach') === '1'; } catch (e) { seen = false; }
        if (!seen) $('#gesture-coach').hidden = false;
    }

    /* --- Panel rápido --- */
    function syncFavUI(kind) {
        const info = kind === 'speed' ? speedInfo() : sizeInfo();
        const input = $(kind === 'speed' ? '#sheet-speed' : '#sheet-size');
        const min = Number(input.min), max = Number(input.max);
        const cur = Number(input.value);
        $('#ticks-' + kind).innerHTML = favList(info.key)
            .filter((v) => v >= min && v <= max)
            .map((v) => `<i style="left:${((v - min) / (max - min)) * 100}%"></i>`).join('');
        $('#chips-' + kind).innerHTML = favList(info.key)
            .map((v) => `<button type="button" class="fav-chip${sameVal(v, cur) ? ' is-cur' : ''}" data-kind="${kind}" data-v="${v}">${info.fmt(v)}</button>`).join('');
        const btn = $(`.fav-toggle[data-fav="${kind}"]`);
        const on = isFav(info.key, cur);
        btn.classList.toggle('is-on', on);
        btn.textContent = on ? '★ Favorito' : (kind === 'speed' ? '☆ Marcar favorita' : '☆ Marcar favorito');
    }

    function syncSheet() {
        const sp = speedInfo();
        const speed = $('#sheet-speed');
        speed.min = sp.min;
        speed.max = sp.key === 'wpm' ? 1200 : sp.max;
        speed.step = sp.key === 'wpm' ? 10 : 0.05;
        speed.value = sp.val;
        $('#sheet-speed-val').textContent = sp.key === 'wpm' ? `${sp.val} ppm` : sp.fmt(sp.val);
        $('#sheet-chunk-row').hidden = !mode().chunk;
        $('#sheet-chunk').value = settings.chunkSize;
        $('#sheet-chunk-val').textContent = settings.chunkSize;
        const sz = sizeInfo();
        const size = $('#sheet-size');
        size.min = sz.min;
        size.max = sz.max;
        size.step = sz.step;
        size.value = sz.val;
        $('#sheet-size-val').textContent = `${sz.val} px`;
        $$('#quick-sheet input[type="range"]').forEach(paintRange);
        syncFavUI('speed');
        syncFavUI('size');
        $('#sheet-voice').classList.toggle('is-on', voiceActive());
        $('#sheet-original').disabled = !(state.book && (NATIVE_APP || canViewOriginal(state.book)));
        $$('.sheet-mode').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === settings.mode)));
    }

    let sheetOpenedAt = 0;

    function openSheet() {
        if (!state.tok) return;
        $('#sheet-modes').innerHTML = MODES.map((m) => `<button class="sheet-mode" data-mode="${m.id}" aria-pressed="false">${m.name}</button>`).join('');
        syncSheet();
        const sheet = $('#quick-sheet');
        sheet.hidden = false;
        $('#sheet-scrim').hidden = false;
        sheetOpenedAt = performance.now();
        // El dedo que lo abrió sigue en la pantalla: que al levantarlo no toque nada del panel
        sheet.style.pointerEvents = 'none';
        setTimeout(() => { sheet.style.pointerEvents = ''; }, 500);
        hud.show(true);
    }

    function closeSheet() {
        $('#quick-sheet').hidden = true;
        $('#sheet-scrim').hidden = true;
        hud.poke();
    }

    function bindSheet() {
        // El clic que llega al levantar el dedo tras mantener pulsado no debe cerrar el panel
        $('#sheet-scrim').addEventListener('click', () => { if (performance.now() - sheetOpenedAt > 450) closeSheet(); });
        $('#sheet-modes').addEventListener('click', (e) => {
            const b = e.target.closest('[data-mode]');
            if (!b) return;
            setMode(b.dataset.mode);
            syncSheet();
        });
        let lastSpeed = null;
        $('#sheet-speed').addEventListener('input', (e) => {
            const sp = speedInfo();
            const v = Number(e.target.value);
            if (sp.key === 'wpm') setSetting('wpm', v);
            $('#sheet-speed-val').textContent = sp.key === 'wpm' ? `${v} ppm` : sp.fmt(v);
            if (isFav(sp.key, v) && !sameVal(v, lastSpeed)) haptic(22);
            lastSpeed = v;
            paintRange(e.target);
            syncFavUI('speed');
        });
        $('#sheet-speed').addEventListener('change', (e) => {
            if (speedInfo().key === 'voiceRate') setSetting('voiceRate', Number(e.target.value));
        });
        $('#sheet-chunk').addEventListener('input', (e) => {
            setSetting('chunkSize', Number(e.target.value));
            $('#sheet-chunk-val').textContent = settings.chunkSize;
            paintRange(e.target);
        });
        let lastSize = null;
        $('#sheet-size').addEventListener('input', (e) => {
            const info = sizeInfo();
            const v = Number(e.target.value);
            setSetting(info.key, v);
            $('#sheet-size-val').textContent = `${v} px`;
            if (isFav(info.key, v) && !sameVal(v, lastSize)) haptic(22);
            lastSize = v;
            paintRange(e.target);
            syncFavUI('size');
        });
        // Marcar / desmarcar favorito y aplicar un favorito con un toque
        $('#quick-sheet').addEventListener('click', (e) => {
            const t = e.target.closest('.fav-toggle');
            if (t) {
                e.preventDefault();
                const kind = t.dataset.fav;
                const info = kind === 'speed' ? speedInfo() : sizeInfo();
                toggleFav(info.key, Number($(kind === 'speed' ? '#sheet-speed' : '#sheet-size').value));
                syncSheet();
                return;
            }
            const c = e.target.closest('.fav-chip');
            if (c) {
                e.preventDefault();
                const info = c.dataset.kind === 'speed' ? speedInfo() : sizeInfo();
                setSetting(info.key, Number(c.dataset.v));
                haptic(15);
                syncSheet();
            }
        });
        $('#sheet-voice').addEventListener('click', () => { closeSheet(); togglePop('voice', true); });
        $('#sheet-original').addEventListener('click', () => { closeSheet(); openInPixpin(); });
        $('#sheet-text').addEventListener('click', () => { closeSheet(); togglePop('text', true); });
        $('#sheet-gestures').addEventListener('click', () => { closeSheet(); $('#gesture-coach').hidden = false; });
    }

    /* =====================================================
       Ventana flotante (mini reproductor)
       ===================================================== */
    const MINI_W = 480;
    const MINI_H = 190;

    const IS_MOBILE_APP = LV.platform.mobileApp;
    const TOUCH = IS_MOBILE_APP || (window.matchMedia && matchMedia('(pointer: coarse)').matches);

    function miniSupport() {
        if (IS_MOBILE_APP) return null; // en la app móvil no hay ventanas flotantes
        if (window.__TAURI__ && window.__TAURI__.core) return 'tauri';
        if ('documentPictureInPicture' in window) return 'docpip';
        if (document.pictureInPictureEnabled && HTMLCanvasElement.prototype.captureStream) return 'video';
        return null;
    }

    async function openMini() {
        if (state.mini) return closeMini();
        if (!state.tok) return;
        const kind = miniSupport();
        try {
            if (kind === 'tauri') {
                const ok = await window.__TAURI__.core.invoke('set_mini_mode', { enabled: true });
                if (!ok) throw new Error('La ventana flotante no está disponible en este dispositivo.');
                document.body.classList.add('mini-mode');
                el.mini.hidden = false;
                state.mini = { kind };
            } else if (kind === 'docpip') {
                const win = await window.documentPictureInPicture.requestWindow({ width: MINI_W, height: MINI_H });
                const doc = win.document;
                [...document.querySelectorAll('link[rel="stylesheet"], style')].forEach((n) => doc.head.appendChild(n.cloneNode(true)));
                doc.title = 'Lectura Veloz';
                const root = doc.documentElement;
                root.className = 'pip-doc';
                root.dataset.theme = document.documentElement.dataset.theme;
                root.dataset.font = document.documentElement.dataset.font;
                root.setAttribute('style', document.documentElement.getAttribute('style') || '');
                el.mini.hidden = false;
                doc.body.appendChild(el.mini);
                win.addEventListener('pagehide', () => closeMini(true), { once: true });
                state.mini = { kind, win };
                el.pipNote.hidden = false;
            } else if (kind === 'video') {
                await openVideoPip();
                el.pipNote.hidden = false;
            } else {
                toast('Tu navegador no admite ventanas flotantes. Usa Chrome, Edge o la app de escritorio.', { duration: 5000 });
                return;
            }
            $('#btn-pip').classList.add('is-on');
            renderMini();
            setTimeout(() => el.mini.focus({ preventScroll: true }), 50);
            miniOsd('Clic: pausa · Rueda: velocidad · H: ayuda', 3200);
        } catch (err) {
            state.mini = null;
            el.mini.hidden = true;
            toast((err && err.message) || 'No se pudo abrir la ventana flotante.', { error: true });
        }
    }

    async function closeMini(fromPip) {
        const m = state.mini;
        if (!m) return;
        state.mini = null;
        if (m.kind === 'tauri') {
            document.body.classList.remove('mini-mode');
            try { await window.__TAURI__.core.invoke('set_mini_mode', { enabled: false }); } catch (e) { /* ventana cerrada */ }
        } else if (m.kind === 'docpip') {
            document.body.appendChild(el.mini);
            if (!fromPip) m.win.close();
        } else if (m.kind === 'video') {
            if (document.pictureInPictureElement && !fromPip) await document.exitPictureInPicture().catch(() => {});
            m.video.remove();
        }
        el.mini.hidden = true;
        el.pipNote.hidden = true;
        $('#btn-pip').classList.remove('is-on');
        render({ jump: true });
    }

    /** Vista del mini lector: palabra (con ORP) o frase (fragmento con la palabra actual resaltada) */
    function miniViewMode() {
        if (settings.miniView === 'word' || settings.miniView === 'phrase') return settings.miniView;
        return voiceActive() || unitEnd(state.pos) - state.pos > 1 ? 'phrase' : 'word';
    }

    /** Solo el texto pertinente: la palabra, el bloque o la frase que se está leyendo */
    function miniContent() {
        const { words } = state.tok;
        const pos = state.pos;
        const end = unitEnd(pos);
        if (miniViewMode() === 'phrase') {
            if (end - pos > 1 && !voiceActive()) return { text: true, html: esc(words.slice(pos, end).join(' ')) };
            const s0 = Math.max(pos - 4, T.sentenceStart(state.tok, pos + 1));
            const s1 = Math.min(n(), Math.max(pos + 6, s0 + 9));
            return { text: true, html: words.slice(s0, s1).map((w, k) => (s0 + k === pos ? `<span class="hl">${esc(w)}</span>` : s0 + k < pos ? `<span class="dim">${esc(w)}</span>` : esc(w))).join(' ') };
        }
        const word = words[pos] || '';
        const chars = [...word];
        const o = Math.min(T.orpIndex(word), chars.length - 1);
        const parts = [chars.slice(0, o).join(''), chars[o] || '', chars.slice(o + 1).join('')];
        return { text: false, parts, html: `<span class="l">${esc(parts[0])}</span><span class="p">${esc(parts[1])}</span><span class="r">${esc(parts[2])}</span>` };
    }

    function renderMini() {
        if (!state.mini || !state.tok) return;
        const c = miniContent();
        const total = n();
        const frac = total > 1 ? state.pos / (total - 1) : 0;
        if (state.mini.kind === 'video') return drawVideoPip(c, frac);
        el.mini.classList.toggle('is-text', c.text);
        el.mini.classList.toggle('is-playing', state.playing);
        el.miniWord.innerHTML = c.html;
        el.miniFill.style.width = frac * 100 + '%';
        el.mini.style.setProperty('--mini-scale', settings.miniScale);
    }

    let osdTimer = 0;
    function miniOsd(text, ms = 1000) {
        const o = $('#mini-osd', el.mini);
        o.textContent = text;
        o.classList.add('is-on');
        clearTimeout(osdTimer);
        osdTimer = setTimeout(() => o.classList.remove('is-on'), ms);
    }

    function speedText() {
        return voiceActive() ? `Voz ${Number(settings.voiceRate).toFixed(1)}×` : `${settings.wpm} ppm`;
    }

    function miniSpeed(dir) {
        changeWpm(dir * 25);
        miniOsd(speedText());
    }

    function miniTextSize(dir) {
        setSetting('miniScale', clamp(Math.round((settings.miniScale + dir * 0.1) * 10) / 10, 0.5, 2.5));
        renderMini();
        miniOsd(`Texto ${Math.round(settings.miniScale * 100)}%`);
    }

    function miniToggleView() {
        const next = miniViewMode() === 'word' ? 'phrase' : 'word';
        setSetting('miniView', next);
        renderMini();
        miniOsd(next === 'word' ? 'Vista: palabra' : 'Vista: frase');
    }

    async function miniWindowSize(dir) {
        if (state.mini && state.mini.kind === 'tauri') {
            try { await window.__TAURI__.core.invoke('mini_resize', { delta: dir > 0 ? 1.1 : 1 / 1.1 }); } catch (e) { /* sin soporte */ }
        } else if (state.mini && state.mini.kind === 'docpip') {
            try { state.mini.win.resizeBy(dir * 40, dir * 14); } catch (e) { /* no permitido */ }
        }
    }

    /** Teclas propias de la ventana flotante; devuelve true si la tecla se ha gestionado */
    function miniKey(e) {
        const k = e.key;
        if (k === 'Escape' || k === 'Enter') { closeMini(); return true; }
        if (k === ' ' || k === 'k') { toggle(); return true; }
        if (k === 'ArrowUp') { miniSpeed(1); return true; }
        if (k === 'ArrowDown') { miniSpeed(-1); return true; }
        if (k === 'ArrowRight') { stepSentence(1); return true; }
        if (k === 'ArrowLeft') { stepSentence(-1); return true; }
        if (k === '+' || k === '=') { miniTextSize(1); return true; }
        if (k === '-') { miniTextSize(-1); return true; }
        if (k === 'm' || k === 'M') { miniToggleView(); return true; }
        if (k === 'v' || k === 'V') { toggleVoice(); miniOsd(voiceActive() ? 'Voz activada' : 'Voz desactivada'); return true; }
        if (k === 'h' || k === 'H' || k === '?') { $('#mini-help', el.mini).hidden = !$('#mini-help', el.mini).hidden; return true; }
        return false;
    }

    /* Respaldo para Safari y otros: Picture-in-Picture de vídeo dibujado en un canvas */
    async function openVideoPip() {
        const canvas = document.createElement('canvas');
        canvas.width = MINI_W * 2;
        canvas.height = MINI_H * 2;
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none';
        document.body.appendChild(video);
        state.mini = { kind: 'video', canvas, ctx: canvas.getContext('2d'), video };
        renderMini();
        video.srcObject = canvas.captureStream(30);
        await video.play();
        await video.requestPictureInPicture();
        video.addEventListener('leavepictureinpicture', () => closeMini(true), { once: true });
        if ('mediaSession' in navigator) {
            const ms = navigator.mediaSession;
            const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch (e) { /* no soportado */ } };
            set('play', () => play());
            set('pause', () => pause());
            set('previoustrack', () => stepSentence(-1));
            set('nexttrack', () => stepSentence(1));
        }
    }

    function drawVideoPip(c, frac) {
        const { ctx, canvas } = state.mini;
        const css = getComputedStyle(document.documentElement);
        const v = (k) => css.getPropertyValue(k).trim();
        const W = canvas.width, H = canvas.height;
        ctx.fillStyle = v('--bg');
        ctx.fillRect(0, 0, W, H);
        const font = v('--font-read') || 'sans-serif';
        ctx.textBaseline = 'middle';
        if (!c.text) {
            const size = 86;
            ctx.font = `500 ${size}px ${font}`;
            const x = W * 0.38;
            const [l, p, r] = c.parts;
            ctx.fillStyle = v('--text');
            ctx.textAlign = 'right';
            ctx.fillText(l, x, H / 2);
            ctx.textAlign = 'left';
            ctx.font = `700 ${size}px ${font}`;
            ctx.fillStyle = v('--focus-letter');
            ctx.fillText(p, x, H / 2);
            const pw = ctx.measureText(p).width;
            ctx.font = `500 ${size}px ${font}`;
            ctx.fillStyle = v('--text');
            ctx.fillText(r, x + pw, H / 2);
            ctx.fillStyle = v('--focus-letter');
            ctx.fillRect(x + pw / 2 - 2, 24, 4, 26);
            ctx.fillRect(x + pw / 2 - 2, H - 50, 4, 26);
        } else {
            const tmp = document.createElement('div');
            tmp.innerHTML = c.html;
            ctx.font = `500 48px ${font}`;
            ctx.fillStyle = v('--text');
            ctx.textAlign = 'center';
            ctx.fillText(tmp.textContent, W / 2, H / 2, W - 60);
        }
        ctx.fillStyle = v('--surface-2');
        ctx.fillRect(0, H - 8, W, 8);
        ctx.fillStyle = v('--accent');
        ctx.fillRect(0, H - 8, W * frac, 8);
    }

    function bindMini() {
        const mini = el.mini;
        const tauriWin = () => window.__TAURI__ && window.__TAURI__.window && window.__TAURI__.window.getCurrentWindow();
        let down = null;
        let dragged = false;
        let clickTimer = 0;

        mini.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            down = { x: e.screenX, y: e.screenY };
            dragged = false;
        });
        mini.addEventListener('pointermove', (e) => {
            if (!down || dragged) return;
            if (Math.abs(e.screenX - down.x) + Math.abs(e.screenY - down.y) > 5) {
                dragged = true;
                const w = state.mini && state.mini.kind === 'tauri' && tauriWin();
                if (w) w.startDragging().catch(() => {});
            }
        });
        mini.addEventListener('pointerup', () => { down = null; });

        // Clic: pausa/reanuda · doble clic: volver a la ventana completa
        mini.addEventListener('click', (e) => {
            if (dragged || e.detail > 1) return;
            clearTimeout(clickTimer);
            clickTimer = setTimeout(() => {
                toggle();
                miniOsd(state.playing ? '▶\uFE0E ' + speedText() : '❚❚ Pausa', 700);
            }, 220);
        });
        mini.addEventListener('dblclick', () => {
            clearTimeout(clickTimer);
            closeMini();
        });

        // Rueda: velocidad · Shift: tamaño del texto · Ctrl: tamaño de la ventana
        let wheelAcc = 0;
        mini.addEventListener('wheel', (e) => {
            e.preventDefault();
            wheelAcc += e.deltaY || e.deltaX;
            if (Math.abs(wheelAcc) < 40) return;
            const dir = wheelAcc < 0 ? 1 : -1;
            wheelAcc = 0;
            if (e.ctrlKey || e.metaKey) miniWindowSize(dir);
            else if (e.shiftKey) miniTextSize(dir);
            else miniSpeed(dir);
        }, { passive: false });

        // Clic derecho: alternar palabra / frase
        mini.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            miniToggleView();
        });

        mini.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (miniKey(e)) { e.preventDefault(); e.stopPropagation(); }
        });

        $('#btn-pip').addEventListener('click', openMini);
        $('#pip-return').addEventListener('click', () => closeMini());
    }

    function bindControls() {
        el.play.addEventListener('click', toggle);
        $('#btn-prev').addEventListener('click', () => step(-1));
        $('#btn-next').addEventListener('click', () => step(1));
        $('#btn-back-sentence').addEventListener('click', () => stepSentence(-1));
        $('#btn-fwd-sentence').addEventListener('click', () => stepSentence(1));
        $('#wpm-down').addEventListener('click', () => changeWpm(-25));
        $('#wpm-up').addEventListener('click', () => changeWpm(25));
        $('#chunk-down').addEventListener('click', () => setSetting('chunkSize', clamp(settings.chunkSize - 1, 1, 8)));
        $('#chunk-up').addEventListener('click', () => setSetting('chunkSize', clamp(settings.chunkSize + 1, 1, 8)));
        $('#btn-fullscreen').addEventListener('click', toggleFullscreen);
        $('#go-home').addEventListener('click', showHome);
        $('#reader-back').addEventListener('click', showHome);
        $('#btn-original').addEventListener('click', openInPixpin);
        $('#original-read').addEventListener('click', readFromOriginalPage);
        el.voiceBtn.addEventListener('click', () => togglePop('voice'));
        $('#btn-text').addEventListener('click', () => togglePop('text'));
        bindPops();

        // Los controles aparecen al mover el ratón o tocar la pantalla
        ['pointermove', 'pointerdown', 'wheel'].forEach((ev) => el.reader.addEventListener(ev, () => hud.poke(), { passive: true }));

        // Clic en el escenario
        // En pantallas táctiles los toques los gestiona el controlador de gestos
        // (salvo que el clic sea de ratón o trackpad, como en un iPad con teclado: los gestos no lo atienden)
        let byMouse = false;
        el.reader.addEventListener('pointerdown', (e) => { byMouse = e.pointerType === 'mouse'; }, { capture: true, passive: true });
        el.rsvp.addEventListener('click', () => { if (!TOUCH || byMouse) toggle(); });
        el.peri.addEventListener('click', () => { if (!TOUCH || byMouse) toggle(); });
        [el.page, el.scrollPage].forEach((p) => p.addEventListener('click', (e) => {
            const fig = e.target.closest('.fig');
            if (fig) { openLightbox(Number(fig.dataset.img)); return; }
            const w = e.target.closest('.w');
            if (w && (!TOUCH || byMouse)) seek(Number(w.dataset.i)); // en el móvil un toque es pausa/play (gestos)
        }));

        // Barra de progreso
        const scrub = el.scrubber;
        const fracAt = (x) => {
            const r = scrub.getBoundingClientRect();
            return clamp((x - r.left) / r.width, 0, 1);
        };
        let dragging = false;
        scrub.addEventListener('pointerdown', (e) => {
            if (!state.tok) return;
            dragging = true;
            scrub.setPointerCapture(e.pointerId);
            scrub.classList.add('is-drag');
            seek(Math.round(fracAt(e.clientX) * (n() - 1)));
        });
        scrub.addEventListener('pointermove', (e) => {
            if (!state.tok) return;
            const f = fracAt(e.clientX);
            const i = Math.round(f * (n() - 1));
            el.scrubTip.hidden = false;
            el.scrubTip.style.left = f * 100 + '%';
            el.scrubTip.textContent = `${Math.round(f * 100)}% · ${state.tok.words.slice(i, i + 6).join(' ')}…`;
            if (dragging) seek(i);
        });
        const end = () => { dragging = false; scrub.classList.remove('is-drag'); };
        scrub.addEventListener('pointerup', end);
        scrub.addEventListener('pointercancel', end);
        scrub.addEventListener('pointerleave', () => { el.scrubTip.hidden = true; });

        window.addEventListener('resize', debounce(() => {
            if (state.win.el) {
                state.win.lines = null;
                if (settings.mode === 'gradient') paintGradient();
                if (!el.reader.hidden) render({ jump: true });
            }
        }, 150));

        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                if (state.playing) pause(true);
                flushSession();
                saveProgress(true);
            } else if (LV.speech && LV.speech.nativeTts) {
                // Al volver de los ajustes del sistema puede haber voces nuevas
                LV.speech.refreshVoices();
                voiceRetries = 0;
                populateVoices();
            }
        });
        window.addEventListener('pagehide', () => { flushSession(); saveProgress(true); });
    }

    function debounce(fn, ms) {
        let t = 0;
        return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
    }

    function changeWpm(delta) {
        if (voiceActive()) {
            setSetting('voiceRate', clamp(Math.round((Number(settings.voiceRate) + Math.sign(delta) * 0.1) * 10) / 10, 0.5, 3));
            return;
        }
        setSetting('wpm', clamp(Math.round((settings.wpm + delta) / 5) * 5, 60, 1500));
    }

    function toggleVoice() {
        if (!LV.speech || LV.speech.supported === false) {
            toast('Este navegador no tiene síntesis de voz.', { error: true });
            return;
        }
        if (mode().voice) { setMode('focus'); return; }
        setSetting('voice', !settings.voice);
        toast(settings.voice ? 'Lectura en voz alta activada' : 'Lectura en voz alta desactivada', { duration: 1500 });
    }

    function toggleFullscreen() {
        if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
        else document.exitFullscreen?.();
    }

    function cycleTheme() {
        const ids = THEMES.map((t) => t.id);
        const next = ids[(ids.indexOf(settings.theme) + 1) % ids.length];
        setSetting('theme', next);
        toast('Tema: ' + THEMES.find((t) => t.id === next).name, { duration: 1400 });
    }

    function handleKey(e) {
        const t = e.target || {};
        const tag = (t.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (document.querySelector('dialog[open]')) return; // el diálogo gestiona sus teclas (Esc lo cierra)
        if (state.mini && state.mini.kind === 'tauri' && miniKey(e)) { e.preventDefault(); return; }
        const inReader = !el.reader.hidden && state.tok;
        const k = e.key;
        if (inReader) hud.poke();
        if (k === 'Escape') {
            if (!$('#quick-sheet').hidden) closeSheet();
            else if (openPop) togglePop(openPop, false);
            else if (!el.modeMenu.hidden) toggleModeMenu(false);
            else if (state.pdfView) closeOriginal();
            else if (!el.scrim.hidden) closePanels();
            else if (state.mini) closeMini();
            else if (inReader && !document.fullscreenElement) showHome();
            return;
        }
        if (k === '?') { openPanel('shortcuts'); return; }
        if (k === 't' || k === 'T') { cycleTheme(); return; }
        if (k === 's' || k === 'S') { openPanel('settings'); return; }
        if (k === 'b' || k === 'B') { openPanel('library'); return; }
        if (!inReader) return;
        if (k === ' ' || k === 'k') { e.preventDefault(); toggle(); }
        else if (k === 'ArrowRight') { e.preventDefault(); e.shiftKey ? stepSentence(1) : step(1); }
        else if (k === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? stepSentence(-1) : step(-1); }
        else if (k === 'ArrowUp') { e.preventDefault(); changeWpm(25); }
        else if (k === 'ArrowDown') { e.preventDefault(); changeWpm(-25); }
        else if (k === '[') setSetting('chunkSize', clamp(settings.chunkSize - 1, 1, 8));
        else if (k === ']') setSetting('chunkSize', clamp(settings.chunkSize + 1, 1, 8));
        else if (k === 'f' || k === 'F') toggleFullscreen();
        else if (k === 'm' || k === 'M') toggleModeMenu();
        else if (k === 'a' || k === 'A') togglePop('text');
        else if (k === 'v' || k === 'V') toggleVoice();
        else if (k === 'p' || k === 'P') openMini();
        else if ((k === 'o' || k === 'O') && state.book) openInPixpin();
        else if (k === 'Home') { e.preventDefault(); seek(0); }
        else if (k === 'End') { e.preventDefault(); seek(n() - 1); }
        else if (k === '+' || k === '=') setSetting(mode().kind === 'rsvp' ? 'rsvpSize' : 'pageSize', mode().kind === 'rsvp' ? clamp(settings.rsvpSize + 4, 28, 120) : clamp(settings.pageSize + 1, 14, 32));
        else if (k === '-') setSetting(mode().kind === 'rsvp' ? 'rsvpSize' : 'pageSize', mode().kind === 'rsvp' ? clamp(settings.rsvpSize - 4, 28, 120) : clamp(settings.pageSize - 1, 14, 32));
        else if (MODE_KEYS.includes(k) && MODES[MODE_KEYS.indexOf(k)]) setMode(MODES[MODE_KEYS.indexOf(k)].id);
    }

    function bindKeyboard() {
        document.addEventListener('keydown', handleKey);
    }

    /* =====================================================
       Paneles
       ===================================================== */
    const PANELS = { library: '#panel-library', settings: '#panel-settings', stats: '#panel-stats' };
    const DIALOGS = { paste: '#modal-paste', shortcuts: '#modal-shortcuts' };

    function openPanel(name) {
        if (DIALOGS[name]) {
            const d = $(DIALOGS[name]);
            if (!d.open) d.showModal();
            if (name === 'paste') setTimeout(() => $('#paste-text').focus(), 30);
            return;
        }
        closePanels();
        const p = $(PANELS[name]);
        if (!p) return;
        if (name === 'library') renderLibrary();
        if (name === 'stats') renderStats();
        if (name === 'settings') {
            if (openPop) togglePop(openPop, false);
            placeBlock('voice-block', 'voice-settings');
            placeBlock('look-block', 'look-settings');
            populateVoices();
            syncSettingsUI();
        }
        p.hidden = false;
        el.scrim.hidden = false;
        const focusable = p.querySelector('input, button');
        if (focusable) focusable.focus({ preventScroll: true });
    }

    function closePanels() {
        Object.values(PANELS).forEach((s) => { $(s).hidden = true; });
        el.scrim.hidden = true;
    }

    function bindPanels() {
        document.addEventListener('click', (e) => {
            const open = e.target.closest('[data-open]');
            if (open) { openPanel(open.dataset.open); return; }
            if (e.target.closest('[data-close]')) closePanels();
        });
        el.scrim.addEventListener('click', closePanels);
        $('#library-search').addEventListener('input', debounce(renderLibrary, 120));

        const pasteText = $('#paste-text');
        pasteText.addEventListener('input', () => {
            $('#paste-count').textContent = `${fmtNum(T.countWords(pasteText.value))} palabras`;
        });
        $('#modal-paste').addEventListener('close', async () => {
            const d = $('#modal-paste');
            if (d.returnValue !== 'ok') return;
            const text = pasteText.value.trim();
            if (!text) return;
            const title = $('#paste-title').value.trim() || titleFrom(text);
            pasteText.value = '';
            $('#paste-title').value = '';
            $('#paste-count').textContent = '0 palabras';
            await addAndOpen({ title, text, source: 'texto pegado' });
        });
    }

    /* =====================================================
       Biblioteca
       ===================================================== */
    function bookCard(b, opts = {}) {
        const pct = b.wordCount > 1 ? Math.round((b.index / (b.wordCount - 1)) * 100) : 0;
        const hue = hashHue(b.title);
        const left = Math.max(0, b.wordCount - b.index) / settings.wpm * 60000;
        const initial = esc((b.title.trim()[0] || '?').toUpperCase());
        const active = state.book && state.book.id === b.id ? ' is-active' : '';
        return `
            <div class="book-card${active}" data-book="${b.id}" role="button" tabindex="0">
                <div class="book-row">
                    ${b.cover
                        ? `<span class="book-cover has-img" style="background-image:url('${b.cover}')">${initial}</span>`
                        : `<span class="book-cover" style="background:hsl(${hue} 50% 42%)">${initial}</span>`}
                    <div class="book-text">
                        <div class="book-title" title="${esc(b.title)}">${esc(b.title)}</div>
                        <div class="book-meta">${fmtNum(b.wordCount)} palabras · ${b.finished && pct >= 99 ? 'Terminado' : 'quedan ' + fmtDuration(left)}</div>
                    </div>
                </div>
                <div class="bar"><i style="width:${pct}%"></i></div>
                <div class="book-meta">${pct}% leído${b.pixpin || (b.tags || []).includes('PixPin') ? ' <span class="tag-chip">PixPin 🟢</span>' : b.source ? ' · ' + esc(b.source) : ''}</div>
                <div class="book-actions">
                    <button class="book-act" data-float="${b.id}" title="Leer en ventana flotante"><svg><use href="#i-pip"/></svg></button>
                    ${opts.noDelete ? '' : `<button class="book-act book-act-del" data-delete="${b.id}" title="Eliminar"><svg><use href="#i-trash"/></svg></button>`}
                </div>
            </div>`;
    }

    async function renderLibrary() {
        const q = $('#library-search').value.trim().toLowerCase();
        const list = (await S.books.all()).filter((b) => !q || b.title.toLowerCase().includes(q));
        const host = $('#library-list');
        host.innerHTML = list.length
            ? list.map((b) => bookCard(b)).join('')
            : `<div class="empty">${q ? 'Sin resultados.' : 'Tu biblioteca está vacía.<br>Añade un archivo o pega un texto para empezar.'}</div>`;
    }

    async function renderRecent() {
        const list = (await S.books.all()).slice(0, 4);
        $('#continue-section').hidden = list.length === 0;
        $('#recent-books').innerHTML = list.map((b) => bookCard(b)).join('');
    }

    function bindLibrary() {
        const handler = async (e) => {
            const del = e.target.closest('[data-delete]');
            if (del) {
                e.stopPropagation();
                const book = await S.books.get(del.dataset.delete);
                if (!book || !(await askConfirm(`¿Eliminar «${book.title}» de la biblioteca?`, 'Eliminar'))) return;
                await S.books.remove(book.id);
                if (state.book && state.book.id === book.id) { pause(false); state.book = null; state.tok = null; showHome(); }
                renderLibrary();
                renderRecent();
                toast('Libro eliminado');
                return;
            }
            const fl = e.target.closest('[data-float]');
            if (fl) {
                e.stopPropagation();
                const book = await S.books.get(fl.dataset.float);
                if (!book) return;
                closePanels();
                openBook(book);
                openMini();
                return;
            }
            const card = e.target.closest('[data-book]');
            if (!card) return;
            if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            const book = await S.books.get(card.dataset.book);
            if (book) { closePanels(); openBook(book); }
        };
        ['#library-list', '#recent-books'].forEach((s) => {
            $(s).addEventListener('click', handler);
            $(s).addEventListener('keydown', handler);
        });
    }

    /* =====================================================
       Abrir textos
       ===================================================== */
    function titleFrom(text) {
        const first = text.trim().split(/\s+/).slice(0, 7).join(' ');
        return first.length > 60 ? first.slice(0, 57) + '…' : first + (T.countWords(text) > 7 ? '…' : '');
    }

    async function addAndOpen({ title, text, source }, autoplay) {
        if (!text || !text.trim()) {
            toast('No se encontró texto para leer.', { error: true });
            return;
        }
        const book = await S.books.create({ title, text, source });
        openBook(book);
        if (autoplay) setTimeout(play, 250);
    }

    /** Miniatura pequeña (data URL) para la portada en la biblioteca */
    async function makeThumb(blob) {
        try {
            const bmp = await createImageBitmap(blob);
            const w = 96;
            const h = Math.round(w * Math.min(1.6, bmp.height / bmp.width));
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const sc = Math.max(w / bmp.width, h / bmp.height);
            c.getContext('2d').drawImage(bmp, (w - bmp.width * sc) / 2, (h - bmp.height * sc) / 2, bmp.width * sc, bmp.height * sc);
            bmp.close && bmp.close();
            return c.toDataURL('image/jpeg', 0.7);
        } catch (e) {
            return null;
        }
    }

    function releaseAssets() {
        (state.images || []).forEach((x) => x.url && URL.revokeObjectURL(x.url));
        state.images = [];
        state.imgAt = new Map();
        state.original = null;
    }

    /** Carga imágenes y archivo original del libro (en segundo plano) */
    async function loadAssets(book) {
        releaseAssets();
        state.imgAt = new Map();
        for (const im of state.tok.images) {
            if (!state.imgAt.has(im.at)) state.imgAt.set(im.at, []);
            state.imgAt.get(im.at).push(im.k);
        }
        el.reader.classList.toggle('has-original', canViewOriginal(book));
        if (!book.imageCount && !book.hasOriginal) return;
        let assets = null;
        try { assets = await S.books.getAssets(book.id); } catch (e) { assets = null; }
        if (!assets || state.book !== book) return;
        state.images = (assets.images || []).map((x) => ({ url: URL.createObjectURL(x.blob), alt: x.alt || '' }));
        state.original = assets.original || null;
        invalidateWindow();
        if (!el.reader.hidden) render({ jump: true });
    }

    /** La copia de saveProgress, si es más nueva que lo guardado en IndexedDB. */
    function lastPos(book) {
        try {
            const v = JSON.parse(localStorage.getItem('lv.pos.' + book.id) || 'null');
            if (v && Number.isFinite(v.i) && v.t > (book.lastOpened || 0) && v.i !== book.index) return v;
        } catch (e) { /* sin acceso */ }
        return null;
    }

    function openBook(book) {
        if (state.playing) pause(false);
        if (state.original && state.pdfView) closeOriginal();
        flushSession();
        hideFinish();
        state.book = book;
        state.tok = T.tokenize(book.text);
        state.assetsReady = loadAssets(book);
        state.chunkCache.clear();
        buildPrefix();
        const saved = lastPos(book);
        if (saved) { book.index = saved.i; book.progressAt = Math.max(book.progressAt || 0, saved.p || 0); }
        state.pos = clamp(book.index || 0, 0, Math.max(0, n() - 1));
        state.pausedByUser = false;
        invalidateWindow();
        if (state.win.el) state.win.el.innerHTML = '';
        state.win.el = null;
        book.lastOpened = Date.now();
        S.books.patch(book.id, { lastOpened: book.lastOpened }).catch(() => {});
        showReader();
        state.pos = unitStart(state.pos);
        render({ jump: true });
        if (book.wordCount !== n()) S.books.patch(book.id, { wordCount: n() }).catch(() => {});
    }

    function openSample() {
        addAndOpen({ title: T.SAMPLE.title, text: T.SAMPLE.text, source: 'ejemplo' });
    }

    function showReader() {
        el.home.hidden = true;
        el.reader.hidden = false;
        el.title.textContent = state.book ? state.book.title : '';
        el.readerTitle.textContent = state.book ? state.book.title : '';
        document.body.classList.add('in-reader');
        syncModeUI();
        maybeShowCoach();
        hud.show();
        updateSessionClock();
    }

    function showHome() {
        if (state.playing) pause(false);
        flushSession();
        saveProgress(true);
        if (state.mini) closeMini();
        if (state.pdfView) closeOriginal();
        toggleModeMenu(false);
        el.reader.hidden = true;
        el.home.hidden = false;
        document.body.classList.remove('in-reader');
        el.title.textContent = '';
        renderRecent();
        renderHomeStats();
    }

    /* --- Abrir en PixPin --- */
    // «Original» abre el documento en PixPin (su visor de PDF, Word, EPUB, Markdown…), que es
    // la app de previsualizar; Lectura Veloz se queda con la lectura veloz. El archivo se
    // guarda tal cual al importarlo (originalOf) para poder mandarlo después.
    const NATIVE_APP = !!(window.__TAURI__ && window.__TAURI__.core);
    const IS_ANDROID_APP = NATIVE_APP && LV.platform.android;
    if (NATIVE_APP) document.body.classList.add('app-native');
    const MAX_ORIGINAL = 200 * 1024 * 1024;
    const MIME_BY_EXT = {
        pdf: 'application/pdf', epub: 'application/epub+zip', md: 'text/markdown', markdown: 'text/markdown',
        txt: 'text/plain', html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml', csv: 'text/csv',
        srt: 'application/x-subrip', vtt: 'text/vtt', json: 'application/json', rtf: 'application/rtf',
        docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
        fb2: 'application/x-fictionbook+xml', mobi: 'application/x-mobipocket-ebook', azw3: 'application/vnd.amazon.ebook',
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp',
        heic: 'image/heic', heif: 'image/heif', avif: 'image/avif', tif: 'image/tiff', tiff: 'image/tiff',
    };
    const extOf = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name || '') || [])[1]?.toLowerCase() || '';

    function originalOf(file, res) {
        if (res && res.original) return Object.assign({ name: file && file.name }, res.original);
        if (!file || !file.size || file.size > MAX_ORIGINAL) return null;
        return { blob: file, type: extOf(file.name) || 'archivo', name: file.name };
    }

    function fileTitle(b) {
        return (String(b.title || 'Documento').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Documento').slice(0, 100);
    }

    async function openInPixpin() {
        const b = state.book;
        if (!b) return;
        const core = NATIVE_APP && window.__TAURI__.core;
        if (!core) {
            // En el navegador no hay PixPin: el PDF se sigue viendo aquí.
            if (canViewOriginal(b)) return openOriginal();
            if (IOS) { toast('Este documento no tiene vista original.', { duration: 1800 }); return; }
            toast('«Abrir en PixPin» funciona en la app de Lectura Veloz (Android y Windows).', { duration: 3500 });
            return;
        }
        // iOS: los PDF, en el visor de la app (sigue la página que se lee); lo demás, en el del sistema
        if (IOS_APP && canViewOriginal(b)) return openOriginal();
        if (state.playing) pause();
        saveProgress(true);
        const pdf = (b.originalType || (b.pixpin && b.pixpin.tipo)) === 'pdf';
        const pagina = pdf ? pageOfPos(state.pos) : 0;
        const t = toast(IOS_APP ? 'Abriendo el documento…' : 'Abriendo en PixPin…', { duration: 2500 });
        try {
            // PixPin de escritorio mandó la ruta de su archivo: se abre ese mismo, con sus marcas.
            if (!IS_ANDROID_APP && !IOS_APP && b.pixpin && b.pixpin.ruta) {
                await core.invoke('pixpin_open', { ruta: b.pixpin.ruta, pagina: pagina || null });
                return;
            }
            if (!state.original && b.hasOriginal && state.assetsReady) await state.assetsReady;
            const orig = state.original && state.original.blob ? state.original : null;
            const ext = orig ? (extOf(orig.name || b.originalName) || orig.type || 'pdf') : IOS_APP ? 'txt' : 'md';
            const name = orig && (orig.name || b.originalName) ? (orig.name || b.originalName)
                : fileTitle(b) + '.' + (ext === 'archivo' ? 'bin' : ext);
            // Sin el archivo (texto pegado, libros de antes): el texto, como Markdown.
            const blob = orig ? orig.blob : new Blob([b.text.replace(/\uFFFC/g, '')], { type: 'text/markdown' });
            const bytes = new Uint8Array(await blob.arrayBuffer());
            const path = await core.invoke('pixpin_stage_file', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
            if (IOS_APP) {
                await core.invoke('plugin:lv-tts|open_document', { path });
            } else if (IS_ANDROID_APP) {
                await core.invoke('plugin:lv-tts|open_in_pixpin', {
                    path, mime: MIME_BY_EXT[extOf(name)] || blob.type || 'application/octet-stream',
                    doc: (b.pixpin && b.pixpin.doc) || null, pagina,
                });
            } else {
                await core.invoke('pixpin_open', { ruta: path, pagina: pagina || null });
            }
        } catch (err) {
            if (t && t.close) t.close();
            const why = errText(err);
            console.error('Abrir el original:', why, err);
            toast(why || (IOS_APP ? 'No se pudo abrir el documento.' : 'No se pudo abrir en PixPin.'), { error: true, duration: 6000 });
        }
    }

    /* --- Importación de archivos --- */
    async function importFiles(files) {
        const list = [...files];
        if (!list.length) return;
        const imp = LV.importers;
        let opened = null;
        for (const file of list) {
            // Sin tipo (algunas apps no lo dan, p. ej. con .heic), por la extensión
            const isImg = /^image\//.test(file.type || MIME_BY_EXT[extOf(file.name)] || '');
            const t = toast(isImg ? 'Reconociendo texto de la imagen…' : `Importando «${file.name}»…`, { progress: true });
            try {
                const res = isImg
                    ? await imp.importImage(file, (pct, msg) => t.update(pct, msg))
                    : await imp.importFile(file, (pct, msg) => t.update(pct, msg));
                t.close();
                if (!res.text || !res.text.replace(/\uFFFC/g, '').trim()) throw new Error('No se encontró texto en el archivo.');
                const images = Array.isArray(res.images) ? res.images.filter((x) => x && x.blob) : [];
                opened = await S.books.create({
                    title: res.title || file.name,
                    text: res.text,
                    source: isImg ? 'OCR' : (file.name.split('.').pop() || '').toUpperCase(),
                    images: images.map((x) => ({ blob: x.blob, alt: x.alt || '' })),
                    original: originalOf(file, res),
                    pageOffsets: res.pageOffsets || null,
                    cover: images.length ? await makeThumb(images[0].blob) : null,
                });
            } catch (err) {
                t.close();
                toast(err && err.message ? err.message : 'No se pudo importar el archivo.', { error: true, duration: 5000 });
            }
        }
        if (opened) {
            if (list.length > 1) toast(`${list.length} archivos añadidos a la biblioteca`);
            openBook(opened);
        }
        renderLibrary();
    }

    async function importImageBlob(blob, autoplay) {
        if (!LV.importers) return;
        const t = toast('Reconociendo texto de la imagen…', { progress: true });
        try {
            const res = await LV.importers.importImage(blob, (pct, msg) => t.update(pct, msg));
            t.close();
            await addAndOpen({ title: res.title, text: res.text, source: 'OCR' }, autoplay);
        } catch (err) {
            t.close();
            toast(err.message || 'No se pudo leer la imagen.', { error: true });
        }
    }

    function bindImport() {
        el.fileInput.addEventListener('change', () => {
            importFiles(el.fileInput.files);
            el.fileInput.value = '';
        });

        const dz = $('#dropzone');
        let depth = 0;
        window.addEventListener('dragenter', (e) => {
            if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
            depth++;
            document.body.classList.add('is-dragging');
        });
        window.addEventListener('dragleave', () => {
            depth = Math.max(0, depth - 1);
            if (!depth) document.body.classList.remove('is-dragging');
        });
        window.addEventListener('dragover', (e) => { e.preventDefault(); });
        window.addEventListener('drop', (e) => {
            e.preventDefault();
            depth = 0;
            document.body.classList.remove('is-dragging');
            dz.classList.remove('is-over');
            if (e.dataTransfer && e.dataTransfer.files.length) importFiles(e.dataTransfer.files);
        });
        dz.addEventListener('dragover', () => dz.classList.add('is-over'));
        dz.addEventListener('dragleave', () => dz.classList.remove('is-over'));

        // Pegar texto o capturas (p. ej. desde PixPin) en cualquier parte
        document.addEventListener('paste', (e) => {
            const tag = (e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea') return;
            const items = e.clipboardData ? [...e.clipboardData.items] : [];
            const img = items.find((it) => it.type.startsWith('image/'));
            if (img) {
                e.preventDefault();
                importImageBlob(img.getAsFile(), false);
                return;
            }
            const text = e.clipboardData && e.clipboardData.getData('text/plain');
            if (text && T.countWords(text) >= 3) {
                e.preventDefault();
                addAndOpen({ title: titleFrom(text), text, source: 'portapapeles' });
            }
        });

        $('#load-sample').addEventListener('click', openSample);
        $('#read-clipboard').addEventListener('click', readClipboard);
    }

    async function readClipboard() {
        try {
            const tauri = window.__TAURI__;
            if (tauri && tauri.core) {
                const text = await tauri.core.invoke('read_clipboard');
                if (text) return addAndOpen({ title: titleFrom(text), text, source: 'portapapeles' });
            }
            if (navigator.clipboard && navigator.clipboard.read) {
                try {
                    const items = await navigator.clipboard.read();
                    for (const it of items) {
                        const type = it.types.find((t) => t.startsWith('image/'));
                        if (type) return importImageBlob(await it.getType(type), false);
                    }
                } catch (e) { /* sin permiso para imágenes: probar texto */ }
            }
            const text = navigator.clipboard ? await navigator.clipboard.readText() : '';
            if (text && text.trim()) return addAndOpen({ title: titleFrom(text), text, source: 'portapapeles' });
            toast('El portapapeles está vacío. Copia un texto o una captura y vuelve a intentarlo.');
        } catch (err) {
            toast('No se pudo acceder al portapapeles. ' + (IS_MOBILE_APP || IOS ? 'Usa «Pegar texto».' : 'Pulsa Ctrl+V para pegar.'), { error: true });
        }
    }

    async function runReaderCmd(cmd) {
        if (!state.tok) {
            const recent = (await S.books.all())[0];
            if (!recent) return;
            openBook(recent);
        }
        const osd = (t) => { if (state.mini) miniOsd(t); };
        switch (cmd) {
            case 'toggle': toggle(); osd(state.playing ? '▶\uFE0E ' + speedText() : '❚❚ Pausa'); break;
            case 'faster': changeWpm(25); osd(speedText()); break;
            case 'slower': changeWpm(-25); osd(speedText()); break;
            case 'next': stepSentence(1); break;
            case 'prev': stepSentence(-1); break;
            case 'voice': toggleVoice(); osd(voiceActive() ? 'Voz activada' : 'Voz desactivada'); break;
            case 'float': if (state.mini) closeMini(); else openMini(); break;
        }
    }

    /* =====================================================
       Integración con PixPin Pro (Android y Windows)
       PixPin abre `lecturaveloz://pixpin/abrir?...` (PinDesk, desde el 1-nov-2026,
       `lecturaveloz://pindesk/abrir?...`: se aceptan los dos) con el documento y la posición de
       su marcador verde 🟢; Lectura Veloz continúa desde ahí y le devuelve el progreso.
       Gana siempre la posición más reciente (campo `t` frente a `progressAt`).
       ===================================================== */
    function pixpinParams(urlStr) {
        let u;
        try { u = new URL(urlStr); } catch (e) { return null; }
        const q = u.searchParams;
        const num = (k) => { const v = Number(q.get(k)); return Number.isFinite(v) ? v : 0; };
        const doc = (q.get('doc') || '').trim();
        if (!doc) return null;
        return {
            doc,
            // Quién lo mandó: `pindesk` (el anfitrión nuevo) o `pixpin` (el de antes). En escritorio
            // decide a qué enlace se devuelve el punto (`pindesk://` o `pixpinmax://`).
            origen: (u.hostname || u.host || '').toLowerCase() === 'pindesk' ? 'pindesk' : 'pixpin',
            nombre: (q.get('nombre') || 'Documento de PixPin').slice(0, 200),
            ruta: q.get('ruta') || '',
            uri: q.get('uri') || '',
            tipo: q.get('tipo') === 'pdf' ? 'pdf' : 'texto',
            pagina: Math.max(0, Math.floor(num('pagina'))),
            frac: clamp(num('frac'), 0, 1),
            fraccion: clamp(num('fraccion'), 0, 1),
            paginas: Math.max(0, Math.floor(num('paginas'))),
            t: Math.max(0, num('t')),
        };
    }

    /**
     * El texto de un error, venga como venga: Tauri rechaza `invoke` con una cadena (no con un
     * `Error`), así que `err.message` sale vacío y se perdía el motivo de verdad.
     */
    function errText(err) {
        if (!err) return '';
        if (typeof err === 'string') return err;
        if (err.message) return String(err.message);
        try { return JSON.stringify(err); } catch (e) { return String(err); }
    }

    /** Un paso de la apertura desde PixPin: si falla, el aviso dice cuál y por qué. */
    async function pixpinStep(what, fn) {
        try {
            return await fn();
        } catch (err) {
            const e = new Error(`${what}: ${errText(err) || 'error desconocido'}`);
            e.pixpin = true;
            throw e;
        }
    }

    const toBytes = (buf) => (buf instanceof ArrayBuffer ? new Uint8Array(buf)
        : ArrayBuffer.isView(buf) ? new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) : new Uint8Array(buf || []));

    async function pixpinBytes(p) {
        const core = window.__TAURI__.core;
        let path = p.ruta;
        // Los comandos de un plugin móvil se piden en snake_case (`copy_uri`): Tauri comprueba el
        // permiso con ese nombre (`lv-tts:allow-copy-uri`) y lo pasa a camelCase (`copyUri`) para
        // el método Kotlin. Con `copyUri` el permiso no casa y Tauri lo rechaza («not allowed by ACL»).
        if (!path && p.uri) {
            const r = await pixpinStep('No se pudo copiar el documento de PixPin', () =>
                core.invoke('plugin:lv-tts|copy_uri', { uri: p.uri, name: p.nombre }));
            path = r && r.path;
        }
        if (!path) throw new Error('PixPin no envió el documento (falta «uri» o «ruta» en el enlace).');
        const buf = await pixpinStep('No se pudo leer el documento copiado', () => core.invoke('pixpin_read_file', { path }));
        const bytes = toBytes(buf);
        if (!bytes.length) throw new Error('El documento de PixPin llegó vacío.');
        return bytes;
    }

    /** Palabra correspondiente a la posición de PixPin (página + fracción, o fracción del documento) */
    function wordForPixpin(book, p) {
        const total = n();
        if (p.tipo === 'pdf' && Array.isArray(book.pageOffsets) && book.pageOffsets.length) {
            const starts = pageWordStarts();
            if (starts && p.pagina < starts.length) {
                const a = starts[p.pagina];
                const b = p.pagina + 1 < starts.length ? starts[p.pagina + 1] : total;
                return clamp(Math.round(a + (b - a) * p.frac), 0, total - 1);
            }
        }
        const f = p.fraccion || (p.paginas ? (p.pagina + p.frac) / p.paginas : 0);
        return clamp(Math.round(f * (total - 1)), 0, total - 1);
    }

    /** Posición actual expresada como la entiende PixPin */
    function pixpinPosition(book, pos) {
        const total = n();
        const fraccion = total > 1 ? pos / (total - 1) : 0;
        let pagina = 0;
        let frac = 0;
        const starts = book.pixpin.tipo === 'pdf' ? pageWordStarts() : null;
        if (starts && starts.length) {
            pagina = lowerBound(starts, pos);
            const a = starts[pagina];
            const b = pagina + 1 < starts.length ? starts[pagina + 1] : total;
            frac = b > a ? clamp((pos - a) / (b - a), 0, 1) : 0;
        } else if (book.pixpin.tipo === 'pdf' && book.pixpin.paginas) {
            const x = fraccion * book.pixpin.paginas;
            pagina = Math.min(book.pixpin.paginas - 1, Math.floor(x));
            frac = clamp(x - pagina, 0, 1);
        }
        return { pagina, frac, fraccion };
    }

    let pixpinTimer = 0;
    let pixpinLastSent = 0;
    function syncPixpin(force) {
        const b = state.book;
        if (IOS || !b || !b.pixpin || !window.__TAURI__ || !state.tok) return; // en iOS no hay PixPin
        // Android: un aviso silencioso barato; Windows: un enlace que lanza un proceso breve
        const every = IS_MOBILE_APP ? 15000 : 60000;
        const now = Date.now();
        clearTimeout(pixpinTimer);
        if (!force && now - pixpinLastSent < every) {
            pixpinTimer = setTimeout(() => syncPixpin(true), every - (now - pixpinLastSent));
            return;
        }
        pixpinLastSent = now;
        const pos = state.pos;
        const { pagina, frac, fraccion } = pixpinPosition(b, pos);
        const payload = { doc: b.pixpin.doc, tipo: b.pixpin.tipo, pagina, frac, fraccion, t: now, palabra: pos, total: n() };
        const core = window.__TAURI__.core;
        const req = IS_MOBILE_APP
            ? core.invoke('plugin:lv-tts|notify_pixpin', payload)
            : core.invoke('pixpin_sync', { progress: Object.assign({ ruta: b.pixpin.ruta || null, origen: b.pixpin.origen || null }, payload) });
        req.catch((err) => console.warn('Lectura Veloz → PixPin: no se pudo devolver el punto:', errText(err)));
        b.pixpin.syncedAt = now;
        S.books.patch(b.id, { pixpin: b.pixpin }).catch(() => {});
    }

    // El mismo enlace puede llegar dos veces al arrancar (evento y `quick_read_ready`): sin esto se
    // importaba dos veces a la vez y salían dos libros.
    let pixpinBusy = null;
    async function openFromPixpin(urlStr) {
        const p = pixpinParams(urlStr);
        if (!p) {
            if (urlStr) toast('El enlace de PixPin no trae el documento («doc»).', { error: true, duration: 6000 });
            return;
        }
        if (pixpinBusy && pixpinBusy.url === urlStr) return pixpinBusy.done;
        const job = { url: urlStr };
        job.done = openFromPixpinNow(p).finally(() => { if (pixpinBusy === job) pixpinBusy = null; });
        pixpinBusy = job;
        return job.done;
    }

    async function openFromPixpinNow(p) {
        if (state.playing) pause(false);
        let book = (await S.books.all()).find((b) => b.pixpin && b.pixpin.doc === p.doc);
        const isNew = !book;
        if (isNew) {
            let pixpinFile = null;
            const t = toast(`Abriendo «${p.nombre}» desde PixPin…`, { progress: true });
            try {
                const bytes = await pixpinBytes(p);
                const res = await pixpinStep(`No se pudo importar «${p.nombre}»`, () =>
                    LV.importers.importFile(pixpinFile = new File([bytes], p.nombre), (pct, msg) => t.update(pct, msg)));
                t.close();
                if (!res.text || !res.text.replace(/\uFFFC/g, '').trim()) throw new Error(`No se encontró texto en «${p.nombre}».`);
                const images = Array.isArray(res.images) ? res.images.filter((x) => x && x.blob) : [];
                book = await S.books.create({
                    title: res.title || p.nombre,
                    text: res.text,
                    source: 'PixPin',
                    images: images.map((x) => ({ blob: x.blob, alt: x.alt || '' })),
                    original: originalOf(pixpinFile, res),
                    pageOffsets: res.pageOffsets || null,
                    cover: images.length ? await makeThumb(images[0].blob) : null,
                });
            } catch (err) {
                t.close();
                const why = errText(err);
                console.error('PixPin → Lectura Veloz:', why, err);
                toast(why && err && err.pixpin ? why : `No se pudo abrir el documento de PixPin${why ? ': ' + why : '.'}`, { error: true, duration: 9000 });
                return;
            }
        }
        book.pixpin = Object.assign({}, book.pixpin || {}, {
            doc: p.doc, nombre: p.nombre, ruta: p.ruta, uri: p.uri, tipo: p.tipo, origen: p.origen,
            paginas: p.paginas || (book.pixpin && book.pixpin.paginas) || 0,
        });
        book.tags = [...new Set([...(book.tags || []), 'PixPin'])];
        book.source = 'PixPin';
        await S.books.patch(book.id, { pixpin: book.pixpin, tags: book.tags, source: 'PixPin' });
        closePanels();
        openBook(book);
        const hasPixpinMark = p.fraccion > 0 || p.pagina > 0 || p.frac > 0;
        if (hasPixpinMark && (isNew || p.t > (book.progressAt || 0))) {
            seek(wordForPixpin(book, p));
            saveProgress(false);
            toast('Continúas desde tu marcador verde de PixPin 🟢', { duration: 2800 });
        } else if (!isNew) {
            toast('Continúas donde lo dejaste en Lectura Veloz · PixPin actualizado 🟢', { duration: 2800 });
            syncPixpin(true);
        }
    }

    /* --- Archivos abiertos desde el sistema (iOS: Archivos, «Abrir en…», compartir) ---
       Llegan de uno en uno, por el evento `open-files` o, al arrancar, por `quick_read_ready`; el
       mismo puede venir por las dos vías y su copia se borra al leerla: cada ruta se lee una vez. */
    const openQueue = [];
    const openSeen = new Map(); // ruta → cuándo se terminó de leer (Infinity: en curso)
    let openBusy = false;
    async function openSystemFiles(files) {
        for (const f of Array.isArray(files) ? files : []) {
            if (!f || !f.path || Date.now() - (openSeen.get(f.path) || 0) < 3000) continue;
            openSeen.set(f.path, Infinity);
            openQueue.push(f);
        }
        if (openBusy || !openQueue.length) return;
        openBusy = true;
        try {
            if (state.playing) pause(false);
            closePanels();
            $$('dialog[open]').forEach((d) => d.close('cancel'));
            const training = $('#view-training');
            if (!training.hidden) { LV.training.unmount(); training.hidden = true; showHome(); }
            while (openQueue.length) {
                const list = [];
                for (const f of openQueue.splice(0)) {
                    const name = f.name || f.path.split('/').pop() || 'Documento';
                    try {
                        const bytes = toBytes(await window.__TAURI__.core.invoke('pixpin_read_file', { path: f.path }));
                        if (!bytes.length) throw new Error('está vacío');
                        list.push(new File([bytes], name, { type: MIME_BY_EXT[extOf(name)] || '' }));
                    } catch (err) {
                        console.error('Abrir archivo:', errText(err), err);
                        toast(`No se pudo abrir «${name}»: ${errText(err) || 'error desconocido'}`, { error: true, duration: 6000 });
                    } finally {
                        openSeen.set(f.path, Date.now());
                    }
                }
                await importFiles(list);
            }
        } finally {
            openBusy = false;
        }
    }

    /* --- Integración nativa (Tauri): atajo global, PixPin y archivos abiertos --- */
    function bindNative() {
        const tauri = window.__TAURI__;
        if (!tauri || !tauri.event) return;
        let last = { key: '', at: 0 };
        const fresh = (key) => {
            // El mismo contenido puede llegar por evento y por quick_read_ready
            const dup = key === last.key && Date.now() - last.at < 1500;
            last = { key, at: Date.now() };
            return !dup;
        };
        const readText = (text) => {
            text = String(text || '');
            if (text.trim() && fresh(text)) addAndOpen({ title: titleFrom(text), text, source: 'lectura rápida' }, true);
        };
        const readImage = async (dataUrl) => {
            if (!dataUrl || !fresh(String(dataUrl).slice(0, 200))) return;
            try {
                const blob = await (await fetch(String(dataUrl))).blob();
                importImageBlob(blob, true);
            } catch (err) {
                toast('No se pudo leer la imagen del portapapeles.', { error: true });
            }
        };
        // Atajos globales (funcionan aunque la ventana flotante no tenga el foco)
        tauri.event.listen('reader-cmd', (e) => runReaderCmd(String(e.payload || '')));
        (async () => {
            await tauri.event.listen('quick-read', (e) => readText(e.payload));
            await tauri.event.listen('quick-read-image', (e) => readImage(e.payload));
            if (!IOS_APP) await tauri.event.listen('pixpin-open', (e) => openFromPixpin(String(e.payload || '')));
            await tauri.event.listen('open-files', (e) => openSystemFiles(e.payload));
            try {
                const p = await tauri.core.invoke('quick_read_ready');
                if (p && p.type === 'text') readText(p.text);
                else if (p && p.type === 'image') readImage(p.dataUrl);
                else if (p && p.type === 'pixpin' && !IOS_APP) openFromPixpin(p.url);
                else if (p && p.type === 'files') openSystemFiles(p.files);
            } catch (e) { /* comando no disponible */ }
        })();
    }

    /* =====================================================
       Estadísticas
       ===================================================== */
    function computeStats() {
        const s = S.stats.load();
        const sessions = s.sessions;
        const words = sessions.reduce((a, x) => a + x.words, 0);
        const ms = sessions.reduce((a, x) => a + x.ms, 0);
        const avg = ms > 0 ? words / (ms / 60000) : 0;
        const dayKey = (d) => new Date(d).toDateString();
        const days = new Set(sessions.map((x) => dayKey(x.date)));
        let streak = 0;
        const d = new Date();
        if (!days.has(d.toDateString())) d.setDate(d.getDate() - 1);
        while (days.has(d.toDateString())) { streak++; d.setDate(d.getDate() - 1); }
        const week = [];
        for (let i = 6; i >= 0; i--) {
            const day = new Date();
            day.setDate(day.getDate() - i);
            const key = day.toDateString();
            const m = sessions.filter((x) => dayKey(x.date) === key).reduce((a, x) => a + x.ms, 0);
            week.push({ label: day.toLocaleDateString('es', { weekday: 'short' }).slice(0, 2), ms: m, today: i === 0 });
        }
        const quizzes = sessions.filter((x) => typeof x.comprehension === 'number');
        const comp = quizzes.length ? quizzes.reduce((a, x) => a + x.comprehension, 0) / quizzes.length : null;
        return { sessions, words, ms, avg, streak, week, best: s.best || 0, comp };
    }

    function renderHomeStats() {
        const st = computeStats();
        const host = $('#home-stats');
        if (!st.sessions.length) { host.innerHTML = ''; return; }
        host.innerHTML = `
            <div class="stat-tile"><small>Palabras leídas</small><strong>${fmtNum(st.words)}</strong></div>
            <div class="stat-tile"><small>Tiempo de lectura</small><strong>${fmtDuration(st.ms)}</strong></div>
            <div class="stat-tile"><small>Velocidad media</small><strong>${fmtNum(st.avg)}</strong><em>ppm</em></div>
            <div class="stat-tile"><small>Racha</small><strong>${st.streak}</strong><em>${st.streak === 1 ? 'día' : 'días'}</em></div>`;
    }

    function renderStats() {
        const st = computeStats();
        const maxMs = Math.max(60000, ...st.week.map((d) => d.ms));
        const recent = st.sessions.slice(-12).reverse();
        $('#stats-body').innerHTML = `
            <div class="stats-grid">
                <div class="stat-tile"><small>Palabras leídas</small><strong>${fmtNum(st.words)}</strong></div>
                <div class="stat-tile"><small>Tiempo total</small><strong>${fmtDuration(st.ms)}</strong></div>
                <div class="stat-tile"><small>Velocidad media</small><strong>${fmtNum(st.avg)}</strong><em>ppm</em></div>
                <div class="stat-tile"><small>Mejor marca</small><strong>${fmtNum(st.best)}</strong><em>ppm</em></div>
                <div class="stat-tile"><small>Racha actual</small><strong>${st.streak}</strong><em>${st.streak === 1 ? 'día' : 'días'}</em></div>
                <div class="stat-tile"><small>Comprensión media</small><strong>${st.comp === null ? '—' : Math.round(st.comp * 100) + '%'}</strong></div>
            </div>
            <div class="chart">
                <h3>Minutos de lectura · últimos 7 días</h3>
                <div class="chart-bars">
                    ${st.week.map((d) => `<div class="chart-bar${d.today ? ' is-today' : ''}" title="${fmtDuration(d.ms)}"><i style="height:${Math.round((d.ms / maxMs) * 100)}%"></i><small>${d.label}</small></div>`).join('')}
                </div>
            </div>
            <div class="session-list">
                ${recent.length ? recent.map((x) => `<div class="session-item"><span>${esc(x.title || 'Lectura')} · ${esc((MODE[x.mode] || {}).name || '')}</span><span>${fmtNum(x.words)} pal · ${fmtNum(x.words / Math.max(1, x.ms / 60000))} ppm${typeof x.comprehension === 'number' ? ' · ' + Math.round(x.comprehension * 100) + '%' : ''}</span></div>`).join('') : '<div class="empty">Aún no hay sesiones. ¡Empieza a leer!</div>'}
            </div>
            <div class="evidence">
                <strong>Sobre la evidencia.</strong> La investigación (Rayner et al., 2016) muestra que existe un equilibrio entre velocidad y comprensión: leer mucho más rápido suele costar comprensión, sobre todo en textos difíciles. Usa los test de comprensión, sube la velocidad poco a poco y vuelve a un ritmo cómodo cuando lo necesites.
            </div>`;
    }

    /* =====================================================
       Entrenamiento
       ===================================================== */
    function bindTraining() {
        const btn = $('#open-training');
        const view = $('#view-training');
        if (!btn || !view || !LV.training) {
            if (btn) btn.hidden = true;
            return;
        }
        btn.addEventListener('click', () => {
            if (state.playing) pause(false);
            el.home.hidden = true;
            el.reader.hidden = true;
            view.hidden = false;
            LV.training.mount(view, {
                onExit: () => {
                    LV.training.unmount();
                    view.hidden = true;
                    if (state.tok && el.title.textContent) showReader();
                    else showHome();
                },
                getText: () => (state.book ? state.book.text : T.SAMPLE.text),
                onResult: () => {},
            });
        });
    }

    /* =====================================================
       Inicio
       ===================================================== */
    /** Textos y detalles de iPhone, iPad y apps móviles */
    function adaptPlatform() {
        if (IS_MOBILE_APP || IOS) $('.dropzone-title').innerHTML = '<u>Toca para elegir un archivo</u>';
        if (!IOS) return;
        // En iOS no hay PixPin: el original se ve en la app o en el visor del sistema
        $('#btn-original').title = 'Ver el documento original (O)';
        $('#sheet-original').title = 'Ver el documento original';
        $('#sheet-original span').textContent = 'Ver original';
        $('#read-clipboard').title = 'Lee el texto o la captura que hayas copiado';
        $$('#modal-shortcuts kbd').forEach((k) => { if (k.textContent === 'Ctrl') k.textContent = '⌘'; });
        // El `accept` del selector se queda: sin él, iOS también ofrece grabar vídeo, que pide el
        // micrófono y cerraría la app. Los formatos raros (.azw3, .fb2…) los declara Info.ios.plist.
        // El pellizco lo gestiona la app (tamaño del texto, zoom del PDF): que no amplíe la página entera
        document.addEventListener('gesturestart', (e) => e.preventDefault());
        // Sin un oyente táctil, WebKit no aplica :active a los botones
        document.addEventListener('touchstart', () => {}, { passive: true });
        // Al cerrarse el teclado la página puede quedarse desplazada
        document.addEventListener('focusout', () => setTimeout(() => {
            if (!/^(input|textarea|select)$/i.test((document.activeElement || {}).tagName || '')) window.scrollTo(0, 0);
        }, 60));
    }

    async function init() {
        applyAppearance();
        adaptPlatform();
        buildSettingsUI();
        syncSettingsUI();
        buildModeBar();
        bindControls();
        bindKeyboard();
        bindPanels();
        bindLibrary();
        bindImport();
        bindNative();
        bindTraining();
        bindMini();
        bindGestures();
        document.body.classList.toggle('no-mini', !miniSupport());
        document.body.classList.toggle('mobile-app', IS_MOBILE_APP);
        configureSpeech();
        populateVoices();
        if (window.speechSynthesis && speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', () => populateVoices());
        $('.eyebrow').lastChild.textContent = ` ${MODES.length} modos de lectura`;

        try {
            const migrated = await S.books.migrateLegacy();
            if (migrated) toast(`Se importaron ${migrated} libros de la versión anterior`);
        } catch (e) { /* sin migración */ }

        showHome();

        if ('serviceWorker' in navigator && !window.__TAURI__ && location.protocol.startsWith('http')) {
            window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
        }

        // Atajos desde la URL: ?text=... o #sample (útil para compartir o integraciones)
        const params = new URLSearchParams(location.search);
        const shared = params.get('text') || params.get('t');
        if (shared) addAndOpen({ title: params.get('title') || titleFrom(shared), text: shared, source: 'compartido' });
    }

    // API mínima para depuración y pruebas automatizadas
    LV.app = { state, settings, setMode, play, pause, seek, openSample, setSetting };

    init();
})();
